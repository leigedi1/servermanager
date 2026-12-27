package main

import (
	"database/sql"
	"errors"
	"net/netip"
	"net/url"
	"regexp"
	"strings"
	"time"

	"github.com/google/uuid"
	"golang.org/x/net/idna"
)

type Domain struct {
	DNSMode, Detected, EndSource                                 string
	DNSProvider                                                  string
	ID, Version, Name, Registrar, End, Currency, RenewURL, Notes string
	Renewal                                                      *int64 // Hundredths of the selected currency. nil means unknown.
	AutoRenew                                                    bool
}

var dnsLabel = regexp.MustCompile("^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$")

func normalizeName(s string) (string, error) {
	s = strings.TrimSuffix(strings.TrimSpace(s), ".")
	n, err := idna.Lookup.ToASCII(s)
	if err != nil || len(n) > 253 || !strings.Contains(n, ".") {
		return "", errors.New("请填写完整域名，例如 example.com")
	}
	if _, err := netip.ParseAddr(n); err == nil {
		return "", errors.New("请填写域名，不要填写 IP")
	}
	for _, label := range strings.Split(n, ".") {
		if !dnsLabel.MatchString(label) || strings.Contains(label, "_") {
			return "", errors.New("域名格式不正确")
		}
	}
	return n, nil
}

func saveDomain(tx *sql.Tx, d *Domain) error {
	switch d.DNSProvider {
	case "", "aliyun", "public":
	default:
		return errors.New("请选择解析服务商")
	}
	n, err := normalizeName(d.Name)
	if err != nil {
		return err
	}
	d.Name = n
	if _, err = time.Parse(time.DateOnly, d.End); d.End != "" && err != nil {
		return errors.New("请填写有效的域名到期日期")
	}
	switch d.Currency {
	case "CNY", "USD", "EUR", "JPY":
	default:
		return errors.New("请选择续费币种")
	}
	if d.Renewal != nil && (*d.Renewal < 0 || *d.Renewal > 1e12) {
		return errors.New("请核对续费金额")
	}
	d.RenewURL = strings.TrimSpace(d.RenewURL)
	if len(d.RenewURL) > 2048 || len(d.Notes) > 6000 || len(d.Registrar) > 300 {
		return errors.New("请缩短域名资料或备注")
	}
	if d.RenewURL != "" {
		u, err := url.Parse(d.RenewURL)
		if err != nil || u.Hostname() == "" || u.User != nil || u.Scheme != "https" && u.Scheme != "http" || strings.ContainsAny(d.RenewURL, " \\") {
			return errors.New("续费网址必须是有效的 HTTP 或 HTTPS 链接")
		}
	}

	if d.ID == "" {
		d.ID = uuid.NewString()
	}
	if _, err = uuid.Parse(d.ID); err != nil {
		return errors.New("无效的域名标识")
	}
	if _, err = tx.Exec("DELETE FROM dns_cache WHERE domain=? AND (name<>? OR (SELECT coalesce(json_extract(body,'$.DNSProvider'),'') FROM domains WHERE id=?)<>?)", d.ID, d.Name, d.ID, d.DNSProvider); err != nil {
		return err
	}
	d.Version = uuid.NewString()
	_, err = tx.Exec("INSERT INTO domains(id,name,body) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,body=excluded.body", d.ID, d.Name, encode(d))
	if err != nil {
		return errors.New("域名已存在或无法保存，请检查后重试")
	}
	return nil
}

func editDomain(w W, r R) {
	var req struct {
		Action string
		Domain Domain
	}
	if !read(r, &req) || (req.Action != "save" && req.Action != "delete") {
		fail(w, "域名操作无效")
		return
	}
	d := req.Domain
	cfMutations.Lock()
	defer cfMutations.Unlock()
	writeLock.Lock()
	defer writeLock.Unlock()
	tx, err := db.Begin()
	check(err)
	defer tx.Rollback()
	if d.ID != "" || req.Action == "delete" {
		var version string
		if tx.QueryRow("SELECT json_extract(body,'$.Version') FROM domains WHERE id=?", d.ID).Scan(&version) != nil || d.Version != version {
			fail(w, "域名资料已变更，请关闭后重新打开")
			return
		}
	}
	if req.Action == "delete" {
		_, err = tx.Exec("DELETE FROM domains WHERE id=?", d.ID)
		check(err)
	} else if err = saveDomain(tx, &d); err != nil {
		fail(w, err.Error())
		return
	}
	check(tx.Commit())
	changed()
	wakeDNS()
	if req.Action == "save" && d.DNSMode == "auto" {
		wakeInventory()
	}
	send(w, d)
}
