//go:build !windows

package main

import (
	"bytes"
	"golang.org/x/net/icmp"
	"golang.org/x/net/ipv4"
	"net"
	"time"
)

func pingIPv4(ip net.IP) int {
	if ip.To4() == nil {
		return 0
	}
	c, err := icmp.ListenPacket("udp4", "0.0.0.0")
	if err != nil {
		return 0
	}
	defer c.Close()
	data := random(12)
	m := icmp.Message{Type: ipv4.ICMPTypeEcho, Body: &icmp.Echo{Seq: 1, Data: data}}
	raw, err := m.Marshal(nil)
	if err != nil {
		return 0
	}
	start := time.Now()
	c.SetDeadline(start.Add(800 * time.Millisecond))
	if _, err = c.WriteTo(raw, &net.UDPAddr{IP: ip}); err != nil {
		return 0
	}
	var buffer [256]byte
	n, _, err := c.ReadFrom(buffer[:])
	if err != nil {
		return 0
	}
	reply, err := icmp.ParseMessage(1, buffer[:n])
	if err != nil || reply.Type != ipv4.ICMPTypeEchoReply {
		return 0
	}
	echo, ok := reply.Body.(*icmp.Echo)
	if !ok || !bytes.Equal(data, echo.Data) {
		return 0
	}
	return max(1, int(time.Since(start).Milliseconds()))
}
