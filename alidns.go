package main

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"strconv"
	"strings"
	"time"
)

type aliConnection struct{ Secret, Revision string }

func aliConfig() (a aliConnection) {
	err := db.QueryRow("SELECT secret,revision FROM ali_config WHERE id=1").Scan(&a.Secret, &a.Revision)
	if err != sql.ErrNoRows {
		check(err)
	}
	return
}
func (a aliConnection) keys() (k aliKeys) {
	check(json.Unmarshal([]byte(openSecret(a.Secret, "aliyun")), &k))
	return
}

type aliRequest struct {
	Action, Domain, Name, Revision, Worker, Version, Code string
	Record                                                DNSRecord
}

func (k aliKeys) dns(ctx context.Context, action string, p url.Values, out any) error {
	return k.rpc(ctx, "alidns.aliyuncs.com", "2015-01-09", action, p, out)
}

type aliZone struct {
	DnsServers  struct{ DnsServer []string }
	DomainName  string
	AliDomain   bool
	RecordCount int
}

func (k aliKeys) zones(ctx context.Context) ([]aliZone, error) {
	zones := []aliZone{}
	for page := 1; page <= 50; page++ {
		var v struct {
			TotalCount *int
			Domains    struct{ Domain []aliZone }
		}
		if err := k.dns(ctx, "DescribeDomains", url.Values{"PageNumber": {strconv.Itoa(page)}, "PageSize": {"100"}}, &v); err != nil {
			return nil, err
		}
		if v.TotalCount == nil {
			return nil, errors.New("阿里云域名列表不完整")
		}
		zones = append(zones, v.Domains.Domain...)
		if len(zones) == *v.TotalCount {
			return zones, nil
		}
		if len(v.Domains.Domain) == 0 {
			break
		}
	}
	return nil, errors.New("域名列表发生变化或超过 5000 条")
}
func (k aliKeys) expiry(ctx context.Context, name string) (string, error) {
	n, err := normalizeName(name)
	if err != nil {
		return "", err
	}
	var v struct {
		DomainName         string
		ExpirationDateLong int64
	}
	err = k.rpc(ctx, "domain.aliyuncs.com", "2018-01-29", "QueryDomainByDomainName", url.Values{"DomainName": {n}}, &v)
	if err != nil {
		return "", err
	}
	if !strings.EqualFold(n, v.DomainName) || v.ExpirationDateLong <= 0 {
		return "", errors.New("未查到该域名的注册到期日")
	}
	return time.UnixMilli(v.ExpirationDateLong).In(time.FixedZone("CST", 8*3600)).Format(time.DateOnly), nil
}

type aliRecord struct {
	RecordID, DomainName, RR, Type, Value, Line, Status string
	TTL                                                 int
	Priority                                            *int
	Locked                                              bool
}

func (a aliRecord) record(root string) (DNSRecord, error) {
	if !strings.EqualFold(a.DomainName, root) || a.RecordID == "" || a.RR == "" || a.Type == "" || a.TTL <= 0 {
		return DNSRecord{}, errors.New("阿里云记录信息不完整或域名不符")
	}
	name := root
	if a.RR != "@" {
		name = a.RR + "." + root
	}
	r := DNSRecord{ID: a.RecordID, Name: name, Type: a.Type, Content: a.Value, TTL: a.TTL, Line: a.Line, Status: strings.ToLower(a.Status), Locked: a.Locked}
	if r.Type == "MX" {
		r.Priority = a.Priority
	}
	r.Modified = fmt.Sprintf("%x", sha256.Sum256([]byte(encode(r))))
	return r, nil
}
func (k aliKeys) records(ctx context.Context, root string) ([]DNSRecord, error) {
	out := []DNSRecord{}
	seen := map[string]bool{}
	for page := 1; page <= 50; page++ {
		var v struct {
			TotalCount    *int
			DomainRecords struct{ Record []aliRecord }
		}
		err := k.dns(ctx, "DescribeDomainRecords", url.Values{"DomainName": {root}, "PageNumber": {strconv.Itoa(page)}, "PageSize": {"100"}}, &v)
		if err != nil {
			return nil, err
		}
		if v.TotalCount == nil || *v.TotalCount > 5000 {
			return nil, errors.New("阿里云记录总数无效或超过 5000 条")
		}
		for _, a := range v.DomainRecords.Record {
			r, err := a.record(root)
			if err != nil {
				return nil, err
			}
			if seen[r.ID] {
				return nil, errors.New("分页过程中记录有变化，请刷新")
			}
			seen[r.ID] = true
			out = append(out, r)
		}
		if len(out) == *v.TotalCount {
			return out, nil
		}
		if len(v.DomainRecords.Record) == 0 {
			break
		}
	}
	return nil, errors.New("解析列表不完整，请刷新")
}

