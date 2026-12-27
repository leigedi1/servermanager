package main

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/netip"
	"regexp"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// Serialize external changes with token replacement and domain renames. Never
// hold the database's general write lock across a Cloudflare HTTP request.
var cfMutations sync.Mutex
var dnsGeneration atomic.Uint64
var cfSlots = make(chan struct{}, 2)
var cfWorkerName = regexp.MustCompile("^[a-z0-9_][a-z0-9_-]{0,254}$")
var cfConflict = errors.New("云端记录已变更，请刷新后重新编辑")

func cfRevision() string {
	var rev string
	if err := db.QueryRow("SELECT revision FROM cf_write WHERE id=1").Scan(&rev); err != sql.ErrNoRows {
		check(err)
	}
	return rev
}

type cfRequest struct {
	Domain, Name, Revision, Action string
	Bypass                         bool
	Record                         DNSRecord
	Route, Previous                cfRoute
	Worker, Version, File, Code    string
}
type cfClient struct {
	ctx   context.Context
	token string
	zone  cfZone
}
type cfResult[T any] struct {
	Success bool
	Result  T
	Errors  []struct{ Code int }
	Info    struct {
		Cursor string `json:"cursor"`
		Pages  int    `json:"total_pages"`
		Total  int    `json:"total_count"`
	} `json:"result_info"`
}

// Paths are constructed only from locally resolved zones and validated IDs.
// Never forward raw API diagnostics: they can contain code or credentials.
func cfCall[T any](c cfClient, method, path, permission string, body any) (cfResult[T], error) {
	var out cfResult[T]
	var data io.Reader
	if body != nil {
		raw, e := json.Marshal(body)
		if e != nil {
			return out, errors.New("请求编码失败")
		}
		data = bytes.NewReader(raw)
	}
	req, e := http.NewRequestWithContext(c.ctx, method, "https://api.cloudflare.com/client/v4"+path, data)
	if e != nil {
		return out, errors.New("请求格式错误")
	}
	req.Header.Set("Authorization", "Bearer "+c.token)
	if data != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	res, e := cfHTTP.Do(req)
	if e != nil {
		return out, errors.New("未收到 Cloudflare 响应，请先刷新核对结果")
	}
	defer res.Body.Close()
	switch res.StatusCode {
	case 401, 403:
		return out, fmt.Errorf("请核对令牌范围及 %s 权限", permission)
	case 404:
		return out, errors.New("Cloudflare 找不到该资源，请刷新或核对令牌范围")
	case 429:
		return out, errors.New("请求过于频繁，请稍后再试")
	}
	e = json.NewDecoder(io.LimitReader(res.Body, 6<<20)).Decode(&out)
	if res.StatusCode >= 200 && res.StatusCode < 300 && e == nil && out.Success {
		return out, nil
	}
	if len(out.Errors) > 0 {
		n := out.Errors[0].Code
		switch n {
		case 10000, 9109, 10003:
			return out, fmt.Errorf("请核对令牌范围及 %s 权限", permission)
		case 81053, 81057, 81058:
			return out, errors.New("同名 DNS 记录已存在或与 CNAME 冲突")
		case 10021:
			return out, errors.New("Worker 编译失败，请检查 JavaScript 语法、导入和导出")
		}
		return out, fmt.Errorf("Cloudflare 错误 %d，请检查输入及 %s 权限", n, permission)
	}
	return out, fmt.Errorf("Cloudflare 响应异常（HTTP %d），请刷新后核对", res.StatusCode)
}

