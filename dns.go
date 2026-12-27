package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"
)

type DNSRecord struct {
	Line                string `json:",omitempty"`
	Status              string `json:",omitempty"`
	Locked              bool   `json:",omitempty"`
	ID                  string
	Modified            string `json:"modified_on,omitempty"`
	Name, Type, Content string
	TTL                 int
	Priority            *int `json:",omitempty"`
	Proxied             bool
}
type DNSInfo struct {
	Source, Error   string
	Checked, Synced int64
	Count           int
}
type cfZone struct {
	Status   string
	NS       []string `json:"name_servers"`
	ID, Name string
	Account  struct{ ID string }
}
type cfPage[T any] struct {
	Success bool
	Result  []T
	Info    struct {
		Pages int `json:"total_pages"`
		Total int `json:"total_count"`
	} `json:"result_info"`
}

var cfHTTP = &http.Client{Timeout: 12 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
var zoneID = regexp.MustCompile("^[a-fA-F0-9]{32}$")
var errAccess = errors.New("Cloudflare 拒绝访问，请检查令牌、区域范围和 DNS 读取权限")

func cfList[T any](ctx context.Context, token, path string) (cfPage[T], error) {
	var page cfPage[T]
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "https://api.cloudflare.com/client/v4/zones"+path, nil)
	if err != nil {
		return page, errors.New("Cloudflare 请求格式错误")
	}
	req.Header.Set("Authorization", "Bearer "+token)
	res, err := cfHTTP.Do(req)
	if err != nil {
		return page, errors.New("无法连接 Cloudflare，请稍后重试")
	}
	defer res.Body.Close()
	switch res.StatusCode {
	case 401, 403, 400:
		return page, errAccess
	case 429:
		return page, errors.New("Cloudflare 请求过于频繁，请稍后重试")
	case 200:
	default:
		return page, fmt.Errorf("Cloudflare 返回 HTTP %d", res.StatusCode)
	}
	if json.NewDecoder(io.LimitReader(res.Body, 4<<20)).Decode(&page) != nil || !page.Success || page.Result == nil {
		return page, errors.New("Cloudflare 响应不完整，未覆盖上次记录")
	}
	return page, nil
}

func findZone(ctx context.Context, token, name string) (cfZone, error) {
	zones, err := cfList[cfZone](ctx, token, "?name="+url.QueryEscape(name))
	if err != nil {
		return cfZone{}, err
	}
	if len(zones.Result) != 1 || !strings.EqualFold(zones.Result[0].Name, name) || !zoneID.MatchString(zones.Result[0].ID) {
		return cfZone{}, errors.New("未找到唯一的同名 Cloudflare 区域，请核对域名和令牌授权范围")
	}
	return zones.Result[0], nil
}

func cfRecords(ctx context.Context, token, name string) ([]DNSRecord, error) {
	zone, err := findZone(ctx, token, name)
	if err != nil {
		return nil, err
	}
	records := []DNSRecord{}
	for page := 1; page <= 50; page++ {
		res, err := cfList[DNSRecord](ctx, token, fmt.Sprintf("/%s/dns_records?per_page=100&page=%d", zone.ID, page))
		if err != nil {
			return nil, err
		}
		if res.Info.Pages > 50 || res.Info.Total > 5000 {
			return nil, errors.New("超过每个域名 5000 条记录的同步上限")
		}
		for _, record := range res.Result {
			owner := strings.TrimSuffix(strings.ToLower(record.Name), ".")
			if owner != name && !strings.HasSuffix(owner, "."+name) {
				return nil, errors.New("Cloudflare 记录与域名不匹配")
			}
		}
		records = append(records, res.Result...)
		if page >= res.Info.Pages {
			if len(records) != res.Info.Total {
				return nil, errors.New("记录数已变化，请重新同步")
			}
			return records, nil
		}
	}
	return nil, errors.New("结果分页异常")
}

