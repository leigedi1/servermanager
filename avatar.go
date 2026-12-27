package main

import (
	"bytes"
	"image/jpeg"
	"io"
	"net/http"

	"github.com/google/uuid"
)

func avatarVersion() string {
	var v string
	check(db.QueryRow("SELECT COALESCE((SELECT version FROM avatar WHERE id=1),'')").Scan(&v))
	return v
}

func avatar(w W, r R) {
	if r.Method == "GET" {
		var raw []byte
		if db.QueryRow("SELECT photo FROM avatar WHERE id=1 AND version=?", r.URL.Query().Get("v")).Scan(&raw) != nil {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "image/jpeg")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Write(raw)
		return
	}
	var out bytes.Buffer
	if r.Method == "POST" {
		raw, e := io.ReadAll(http.MaxBytesReader(w, r.Body, 256<<10))
		cfg, err := jpeg.DecodeConfig(bytes.NewReader(raw))
		if e != nil || err != nil || cfg.Width != 256 || cfg.Height != 256 {
			fail(w, "请上传裁剪后的 256 × 256 头像")
			return
		}
		img, err := jpeg.Decode(bytes.NewReader(raw))
		if err != nil || jpeg.Encode(&out, img, &jpeg.Options{Quality: 93}) != nil {
			fail(w, "头像损坏，请重新选择图片")
			return
		}
	}
	writeLock.Lock()
	defer writeLock.Unlock()
	if r.URL.Query().Get("v") != avatarVersion() {
		fail(w, "头像已在其他设备更新，请重新打开")
		return
	}
	if r.Method == "DELETE" {
		exec("DELETE FROM avatar WHERE id=1")
	} else {
		exec("INSERT OR REPLACE INTO avatar VALUES(1,?,?)", uuid.NewString(), out.Bytes())
	}
	changed()
	send(w, true)
}
