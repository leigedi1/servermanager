package main

import (
	"errors"
	"fmt"
	"net"
	"regexp"
	"strconv"
	"strings"
)

type Script struct {
	ID, Name, Command string
	Targets           []string
	Shared            []string
	SharedGiB         int
	Quick             bool
}

const quotaCommand = "sudo -n /usr/local/sbin/vpn-quota-ctl status"

var (
	batStart      = regexp.MustCompile("(?im)^\\s*(?:@?echo\\s+off|chcp\\s+65001|@?setlocal|powershell(?:\\.exe)?\\s|ssh(?:\\.exe)?\\s+-i\\s)")
	batDecoration = regexp.MustCompile("(?i)^(?:@?echo(?:\\s.*|\\.)?|chcp\\s+65001(?:\\s*>\\s*nul)?|title\\s+.*|rem\\s+.*|::.*|pause|setlocal|endlocal)$")
	sshLine       = regexp.MustCompile("(?i)^ssh(?:\\.exe)?\\s+((?:(?:-i\\s+(?:\"[^\"]+\"|\\S+)|-o\\s+ConnectTimeout=\\d+|-p\\s+\\d+)\\s+)*)([a-z0-9_.-]+)@([a-z0-9.-]+)\\s+\"([^\"%\\r\\n]+)\"$")
	sshPort       = regexp.MustCompile("(?:^|\\s)-p\\s+(\\d+)\\s")
	ec2Host       = regexp.MustCompile("^ec2-(\\d+-\\d+-\\d+-\\d+)\\.(?:[a-z0-9-]+\\.)?compute(?:-1)?\\.amazonaws\\.com$")
)

func normalCommand(raw string) string {
	c := strings.TrimSpace(strings.ReplaceAll(strings.TrimPrefix(raw, "\ufeff"), "\r\n", "\n"))
	if c == "sudo /usr/local/sbin/vpn-quota-ctl status" {
		return quotaCommand
	}
	return c
}

// Parse a small declarative subset. Never start cmd.exe or reuse a local key.
func parseBAT(raw string, servers []Server) (Script, error) {
	var s Script
	for i, line := range strings.Split(strings.TrimPrefix(raw, "\ufeff"), "\n") {
		line = strings.TrimSpace(line)
		if line == "" || batDecoration.MatchString(line) {
			continue
		}
		if strings.Contains(strings.ToLower(line), "powershell.exe") || strings.Contains(strings.ToLower(line), ".ps1") {
			return s, errors.New("此脚本依赖本机 PowerShell。请在 Windows 桌面运行隧道管理脚本，服务器无法操作电脑上的隧道。")
		}
		m := sshLine.FindStringSubmatch(line)
		if m == nil {
			return s, fmt.Errorf("第 %d 行无法转换，仅支持 ssh 用户@主机 \"远程命令\"，可带 -i、-p 和 ConnectTimeout", i+1)
		}
		cmd := normalCommand(m[4])
		if cmd == "" || s.Command != "" && cmd != s.Command {
			return s, errors.New("各节点需使用相同的非空命令，不同命令请分开保存")
		}
		s.Command = cmd
		host := strings.ToLower(m[3])
		ip := ""
		if match := ec2Host.FindStringSubmatch(host); match != nil {
			ip = strings.ReplaceAll(match[1], "-", ".")
			if net.ParseIP(ip) == nil {
				ip = ""
			}
		}
		port := 22
		if match := sshPort.FindStringSubmatch(m[1]); match != nil {
			port, _ = strconv.Atoi(match[1])
		}
		var id string
		for _, v := range servers {
			if v.User == m[2] && v.Port == port && (strings.EqualFold(v.Host, host) || ip != "" && v.Host == ip) {
				if id != "" {
					return s, fmt.Errorf("第 %d 行匹配多个节点，请手动选择", i+1)
				}
				id = v.ID
			}
		}
		if id == "" {
			return s, fmt.Errorf("第 %d 行未匹配已保存的服务器，请检查主机、用户名和端口", i+1)
		}
		for _, prev := range s.Targets {
			if prev == id {
				return s, fmt.Errorf("第 %d 行重复指定同一服务器，请拆分脚本", i+1)
			}
		}
		s.Targets = append(s.Targets, id)
	}
	if len(s.Targets) == 0 {
		return s, errors.New("未找到可导入的 SSH 命令")
	}
	s.Quick = s.Command == quotaCommand
	return s, nil
}

func previewBAT(w W, r R) {
	var q struct{ Text string }
	if !read(r, &q) || len(q.Text) > 65536 {
		fail(w, "请导入不超过 64 KiB 的文本脚本")
		return
	}
	s, e := parseBAT(q.Text, list[Server]("servers"))
	if e != nil {
		fail(w, e.Error())
		return
	}
	send(w, s)
}

func checkTargets(ids []string) error {
	seen := map[string]bool{}
	for _, id := range ids {
		var n int
		if seen[id] || db.QueryRow("SELECT count(*) FROM servers WHERE id=?", id).Scan(&n) != nil || n != 1 {
			return errors.New("目标节点重复或不存在，请重新选择")
		}
		seen[id] = true
	}
	return nil
}

// Upgrade only unambiguous, read-only quota wrappers. Never execute on startup.
func migrateQuota() {
	for _, s := range list[Script]("scripts") {
		if len(s.Targets) != 0 || !batStart.MatchString(s.Command) {
			continue
		}
		parsed, err := parseBAT(s.Command, list[Server]("servers"))
		if err == nil && parsed.Command == quotaCommand {
			parsed.ID, parsed.Name = s.ID, s.Name
			exec("UPDATE scripts SET body=? WHERE id=?", encode(parsed), s.ID)
		}
	}
}