// Without a provider token, only resolve records for the purchased name.
func publicDNS(ctx context.Context, name string) ([]DNSRecord, error) {
	out := []DNSRecord{}
	add := func(t, v string) { out = append(out, DNSRecord{Name: name, Type: t, Content: v}) }
	r := net.DefaultResolver
	fqdn := name + "."
	if ips, e := r.LookupIPAddr(ctx, fqdn); e == nil {
		for _, ip := range ips {
			if ip.IP.To4() != nil {
				add("A", ip.String())
			} else {
				add("AAAA", ip.String())
			}
		}
	}
	if ns, e := r.LookupNS(ctx, fqdn); e == nil {
		for _, n := range ns {
			add("NS", n.Host)
		}
	}
	if mx, e := r.LookupMX(ctx, fqdn); e == nil {
		for _, m := range mx {
			p := int(m.Pref)
			out = append(out, DNSRecord{Name: name, Type: "MX", Content: m.Host, Priority: &p})
		}
	}
	if txt, e := r.LookupTXT(ctx, fqdn); e == nil {
		for _, t := range txt {
			add("TXT", t)
		}
	}
	if len(out) == 0 {
		return nil, errors.New("未查到根域名公开记录，请检查域名或连接 Cloudflare")
	}
	return out, nil
}

func cfSecret() string {
	var encrypted string
	if err := db.QueryRow("SELECT secret FROM cf_config WHERE id=1").Scan(&encrypted); err != sql.ErrNoRows {
		check(err)
	}
	return encrypted
}
func configureCF(w W, r R) {
	var q struct {
		Token      string
		Disconnect bool
		Edit       bool
		Keep       bool
	}
	if demo || !read(r, &q) {
		fail(w, "请在个人模式中配置")
		return
	}
	cfMutations.Lock()
	defer cfMutations.Unlock()
	token := strings.TrimSpace(q.Token)
	if q.Keep && !q.Disconnect {
		if cfSecret() == "" || token != "" {
			fail(w, "连接已变化，请刷新")
			return
		}
		if !q.Edit {
			writeLock.Lock()
			defer writeLock.Unlock()
			exec("DELETE FROM cf_write")
			changed()
			send(w, true)
			return
		}
		token = openSecret(cfSecret(), "cloudflare")
	}
	if !q.Disconnect {
		if len(token) < 10 || len(token) > 1024 || strings.ContainsAny(token, " \r\n\t") {
			fail(w, "请输入 Cloudflare API Token")
			return
		}
		z, err := cfList[cfZone](r.Context(), token, "?per_page=1")
		if err != nil {
			fail(w, err.Error())
			return
		}
		if len(z.Result) == 0 || !zoneID.MatchString(z.Result[0].ID) {
			fail(w, "令牌没有可读取的区域")
			return
		}
		if _, err = cfList[DNSRecord](r.Context(), token, "/"+z.Result[0].ID+"/dns_records?per_page=1"); err != nil {
			fail(w, err.Error())
			return
		}
	}
	writeLock.Lock()
	defer writeLock.Unlock()
	tx, err := db.Begin()
	check(err)
	defer tx.Rollback()
	if q.Disconnect {
		_, err = tx.Exec("DELETE FROM cf_config")
	} else {
		_, err = tx.Exec("INSERT OR REPLACE INTO cf_config VALUES(1,?)", seal(key, token, "cloudflare"))
	}
	check(err)
	_, err = tx.Exec("DELETE FROM cf_write")
	check(err)
	if !q.Disconnect && q.Edit {
		_, err = tx.Exec("INSERT INTO cf_write VALUES(1,?)", b64.EncodeToString(random(16)))
		check(err)
	}
	_, err = tx.Exec("DELETE FROM dns_cache WHERE domain IN (SELECT id FROM domains WHERE coalesce(json_extract(body,'$.DNSProvider'),'')='')")
	check(err)
	check(tx.Commit())
	changed()
	wakeDNS()
	wakeInventory()
	send(w, true)
}

func dnsSummary() map[string]DNSInfo {
	rows, err := db.Query("SELECT domain,source,checked,synced,count,error FROM dns_cache")
	check(err)
	defer rows.Close()
	out := map[string]DNSInfo{}
	for rows.Next() {
		var id string
		var info DNSInfo
		check(rows.Scan(&id, &info.Source, &info.Checked, &info.Synced, &info.Count, &info.Error))
		out[id] = info
	}
	check(rows.Err())
	return out
}

