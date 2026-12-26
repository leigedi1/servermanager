package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"
)

type Rate struct {
	Name                        string
	Unit                        string `json:",omitempty"`
	Monthly, Price, GB, DailyGB float64
}

// Tariffs are estimates, independent of an account's credit ledger. Compute
// uses Period, Disk and IPv4 are monthly, and Egress applies to billable units.
type Tariff struct {
	Currency, Period, DiskName, Network, Unit, Note string
	Compute, Disk, IPv4                             float64
	Egress                                          *float64
	Pending                                         bool
}

func (t Tariff) valid() bool {
	if (t.Currency != "USD" && t.Currency != "CNY" && t.Currency != "EUR") ||
		(t.Period != "hour" && t.Period != "month" && t.Period != "year") ||
		(t.Unit != "GB" && t.Unit != "GiB") ||
		len(t.DiskName) > 256 || len(t.Network) > 256 || len(t.Note) > 4096 {
		return false
	}
	valid := func(v float64) bool { return v >= 0 && v <= 1e9 }
	return valid(t.Compute) && valid(t.Disk) && valid(t.IPv4) && (t.Egress == nil || valid(*t.Egress))
}

type Pricing struct {
	Since string
	Rates []Rate
}

func (a Account) available(now time.Time) int64 {
	if a.Pricing == nil {
		return a.Balance
	}
	start, _ := time.Parse(time.RFC3339, a.Pricing.Since)
	hours := max(0.0, now.Sub(start).Hours())
	cost := 0.0
	for _, r := range a.Pricing.Rates {
		cost += r.Monthly*hours/730 + r.Price*(r.GB+r.DailyGB*hours/24)
	}
	return max(0, a.Balance-int64(math.Round(min(cost*100, float64(a.Balance)))))
}

var tablePattern = regexp.MustCompile("^[a-z][a-z0-9-]{3,62}[.][A-Za-z0-9_]+[.][A-Za-z0-9_-]+$")

func billing(w W, r R) {
	if demo {
		fail(w, "演示模式不可查询官方账单")
		return
	}
	var q struct{ Provider, Token, Table, Credit, Currency string }
	if !read(r, &q) || q.Token == "" {
		fail(w, "请填写临时访问令牌")
		return
	}
	var req *http.Request
	var err error
	switch q.Provider {
	case "DigitalOcean":
		req, err = http.NewRequestWithContext(r.Context(), "GET", "https://api.digitalocean.com/v2/customers/my/balance", nil)
	case "Google Cloud":
		if !tablePattern.MatchString(q.Table) || q.Credit == "" {
			fail(w, "请检查完整账单表名和赠金 ID")
			return
		}
		project := strings.SplitN(q.Table, ".", 2)[0]
		sql := "SELECT ROUND(-SUM(CAST(c.amount AS NUMERIC)),2), ANY_VALUE(currency), COUNT(DISTINCT currency) FROM " + "`" + q.Table + "`" + ", UNNEST(credits) c WHERE c.id=@id"
		body := map[string]any{"query": sql, "useLegacySql": false, "maximumBytesBilled": "1073741824", "timeoutMs": 10000, "parameterMode": "NAMED", "queryParameters": []any{map[string]any{"name": "id", "parameterType": map[string]string{"type": "STRING"}, "parameterValue": map[string]string{"value": q.Credit}}}}
		req, err = http.NewRequestWithContext(r.Context(), "POST", "https://bigquery.googleapis.com/bigquery/v2/projects/"+project+"/queries", bytes.NewBufferString(encode(body)))
	default:
		fail(w, "暂不支持该厂商")
		return
	}
	if err != nil {
		fail(w, "请求无效")
		return
	}
	req.Header.Set("Authorization", "Bearer "+q.Token)
	req.Header.Set("Content-Type", "application/json")
	client := http.Client{Timeout: 16 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	res, e := client.Do(req)
	if e != nil {
		fail(w, "连接官方接口失败")
		return
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		fail(w, fmt.Sprintf("官方接口返回 %d，请检查令牌、权限、表名和查询上限", res.StatusCode))
		return
	}
	var v struct {
		Balance string `json:"month_to_date_balance"`
		At      string `json:"generated_at"`
		Rows    []struct{ F []struct{ V string } }
	}
	if json.NewDecoder(res.Body).Decode(&v) != nil {
		fail(w, "官方响应无法解析")
		return
	}
	if q.Provider == "DigitalOcean" && v.Balance != "" {
		send(w, map[string]string{"Snapshot": v.Balance, "At": v.At})
		return
	}
	if len(v.Rows) != 1 || len(v.Rows[0].F) != 3 {
		fail(w, "查询未完成或没有记录")
		return
	}
	f := v.Rows[0].F
	amount, e := strconv.ParseFloat(f[0].V, 64)
	if e != nil || amount < 0 || f[1].V != q.Currency || f[2].V != "1" {
		fail(w, "未查到有效抵扣记录或币种不一致")
		return
	}
	send(w, map[string]int64{"Used": int64(math.Round(amount * 100))})
}