func (k aliKeys) change(ctx context.Context, q aliRequest) error {
	var root string
	if db.QueryRow("SELECT name FROM domains WHERE id=? AND json_extract(body,'$.DNSProvider')='aliyun'", q.Domain).Scan(&root) != nil || root != q.Name {
		return cfConflict
	}
	r := q.Record
	p := url.Values{}
	action := "AddDomainRecord"
	if r.ID != "" {
		p.Set("RecordId", r.ID)
		var current aliRecord
		if err := k.dns(ctx, "DescribeDomainRecordInfo", p, &current); err != nil {
			return err
		}
		old, err := current.record(root)
		if err != nil || old.ID != r.ID || old.Type != r.Type || old.Modified != r.Modified {
			return cfConflict
		}
		if old.Locked {
			return errors.New("该记录已锁定")
		}
		r.Line = old.Line
		action = "UpdateDomainRecord"
	} else {
		if q.Action != "dns.save" {
			return cfConflict
		}
		r.Line = "default"
		p.Set("DomainName", root)
	}
	switch q.Action {
	case "dns.save":
		if r.Proxied || r.TTL < 30 || r.Type == "MX" && (r.Priority == nil || *r.Priority < 1 || *r.Priority > 50) {
			return errors.New("请核对 TTL 和 MX 优先级（1–50）")
		}
		data, err := recordBody(r, root)
		if err != nil {
			return err
		}
		rr := data["name"].(string)
		if rr == root {
			rr = "@"
		} else {
			rr = strings.TrimSuffix(rr, "."+root)
		}
		p.Set("RR", rr)
		p.Set("Type", r.Type)
		p.Set("Value", data["content"].(string))
		p.Set("TTL", strconv.Itoa(r.TTL))
		if r.Line != "" {
			p.Set("Line", r.Line)
		}
		if r.Type == "MX" {
			p.Set("Priority", strconv.Itoa(*r.Priority))
		}
	case "dns.delete":
		action = "DeleteDomainRecord"
	case "dns.enable", "dns.disable":
		action = "SetDomainRecordStatus"
		if q.Action == "dns.enable" {
			p.Set("Status", "Enable")
		} else {
			p.Set("Status", "Disable")
		}
	default:
		return errors.New("未知解析操作")
	}
	var response struct{ RecordID string }
	if err := k.dns(ctx, action, p, &response); err != nil {
		return err
	}
	if response.RecordID == "" || r.ID != "" && response.RecordID != r.ID {
		return errors.New("未确认写入结果，请先刷新解析")
	}
	writeLock.Lock()
	defer writeLock.Unlock()
	dnsGeneration.Add(1)
	exec("UPDATE dns_cache SET checked=0,error='' WHERE domain=?", q.Domain)
	changed()
	wakeDNS()
	return nil
}