func manageCF(w W, r R) {
	var q cfRequest
	if demo || !read(r, &q) {
		fail(w, "仅个人模式支持 Cloudflare 操作")
		return
	}
	write := false
	switch q.Action {
	case "routes", "workers", "code":
	case "dns.save", "dns.delete", "route.save", "route.delete", "publish":
		write = true
	default:
		fail(w, "未知操作")
		return
	}
	select {
	case cfSlots <- struct{}{}:
		defer func() { <-cfSlots }()
	default:
		fail(w, "Cloudflare 请求处理中，请稍后重试")
		return
	}
	if write {
		if !cfMutations.TryLock() {
			fail(w, "有其他变更正在处理，请稍后重试")
			return
		}
		defer cfMutations.Unlock()
		if q.Revision == "" || cfRevision() != q.Revision {
			fail(w, "请先在管理连接中开启编辑，连接变更后请刷新")
			return
		}
	}
	secret := cfSecret()
	var name string
	if secret == "" || db.QueryRow("SELECT name FROM domains WHERE id=? AND coalesce(json_extract(body,'$.DNSProvider'),'')=''", q.Domain).Scan(&name) != nil || name != q.Name {
		fail(w, "请刷新域名并检查 Cloudflare 连接")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 40*time.Second)
	defer cancel()
	t := openSecret(secret, "cloudflare")
	zone, err := findZone(ctx, t, name)
	if err != nil {
		fail(w, err.Error())
		return
	}
	c := cfClient{ctx, t, zone}
	var result any = true
	switch q.Action {
	case "dns.save", "dns.delete":
		err = c.dnsChange(q)
		if err == nil {
			writeLock.Lock()
			func() {
				defer writeLock.Unlock()
				dnsGeneration.Add(1)
				exec("UPDATE dns_cache SET checked=0,error='' WHERE domain=?", q.Domain)
				changed()
				wakeDNS()
			}()
		}
	case "routes":
		result, err = c.routes()
	case "route.save", "route.delete":
		err = c.routeChange(q)
	default:
		if !zoneID.MatchString(zone.Account.ID) {
			fail(w, "区域缺少账户信息，请检查 Zone 读取权限")
			return
		}
		if q.Action == "workers" {
			result, err = c.workers()
		} else if !cfWorkerName.MatchString(q.Worker) {
			err = errors.New("Worker 名称无效")
		} else {
			result, err = c.script(q)
		}
	}
	if err != nil {
		fail(w, err.Error())
		return
	}
	if secret != cfSecret() {
		fail(w, "连接已变更，请刷新")
		return
	}
	send(w, result)
}

func cfInside(name, root string) bool { return name == root || strings.HasSuffix(name, "."+root) }
func recordBody(r DNSRecord, root string) (map[string]any, error) {
	owner := strings.TrimSuffix(strings.ToLower(strings.TrimSpace(r.Name)), ".")
	if len(owner) > 253 || !cfInside(owner, root) {
		return nil, errors.New("主机名必须属于当前域名")
	}
	for i, part := range strings.Split(owner, ".") {
		if !(i == 0 && part == "*") && !dnsLabel.MatchString(part) {
			return nil, errors.New("主机名格式无效，请使用英文、数字、下划线或连字符")
		}
	}
	if r.TTL != 1 && (r.TTL < 30 || r.TTL > 86400) {
		return nil, errors.New("TTL 请选自动或 30 至 86400 秒")
	}
	value := strings.TrimSpace(r.Content)
	if value == "" || len(r.Content) > 65535 {
		return nil, errors.New("请填写有效记录值")
	}
	data := map[string]any{"name": owner, "type": r.Type, "ttl": r.TTL}
	switch r.Type {
	case "A", "AAAA":
		ip, err := netip.ParseAddr(value)
		if err != nil || ip.Zone() != "" || (r.Type == "A") != ip.Is4() {
			return nil, errors.New("IP 地址与记录类型不匹配")
		}
	case "CNAME", "MX", "NS":
		var err error
		value, err = normalizeName(value)
		if err != nil || owner == value {
			return nil, errors.New("请填写有效的目标域名")
		}
		if r.Type == "MX" {
			if r.Priority == nil || *r.Priority < 0 || *r.Priority > 65535 {
				return nil, errors.New("MX 优先级应为 0 到 65535")
			}
			data["priority"] = *r.Priority
		}
	case "TXT":
		value = r.Content
	default:
		return nil, errors.New("该记录类型暂不支持修改")
	}
	if r.Type == "A" || r.Type == "AAAA" || r.Type == "CNAME" {
		data["proxied"] = r.Proxied
		if r.Proxied {
			data["ttl"] = 1
		}
	}
	data["content"] = value
	return data, nil
}
func (c cfClient) dnsChange(q cfRequest) error {
	r := q.Record
	path := "/zones/" + c.zone.ID + "/dns_records"
	method := "POST"
	if r.ID != "" {
		if !zoneID.MatchString(r.ID) || r.Modified == "" {
			return cfConflict
		}
		path += "/" + r.ID
		prev, err := cfCall[DNSRecord](c, "GET", path, "DNS Read", nil)
		if err != nil {
			return err
		}
		v := prev.Result
		if v.ID != r.ID || v.Modified != r.Modified || v.Type != r.Type || !cfInside(v.Name, c.zone.Name) {
			return cfConflict
		}
		method = "PATCH"
	}
	data, err := recordBody(r, c.zone.Name)
	if err != nil {
		return err
	}
	if q.Action == "dns.delete" {
		if r.ID == "" {
			return cfConflict
		}
		_, err = cfCall[struct{}](c, "DELETE", path, "DNS Edit", nil)
	} else {
		_, err = cfCall[struct{}](c, method, path, "DNS Edit", data)
	}
	return err
}

