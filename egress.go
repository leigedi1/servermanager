package main

import (
	"database/sql"
	"log"
	"time"
)

type MonthTraffic struct {
	Month string
	Bytes int64
}

// Owned by monitor. Persist a checkpoint, not every four-second sample.
type egressMeter struct {
	month               string
	boot, counter, used int64
	saved               time.Time
}

func loadMeter(id string) *egressMeter {
	var m egressMeter
	err := db.QueryRow("SELECT month,boot,counter,used FROM egress WHERE id=?", id).Scan(&m.month, &m.boot, &m.counter, &m.used)
	if err != nil && err != sql.ErrNoRows {
		log.Print("读取出站统计失败")
		return nil
	}
	return &m
}

func (m *egressMeter) record(id string, boot, tx int64, now time.Time) *MonthTraffic {
	if m == nil {
		return nil
	}
	now = now.UTC()
	month := now.Format("2006-01")
	// Allow small wall-clock corrections in Linux btime.
	reset := boot-m.boot > 60 || m.boot-boot > 60 || tx < m.counter
	if month != m.month {
		// A counter from a previous month cannot be attributed to this month.
		m.used = 0
		if time.Unix(boot, 0).UTC().Format("2006-01") == month {
			m.used = tx
		}
	} else if reset {
		m.used += tx
	} else {
		m.used += tx - m.counter
	}
	flush := month != m.month || reset || now.Sub(m.saved) >= time.Minute
	m.month, m.boot, m.counter = month, boot, tx
	if flush {
		_, err := db.Exec("INSERT INTO egress(id,month,boot,counter,used) SELECT ?,?,?,?,? WHERE EXISTS (SELECT 1 FROM servers WHERE id=?) ON CONFLICT(id) DO UPDATE SET month=excluded.month,boot=excluded.boot,counter=excluded.counter,used=excluded.used", id, month, boot, tx, m.used, id)
		if err != nil {
			log.Print("出站统计暂未保存")
		} else {
			m.saved = now
		}
	}
	return &MonthTraffic{Month: month, Bytes: m.used}
}
