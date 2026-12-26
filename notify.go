package main

import (
	"crypto/sha256"
	"crypto/tls"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/smtp"
	"strings"
	"time"
)

func validConfig(v Settings) bool {
	switch v.Channel {
	case "Email":
		_, _, e := net.SplitHostPort(v.SMTP)
		return e == nil && v.Target != "" && v.User != "" && v.Password != "" && !strings.ContainsAny(v.Target+v.User, "\r\n")
	case "Telegram":
		return v.Target != "" && v.URL != "" && !strings.ContainsAny(v.URL, "/?#")
	case "PushPlus":
		return v.URL != "" && !strings.ContainsAny(v.URL, " /?#\r\n\t")
	case "Bark", "飞书":
		return strings.HasPrefix(v.URL, "https://")
	}
	return false
}
func deliver(v Settings, msg string) bool {
	url := v.URL
	var payload any
	switch v.Channel {
	case "Email":
		host, _, _ := net.SplitHostPort(v.SMTP)
		c, e := net.DialTimeout("tcp", v.SMTP, 5*time.Second)
		if e != nil {
			return false
		}
		defer c.Close()
		c.SetDeadline(time.Now().Add(12 * time.Second))
		cl, e := smtp.NewClient(c, host)
		if e != nil {
			return false
		}
		defer cl.Close()
		if cl.StartTLS(&tls.Config{ServerName: host, MinVersion: tls.VersionTLS12}) != nil || cl.Auth(smtp.PlainAuth("", v.User, v.Password, host)) != nil || cl.Mail(v.User) != nil || cl.Rcpt(v.Target) != nil {
			return false
		}
		data, e := cl.Data()
		if e != nil {
			return false
		}
		_, e = fmt.Fprintf(data, "From: %s\r\nTo: %s\r\nSubject: CloudDeck Alerts\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n%s\r\n", v.User, v.Target, msg)
		return e == nil && data.Close() == nil
	case "Telegram":
		url = "https://api.telegram.org/bot" + url + "/sendMessage"
		payload = map[string]string{"chat_id": v.Target, "text": msg}
	case "PushPlus":
		url = "https://www.pushplus.plus/send"
		payload = map[string]string{"token": v.URL, "title": "CloudDeck · 服务器与额度提醒", "content": msg, "channel": "wechat", "template": "txt"}
	case "飞书":
		payload = map[string]any{"msg_type": "text", "content": map[string]string{"text": msg}}
	case "Bark":
		payload = map[string]string{"title": "CloudDeck", "body": msg}
	default:
		return false
	}
	client := http.Client{Timeout: 8 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	res, e := client.Post(url, "application/json", strings.NewReader(encode(payload)))
	if e != nil {
		return false
	}
	defer res.Body.Close()
	if res.StatusCode/100 != 2 {
		return false
	}
	if v.Channel == "PushPlus" {
		var result struct{ Code int }
		return json.NewDecoder(io.LimitReader(res.Body, 65536)).Decode(&result) == nil && result.Code == 200
	}
	return true
}

func testPush(w W, r R) {
	var input struct{ Token string }
	if demo || !read(r, &input) {
		fail(w, "仅个人模式支持测试")
		return
	}
	v := Settings{Channel: "PushPlus", URL: strings.TrimSpace(input.Token)}
	if v.URL == "" {
		saved := settings()
		if saved.Channel == "PushPlus" {
			v.URL = saved.URL
		}
	}
	if !validConfig(v) || !deliver(v, "这是一条来自 CloudDeck 的微信测试通知。") {
		fail(w, "PushPlus 未受理，请检查 Token 和网络连接")
		return
	}
	send(w, true)
}

// Only the monitor loop mutates this state. Prices change more often than alert levels.
type alertHistory struct {
	destination [32]byte
	sent        map[string]time.Time
}

func (h *alertHistory) pending(v Settings, ms map[string]Metric, now time.Time) string {
	if v.Channel == "" {
		h.sent = nil
		return ""
	}
	destination := sha256.Sum256([]byte(v.Channel + "\x00" + v.URL + "\x00" + v.Target))
	if destination != h.destination {
		h.destination = destination
		h.sent = nil
	}
	today, _ := time.Parse(time.DateOnly, now.Format(time.DateOnly))
	var notices []string
	active := make(map[string]time.Time)
	add := func(key, message string) {
		last, ok := h.sent[key]
		if !ok || now.Sub(last) >= 24*time.Hour {
			notices = append(notices, message)
			last = now
		}
		active[key] = last
	}
	for _, a := range list[Account]("accounts") {
		a.Balance = a.available(now)
		end, _ := time.Parse(time.DateOnly, a.End)
		days := int(end.Sub(today).Hours() / 24)
		ratio := 1.0
		if a.Total > 0 {
			ratio = float64(a.Balance) / float64(a.Total)
		} else if a.Balance == 0 {
			ratio = 0
		}
		if days < 30 || ratio < 0.2 {
			level := "预警"
			if days < 7 || ratio < 0.05 {
				level = "紧急"
			}
			label := "余额"
			if a.Pricing != nil {
				label = "估算余额"
			}
			key := fmt.Sprintf("account:%s:%t:%t:%t:%t:%t:%t", a.ID, days < 30, days < 7, days <= 0, ratio < 0.2, ratio < 0.05, a.Balance == 0)
			add(key, fmt.Sprintf("【%s】%s · %s 到期 · %s %.2f %s", level, a.Name, a.End, label, float64(a.Balance)/100, a.Currency))
		}
	}
	for _, d := range list[Domain]("domains") {
		days := untilDate(d.End, now)
		if band := expiryBand(days); band > 0 {
			label := fmt.Sprintf("剩余 %d 天", days)
			if days == 0 {
				label = "今天到期"
			} else if days < 0 {
				label = "已过期"
			}
			add(fmt.Sprintf("domain:%s:%s:%d", d.ID, d.End, band), fmt.Sprintf("【域名续费】%s · %s · %s 到期", d.Name, label, d.End))
		}
	}
	for _, s := range list[Server]("servers") {
		if m, ok := ms[s.ID]; ok && m.Status != "在线" {
			add("server:"+s.ID+":"+m.Status, "【主机异常】"+s.Name+" · "+m.Status)
		}
	}
	h.sent = active
	return strings.Join(notices, "\n")
}

func (h *alertHistory) alerts(ms map[string]Metric) {
	v := settings()
	msg := h.pending(v, ms, time.Now())
	if msg == "" {
		return
	}
	go func() {
		if !deliver(v, msg) {
			log.Print("通知发送失败，请检查配置")
		}
	}()
}