type cfRoute struct{ ID, Pattern, Script string }

func (c cfClient) routes() ([]cfRoute, error) {
	res, e := cfCall[[]cfRoute](c, "GET", "/zones/"+c.zone.ID+"/workers/routes", "Workers Routes Read", nil)
	if e != nil {
		return nil, e
	}
	if res.Result == nil {
		return nil, errors.New("路由列表不完整")
	}
	return res.Result, nil
}
func validPattern(s, root string) bool {
	if len(s) > 2048 || strings.ContainsAny(s, " \t\r\n?#\\") {
		return false
	}
	s = strings.TrimPrefix(strings.TrimPrefix(s, "https://"), "http://")
	host, path, _ := strings.Cut(s, "/")
	host = strings.ToLower(host)
	if strings.Contains(strings.TrimSuffix(path, "*"), "*") {
		return false
	}
	if strings.HasPrefix(host, "*.") {
		host = host[2:]
	} else {
		host = strings.TrimPrefix(host, "*")
	}
	n, e := normalizeName(host)
	return e == nil && n == host && cfInside(n, root)
}
func (c cfClient) routeChange(q cfRequest) error {
	r := q.Route
	path := "/zones/" + c.zone.ID + "/workers/routes"
	method := "POST"
	routes, err := c.routes()
	if err != nil {
		return err
	}
	found := false
	for _, v := range routes {
		if r.ID != "" && v.ID == r.ID {
			if v != q.Previous {
				return cfConflict
			}
			found = true
		} else if r.Pattern == v.Pattern && q.Action != "route.delete" {
			return errors.New("相同匹配规则已存在，请直接编辑已有路由")
		}
	}
	if r.ID != "" {
		if !found || !zoneID.MatchString(r.ID) {
			return cfConflict
		}
		path += "/" + r.ID
		method = "PUT"
	}
	if q.Action == "route.delete" {
		if !found {
			return cfConflict
		}
		_, err = cfCall[struct{}](c, "DELETE", path, "Workers Routes Edit", nil)
		return err
	}
	if !validPattern(r.Pattern, c.zone.Name) {
		return errors.New("请使用当前域名，通配符只能放在主机名开头或路径末尾，不可包含查询参数")
	}
	data := map[string]string{"pattern": r.Pattern}
	if q.Bypass != (r.Script == "") {
		return errors.New("请选择目标 Worker，或明确勾选跳过 Worker")
	}
	if r.Script != "" {
		if !cfWorkerName.MatchString(r.Script) {
			return errors.New("Worker 名称不合法")
		}
		data["script"] = r.Script
	}
	_, err = cfCall[struct{}](c, method, path, "Workers Routes Edit", data)
	return err
}
