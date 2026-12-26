package main

import (
	"context"
	"net"
	"net/http"
	"os"
)

// The optional HTTPS gateway is a same-machine reverse proxy. Its root-owned
// switch holds a fresh random identifier on every transition to public mode.
var gatewayHost = os.Getenv("CLOUDDECK_PUBLIC_HOST")
var gatewayFile = os.Getenv("CLOUDDECK_PUBLIC_GATE")

type gatewayKey struct{}

func gatewayID() string {
	if demo || gatewayHost == "" || gatewayFile == "" {
		return ""
	}
	b, err := os.ReadFile(gatewayFile)
	if err != nil || len(b) != 32 {
		return ""
	}
	return b64.EncodeToString(b)
}

func publicID(ctx context.Context) string {
	id, _ := ctx.Value(gatewayKey{}).(string)
	return id
}

func gatewayRequest(r R) R {
	host, _, err := net.SplitHostPort(r.Host)
	if err == nil && (host == "localhost" || host == "127.0.0.1") {
		return r
	}
	peer, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil || peer != "127.0.0.1" || gatewayHost == "" || r.Host != gatewayHost ||
		r.Header.Get("X-Forwarded-Proto") != "https" {
		return nil
	}
	ip := net.ParseIP(r.Header.Get("X-Real-IP"))
	id := gatewayID()
	if ip == nil || id == "" {
		return nil
	}
	r = r.WithContext(context.WithValue(r.Context(), gatewayKey{}, id))
	r.RemoteAddr = net.JoinHostPort(ip.String(), "0")
	return r
}

func sessionCookie(r R) *http.Cookie {
	c := &http.Cookie{Name: "deck", Path: "/", HttpOnly: true, SameSite: http.SameSiteLaxMode, Secure: r.TLS != nil}
	if demo {
		c.Name = "deck_demo"
	} else if publicID(r.Context()) != "" {
		c.Name, c.Secure = "__Host-clouddeck", true
	}
	return c
}

func sessionTag(r R) string {
	if id := publicID(r.Context()); id != "" {
		return "https-session:" + id
	}
	return "session"
}
