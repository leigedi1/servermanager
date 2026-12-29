package main

import (
	"context"
	"crypto/pbkdf2"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"errors"
	"github.com/google/uuid"
	_ "modernc.org/sqlite"
	"os"
	"regexp"
	"strings"
	"sync"
	"time"
)

type Account struct {
	DisplayCurrency                          string `json:",omitempty"`
	Pricing                                  *Pricing
	ID, Name, Provider, Currency, Start, End string
	Total, Balance                           int64
	// Total == 0 means unknown. Balance stays in cents for old backups.
	// An optional signed remainder retains sub-cent credits in millionths.
	RemainderMicros int64  `json:",omitempty"`
	Notes           string `json:",omitempty"`
}
type BillingProvider interface {
	Balance(context.Context, Account) (int64, error)
}
type Server struct {
	PublicIPv4, PublicIPv6                                                              string
	Tariff                                                                              *Tariff `json:",omitempty"`
	ID, Name, Account, Host, User, Auth, Region, Spec, Tags, Notes, Fingerprint, Secret string
	Port                                                                                int
}
type Settings struct {
	FailureLimit                               int
	Channel, URL, Target, SMTP, User, Password string
}
type Backup struct {
	Accounts []Account
	Servers  []Server
	Domains  []Domain
}
type Envelope struct{ Salt, Data string }

var db *sql.DB
var writeLock sync.Mutex

