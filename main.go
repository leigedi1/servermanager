package main

import (
	"embed"
	"encoding/json"
	"flag"
	"fmt"
	"io/fs"
	"log"
	"mime"
	"net/http"
	"os"
	"path"
	"runtime/debug"
	"strings"
	"time"
)

//go:embed web/dist
var assets embed.FS
var demo bool
var port int

type W = http.ResponseWriter
type R = *http.Request

func send(w W, v any) {
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(v)
}
func fail(w W, msg string) { http.Error(w, msg, 400) }
func read(r R, v any) bool { return json.NewDecoder(r.Body).Decode(v) == nil }
func check(e error) {
	if e != nil {
		panic(e)
	}
}
func api(w W, r R) {
	w.Header().Set("Cache-Control", "no-store")
	scheme := "http"
	if r.TLS != nil || publicID(r.Context()) != "" {
		scheme = "https"
	}
	origin := r.Header.Get("Origin")
	if (origin != "" && origin != scheme+"://"+r.Host) || (r.Method != "GET" && r.Header.Get("X-CloudDeck") != "1") || r.Header.Get("Sec-Fetch-Site") == "cross-site" {
		http.Error(w, "Origin", 403)
		return
	}
	path := strings.TrimPrefix(r.URL.Path, "/api/")
	if path != "upload" {
		r.Body = http.MaxBytesReader(w, r.Body, 8<<20)
	}
	if path == "login" {
		login(w, r)
		return
	}
	if !valid(r.Context(), token(r)) {
		http.Error(w, "会话已过期", 401)
		return
	}
	switch r.Method + " " + path {
	case "GET avatar", "POST avatar", "DELETE avatar":
		avatar(w, r)
	case "GET state":
		state(w)
	case "POST notices":
		markNotices(w, r)
	case "POST scripts/preview":
		previewBAT(w, r)
	case "POST inventory":
		if demo {
			fail(w, "演示模式不连接真实账户")
			return
		}
		wakeInventory()
		send(w, true)
	case "POST domain":
		editDomain(w, r)
	case "POST cloudflare":
		configureCF(w, r)
	case "POST cloudflare/manage":
		manageCF(w, r)
	case "POST aliyun", "POST aliyun/manage":
		aliyunAPI(w, r, path)
	case "GET dns", "POST dns":
		dnsAPI(w, r)
	case "GET events":
		events(w, r)
	case "GET terminal":
		if origin == "" || demo {
			fail(w, "仅个人模式可连接")
			return
		}
		terminal(w, r)
	case "POST pushplus-test":
		testPush(w, r)
	case "POST billing":
		billing(w, r)
	case "POST security":
		security(w, r)
	case "POST save", "POST delete", "POST export", "POST import":
		mutate(w, r, path)
	case "POST run", "POST files", "POST upload", "POST download", "POST fingerprint":
		if demo {
			fail(w, "演示模式禁用远程操作")
			return
		}
		remote(w, r, path)
	default:
		http.NotFound(w, r)
	}
}
func staticFiles(root fs.FS) http.Handler {
	files := http.FileServerFS(root)
	return http.HandlerFunc(func(w W, r R) {
		name := r.URL.Path
		if !strings.HasPrefix(name, "/assets/") {
			w.Header().Set("Cache-Control", "no-cache")
			files.ServeHTTP(w, r)
			return
		}
		info, err := fs.Stat(root, name[1:])
		if err != nil || info.IsDir() || strings.HasSuffix(name, ".gz") {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Cache-Control", "public,max-age=31536000,immutable")
		w.Header().Set("Vary", "Accept-Encoding")
		for _, item := range strings.Split(r.Header.Get("Accept-Encoding"), ",") {
			if strings.TrimSpace(item) != "gzip" {
				continue
			}
			if _, err := fs.Stat(root, name[1:]+".gz"); err != nil || r.Header.Get("Range") != "" {
				break
			}
			w.Header().Set("Content-Type", mime.TypeByExtension(path.Ext(name)))
			w.Header().Set("Content-Encoding", "gzip")
			r.URL.Path = name + ".gz"
			break
		}
		files.ServeHTTP(w, r)
	})
}
func main() {
	flag.BoolVar(&demo, "demo", false, "isolated local demo")
	flag.IntVar(&port, "port", 8787, "loopback port")
	flag.Parse()
	debug.SetMemoryLimit(22 << 20)
	debug.SetGCPercent(60)
	dir := "data/personal"
	if demo {
		dir = "data/demo"
	}
	initDB(dir)
	defer db.Close()
	if demo {
		seed()
	}
	migrateQuota()
	startQuotes()
	go monitor()
	go dnsWorker()
	if !demo {
		go inventoryWorker()
	}
	static, _ := fs.Sub(assets, "web/dist")
	mux := http.NewServeMux()
	mux.HandleFunc("/api/", api)
	mux.Handle("/", staticFiles(static))
	addr := fmt.Sprintf("127.0.0.1:%d", port)
	log.Printf("CloudDeck http://%s demo=%t", addr, demo)
	srv := http.Server{Addr: addr, ReadHeaderTimeout: 5 * time.Second, IdleTimeout: 60 * time.Second, Handler: http.HandlerFunc(func(w W, r R) {
		defer func() {
			if e := recover(); e != nil {
				log.Print(e)
				http.Error(w, "操作失败，请检查配置或关联记录", 500)
			}
		}()
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; object-src 'none'")
		checked := gatewayRequest(r)
		if checked == nil {
			http.Error(w, "Host", http.StatusForbidden)
			return
		}
		mux.ServeHTTP(w, checked)
	})}
	if err := srv.ListenAndServe(); err != nil {
		log.Print(err)
		os.Exit(1)
	}
}
