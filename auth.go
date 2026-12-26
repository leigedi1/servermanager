package main

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"github.com/pquerna/otp/totp"
	"golang.org/x/crypto/bcrypt"
	"net"
	"net/http"
	"sync"
)

var key []byte
var authLock sync.Mutex

func random(n int) []byte { b := make([]byte, n); _, e := rand.Read(b); check(e); return b }

var b64 = base64.RawURLEncoding

func box(k []byte) cipher.AEAD {
	a, e := aes.NewCipher(k)
	check(e)
	g, e := cipher.NewGCM(a)
	check(e)
	return g
}
func seal(k []byte, s, tag string) string {
	g := box(k)
	n := random(g.NonceSize())
	return b64.EncodeToString(g.Seal(n, n, []byte(s), []byte(tag)))
}
func unpack(k []byte, s, tag string) (string, bool) {
	g := box(k)
	b, e := b64.DecodeString(s)
	n := g.NonceSize()
	if e != nil || len(b) < n {
		return "", false
	}
	v, e := g.Open(nil, b[:n], b[n:], []byte(tag))
	return string(v), e == nil
}
func openSecret(s, tag string) string {
	if s == "" {
		return ""
	}
	v, ok := unpack(key, s, tag)
	if !ok {
		panic("密钥校验失败")
	}
	return v
}
func cookieName() string {
	if demo {
		return "deck_demo"
	}
	return "deck"
}
func token(r R) string {
	c, e := r.Cookie(cookieName())
	if e != nil {
		return ""
	}
	v, ok := unpack(key, c.Value, "session")
	if !ok {
		return ""
	}
	h := sha256.Sum256([]byte(v))
	return b64.EncodeToString(h[:])
}
func valid(t string) bool {
	var i int
	return t != "" && db.QueryRow("SELECT 1 FROM sessions WHERE token=? AND expires>unixepoch()", t).Scan(&i) == nil
}
func hash(p string) string {
	b, e := bcrypt.GenerateFromPassword([]byte(p), 11)
	check(e)
	return string(b)
}
func good(p string) bool { return len(p) >= 10 && len(p) <= 72 }
func admin() (name, h, otp string) {
	e := db.QueryRow("SELECT name,hash,otp FROM admin").Scan(&name, &h, &otp)
	if e != sql.ErrNoRows {
		check(e)
	}
	return
}
func login(w W, r R) {
	authLock.Lock()
	defer authLock.Unlock()
	name, h, otp := admin()
	if r.Method == "GET" {
		send(w, map[string]bool{"Setup": h == "", "Demo": demo, "Logged": valid(token(r)), "OTP": otp != ""})
		return
	}
	var a struct {
		Name, Password, Code string
		Remember, Setup      bool
	}
	if r.Method != "POST" || !read(r, &a) {
		fail(w, "请求无效")
		return
	}
	ip, _, _ := net.SplitHostPort(r.RemoteAddr)
	var n int
	check(db.QueryRow("SELECT count(*) FROM logs WHERE ip=? AND ok=0 AND ts>unixepoch()-900 AND rowid>coalesce((SELECT max(rowid) FROM logs WHERE ip=? AND ok=1),0)", ip, ip).Scan(&n))
	if n >= 5 {
		http.Error(w, "尝试过多，请稍后再试（15 分钟窗口）", 429)
		return
	}
	if h == "" {
		if !a.Setup || !good(a.Password) || a.Name == "" {
			fail(w, "请输入账号和 10–72 字节的密码")
			return
		}
		name = a.Name
		h = hash(a.Password)
		exec("INSERT INTO admin VALUES(1,?,?,'')", name, h)
	}
	ok := bcrypt.CompareHashAndPassword([]byte(h), []byte(a.Password)) == nil && name == a.Name && (otp == "" || totp.Validate(a.Code, openSecret(otp, "otp")))
	exec("INSERT INTO logs VALUES(unixepoch(),?,?)", ip, ok)
	exec("DELETE FROM logs WHERE rowid <= (SELECT max(rowid)-500 FROM logs)")
	if !ok {
		fail(w, "账号、密码或动态码不正确")
		return
	}
	raw := b64.EncodeToString(random(32))
	sum := sha256.Sum256([]byte(raw))
	ttl, age := 43200, 0
	if a.Remember {
		ttl = 30 * 86400
		age = ttl
	}
	exec("DELETE FROM sessions WHERE expires<=unixepoch()")
	exec("INSERT INTO sessions VALUES(?,unixepoch()+?)", b64.EncodeToString(sum[:]), ttl)
	http.SetCookie(w, &http.Cookie{Name: cookieName(), Value: seal(key, raw, "session"), Path: "/", HttpOnly: true, SameSite: http.SameSiteLaxMode, Secure: r.TLS != nil, MaxAge: age})
	send(w, true)
}
func security(w W, r R) {
	authLock.Lock()
	defer authLock.Unlock()
	var a struct{ Action, Password, New, Secret, Code string }
	if !read(r, &a) || !valid(token(r)) {
		fail(w, "无效请求")
		return
	}
	name, h, otp := admin()
	switch a.Action {
	case "logout":
		exec("DELETE FROM sessions WHERE token=?", token(r))
		http.SetCookie(w, &http.Cookie{Name: cookieName(), Path: "/", HttpOnly: true, MaxAge: -1})
	case "kick":
		exec("DELETE FROM sessions WHERE token<>?", token(r))
	case "generate":
		k, e := totp.Generate(totp.GenerateOpts{Issuer: "CloudDeck", AccountName: name})
		check(e)
		send(w, map[string]string{"Secret": k.Secret(), "URL": k.URL()})
		return
	default:
		if demo || bcrypt.CompareHashAndPassword([]byte(h), []byte(a.Password)) != nil {
			fail(w, "请核对当前密码，演示模式不可修改")
			return
		}
		switch a.Action {
		case "password":
			if !good(a.New) {
				fail(w, "新密码应为 10–72 字节")
				return
			}
			exec("UPDATE admin SET hash=?", hash(a.New))
		case "enable":
			if otp != "" || a.Secret == "" || !totp.Validate(a.Code, a.Secret) {
				fail(w, "动态码无效")
				return
			}
			exec("UPDATE admin SET otp=?", seal(key, a.Secret, "otp"))
		case "disable":
			if otp == "" || !totp.Validate(a.Code, openSecret(otp, "otp")) {
				fail(w, "动态码无效")
				return
			}
			exec("UPDATE admin SET otp=''")
		default:
			fail(w, "未知操作")
			return
		}
		exec("DELETE FROM sessions WHERE token<>?", token(r))
	}
	send(w, true)
}