func exec(q string, args ...any) { _, e := db.Exec(q, args...); check(e) }
func encode(v any) string        { b, e := json.Marshal(v); check(e); return string(b) }
func initDB(dir string) {
	check(os.MkdirAll(dir, 0700))
	var err error
	if v := os.Getenv("CLOUDDECK_KEY"); v != "" && !demo {
		key, err = b64.DecodeString(v)
		check(err)
	} else {
		path := dir + "/master.key"
		key, err = os.ReadFile(path)
		if os.IsNotExist(err) {
			if _, e := os.Stat(dir + "/deck.db"); e == nil {
				panic("master.key missing")
			}
			key = random(32)
			check(os.WriteFile(path, key, 0600))
		} else {
			check(err)
		}
	}
	if len(key) != 32 {
		panic("expected 32 byte master key")
	}
	db, err = sql.Open("sqlite", dir+"/deck.db?_pragma=foreign_keys(1)&_pragma=busy_timeout(3000)")
	check(err)
	db.SetMaxOpenConns(1)
	exec(`CREATE TABLE IF NOT EXISTS admin(id INTEGER PRIMARY KEY CHECK(id=1),name TEXT,hash TEXT,otp TEXT);
 CREATE TABLE IF NOT EXISTS avatar(id INTEGER PRIMARY KEY CHECK(id=1),version TEXT NOT NULL,photo BLOB NOT NULL);
 CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,expires INTEGER);
 CREATE TABLE IF NOT EXISTS logs(ts INTEGER,ip TEXT,ok INTEGER);
 CREATE TABLE IF NOT EXISTS accounts(id TEXT PRIMARY KEY,body TEXT);
 CREATE TABLE IF NOT EXISTS ledger(account TEXT REFERENCES accounts(id) ON DELETE CASCADE,ts INTEGER,balance INTEGER);
 CREATE TABLE IF NOT EXISTS servers(id TEXT PRIMARY KEY,account TEXT REFERENCES accounts(id),body TEXT,secret TEXT);
 CREATE TABLE IF NOT EXISTS scripts(id TEXT PRIMARY KEY,body TEXT);
 CREATE TABLE IF NOT EXISTS egress(id TEXT PRIMARY KEY REFERENCES servers(id) ON DELETE CASCADE,month TEXT,boot INTEGER,counter INTEGER,used INTEGER);
 CREATE TABLE IF NOT EXISTS domains(id TEXT PRIMARY KEY,name TEXT UNIQUE NOT NULL,body TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS notices(id TEXT PRIMARY KEY,body TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS notice_delivery(id TEXT PRIMARY KEY REFERENCES notices(id) ON DELETE CASCADE,destination BLOB NOT NULL,next_at INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS cf_config(id INTEGER PRIMARY KEY CHECK(id=1),secret TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS ali_config(id INTEGER PRIMARY KEY CHECK(id=1),secret TEXT NOT NULL,revision TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS cf_write(id INTEGER PRIMARY KEY REFERENCES cf_config(id) ON DELETE CASCADE,revision TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS dns_cache(domain TEXT PRIMARY KEY REFERENCES domains(id) ON DELETE CASCADE,name TEXT NOT NULL,source TEXT DEFAULT '',checked INTEGER DEFAULT 0,synced INTEGER DEFAULT 0,count INTEGER DEFAULT 0,error TEXT DEFAULT '',records TEXT DEFAULT '');
 CREATE TABLE IF NOT EXISTS exchange_rates(id INTEGER PRIMARY KEY CHECK(id=1), body TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS settings(id INTEGER PRIMARY KEY,body TEXT);`)
	exec("INSERT OR IGNORE INTO settings VALUES(1,?)", seal(key, encode(Settings{}), "settings"))
	settings()
	changed()
}
func settings() (v Settings) {
	var s string
	check(db.QueryRow("SELECT body FROM settings").Scan(&s))
	check(json.Unmarshal([]byte(openSecret(s, "settings")), &v))
	if v.FailureLimit == 0 {
		v.FailureLimit = 3
	}
	return
}
func list[T any](table string) []T {
	rows, e := db.Query("SELECT body FROM " + table + " ORDER BY rowid")
	check(e)
	defer rows.Close()
	vs := []T{}
	for rows.Next() {
		var s string
		var v T
		check(rows.Scan(&s))
		check(json.Unmarshal([]byte(s), &v))
		vs = append(vs, v)
	}
	check(rows.Err())
	return vs
}
func server(id string) (v Server) {
	var s, t string
	check(db.QueryRow("SELECT body,secret FROM servers WHERE id=?", id).Scan(&s, &t))
	check(json.Unmarshal([]byte(s), &v))
	v.Secret = openSecret(t, id)
	return
}
func state(w W) {
	writeLock.Lock()
	defer writeLock.Unlock()
	name, _, otp := admin()
	v := settings()
	v.Password = ""
	v.URL = ""
	type Log struct {
		Ts int
		IP string
		OK bool
	}
	logs := []Log{}
	rows, e := db.Query("SELECT * FROM logs ORDER BY rowid DESC LIMIT 20")
	check(e)
	defer rows.Close()
	for rows.Next() {
		var l Log
		check(rows.Scan(&l.Ts, &l.IP, &l.OK))
		logs = append(logs, l)
	}
	rows.Close()
	accounts, servers, domains := list[Account]("accounts"), list[Server]("servers"), list[Domain]("domains")
	notices := reconcile(accounts, domains, servers, v.FailureLimit)
	ali := aliConfig()
	send(w, map[string]any{"Name": name, "Avatar": avatarVersion(), "OTP": otp != "", "Settings": v, "Exchange": quotes.Load(), "Logs": logs, "Accounts": accounts, "Servers": servers, "DNSTargets": dnsTargets(servers), "Domains": domains, "Inventory": inventoryStatus.Load(), "DNS": dnsSummary(), "Cloudflare": cfSecret() != "", "CFWrite": cfRevision(), "Aliyun": ali.Secret != "", "AliWrite": ali.Revision, "Notices": notices, "Revision": revision.Load(), "Scripts": list[Script]("scripts")})
}
func id(s string) string {
	if s == "" {
		return uuid.NewString()
	}
	return s
}
func storeAccount(tx *sql.Tx, a Account) error {
	_, e := time.Parse(time.DateOnly, a.Start)
	_, f := time.Parse(time.DateOnly, a.End)
	if (a.Start != "" && e != nil) || f != nil || a.Start > a.End || a.Total < 0 || a.Balance < 0 ||
		a.RemainderMicros < -5000 || a.RemainderMicros >= 5000 || (a.Balance == 0 && a.RemainderMicros < 0) ||
		(a.Total > 0 && (a.Balance > a.Total || (a.Balance == a.Total && a.RemainderMicros > 0))) ||
		len(a.Notes) > 6000 || a.Provider == "" || !currencyOK(a.Currency) || (a.DisplayCurrency != "" && !currencyOK(a.DisplayCurrency)) {
		return errors.New("请核对账户、日期与余额")
	}
	if strings.TrimSpace(a.Name) == "" {
		return errors.New("账户名称不可为空")
	}
	if p := a.Pricing; p != nil {
		if _, err := time.Parse(time.RFC3339, p.Since); err != nil || len(p.Rates) == 0 {
			return errors.New("请设置计费起点和费率")
		}
		for _, r := range p.Rates {
			if r.Unit != "" && r.Unit != "GB" && r.Unit != "GiB" {
				return errors.New("请核对出站流量单位")
			}
			if min(r.Monthly, r.Price, r.GB, r.DailyGB) < 0 {
				return errors.New("费率和用量不能为负")
			}
		}
	}
	a.ID = id(a.ID)
	var sameBalance bool
	if err := tx.QueryRow("SELECT EXISTS(SELECT 1 FROM accounts WHERE id=? AND json_extract(body,'$.Balance')=? AND coalesce(json_extract(body,'$.RemainderMicros'),0)=? AND json_extract(body,'$.Currency')=?)", a.ID, a.Balance, a.RemainderMicros, a.Currency).Scan(&sameBalance); err != nil {
		return err
	}
	_, e = tx.Exec("INSERT INTO accounts VALUES(?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body", a.ID, encode(a))
	if e != nil {
		return e
	}
	if sameBalance {
		return nil
	}
	_, e = tx.Exec("INSERT INTO ledger VALUES(?,unixepoch(),?)", a.ID, a.Balance)
	return e
}

