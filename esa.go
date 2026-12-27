package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"net/url"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

func (k aliKeys) esa(ctx context.Context, action string, p url.Values, out any) error {
	return k.rpc(ctx, "esa.cn-hangzhou.aliyuncs.com", "2024-09-10", action, p, out)
}

type routine struct {
	RoutineName, DefaultRelatedRecord, CreateTime string
	HasAssets                                     bool
}

func (k aliKeys) functions(ctx context.Context) ([]routine, error) {
	out := []routine{}
	for page := 1; page <= 10; page++ {
		var v struct {
			TotalCount *int
			Routines   []routine
		}
		if err := k.esa(ctx, "ListUserRoutines", url.Values{"PageNumber": {strconv.Itoa(page)}, "PageSize": {"20"}}, &v); err != nil {
			return nil, err
		}
		out = append(out, v.Routines...)
		if v.TotalCount != nil && len(out) == *v.TotalCount {
			sort.Slice(out, func(i, j int) bool { return out[i].RoutineName < out[j].RoutineName })
			return out, nil
		}
		if len(v.Routines) == 0 {
			break
		}
	}
	return nil, errors.New("ESA 函数列表不完整或超过 200 个")
}

type esaRoute struct{ RouteName, Rule, RouteEnable, SiteName string }
type esaHost struct{ RecordName, Env string }
type esaLinks struct {
	Routes  []esaRoute
	Hosts   []esaHost
	Warning string
}

func (k aliKeys) links(ctx context.Context, name string) (esaLinks, error) {
	out := esaLinks{Routes: []esaRoute{}, Hosts: []esaHost{}}
	var v struct {
		Configs    []esaRoute
		TotalCount int
	}
	if err := k.esa(ctx, "ListRoutineRoutes", url.Values{"RoutineName": {name}, "PageSize": {"500"}}, &v); err != nil {
		out.Warning = err.Error()
	} else {
		out.Routes = append(out.Routes, v.Configs...)
		if v.TotalCount > len(out.Routes) {
			out.Warning = "仅显示前 500 条路由"
		}
	}
	for page := 1; page <= 25; page++ {
		var h struct {
			RelatedRecords []esaHost
			TotalCount     int
		}
		err := k.esa(ctx, "ListRoutineRelatedRecords", url.Values{"Name": {name}, "PageNumber": {strconv.Itoa(page)}, "PageSize": {"20"}}, &h)
		if err != nil {
			out.Warning += " " + err.Error()
			break
		}
		out.Hosts = append(out.Hosts, h.RelatedRecords...)
		if len(out.Hosts) >= h.TotalCount {
			break
		}
		if page == 25 || len(h.RelatedRecords) == 0 {
			out.Warning += " 关联域名未完整加载"
			break
		}
	}
	return out, nil
}
func (k aliKeys) production(ctx context.Context, name string) (string, error) {
	var info struct {
		HasAssets bool
		Envs      []struct {
			Env        string
			Components []string
			Publishing struct{ Status string }
			CodeDeploy struct {
				CodeVersions []struct {
					CodeVersion string
					Percentage  int
				}
			}
		}
	}
	if err := k.esa(ctx, "GetRoutine", url.Values{"Name": {name}}, &info); err != nil {
		return "", err
	}
	if info.HasAssets {
		return "", errors.New("该应用含静态资源，请在 ESA 管理完整部署包")
	}
	for _, env := range info.Envs {
		if env.Env != "production" {
			continue
		}
		for _, part := range env.Components {
			if part != "efc" {
				return "", errors.New("当前仅支持单文件边缘函数，混合应用请使用 ESA 控制台")
			}
		}
		if env.Publishing.Status != "" {
			return "", errors.New("ESA 正在发布或上次发布失败，请先在控制台核对")
		}
		v := env.CodeDeploy.CodeVersions
		if len(v) != 1 || v[0].Percentage != 100 || v[0].CodeVersion == "" {
			return "", errors.New("仅支持已有单一生产版本的函数，请检查灰度部署")
		}
		return v[0].CodeVersion, nil
	}
	return "", errors.New("未找到生产环境，请先在 ESA 部署函数")
}
func (k aliKeys) source(ctx context.Context, name, id string) (string, error) {
	var v struct{ RoutineCode string }
	if err := k.esa(ctx, "GetRoutineCodeVersion", url.Values{"Name": {name}, "CodeVersion": {id}}, &v); err != nil {
		return "", err
	}
	code, err := base64.StdEncoding.DecodeString(strings.TrimRight(v.RoutineCode, "\n\r"))
	if err != nil {
		code, err = base64.RawStdEncoding.DecodeString(v.RoutineCode)
	}
	if err != nil || len(code) > 1<<20 || !utf8.Valid(code) || bytes.ContainsRune(code, 0) || len(bytes.TrimSpace(code)) == 0 || bytes.HasPrefix(bytes.TrimSpace(code), []byte("<")) {
		return "", errors.New("ESA 未返回有效的单文件 JS（UTF-8，最大 1 MiB）")
	}
	return string(code), nil
}