func dnsAPI(w W, r R) {
	id := r.URL.Query().Get("id")
	if r.Method == "POST" {
		writeLock.Lock()
		defer writeLock.Unlock()
		var found int
		if db.QueryRow("SELECT 1 FROM domains WHERE id=?", id).Scan(&found) != nil {
			fail(w, "域名不存在")
			return
		}
		exec("UPDATE dns_cache SET checked=0,error='' WHERE domain=?", id)
		changed()
		wakeDNS()
		send(w, true)
		return
	}
	var records string
	err := db.QueryRow("SELECT records FROM dns_cache WHERE domain=?", id).Scan(&records)
	if err == sql.ErrNoRows || err == nil && records == "" {
		send(w, []DNSRecord{})
		return
	}
	check(err)
	send(w, json.RawMessage(openSecret(records, "dns:"+id)))
}

var dnsWake = make(chan struct{}, 1)

func wakeDNS() {
	select {
	case dnsWake <- struct{}{}:
	default:
	}
}
func dnsWorker() {
	tick := time.NewTicker(time.Minute)
	defer tick.Stop()
	for {
		syncDomains()
		select {
		case <-tick.C:
		case <-dnsWake:
		}
	}
}
func syncDomains() {
	defer func() {
		if recover() != nil {
			log.Print("domain sync interrupted")
		}
	}()
	info := dnsSummary()
	for _, d := range list[Domain]("domains") {
		v := info[d.ID]
		delay := 6 * time.Hour
		if v.Error != "" {
			delay = 15 * time.Minute
		}
		if v.Checked != 0 && time.Since(time.UnixMilli(v.Checked)) < delay {
			continue
		}
		syncDomain(d)
	}
}
func syncDomain(d Domain) {
	generation := dnsGeneration.Load()
	secret := cfSecret()
	ali := aliConfig()
	ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
	defer cancel()
	var rows []DNSRecord
	var err error
	source := "公开 DNS"
	switch {
	case demo:
		source = "演示"
		rows = []DNSRecord{{Name: d.Name, Type: "A", Content: "203.0.113.10", Proxied: true, TTL: 1}, {Name: "www." + d.Name, Type: "CNAME", Content: d.Name, Proxied: true, TTL: 1}, {Name: "api." + d.Name, Type: "AAAA", Content: "2001:db8::2", TTL: 300}}
	case d.DNSProvider == "aliyun":
		source = "阿里云 DNS"
		if ali.Secret == "" {
			err = errors.New("请先连接阿里云 DNS")
		} else {
			rows, err = ali.keys().records(ctx, d.Name)
		}
	case d.DNSProvider == "" && secret != "":
		source = "Cloudflare"
		rows, err = cfRecords(ctx, openSecret(secret, "cloudflare"), d.Name)
	default:
		rows, err = publicDNS(ctx, d.Name)
	}
	var sealed string
	if err == nil {
		raw := encode(rows)
		if len(raw) > 4<<20 {
			err = errors.New("解析记录过大，保留上次结果")
		} else {
			sealed = seal(key, raw, "dns:"+d.ID)
		}
	}
	writeLock.Lock()
	defer writeLock.Unlock()
	var name string
	if generation != dnsGeneration.Load() || (d.DNSProvider == "" && secret != cfSecret()) || (d.DNSProvider == "aliyun" && ali != aliConfig()) || db.QueryRow("SELECT name FROM domains WHERE id=? AND coalesce(json_extract(body,'$.DNSProvider'),'')=?", d.ID, d.DNSProvider).Scan(&name) != nil || name != d.Name {
		return
	}
	now := time.Now().UnixMilli()
	if err != nil {
		exec("INSERT INTO dns_cache(domain,name,source,checked,error) VALUES(?,?,?,?,?) ON CONFLICT(domain) DO UPDATE SET checked=excluded.checked,error=excluded.error", d.ID, d.Name, source, now, err.Error())
	} else {
		exec("INSERT OR REPLACE INTO dns_cache(domain,name,source,checked,synced,count,records) VALUES(?,?,?,?,?,?,?)", d.ID, d.Name, source, now, now, len(rows), sealed)
	}
	changed()
}
