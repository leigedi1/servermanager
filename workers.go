package main

import (
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
)

type workerItem struct {
	Name             string
	Updated          string `json:"updated_on"`
	Hosts            []string
	HostsUnavailable bool
}

// Custom domains are account bindings, independent of zone route patterns.
func (c cfClient) attachHosts(items []workerItem) {
	type binding struct {
		Service, Hostname string
		Enabled           *bool
	}
	res, err := cfCall[[]binding](c, "GET", "/accounts/"+c.zone.Account.ID+"/workers/domains", "Workers Scripts Read", nil)
	hosts := map[string][]string{}
	for _, b := range res.Result {
		if b.Hostname != "" && (b.Enabled == nil || *b.Enabled) {
			hosts[b.Service] = append(hosts[b.Service], b.Hostname)
		}
	}
	for i := range items {
		items[i].Hosts = hosts[items[i].Name]
		items[i].HostsUnavailable = err != nil || res.Result == nil || res.Info.Pages > 1
	}
}

func (c cfClient) workers() ([]workerItem, error) {
	items := []workerItem{}
	for page := 1; page <= 50; page++ {
		path := fmt.Sprintf("/accounts/%s/workers/workers?page=%d&per_page=100", c.zone.Account.ID, page)
		res, err := cfCall[[]workerItem](c, "GET", path, "Workers Scripts Read", nil)
		if err != nil {
			return nil, err
		}
		if res.Result == nil {
			return nil, errors.New("未能获取 Worker 列表")
		}
		items = append(items, res.Result...)
		if page >= res.Info.Pages {
			if res.Info.Total > 0 && len(items) != res.Info.Total {
				return nil, errors.New("Worker 列表有变化，请刷新")
			}
			sort.Slice(items, func(i, j int) bool { return items[i].Name < items[j].Name })
			if len(items) > 0 {
				c.attachHosts(items)
			}
			return items, nil
		}
	}
	return nil, errors.New("Worker 超过 5000 个，请在 Cloudflare 控制台管理")
}

type workerFile struct {
	Name string `json:"name"`
	Type string `json:"content_type"`
	Body []byte `json:"content_base64"`
}
type workerVersion struct {
	ID      string
	Main    string `json:"main_module"`
	Modules []workerFile
}
type deployment struct {
	At       time.Time `json:"created_on"`
	Versions []struct {
		ID         string `json:"version_id"`
		Percentage float64
	}
}
type deployedCode struct {
	Version string
	Time    time.Time
}
type workerCode struct {
	Version, File, Code string
	Files               int
	History             []deployedCode
}

func (c cfClient) history(worker string) ([]deployedCode, error) {
	path := "/accounts/" + c.zone.Account.ID + "/workers/scripts/" + worker + "/deployments"
	res, err := cfCall[struct{ Deployments []deployment }](c, "GET", path, "Workers Scripts Read", nil)
	if err != nil {
		return nil, err
	}
	all := res.Result.Deployments
	sort.SliceStable(all, func(i, j int) bool { return all[i].At.After(all[j].At) })
	out := []deployedCode{}
	seen := map[string]bool{}
	for i, d := range all {
		if len(d.Versions) != 1 || d.Versions[0].Percentage != 100 {
			if i == 0 {
				return nil, errors.New("当前是分流部署，请在 Cloudflare 完成部署后再替换")
			}
			continue
		}
		id := d.Versions[0].ID
		if _, e := uuid.Parse(id); e != nil || d.At.IsZero() {
			return nil, errors.New("部署信息不完整，已停止操作")
		}
		if !seen[id] {
			out = append(out, deployedCode{id, d.At})
			seen[id] = true
		}
		if len(out) >= 10 {
			break
		}
	}
	if len(out) == 0 {
		return nil, errors.New("该 Worker 没有已上线的版本")
	}
	return out, nil
}
func (v workerVersion) entry() (*workerFile, error) {
	var main *workerFile
	total := 0
	seen := map[string]bool{}
	for i := range v.Modules {
		m := &v.Modules[i]
		total += len(m.Body)
		if seen[m.Name] || m.Name == "" || m.Type == "" || m.Body == nil {
			return nil, errors.New("模块列表不完整，无法安全替换")
		}
		seen[m.Name] = true
		typ, _, _ := strings.Cut(m.Type, ";")
		switch typ {
		case "application/javascript+module", "text/javascript+module", "application/javascript", "text/javascript":
			if m.Name == v.Main || v.Main == "" {
				if main != nil {
					return nil, errors.New("无法确定唯一的 JS 入口，请使用 Cloudflare 控制台")
				}
				main = m
			}
		}
	}
	if main == nil || !utf8.Valid(main.Body) {
		return nil, errors.New("未找到可编辑的 UTF-8 JavaScript 入口")
	}
	if total > 2<<20 || len(main.Body) > 1<<20 {
		return nil, errors.New("仅支持 1 MiB 内的 JS 入口及 2 MiB 内的模块包")
	}
	return main, nil
}

// The merge patch replaces the array as a whole. Load every file (including
// source maps) on the server. The browser only ever supplies the entry text.
func (c cfClient) script(q cfRequest) (any, error) {
	history, e := c.history(q.Worker)
	if e != nil {
		return nil, e
	}
	active := history[0].Version
	base := "/accounts/" + c.zone.Account.ID + "/workers/workers/" + q.Worker + "/versions/"
	target := "latest"
	write := q.Action == "publish"
	if write {
		if q.Version != active {
			return nil, errors.New("线上版本已变化，请下载草稿后重新打开")
		}
		if len(q.Code) > 1<<20 || strings.TrimSpace(q.Code) == "" || strings.ContainsRune(q.Code, 0) {
			return nil, errors.New("请提供 1 MiB 以内的非空 JS 文件")
		}
	} else if q.Version != "" {
		for _, d := range history {
			if d.Version == q.Version {
				target = d.Version
				break
			}
		}
		if target == "latest" {
			return nil, errors.New("不在最近的部署列表中，请刷新")
		}
	}
	res, e := cfCall[workerVersion](c, "GET", base+target+"?include=modules,sourcemaps", "Workers Scripts Read", nil)
	if e != nil {
		return nil, e
	}
	v := res.Result
	if target == "latest" && v.ID != active {
		return nil, errors.New("最新版本与线上版本不一致，可能有未发布草稿或刚回滚。请先在 Cloudflare 核对版本")
	}
	if target != "latest" && v.ID != target {
		return nil, cfConflict
	}
	file, e := v.entry()
	if e != nil {
		return nil, e
	}
	if !write {
		return workerCode{v.ID, file.Name, string(file.Body), len(v.Modules), history}, nil
	}
	if q.File != file.Name {
		return nil, cfConflict
	}
	if string(file.Body) == q.Code {
		return nil, errors.New("入口内容没有变化")
	}
	file.Body = []byte(q.Code)
	if _, err := v.entry(); err != nil {
		return nil, err
	}
	change := map[string]any{"modules": v.Modules}
	updated, err := cfCall[struct{ ID string }](c, "PATCH", base+"latest?deploy=true", "Workers Scripts Edit", change)
	if err != nil {
		return nil, err
	}
	if updated.Result.ID == "" || updated.Result.ID == active {
		return nil, errors.New("未确认到新版本，请先刷新 Cloudflare 核对部署状态")
	}
	return updated.Result, nil
}