var hostRE = regexp.MustCompile("^[a-zA-Z0-9:._-]+$")
var userRE = regexp.MustCompile("^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$")

func storeServer(tx *sql.Tx, s Server) error {
	if err := validatePublicIPs(&s); err != nil {
		return err
	}
	if s.Tariff != nil && !s.Tariff.valid() {
		return errors.New("请核对服务器资费、币种和计费单位")
	}
	if s.Name == "" || !hostRE.MatchString(s.Host) || strings.HasPrefix(s.Host, "-") || !userRE.MatchString(s.User) || s.Port < 1 || s.Port > 65535 || (s.Auth != "password" && s.Auth != "key") {
		return errors.New("请核对主机、端口、用户和认证方式")
	}
	if demo && s.Secret != "" {
		return errors.New("演示库不接收真实凭据")
	}
	if !demo && !strings.HasPrefix(s.Fingerprint, "SHA256:") {
		return errors.New("请核对主机指纹")
	}
	s.ID = id(s.ID)
	sec := ""
	if s.Secret != "" {
		sec = seal(key, s.Secret, s.ID)
	} else if !demo {
		var body string
		var prev Server
		if tx.QueryRow("SELECT body,secret FROM servers WHERE id=?", s.ID).Scan(&body, &sec) != nil || json.Unmarshal([]byte(body), &prev) != nil || s.Host != prev.Host || s.Port != prev.Port || s.Fingerprint != prev.Fingerprint || s.Auth != prev.Auth || s.User != prev.User {
			return errors.New("新建或更改连接时请填写凭据")
		}
	}
	s.Secret = ""
	_, e := tx.Exec("INSERT INTO servers VALUES(?,nullif(?,''),?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body,account=excluded.account,secret=excluded.secret", s.ID, s.Account, encode(s), sec)
	return e
}
func derive(password string, salt []byte) []byte {
	k, e := pbkdf2.Key(sha256.New, password, salt, 600000, 32)
	check(e)
	return k
}
func mutate(w W, r R, path string) {
	if path == "import" {
		cfMutations.Lock()
		defer cfMutations.Unlock()
	}
	writeLock.Lock()
	defer writeLock.Unlock()
	var a struct {
		Kind, ID, Password string
		Account            Account
		Server             Server
		Script             Script
		Settings           Settings
		Backup             Envelope
	}
	if !read(r, &a) {
		fail(w, "配置格式错误")
		return
	}
	if path == "delete" {
		if a.Kind != "accounts" && a.Kind != "servers" && a.Kind != "scripts" {
			fail(w, "类型错误")
			return
		}
		if _, e := db.Exec("DELETE FROM "+a.Kind+" WHERE id=?", a.ID); e != nil {
			fail(w, "请先移除或转移关联的服务器")
			return
		}
		changed()
		send(w, true)
		return
	}
	var b Backup
	if path != "save" {
		if len(a.Password) < 10 {
			fail(w, "备份密码至少 10 字节")
			return
		}
		if path == "export" {
			b.Accounts = list[Account]("accounts")
			b.Domains = list[Domain]("domains")
			b.Servers = list[Server]("servers")
			for i, s := range b.Servers {
				b.Servers[i] = server(s.ID)
			}
			salt := random(16)
			send(w, Envelope{b64.EncodeToString(salt), seal(derive(a.Password, salt), encode(b), "backup-v1")})
			return
		}
		salt, e := b64.DecodeString(a.Backup.Salt)
		if e != nil || len(salt) != 16 {
			fail(w, "备份格式错误")
			return
		}
		val, ok := unpack(derive(a.Password, salt), a.Backup.Data, "backup-v1")
		if !ok || json.Unmarshal([]byte(val), &b) != nil {
			fail(w, "密码错误或备份损坏")
			return
		}
	} else {
		switch a.Kind {
		case "tariffs":
			t := a.Server.Tariff
			if t == nil || !t.valid() {
				fail(w, "请核对服务器资费、币种和计费单位")
				return
			}
			res, err := db.Exec("UPDATE servers SET body=json_set(body,'$.Tariff',json(?)) WHERE id=?", encode(t), a.ID)
			check(err)
			updated, err := res.RowsAffected()
			check(err)
			if updated != 1 {
				fail(w, "服务器已不存在，请刷新")
				return
			}
			changed()
			send(w, true)
			return
		case "accounts":
			b.Accounts = []Account{a.Account}
		case "servers":
			// Ordinary server edits (including older browser tabs) must not
			// overwrite separately managed prices. Imports restore them below.
			if a.Server.ID != "" {
				var prev struct{ Tariff *Tariff }
				var body string
				err := db.QueryRow("SELECT body FROM servers WHERE id=?", a.Server.ID).Scan(&body)
				if err == nil {
					check(json.Unmarshal([]byte(body), &prev))
					a.Server.Tariff = prev.Tariff
				} else if err != sql.ErrNoRows {
					check(err)
				}
			}
			b.Servers = []Server{a.Server}
		case "scripts":
			s := a.Script
			s.ID = id(s.ID)
			s.Name = strings.TrimSpace(s.Name)
			s.Command = normalCommand(s.Command)
			if s.Name == "" || s.Command == "" || len(s.Command) > 65536 || batStart.MatchString(s.Command) {
				fail(w, "请输入名称和 64 KiB 以内的 Linux 命令，BAT 请先转换")
				return
			}
			if err := checkTargets(s.Targets); err != nil {
				fail(w, err.Error())
				return
			}
			if len(s.Shared) > 0 {
				valid := map[string]bool{}
				for _, i := range s.Targets {
					valid[i] = true
				}
				for _, i := range s.Shared {
					if !valid[i] {
						fail(w, "共享节点必须在目标列表中且不得重复")
						return
					}
					delete(valid, i)
				}
				if s.Command != quotaCommand || s.SharedGiB < 1 || s.SharedGiB > 1000000 || len(s.Shared) < 2 {
					fail(w, "共享流量需要至少两个节点和有效的 GiB 上限")
					return
				}
			}
			exec("INSERT OR REPLACE INTO scripts VALUES(?,?)", s.ID, encode(s))
		case "settings":
			v := a.Settings
			prev := settings()
			if v.FailureLimit == 0 {
				v.FailureLimit = prev.FailureLimit
			}
			if v.FailureLimit < 1 || v.FailureLimit > 10 {
				fail(w, "连续失败次数应为 1 至 10 次")
				return
			}
			if v.Channel == "PushPlus" {
				v.URL = strings.TrimSpace(v.URL)
			}
			if v.Channel == prev.Channel {
				if v.URL == "" {
					v.URL = prev.URL
				}
				if v.Password == "" && v.SMTP == prev.SMTP && v.User == prev.User {
					v.Password = prev.Password
				}
			}
			if v.Channel != "" && (demo || !validConfig(v)) {
				fail(w, "请检查通知配置，演示模式不支持外部推送")
				return
			}
			exec("UPDATE settings SET body=?", seal(key, encode(v), "settings"))
		default:
			fail(w, "类型错误")
			return
		}
	}
	tx, e := db.Begin()
	check(e)
	defer tx.Rollback()
	for _, v := range b.Accounts {
		if err := storeAccount(tx, v); err != nil {
			fail(w, err.Error())
			return
		}
	}
	for _, v := range b.Servers {
		if err := storeServer(tx, v); err != nil {
			fail(w, err.Error())
			return
		}
	}
	for _, d := range b.Domains {
		if err := saveDomain(tx, &d); err != nil {
			fail(w, err.Error())
			return
		}
	}
	check(tx.Commit())
	if len(b.Domains) > 0 {
		wakeDNS()
	}
	changed()
	send(w, true)
}
func seed() {
	if _, h, _ := admin(); h != "" {
		return
	}
	tx, e := db.Begin()
	check(e)
	defer tx.Rollback()
	_, e = tx.Exec("INSERT INTO admin VALUES(1,'demo',?,'')", hash("CloudDeck!2026"))
	check(e)
	day := func(n int) string { return time.Now().AddDate(0, 0, n).Format(time.DateOnly) }
	for _, a := range []Account{
		{ID: "gcp", Name: "GCP 免费试用", Provider: "Google Cloud", Currency: "USD", Start: day(-76), End: day(14), Total: 30000, Balance: 18640},
		{ID: "azure", Name: "Azure 学生认证", Provider: "Microsoft Azure", Currency: "USD", Start: day(-137), End: day(228), Total: 10000, Balance: 7235},
		{ID: "aws", Name: "AWS 试用抵扣金", Provider: "AWS", Currency: "USD", Start: day(-84), End: day(6), Total: 10000, Balance: 1280},
	} {
		check(storeAccount(tx, a))
	}
	for i, v := range [][]string{{"gcp", "tokyo-edge-01", "东京", "2 vCPU · 4 GB", "生产,边缘"}, {"gcp", "sg-api-02", "新加坡", "4 vCPU · 8 GB", "生产,API"}, {"azure", "seoul-dev", "首尔", "2 vCPU · 4 GB", "开发"}, {"azure", "us-west-db", "加州", "4 vCPU · 16 GB", "数据库"}, {"aws", "frankfurt-web", "法兰克福", "2 vCPU · 2 GB", "Web"}, {"aws", "hk-backup", "香港", "1 vCPU · 1 GB", "备份"}} {
		check(storeServer(tx, Server{ID: string(rune('1' + i)), Name: v[1], Account: v[0], Host: "203.0.113." + []string{"18", "42", "76", "85", "106", "128"}[i], Port: 22, User: "ubuntu", Auth: "key", Region: v[2], Spec: v[3], Tags: v[4], Notes: "演示实例 · 仅展示模拟监控数据"}))
	}
	amount := int64(1200)
	check(saveDomain(tx, &Domain{Name: "example.com", Registrar: "示例注册商", Currency: "USD", Renewal: &amount, End: day(12), RenewURL: "https://example.com", Notes: "演示域名 · 解析记录为模拟数据"}))
	_, e = tx.Exec("INSERT INTO scripts VALUES('sys',?)", encode(Script{ID: "sys", Name: "系统概况", Command: "uptime && df -h"}))
	check(e)
	check(tx.Commit())
}