func configureAli(ctx context.Context, r R) error {
	var q struct {
		ID, Secret             string
		Keep, Edit, Disconnect bool
	}
	if !read(r, &q) {
		return errors.New("阿里云连接参数错误")
	}
	cfMutations.Lock()
	defer cfMutations.Unlock()
	old := aliConfig()
	encrypted := old.Secret
	revision := ""
	if !q.Disconnect {
		if q.Keep {
			if old.Secret == "" || q.ID != "" || q.Secret != "" {
				return errors.New("请刷新连接状态")
			}
		} else {
			k := aliKeys{strings.TrimSpace(q.ID), strings.TrimSpace(q.Secret)}
			if !aliCode.MatchString(k.ID) || len(k.ID) < 10 || len(k.Secret) < 12 || len(k.Secret) > 256 || strings.ContainsAny(k.Secret, " \t\n\r") {
				return errors.New("请填写有效的 RAM AccessKey")
			}
			var checkResult struct{ TotalCount *int }
			p := url.Values{"PageSize": {"1"}, "PageNumber": {"1"}}
			if err := k.dns(ctx, "DescribeDomains", p, &checkResult); err != nil {
				if err2 := k.esa(ctx, "ListUserRoutines", p, &checkResult); err2 != nil {
					page, err3 := k.registrations(ctx, 1)
					if err3 != nil || page.TotalItemNum == nil {
						return fmt.Errorf("验证未通过。%v；%v；请核对 domain:QueryCommonInfo", err, err2)
					}
					checkResult.TotalCount = page.TotalItemNum
				}
			}
			if checkResult.TotalCount == nil {
				return errors.New("未能验证阿里云账户")
			}
			encrypted = seal(key, encode(k), "aliyun")
		}
		if q.Edit {
			revision = b64.EncodeToString(random(16))
		}
	}
	writeLock.Lock()
	defer writeLock.Unlock()
	tx, err := db.Begin()
	check(err)
	defer tx.Rollback()
	if q.Disconnect {
		_, err = tx.Exec("DELETE FROM ali_config")
	} else {
		_, err = tx.Exec("INSERT OR REPLACE INTO ali_config VALUES(1,?,?)", encrypted, revision)
	}
	check(err)
	if !q.Keep || q.Disconnect {
		_, err = tx.Exec("DELETE FROM dns_cache WHERE domain IN (SELECT id FROM domains WHERE json_extract(body,'$.DNSProvider')='aliyun')")
		check(err)
	}
	check(tx.Commit())
	changed()
	wakeDNS()
	wakeInventory()
	return nil
}

func aliyunAPI(w W, r R, path string) {
	if demo {
		fail(w, "演示模式不连接阿里云")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 60*time.Second)
	defer cancel()
	if path == "aliyun" {
		if err := configureAli(ctx, r); err != nil {
			fail(w, err.Error())
			return
		}
		send(w, true)
		return
	}
	var q aliRequest
	if !read(r, &q) {
		fail(w, "请求无效")
		return
	}
	select {
	case cfSlots <- struct{}{}:
		defer func() { <-cfSlots }()
	default:
		fail(w, "云服务请求处理中，请稍后再试")
		return
	}
	write := false
	switch q.Action {
	case "zones", "expiry", "workers", "code", "links":
	case "dns.save", "dns.delete", "dns.enable", "dns.disable", "publish":
		write = true
		if !cfMutations.TryLock() {
			fail(w, "其他变更处理中，请稍后再试")
			return
		}
		defer cfMutations.Unlock()
	default:
		fail(w, "未知请求")
		return
	}
	a := aliConfig()
	if a.Secret == "" || write && (q.Revision == "" || q.Revision != a.Revision) {
		fail(w, "请检查阿里云连接与编辑权限")
		return
	}
	k := a.keys()
	var result any = true
	var err error
	switch q.Action {
	case "zones":
		result, err = k.zones(ctx)
	case "expiry":
		result, err = k.expiry(ctx, q.Name)
	case "workers":
		result, err = k.functions(ctx)
	case "code", "publish", "links":
		if !aliCode.MatchString(q.Worker) {
			fail(w, "函数名无效")
			return
		}
		if q.Action == "links" {
			result, err = k.links(ctx, q.Worker)
		} else {
			result, err = k.script(ctx, q)
		}
	default:
		err = k.change(ctx, q)
	}
	if err != nil {
		fail(w, err.Error())
		return
	}
	if a != aliConfig() {
		fail(w, "连接已变更，请刷新")
		return
	}
	send(w, result)
}
