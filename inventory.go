package main

import (
	"context"
	"fmt"
	"log"
	"net"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

type inventoryReport struct {
	Running                          bool
	Checked                          int64
	Found, Dated, Updated, UnknownNS int
	Warnings                         []string
}

var inventoryStatus atomic.Pointer[inventoryReport]
var inventoryWake = make(chan struct{}, 1)

func wakeInventory() {
	select {
	case inventoryWake <- struct{}{}:
	default:
	}
}

func inventoryWorker() {
	t := time.NewTicker(6 * time.Hour)
	defer t.Stop()
	for {
		refreshInventory()
		select {
		case <-t.C:
		case <-inventoryWake:
		}
	}
}

type asset struct {
	manualOnly      bool
	registrar, end  string
	cf, ali         []string
	active          bool
	provider, label string
}
type inventory map[string]*asset

func (m inventory) item(raw string) *asset {
	n, err := normalizeName(raw)
	if err != nil {
		return &asset{}
	}
	if m[n] == nil {
		m[n] = &asset{}
	}
	return m[n]
}

func (r *inventoryReport) warn(s string) {
	for _, v := range r.Warnings {
		if s == v {
			return
		}
	}
	r.Warnings = append(r.Warnings, s)
}

type registrationPage struct {
	TotalItemNum *int
	TotalPageNum int
	NextPage     bool
	Data         struct {
		Domain []struct {
			DomainName, ExpirationDate string
			ExpirationDateLong         int64
		}
	}
}

func (k aliKeys) registrations(ctx context.Context, page int) (registrationPage, error) {
	var v registrationPage
	err := k.rpc(ctx, "domain.aliyuncs.com", "2018-01-29", "QueryDomainList", url.Values{"PageNum": {strconv.Itoa(page)}, "PageSize": {"50"}}, &v)
	return v, err
}

func (m inventory) fromAli(ctx context.Context, k aliKeys, r *inventoryReport) {
	zones, e := k.zones(ctx)
	if e != nil {
		r.warn("阿里云 DNS 列表未读取，请检查 DescribeDomains 权限或网络。")
	}
	for _, z := range zones {
		m.item(z.DomainName).ali = z.DnsServers.DnsServer
	}
	count := 0
	for page := 1; ctx.Err() == nil; page++ {
		v, err := k.registrations(ctx, page)
		if err != nil {
			r.warn("阿里云注册列表读取失败，请检查 domain:QueryCommonInfo 权限或网络。")
			return
		}
		for _, z := range v.Data.Domain {
			a := m.item(z.DomainName)
			a.registrar = "阿里云"
			if z.ExpirationDateLong > 0 {
				a.end = time.UnixMilli(z.ExpirationDateLong).In(time.FixedZone("CST", 8*3600)).Format(time.DateOnly)
			} else if len(z.ExpirationDate) >= 10 {
				if _, err := time.Parse(time.DateOnly, z.ExpirationDate[:10]); err == nil {
					a.end = z.ExpirationDate[:10]
				}
			}
			if a.end == "" {
				a.end, _ = k.expiry(ctx, z.DomainName)
			}
			count++
		}
		if v.TotalItemNum != nil && count >= *v.TotalItemNum {
			return
		}
		if len(v.Data.Domain) == 0 || (!v.NextPage && page >= v.TotalPageNum) {
			if v.TotalItemNum == nil || count != *v.TotalItemNum {
				r.warn("阿里云注册列表可能不完整。")
			}
			return
		}
	}
}

type cfRegistration struct {
	Name string `json:"domain_name"`
	End  string `json:"expires_at"`
}

func (m inventory) fromCF(ctx context.Context, token string, r *inventoryReport) {
	accounts := map[string]bool{}
	for page := 1; ctx.Err() == nil; page++ {
		v, e := cfList[cfZone](ctx, token, fmt.Sprintf("?per_page=50&page=%d", page))
		if e != nil {
			r.warn("Cloudflare 区域列表未读完，请检查 Zone Read 权限或网络。")
			break
		}
		for _, z := range v.Result {
			a := m.item(z.Name)
			if !a.active {
				a.cf = z.NS
				a.active = z.Status == "active"
			}
			if zoneID.MatchString(z.Account.ID) {
				accounts[z.Account.ID] = true
			}
		}
		if page >= v.Info.Pages || len(v.Result) == 0 {
			break
		}
	}
	if len(accounts) == 0 {
		r.warn("没有可用的 Cloudflare 账户，请核对区域授权范围。")
	}
	for id := range accounts {
		seen := map[string]bool{}
		cursor := ""
		for ctx.Err() == nil {
			path := "/accounts/" + id + "/registrar/registrations?per_page=20"
			if cursor != "" {
				path += "&cursor=" + url.QueryEscape(cursor)
			}
			v, e := cfCall[[]cfRegistration](cfClient{ctx: ctx, token: token}, "GET", path, "Registrar Domains Read", nil)
			if e != nil {
				r.warn("Cloudflare 注册列表未读取。" + e.Error())
				break
			}
			for _, z := range v.Result {
				a := m.item(z.Name)
				if date, err := time.Parse(time.RFC3339, z.End); err == nil {
					a.registrar = "Cloudflare"
					a.end = date.UTC().Format(time.DateOnly)
				} else if a.registrar == "" {
					a.registrar = "Cloudflare"
				}
			}
			cursor = v.Info.Cursor
			if cursor == "" {
				break
			}
			if seen[cursor] {
				r.warn("Cloudflare 注册列表分页异常。")
				break
			}
			seen[cursor] = true
		}
	}
}

func nsMatch(host string, assigned []string, suffixes ...string) bool {
	for _, n := range assigned {
		if strings.EqualFold(host, strings.TrimSuffix(n, ".")) {
			return true
		}
	}
	for _, s := range suffixes {
		if strings.HasSuffix(host, "."+s) {
			return true
		}
	}
	return false
}

func (a *asset) detect(ns []*net.NS) {
	for _, n := range ns {
		h := strings.ToLower(strings.TrimSuffix(n.Host, "."))
		provider, label := "public", h
		switch {
		case nsMatch(h, a.cf, "ns.cloudflare.com", "ns.cloudflare.net", "ns.cloudflare.org"):
			provider, label = "", "Cloudflare"
		case nsMatch(h, a.ali, "hichina.com", "alidns.com", "aliyun.com", "alicloud.com", "alibabadns.com"):
			provider, label = "aliyun", "阿里云 DNS"
		}
		if a.label != "" && provider != a.provider {
			a.provider, a.label = "public", "混合 NS"
			return
		}
		if a.label == "" || label < a.label {
			a.provider, a.label = provider, label
		}
	}
}

func (m inventory) resolve(ctx context.Context) {
	jobs := make(chan string)
	var wg sync.WaitGroup
	for range min(6, len(m)) {
		wg.Go(func() {
			for name := range jobs {
				c, cancel := context.WithTimeout(ctx, 4*time.Second)
				ns, err := net.DefaultResolver.LookupNS(c, name+".")
				cancel()
				if err == nil {
					m[name].detect(ns)
				}
			}
		})
	}
	for name := range m {
		jobs <- name
	}
	close(jobs)
	wg.Wait()
}

func (m inventory) merge(r *inventoryReport) {
	existing := map[string]Domain{}
	for _, d := range list[Domain]("domains") {
		existing[d.Name] = d
	}
	tx, e := db.Begin()
	check(e)
	defer tx.Rollback()
	for name, a := range m {
		old, exists := existing[name]
		if !exists && a.manualOnly {
			continue
		}
		d := old
		if !exists {
			d = Domain{Name: name, Currency: "USD", DNSMode: "auto", DNSProvider: "public"}
			if a.registrar == "阿里云" {
				d.Currency = "CNY"
			}
			if a.active {
				d.DNSProvider = ""
			}
		}
		if d.DNSMode == "" {
			d.DNSMode = "auto"
			if d.DNSProvider != "" {
				d.DNSMode = "manual"
			}
		}
		if a.label != "" {
			d.Detected = a.label
			if d.DNSMode == "auto" {
				d.DNSProvider = a.provider
			}
		} else {
			r.UnknownNS++
		}
		if a.registrar != "" {
			d.Registrar = a.registrar
		}
		if a.end != "" {
			d.End = a.end
			d.EndSource = a.registrar
			r.Dated++
		}
		if d == old {
			continue
		}
		check(saveDomain(tx, &d))
		r.Updated++
	}
	check(tx.Commit())
	if r.Updated > 0 {
		wakeDNS()
	}
}

func refreshInventory() {
	r := &inventoryReport{}
	defer func() {
		if recover() != nil {
			r.Updated = 0
			r.warn("同步中断，请稍后重试。")
		}
		r.Checked = time.Now().UnixMilli()
		inventoryStatus.Store(r)
		changed()
		log.Printf("inventory found=%d dated=%d updated=%d unresolved=%d warnings=%v", r.Found, r.Dated, r.Updated, r.UnknownNS, r.Warnings)
	}()
	ali, cf := aliConfig(), cfSecret()
	if ali.Secret == "" && cf == "" {
		return
	}
	inventoryStatus.Store(&inventoryReport{Running: true})
	changed()
	m := inventory{}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Minute)
	defer cancel()
	if ali.Secret != "" {
		m.fromAli(ctx, ali.keys(), r)
	}
	if cf != "" {
		m.fromCF(ctx, openSecret(cf, "cloudflare"), r)
	}
	r.Found = len(m)
	for _, d := range list[Domain]("domains") {
		if d.DNSMode == "auto" || d.DNSMode == "" && d.DNSProvider == "" {
			if m[d.Name] == nil {
				m.item(d.Name).manualOnly = true
			}
		}
	}
	m.resolve(ctx)
	if ctx.Err() != nil {
		r.warn("同步超时，部分信息将在下次刷新。")
	}
	cfMutations.Lock()
	defer cfMutations.Unlock()
	writeLock.Lock()
	defer writeLock.Unlock()
	if ali != aliConfig() || cf != cfSecret() {
		wakeInventory()
		return
	}
	m.merge(r)
}
