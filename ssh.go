package main

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"github.com/gorilla/websocket"
	"github.com/pkg/sftp"
	"golang.org/x/crypto/ssh"
	"io"
	"net"
	"path"
	"strconv"
	"strings"
	"sync"
	"time"
)

func address(s Server) string { return net.JoinHostPort(s.Host, strconv.Itoa(s.Port)) }
func connect(s Server, probe *string) (*ssh.Client, error) {
	cfg := &ssh.ClientConfig{User: s.User, HostKeyCallback: func(_ string, _ net.Addr, k ssh.PublicKey) error {
		fp := ssh.FingerprintSHA256(k)
		if probe != nil {
			*probe = fp
			return errors.New("probe")
		}
		if s.Fingerprint != fp {
			return errors.New("host fingerprint mismatch")
		}
		return nil
	}}
	if probe == nil {
		if s.Fingerprint == "" {
			return nil, errors.New("请先核验主机指纹")
		}
		if s.Auth == "key" {
			k, e := ssh.ParsePrivateKey([]byte(s.Secret))
			if e != nil {
				return nil, errors.New("私钥无效或含口令")
			}
			cfg.Auth = []ssh.AuthMethod{ssh.PublicKeys(k)}
		} else {
			cfg.Auth = []ssh.AuthMethod{ssh.Password(s.Secret)}
		}
	}
	c, e := net.DialTimeout("tcp", address(s), 3*time.Second)
	if e != nil {
		return nil, e
	}
	c.SetDeadline(time.Now().Add(5 * time.Second))
	cc, ch, r, e := ssh.NewClientConn(c, address(s), cfg)
	if e != nil {
		c.Close()
		return nil, e
	}
	c.SetDeadline(time.Time{})
	return ssh.NewClient(cc, ch, r), nil
}
func watch(ctx context.Context, t string, stop func()) {
	ticker := time.NewTicker(4 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			if !valid(ctx, t) {
				stop()
				return
			}
		}
	}
}

type output struct {
	mu sync.Mutex
	ws *websocket.Conn
}

func (o *output) Write(p []byte) (int, error) {
	o.mu.Lock()
	defer o.mu.Unlock()
	o.ws.SetWriteDeadline(time.Now().Add(10 * time.Second))
	if e := o.ws.WriteMessage(websocket.BinaryMessage, p); e != nil {
		return 0, e
	}
	return len(p), nil
}
func terminal(w W, r R) {
	s := server(r.URL.Query().Get("id"))
	ws, e := (&websocket.Upgrader{}).Upgrade(w, r, nil)
	if e != nil {
		return
	}
	defer ws.Close()
	ws.SetReadLimit(128 << 10)
	out := &output{ws: ws}
	c, e := connect(s, nil)
	if e != nil {
		fmt.Fprint(out, e)
		return
	}
	defer c.Close()
	go watch(r.Context(), token(r), func() { ws.Close(); c.Close() })
	sess, e := c.NewSession()
	if e != nil {
		return
	}
	defer sess.Close()
	in, e := sess.StdinPipe()
	if e != nil {
		return
	}
	sess.Stdout = out
	sess.Stderr = out
	if sess.RequestPty("xterm-256color", 30, 100, ssh.TerminalModes{ssh.ECHO: 1}) != nil || sess.Shell() != nil {
		fmt.Fprint(out, "PTY 启动失败")
		return
	}
	go func() { sess.Wait(); ws.Close() }()
	for {
		kind, p, e := ws.ReadMessage()
		if e != nil {
			return
		}
		if kind == websocket.TextMessage {
			var cols, rows int
			if fmt.Sscanf(string(p), `{"cols":%d,"rows":%d}`, &cols, &rows); cols > 0 && rows > 0 && cols <= 1000 && rows <= 1000 {
				sess.WindowChange(rows, cols)
			}
		} else if _, e = in.Write(p); e != nil {
			return
		}
	}
}

type capped struct {
	mu  sync.Mutex
	buf bytes.Buffer
}