func (k aliKeys) script(ctx context.Context, q aliRequest) (any, error) {
	active, err := k.production(ctx, q.Worker)
	if err != nil {
		return nil, err
	}
	if q.Action == "publish" {
		if q.Version != active {
			return nil, errors.New("ESA 生产版本已变更，请下载草稿后重新打开")
		}
		if len(q.Code) > 1<<20 || strings.TrimSpace(q.Code) == "" || strings.ContainsRune(q.Code, 0) {
			return nil, errors.New("请选择 1 MiB 以内的 JS 代码")
		}
		before, err := k.source(ctx, q.Worker, active)
		if err != nil {
			return nil, err
		}
		if before == q.Code {
			return nil, errors.New("代码没有变化")
		}
		return k.publish(ctx, q)
	}
	var versions struct {
		CodeVersions []struct {
			CodeVersion, Status string
			CreateTime          time.Time
		}
	}
	if err = k.esa(ctx, "ListRoutineCodeVersions", url.Values{"Name": {q.Worker}, "PageSize": {"20"}}, &versions); err != nil {
		return nil, err
	}
	history := []deployedCode{{Version: active}}
	target := active
	for _, v := range versions.CodeVersions {
		if v.CodeVersion == active {
			history[0].Time = v.CreateTime
			continue
		}
		if v.Status != "Available" || v.CodeVersion == "" || v.CodeVersion == "unstable" {
			continue
		}
		history = append(history, deployedCode{v.CodeVersion, v.CreateTime})
		if q.Version == v.CodeVersion {
			target = v.CodeVersion
		}
	}
	if q.Version != "" && q.Version != target {
		return nil, errors.New("已选版本不可用，请刷新")
	}
	code, err := k.source(ctx, q.Worker, target)
	if err != nil {
		return nil, err
	}
	return workerCode{target, "index.js", code, 1, history}, nil
}

// ESA gives the server a short-lived OSS POST policy. Never forward it to
// the browser or send the long-lived RAM credentials to the storage host.
var ossBucket = regexp.MustCompile("^[a-z0-9-]+[.]oss[-.][a-z0-9-]+[.]aliyuncs[.]com$")

func uploadESA(ctx context.Context, config map[string]string, code string) error {
	u, err := url.Parse(config["Url"])
	if err != nil || u.User != nil || !ossBucket.MatchString(u.Host) || u.RawQuery != "" || u.Fragment != "" || (u.Scheme != "https" && u.Scheme != "http") {
		return errors.New("ESA 上传地址无效")
	}
	u.Scheme = "https"
	var body bytes.Buffer
	form := multipart.NewWriter(&body)
	for _, field := range []string{"key", "OSSAccessKeyId", "policy", "Signature", "callback", "x:codeDescription", "XOssSecurityToken"} {
		value := config[field]
		if value == "" && field != "x:codeDescription" && field != "XOssSecurityToken" {
			return errors.New("缺少 ESA 上传凭证")
		}
		if field == "XOssSecurityToken" {
			field = "x-oss-security-token"
		}
		if err = form.WriteField(field, value); err != nil {
			return errors.New("生成上传参数失败")
		}
	}
	file, err := form.CreateFormFile("file", "index.js")
	if err != nil {
		return errors.New("创建代码上传失败")
	}
	if _, err = io.WriteString(file, code); err != nil || form.Close() != nil {
		return errors.New("生成代码上传失败")
	}
	req, err := http.NewRequestWithContext(ctx, "POST", u.String(), &body)
	if err != nil {
		return errors.New("代码上传请求无效")
	}
	req.Header.Set("Content-Type", form.FormDataContentType())
	res, err := aliHTTP.Do(req)
	if err != nil {
		return errors.New("OSS 上传未确认，未提交生产发布")
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return fmt.Errorf("OSS 上传回调未确认（%d），未发布", res.StatusCode)
	}
	return nil
}
func (k aliKeys) publish(ctx context.Context, q aliRequest) (any, error) {
	var upload struct{ OssPostConfig map[string]string }
	p := url.Values{"Name": {q.Worker}}
	if err := k.esa(ctx, "GetRoutineStagingCodeUploadInfo", p, &upload); err != nil {
		return nil, err
	}
	if err := uploadESA(ctx, upload.OssPostConfig, q.Code); err != nil {
		return nil, err
	}
	var commit struct{ CodeVersion string }
	if err := k.esa(ctx, "CommitRoutineStagingCode", url.Values{"Name": {q.Worker}, "DeployEnv": {"production"}}, &commit); err != nil {
		return nil, err
	}
	id := commit.CodeVersion
	if id == "" || id == q.Version {
		return nil, errors.New("未生成可发布的新版本")
	}
	// The staging slot is shared with other publishers. Verify the committed
	// version byte-for-byte before promoting it, and recheck production.
	var code string
	var err error
	for i := 0; i < 4; i++ {
		if i > 0 {
			select {
			case <-ctx.Done():
				return nil, errors.New("新版本核验超时，未发布")
			case <-time.After(time.Second):
			}
		}
		code, err = k.source(ctx, q.Worker, id)
		if err == nil {
			break
		}
	}
	if err != nil || code != q.Code {
		return nil, fmt.Errorf("已生成版本 %s，但代码未能核对，未发布。请在 ESA 检查", id)
	}
	current, err := k.production(ctx, q.Worker)
	if err != nil {
		return nil, err
	}
	if current != q.Version {
		return nil, errors.New("生产版本已变更，已停止发布")
	}
	var published struct{ CodeVersion string }
	err = k.esa(ctx, "PublishRoutineCodeVersion", url.Values{"Name": {q.Worker}, "Env": {"production"}, "CodeVersion": {id}}, &published)
	if err != nil {
		return nil, err
	}
	if published.CodeVersion != id {
		return nil, errors.New("发布结果未确认，请先核对 ESA 部署状态")
	}
	return map[string]string{"ID": id}, nil
}
