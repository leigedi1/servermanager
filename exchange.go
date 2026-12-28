package main

import (
	"database/sql"
	"encoding/json"
	"encoding/xml"
	"errors"
	"io"
	"log"
	"math"
	"net/http"
	"sync/atomic"
	"time"
)

// All rates use the same EUR base and observation date.
type exchangeRates struct {
	Date  string
	Rates map[string]float64
}

var quotes atomic.Pointer[exchangeRates]

func currencyOK(c string) bool {
	return c == "USD" || c == "CNY" || c == "JPY" || c == "EUR"
}

func (fx exchangeRates) valid() bool {
	if _, e := time.Parse(time.DateOnly, fx.Date); e != nil || fx.Rates["EUR"] != 1 {
		return false
	}
	for _, c := range []string{"USD", "JPY", "CNY"} {
		v := fx.Rates[c]
		if !(v > 0) || math.IsInf(v, 0) {
			return false
		}
	}
	return true
}

func parseQuotes(r io.Reader) (*exchangeRates, error) {
	var data struct {
		Day struct {
			Date  string `xml:"time,attr"`
			Items []struct {
				Code  string  `xml:"currency,attr"`
				Value float64 `xml:"rate,attr"`
			} `xml:"Cube"`
		} `xml:"Cube>Cube"`
	}
	if e := xml.NewDecoder(io.LimitReader(r, 128<<10)).Decode(&data); e != nil {
		return nil, e
	}
	fx := &exchangeRates{Date: data.Day.Date, Rates: map[string]float64{"EUR": 1}}
	for _, v := range data.Day.Items {
		if currencyOK(v.Code) {
			fx.Rates[v.Code] = v.Value
		}
	}
	if !fx.valid() {
		return nil, errors.New("incomplete reference rates")
	}
	return fx, nil
}

func refreshQuotes() bool {
	client := http.Client{Timeout: 12 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	resp, e := client.Get("https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml")
	if e != nil {
		return false
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return false
	}
	fx, e := parseQuotes(resp.Body)
	if e != nil || fx.Date > time.Now().UTC().Format(time.DateOnly) {
		return false
	}
	if old := quotes.Load(); old != nil && old.Date >= fx.Date {
		return true
	}
	if _, e = db.Exec("INSERT OR REPLACE INTO exchange_rates VALUES(1,?)", encode(fx)); e != nil {
		return false
	}
	quotes.Store(fx)
	changed()
	return true
}

func startQuotes() {
	if demo {
		quotes.Store(&exchangeRates{Date: "演示汇率", Rates: map[string]float64{"EUR": 1, "USD": 1.08, "CNY": 7.8, "JPY": 162}})
		return
	}
	var body string
	var fx exchangeRates
	err := db.QueryRow("SELECT body FROM exchange_rates WHERE id=1").Scan(&body)
	if err == nil && json.Unmarshal([]byte(body), &fx) == nil && fx.valid() {
		quotes.Store(&fx)
	} else if err != nil && err != sql.ErrNoRows {
		log.Print("汇率缓存读取失败")
	}
	go func() {
		for {
			if refreshQuotes() {
				time.Sleep(4 * time.Hour)
			} else {
				log.Print("参考汇率更新失败，保留缓存")
				time.Sleep(15 * time.Minute)
			}
		}
	}()
}
