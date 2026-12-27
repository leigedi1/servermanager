package main

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	"github.com/google/uuid"
)

type aliKeys struct{ ID, Secret string }

var aliHTTP = &http.Client{Timeout: 12 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
var aliCode = regexp.MustCompile("^[a-zA-Z0-9._-]{1,90}$")

// ACS3 RPC POST. Sign exactly the bytes sent; keep record values out of URLs.
func (k aliKeys) request(ctx context.Context, host, version, action string, params url.Values) (*http.Request, error) {
	body := params.Encode()
	r, err := http.NewRequestWithContext(ctx, "POST", "https://"+host+"/", strings.NewReader(body))
	if err != nil {
		return nil, err
	}
	digest := fmt.Sprintf("%x", sha256.Sum256([]byte(body)))
	const algorithm = "ACS3-HMAC-SHA256"
	headers := [][2]string{
		{"content-type", "application/x-www-form-urlencoded"},
		{"host", host},
		{"x-acs-action", action},
		{"x-acs-content-sha256", digest},
		{"x-acs-date", time.Now().UTC().Format(time.RFC3339)},
		{"x-acs-signature-nonce", uuid.NewString()},
		{"x-acs-version", version},
	}
	var names []string
	var canonical strings.Builder
	for _, h := range headers {
		if h[0] != "host" {
			r.Header.Set(h[0], h[1])
		}
		names = append(names, h[0])
		canonical.WriteString(h[0] + ":" + h[1] + "\n")
	}
	signed := strings.Join(names, ";")
	raw := "POST\n/\n\n" + canonical.String() + "\n" + signed + "\n" + digest
	mac := hmac.New(sha256.New, []byte(k.Secret))
	fmt.Fprintf(mac, "%s\n%x", algorithm, sha256.Sum256([]byte(raw)))
	r.Header.Set("Authorization", algorithm+" Credential="+k.ID+",SignedHeaders="+signed+",Signature="+hex.EncodeToString(mac.Sum(nil)))
	r.Header.Set("Accept", "application/json")
	return r, nil
}

func (k aliKeys) rpc(ctx context.Context, host, version, action string, params url.Values, out any) error {
	r, err := k.request(ctx, host, version, action, params)
	if err != nil {
		return errors.New("阿里云请求参数异常")
	}
	res, err := aliHTTP.Do(r)
	if err != nil {
		return errors.New("未收到阿里云响应，请先刷新确认结果")
	}
	defer res.Body.Close()
	b, err := io.ReadAll(io.LimitReader(res.Body, (4<<20)+1))
	var env struct{ Code, RequestID string }
	if err != nil || len(b) > 4<<20 || json.Unmarshal(b, &env) != nil {
		return errors.New("阿里云响应异常，请刷新后核对")
	}
	if res.StatusCode != 200 || env.Code != "" {
		if !aliCode.MatchString(env.Code) {
			env.Code = fmt.Sprint(res.StatusCode)
		}
		switch {
		case strings.Contains(env.Code, "AccessKey") || strings.Contains(env.Code, "Signature"):
			return errors.New("请核对阿里云 AccessKey ID 和 Secret")
		case res.StatusCode == 403 || strings.Contains(env.Code, "Forbidden"):
			return fmt.Errorf("请检查 RAM 权限及资源范围（%s · %s）", action, env.Code)
		case strings.Contains(env.Code, "Throttling"):
			return errors.New("阿里云请求过于频繁，请稍后刷新")
		}
		return fmt.Errorf("阿里云 %s 操作失败（%s）", action, env.Code)
	}
	if env.RequestID == "" || json.Unmarshal(b, out) != nil {
		return errors.New("阿里云响应不完整，请先核对操作结果")
	}
	return nil
}
