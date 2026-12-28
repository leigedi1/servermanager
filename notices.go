package main

import (
	"fmt"
	"log"
	"sync/atomic"
	"time"

	"github.com/google/uuid"
)

// One incident per resource. A new incident has a new ID, so a stale tab
// cannot accidentally acknowledge a replacement alert.
type Notice struct {
	ID, Kind, Target, Condition, State string
}

var revision atomic.Int64

func changed() { revision.Store(max(time.Now().UnixMicro(), revision.Load()+1)) }

func untilDate(end string, now time.Time) int {
	if end == "" {
		return 1 << 30
	}
	d, _ := time.Parse(time.DateOnly, end)
	today, _ := time.Parse(time.DateOnly, now.Format(time.DateOnly))
	return int(d.Sub(today).Hours() / 24)
}
func expiryBand(days int) int {
	switch {
	case days < 0:
		return 4
	case days == 0:
		return 3
	case days < 7:
		return 2
	case days < 30:
		return 1
	}
	return 0
}
func creditBand(a Account, now time.Time) int {
	amount := a.available(now)
	switch {
	case amount == 0:
		return 3
	case a.Total == 0:
		return 0
	case float64(amount)/float64(a.Total) < 0.05:
		return 2
	case float64(amount)/float64(a.Total) < 0.2:
		return 1
	}
	return 0
}

func syncNotices(ms map[string]Metric) {
	writeLock.Lock()
	defer writeLock.Unlock()
	accounts, domains, servers := list[Account]("accounts"), list[Domain]("domains"), list[Server]("servers")
	v := settings()
	notices := reconcile(accounts, domains, servers, v.FailureLimit)
	if demo || len(notices) == 0 {
		return
	}
	if msg := pendingAlerts(v, notices, accounts, domains, servers, ms, time.Now()); msg != "" {
		go func() {
			if !deliver(v, msg) {
				log.Print("通知发送失败，请检查配置")
			}
		}()
	}
}

// Caller holds writeLock. No writes on an ordinary monitoring tick.
func reconcile(accounts []Account, domains []Domain, servers []Server, limit int) []Notice {
	now := time.Now()
	current := list[Notice]("notices")
	old := map[string]Notice{}
	for _, n := range current {
		old[n.Kind+":"+n.Target] = n
	}
	out := []Notice{}
	updates := []Notice{}
	track := func(kind, target, cond string) {
		key := kind + ":" + target
		n := old[key]
		if n.Condition == "" || n.Condition != cond {
			n = Notice{uuid.NewString(), kind, target, cond, "unread"}
			updates = append(updates, n)
		} else {
			delete(old, key)
		}
		out = append(out, n)
	}
	for _, a := range accounts {
		d, b := expiryBand(untilDate(a.End, now)), creditBand(a, now)
		if d+b > 0 {
			track("account", a.ID, fmt.Sprintf("%s/%d/%d", a.End, d, b))
		}
	}
	for _, d := range domains {
		if band := expiryBand(untilDate(d.End, now)); band > 0 {
			track("domain", d.ID, fmt.Sprintf("%s/%d", d.End, band))
		}
	}
	live.RLock()
	for _, s := range servers {
		t := live.tracks[s.ID]
		if t == nil || (t.latest.Status != "在线" && t.latest.Failures < limit) {
			// Keep an existing incident during restart or reconfirmation, without
			// creating an incident for an unconfirmed failure.
			if n, ok := old["server:"+s.ID]; ok {
				track("server", s.ID, n.Condition)
			}
		} else if t.latest.Status != "在线" {
			// Changing failure reasons during one outage must not reset acknowledgement.
			key := "server:" + s.ID
			if n, ok := old[key]; ok && n.Condition != "采样延迟" && n.Condition != t.latest.Status {
				n.Condition = t.latest.Status
				old[key] = n
				updates = append(updates, n)
			}
			track("server", s.ID, t.latest.Status)
		} else if now.UnixMilli()-t.at > 16000 {
			track("server", s.ID, "采样延迟")
		}
	}
	live.RUnlock()
	if len(old)+len(updates) == 0 {
		return out
	}
	tx, err := db.Begin()
	check(err)
	defer tx.Rollback()
	for _, n := range old {
		_, err = tx.Exec("DELETE FROM notices WHERE id=?", n.ID)
		check(err)
	}
	for _, n := range updates {
		_, err = tx.Exec("INSERT INTO notices VALUES(?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body", n.ID, encode(n))
		check(err)
	}
	check(tx.Commit())
	changed()
	return out
}

func markNotices(w W, r R) {
	var q struct {
		IDs   []string
		State string
	}
	if !read(r, &q) || len(q.IDs) == 0 || len(q.IDs) > 10000 || (q.State != "read" && q.State != "cleared" && q.State != "unread") {
		fail(w, "请选择通知和有效操作")
		return
	}
	writeLock.Lock()
	defer writeLock.Unlock()
	_, err := db.Exec("UPDATE notices SET body=json_set(body,'$.State',?) WHERE id IN (SELECT value FROM json_each(?))", q.State, encode(q.IDs))
	check(err)
	changed()
	send(w, true)
}
