package main

import (
	"errors"
	"net/netip"
	"strings"
)

// GlobalUnicast also includes private, shared and documentation networks.
var nonPublic = []netip.Prefix{
	netip.MustParsePrefix("0.0.0.0/8"),
	netip.MustParsePrefix("100.64.0.0/10"),
	netip.MustParsePrefix("192.0.0.0/24"),
	netip.MustParsePrefix("192.0.2.0/24"),
	netip.MustParsePrefix("192.88.99.0/24"),
	netip.MustParsePrefix("198.18.0.0/15"),
	netip.MustParsePrefix("198.51.100.0/24"),
	netip.MustParsePrefix("203.0.113.0/24"),
	netip.MustParsePrefix("240.0.0.0/4"),
	netip.MustParsePrefix("2001::/23"),
	netip.MustParsePrefix("2001:db8::/32"),
	netip.MustParsePrefix("2002::/16"),
	netip.MustParsePrefix("3fff::/20"),
}
var globalV6 = netip.MustParsePrefix("2000::/3")

func publicIP(raw string, ipv4 bool) string {
	ip, err := netip.ParseAddr(strings.TrimSpace(raw))
	if err != nil || ip.Zone() != "" || ip.Is4() != ipv4 || !ip.IsGlobalUnicast() || ip.IsPrivate() || (!ipv4 && !globalV6.Contains(ip)) {
		return ""
	}
	for _, prefix := range nonPublic {
		if prefix.Contains(ip) {
			return ""
		}
	}
	return ip.String()
}

func validatePublicIPs(s *Server) error {
	for _, v := range []struct {
		raw   *string
		v4    bool
		label string
	}{{&s.PublicIPv4, true, "IPv4"}, {&s.PublicIPv6, false, "IPv6"}} {
		value := strings.TrimSpace(*v.raw)
		*v.raw = publicIP(value, v.v4)
		if value != "" && *v.raw == "" {
			return errors.New("请填写有效的公网 " + v.label + " 地址或留空")
		}
	}
	return nil
}

type dnsTarget struct{ ID, Name, IP string }

func dnsTargets(servers []Server) map[string][]dnsTarget {
	out := map[string][]dnsTarget{"A": {}, "AAAA": {}}
	for _, s := range servers {
		for _, kind := range []string{"A", "AAAA"} {
			v4 := kind == "A"
			raw := s.PublicIPv6
			if v4 {
				raw = s.PublicIPv4
			}
			if raw == "" {
				raw = s.Host
			}
			ip := publicIP(raw, v4)
			if ip != "" {
				out[kind] = append(out[kind], dnsTarget{s.ID, s.Name, ip})
			}
		}
	}
	return out
}
