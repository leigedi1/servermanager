package main

import (
	"crypto/sha256"
	"crypto/tls"
	"encoding/json"
	"fmt"
	"io"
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

// Called under writeLock after reconciliation. Persist the cooldown before
// dispatch so restarting the service cannot re-send an in-flight notification.
func pendingAlerts(v Settings, notices []Notice, accounts []Account, domains []Domain, servers []Server, ms map[string]Metric, now time.Time) string {
	if v.Channel == "" {
		return ""
	}
	dest := sha256.Sum256([]byte(v.Channel + "\x00" + v.URL + "\x00" + v.Target + "\x00" + v.SMTP))
	due := map[string]string{}
	for _, n := range notices {
		if n.State == "unread" {
			due[n.Kind+":"+n.Target] = n.ID
		}
	}
	if len(due) == 0 {
		return ""
	}
	rows, err := db.Query("SELECT id FROM notice_delivery WHERE destination=? AND next_at>?", dest[:], now.Unix())
	check(err)
	defer rows.Close()
	recent := map[string]bool{}
	for rows.Next() {
		var id string
		check(rows.Scan(&id))
		recent[id] = true
	}
	check(rows.Err())
	check(rows.Close())
	var messages, ids []string
	add := func(key, message string) {
		if id := due[key]; id != "" && !recent[id] {
			ids = append(ids, id)
			messages = append(messages, message)
		}
	}
	for _, a := range accounts {
		if due["account:"+a.ID] == "" {
			continue
		}
		level := "预警"
		if expiryBand(untilDate(a.End, now)) >= 2 || creditBand(a, now) >= 2 {
			level = "紧急"
		}
		label := "余额"
		if a.Pricing != nil {
			label = "估算余额"
		}
		add("account:"+a.ID, fmt.Sprintf("【%s】%s · %s 到期 · %s %.2f %s", level, a.Name, a.End, label, float64(a.available(now))/100, a.Currency))
	}
	for _, d := range domains {
		if due["domain:"+d.ID] == "" {
			continue
		}
		days := untilDate(d.End, now)
		label := fmt.Sprintf("剩余 %d 天", days)
		if days == 0 {
			label = "今天到期"
		} else if days < 0 {
			label = "已过期"
		}
		add("domain:"+d.ID, fmt.Sprintf("【域名续费】%s · %s · %s 到期", d.Name, label, d.End))
	}
	for _, s := range servers {
		if m, ok := ms[s.ID]; ok && m.Status != "在线" && m.Failures >= v.FailureLimit && !m.retryWait {
			add("server:"+s.ID, fmt.Sprintf("【监测异常】%s · 从管理器连续检测失败 %d 次 · 最近状态：%s，请检查网络或 SSH", s.Name, m.Failures, m.Status))
		}
	}
	if len(ids) == 0 {
		return ""
	}
	tx, err := db.Begin()
	check(err)
	defer tx.Rollback()
	for _, id := range ids {
		_, err = tx.Exec("INSERT OR REPLACE INTO notice_delivery(id,destination,next_at) VALUES(?,?,?)", id, dest[:], now.Add(24*time.Hour).Unix())
		check(err)
	}
	check(tx.Commit())
	return strings.Join(messages, "\n")
}