func (b *capped) Write(p []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	n := min(len(p), 65536-b.buf.Len())
	b.buf.Write(p[:n])
	return len(p), nil
}
func run(c *ssh.Client, cmd string, timeout time.Duration) (string, error) {
	timer := time.AfterFunc(timeout, func() { c.Close() })
	defer timer.Stop()
	sess, e := c.NewSession()
	if e != nil {
		return "", e
	}
	defer sess.Close()
	var b capped
	sess.Stdout = &b
	sess.Stderr = &b
	e = sess.Run(cmd)
	return b.buf.String(), e
}
func remote(w W, r R, op string) {
	var a struct {
		Server            Server
		ID, Path, Command string
		IDs               []string
		Detailed          bool
	}
	if op == "upload" {
		a.ID = r.URL.Query().Get("id")
		a.Path = r.URL.Query().Get("path")
	} else if !read(r, &a) {
		fail(w, "参数错误")
		return
	}
	if op == "fingerprint" {
		var fp string
		connect(a.Server, &fp)
		if fp == "" {
			fail(w, "无法获取主机指纹，请核对地址和端口")
			return
		}
		send(w, fp)
		return
	}
	if op == "run" {
		a.Command = normalCommand(a.Command)
		if a.Command == "" || len(a.Command) > 65536 || batStart.MatchString(a.Command) || len(a.IDs) == 0 {
			fail(w, "请先选择节点并将 BAT 转为 Linux 命令")
			return
		}
		if e := checkTargets(a.IDs); e != nil {
			fail(w, e.Error())
			return
		}
		results := map[string]string{}
		type execution struct{ Output, Error string }
		detail := map[string]execution{}
		for _, id := range a.IDs {
			if !valid(r.Context(), token(r)) || r.Context().Err() != nil {
				break
			}
			c, e := connect(server(id), nil)
			if e == nil {
				ctx, cancel := context.WithCancel(r.Context())
				go watch(ctx, token(r), func() { c.Close() })
				results[id], e = run(c, a.Command, 30*time.Second)
				cancel()
				c.Close()
			}
			item := execution{Output: results[id]}
			if e != nil {
				item.Error = e.Error()
				results[id] += "\n" + e.Error()
			}
			detail[id] = item
		}
		if a.Detailed {
			send(w, detail)
			return
		}
		send(w, results)
		return
	}
	c, e := connect(server(a.ID), nil)
	if e != nil {
		fail(w, e.Error())
		return
	}
	defer c.Close()
	go watch(r.Context(), token(r), func() { c.Close() })
	timer := time.AfterFunc(15*time.Minute, func() { c.Close() })
	defer timer.Stop()
	f, e := sftp.NewClient(c)
	if e != nil {
		fail(w, e.Error())
		return
	}
	defer f.Close()
	switch op {
	case "files":
		root, e := f.RealPath(a.Path)
		if e != nil {
			fail(w, e.Error())
			return
		}
		files, e := f.ReadDir(root)
		if e != nil {
			fail(w, e.Error())
			return
		}
		type Item struct {
			Name string
			Dir  bool
			Size int64
		}
		items := []Item{}
		for _, v := range files {
			items = append(items, Item{v.Name(), v.IsDir(), v.Size()})
		}
		send(w, map[string]any{"Path": root, "Items": items})
	case "download":
		file, e := f.Open(a.Path)
		if e != nil {
			fail(w, e.Error())
			return
		}
		defer file.Close()
		w.Header().Set("Content-Type", "application/octet-stream")
		w.Header().Set("Content-Disposition", "attachment")
		io.Copy(w, file)
	case "upload":
		tmp := path.Join(path.Dir(a.Path), ".deck-"+b64.EncodeToString(random(12)))
		file, e := f.Create(tmp)
		if e != nil {
			fail(w, e.Error())
			return
		}
		_, e = io.Copy(file, r.Body)
		end := file.Close()
		if e != nil || end != nil || strings.HasSuffix(a.Path, "/") || f.Rename(tmp, a.Path) != nil {
			f.Remove(tmp)
			fail(w, "上传失败，请检查权限或同名文件")
			return
		}
		send(w, true)
	}
}
