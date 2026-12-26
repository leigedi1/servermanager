package main

import (
	"context"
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
	"strings"
	"sync"
	"time"
)

var key []byte
var authLock sync.Mutex

// Only the latest QR code issued to this single administrator may be used.
// Access is serialized by authLock. Pending enrollment never reaches SQLite.
type enrollment struct {
	session, challenge, secret string
	expires                    time.Time
}

var pendingOTP enrollment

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
func token(r R) string {
	c, e := r.Cookie(sessionCookie(r).Name)
	if e != nil {
		return ""
	}
	v, ok := unpack(key, c.Value, sessionTag(r))
	if !ok {
		return ""
	}
	h := sha256.Sum256([]byte(v))
	return b64.EncodeToString(h[:])
}
func valid(ctx context.Context, t string) bool {
	if id := publicID(ctx); id != "" && id != gatewayID() {
		return false
	}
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
	if h == "" && publicID(r.Context()) != "" {
		http.Error(w, "请先通过 SSH 隧道创建管理员", http.StatusForbidden)
		return
	}
	if r.Method == "GET" {
		send(w, map[string]bool{"Setup": h == "", "Demo": demo, "Logged": valid(r.Context(), token(r)), "OTP": otp != ""})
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
	ok := bcrypt.CompareHashAndPassword([]byte(h), []byte(a.Password)) == nil && name == a.Name && (otp == "" || totp.Validate(strings.TrimSpace(a.Code), openSecret(otp, "otp")))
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
	cookie := sessionCookie(r)
	cookie.Value, cookie.MaxAge = seal(key, raw, sessionTag(r)), age
	http.SetCookie(w, cookie)
	send(w, true)
}
func security(w W, r R) {
	authLock.Lock()
	defer authLock.Unlock()
	var a struct{ Action, Password, New, Challenge, Code string }
	current := token(r)
	if !read(r, &a) || !valid(r.Context(), current) {
		fail(w, "无效请求")
		return
	}
	name, h, otp := admin()
	if demo && a.Action != "logout" && a.Action != "kick" {
		fail(w, "演示模式不支持修改密码或两步验证")
		return
	}
	switch a.Action {
	case "logout":
		if pendingOTP.session == current {
			pendingOTP = enrollment{}
		}
		exec("DELETE FROM sessions WHERE token=?", current)
		cookie := sessionCookie(r)
		cookie.MaxAge = -1
		http.SetCookie(w, cookie)
	case "kick":
		if pendingOTP.session != current {
			pendingOTP = enrollment{}
		}
		exec("DELETE FROM sessions WHERE token<>?", current)
	case "generate":
		if otp != "" {
			fail(w, "已开启两步验证，请刷新页面查看")
			return
		}
		k, e := totp.Generate(totp.GenerateOpts{Issuer: "CloudDeck", AccountName: name})
		check(e)
		pendingOTP = enrollment{current, b64.EncodeToString(random(24)), k.Secret(), time.Now().Add(10 * time.Minute)}
		send(w, map[string]string{"Secret": k.Secret(), "URL": k.URL(), "Challenge": pendingOTP.challenge})
		return
	default:
		if a.Password == "" {
			fail(w, "请输入当前 CloudDeck 登录密码")
			return
		}
		if bcrypt.CompareHashAndPassword([]byte(h), []byte(a.Password)) != nil {
			fail(w, "当前 CloudDeck 登录密码不正确，请重新输入")
			return
		}
		a.Code = strings.TrimSpace(a.Code)
		switch a.Action {
		case "password":
			if !good(a.New) {
				fail(w, "新密码应为 10–72 字节")
				return
			}
			exec("UPDATE admin SET hash=?", hash(a.New))
		case "enable", "disable":
			enabling := a.Action == "enable"
			if enabling != (otp == "") {
				fail(w, "两步验证状态已更改，请刷新页面")
				return
			}
			var secret string
			if enabling {
				if pendingOTP.session != current || pendingOTP.challenge != a.Challenge || !time.Now().Before(pendingOTP.expires) {
					fail(w, "二维码已失效，请重新生成并扫码")
					return
				}
				secret = pendingOTP.secret
			} else {
				secret = openSecret(otp, "otp")
			}
			if len(a.Code) != 6 || !totp.Validate(a.Code, secret) {
				fail(w, "动态码不正确或已过期，请输入认证器中最新的 6 位数字")
				return
			}
			value := ""
			if enabling {
				value = seal(key, secret, "otp")
			}
			exec("UPDATE admin SET otp=?", value)
		default:
			fail(w, "未知操作")
			return
		}
		pendingOTP = enrollment{}
		exec("DELETE FROM sessions WHERE token<>?", current)
	}
	send(w, true)
}
