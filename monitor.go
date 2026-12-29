package main

import (
	"crypto/sha256"
	"fmt"
	"golang.org/x/crypto/ssh"
	"math/rand/v2"
	"net"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"
)

type Metric struct {
	Egress                                 *MonthTraffic `json:",omitempty"`
	Failures                               int
	retryWait                              bool
	Status                                 string
	ICMP                                   bool
	Ping, CPU, Mem, Disk, Up, Down, Uptime int
}
type sample struct {
	boot, txBytes       int64
	client              *ssh.Client
	config              [32]byte
	retry               time.Time
	idle, total, rx, tx float64
	at                  time.Time
}

const interval = 4 * time.Second
const capacity = 76 // Five minutes plus the current point.
type point [6]int64 // UTC milliseconds, CPU, memory, ping, KiB/s up and down
type series struct {
	latest       Metric
	at           int64
	samples      [capacity]point
	count, write int
}
type frame struct {
	Metric
	At      int64
	Samples []point `json:",omitempty"`
}
type feed struct {
	sync.RWMutex
	tracks map[string]*series
}

var live = feed{tracks: make(map[string]*series)}

func (f *feed) record(id string, m Metric, at int64) {
	f.Lock()
	defer f.Unlock()
	s := f.tracks[id]
	if s == nil {
		s = &series{}
		f.tracks[id] = s
	}
	// Only a completed probe can advance the streak. An SSH backoff tick
	// repeats the previous result and must not count as another failure.
	if m.Status != "在线" {
		m.Failures = s.latest.Failures
		if !m.retryWait {
			m.Failures++
		}
	} else {
		m.Failures = 0
	}
	s.at, s.latest = at, m
	if m.Status != "在线" {
		s.count = 0
		s.write = 0
		return
	}
	s.samples[s.write] = point{at, int64(m.CPU), int64(m.Mem), int64(m.Ping), int64(m.Up), int64(m.Down)}
	s.write = (s.write + 1) % capacity
	s.count = min(capacity, s.count+1)
}

// Copy only unseen points. Marshal and send after releasing the lock.
func (f *feed) changes(last map[string]int64) map[string]*frame {
	f.RLock()
	defer f.RUnlock()
	out := map[string]*frame{}
	for id, s := range f.tracks {
		since := last[id]
		if since == s.at {
			continue
		}
		d := &frame{Metric: s.latest, At: s.at}
		n := 0
		for n < s.count && s.samples[(s.write-1-n+capacity)%capacity][0] > since {
			n++
		}
		if n > 0 {
			d.Samples = make([]point, n)
			for i := range n {
				d.Samples[i] = s.samples[(s.write-n+i+capacity)%capacity]
			}
		}
		out[id] = d
		last[id] = s.at
	}
	for id := range last {
		if f.tracks[id] == nil {
			out[id] = nil
			delete(last, id)
		}
	}
	return out
}

const collect = `LC_ALL=C; export LC_ALL
awk '/^cpu /{print sprintf("%.0f",$5+$6),sprintf("%.0f",$2+$3+$4+$5+$6+$7+$8+$9);exit}' /proc/stat
awk '/MemTotal:/{t=$2}/MemAvailable:/{a=$2} END{print int(100-100*a/t)}' /proc/meminfo
df -Pk / | awk 'NR==2{print $5+0}'
awk 'NR>2 && $1!="lo:"{r+=$2;t+=$10}END{printf "%.0f %.0f\n",r,t}' /proc/net/dev
cut -d. -f1 /proc/uptime`

const readEgress = `
dev=$(awk '$2=="00000000" && $8=="00000000" {print $1;exit}' /proc/net/route)
if [ -n "$dev" ] && [ -r "/sys/class/net/$dev/statistics/tx_bytes" ];then
  awk '$1=="btime"{print $2}' /proc/stat
  cat "/sys/class/net/$dev/statistics/tx_bytes"
fi
true`

func measure(s Server, prev sample, shared bool) (Metric, sample) {
	s.Tariff = nil                      // A rate adjustment should not interrupt an SSH monitor.
	s.PublicIPv4, s.PublicIPv6 = "", "" // DNS choices do not change the SSH connection.
	sig := sha256.Sum256([]byte(encode(s)))
	if sig != prev.config {
		if prev.client != nil {
			prev.client.Close()
		}
		prev = sample{}
	}
	c := prev.client
	var e error
	m := Metric{Status: "SSH 异常"}
	// Reuse the authenticated peer address instead of opening another TCP socket when ping succeeds.
	if c != nil {
		m.Ping = pingIPv4(c.RemoteAddr().(*net.TCPAddr).IP)
		m.ICMP = m.Ping > 0
	}
	if !m.ICMP {
		start := time.Now()
		conn, err := net.DialTimeout("tcp", address(s), 2*time.Second)
		if err != nil {
			if c == nil {
				return Metric{Status: "离线"}, sample{}
			}
			// A working SSH session is stronger evidence than a failed new connection.
		} else {
			m.Ping = max(1, int(time.Since(start).Milliseconds()))
			ip := conn.RemoteAddr().(*net.TCPAddr).IP
			conn.Close()
			if c == nil {
				if ms := pingIPv4(ip); ms > 0 {
					m.Ping = ms
					m.ICMP = true
				}
			}
		}
	}
	if c == nil {
		if time.Now().Before(prev.retry) {
			m.retryWait = true
			return m, prev
		}
		c, e = connect(s, nil)
		if e != nil {
			return m, sample{config: sig, retry: time.Now().Add(time.Minute)}
		}
	}
	cmd := collect
	if shared {
		cmd += readEgress
	}
	raw, e := run(c, cmd, 3*time.Second)
	m.Status = "采集异常"
	keep := false
	defer func() {
		if !keep {
			c.Close()
		}
	}()
	if e != nil {
		return m, sample{}
	}
	x := sample{at: time.Now(), client: c, config: sig}
	reader := strings.NewReader(raw)
	if _, e = fmt.Fscan(reader, &x.idle, &x.total, &m.Mem, &m.Disk, &x.rx, &x.tx, &m.Uptime); e != nil {
		return m, sample{}
	}
	if shared {
		if _, err := fmt.Fscan(reader, &x.boot, &x.txBytes); err != nil {
			x.boot = 0
		}
	}
	m.Status = "在线"
	dt := x.at.Sub(prev.at).Seconds()
	if x.total > prev.total {
		m.CPU = max(0, min(100, int(100*(1-(x.idle-prev.idle)/(x.total-prev.total)))))
	}
	if !prev.at.IsZero() {
		m.Down = max(0, int((x.rx-prev.rx)/dt/1024))
		m.Up = max(0, int((x.tx-prev.tx)/dt/1024))
	}
	keep = true
	return m, x
}
func simulated(i int, at time.Time) Metric {
	j := i % 6
	if j == 5 {
		return Metric{Status: "离线"}
	}
	// Keep the demo's uptime monotonic at midnight.
	t := at.Unix()
	burst := 0
	if rand.IntN(8) == 0 {
		burst = 12
	}
	return Metric{Status: "在线", Egress: &MonthTraffic{Month: at.UTC().Format("2006-01"), Bytes: int64(10+j*5) << 30}, ICMP: true, Ping: []int{42, 68, 55, 163, 196}[j] + rand.IntN(5),
		CPU: []int{22, 53, 9, 73, 32}[j] + rand.IntN(10) + burst,
		Mem: []int{43, 64, 24, 82, 51}[j] + rand.IntN(4), Disk: []int{32, 48, 17, 65, 33}[j],
		Up: rand.IntN(650) + burst*75, Down: rand.IntN(2100) + 400 + burst*200,
		Uptime: int(t-demoStart) + []int{23, 14, 8, 42, 19}[j]*86400}
}

var demoStart = time.Now().Unix() - 16800

func demoFrame(servers []Server, now time.Time) {
	for i, s := range servers {
		if n, _ := strconv.Atoi(s.ID); n > 0 {
			i = n - 1
		}
		live.RLock()
		fresh := live.tracks[s.ID] == nil
		live.RUnlock()
		if fresh {
			for j := capacity - 1; j > 0; j-- {
				at := now.Add(-time.Duration(j) * interval)
				live.record(s.ID, simulated(i, at), at.UnixMilli())
			}
		}
		live.record(s.ID, simulated(i, now), now.UnixMilli())
	}
}
func monitor() {
	tick := time.NewTicker(interval)
	defer tick.Stop()
	// A job owns its SSH session until it reports back. A slow host never
	// holds back publication of other samples and cannot queue duplicates.
	type result struct {
		id string
		m  Metric
		x  sample
	}
	done := make(chan result, 4)
	pending := make(map[string]bool)
	samples := map[string]sample{}
	var queue []string
	var known map[string]bool
	meters := map[string]*egressMeter{}
	var shared map[string]bool
	poll := func() {
		shared = map[string]bool{}
		for _, s := range list[Script]("scripts") {
			for _, id := range s.Shared {
				shared[id] = true
			}
		}
		for id := range meters {
			if !shared[id] {
				delete(meters, id)
			}
		}
		servers := list[Server]("servers")
		known = make(map[string]bool, len(servers))
		for _, s := range servers {
			known[s.ID] = true
			if !demo && !pending[s.ID] {
				queue = append(queue, s.ID)
				pending[s.ID] = true
			}
		}
		live.Lock()
		current := make(map[string]Metric, len(live.tracks))
		for id, s := range live.tracks {
			if !known[id] {
				delete(live.tracks, id)
			} else {
				current[id] = s.latest
			}
		}
		live.Unlock()
		for id, x := range samples {
			if !known[id] {
				if x.client != nil {
					x.client.Close()
				}
				delete(samples, id)
			}
		}
		if demo {
			demoFrame(servers, time.Now())
		}
		syncNotices(current)
	}
	poll()
	active := 0
	for {
		for active < 4 && len(queue) > 0 {
			id := queue[0]
			queue = queue[1:]
			if !known[id] {
				delete(pending, id)
				continue
			}
			prev := samples[id]
			delete(samples, id)
			active++
			go func(track bool) {
				r := result{id: id}
				defer func() {
					if recover() != nil {
						if prev.client != nil {
							prev.client.Close()
						}
						r.m.Status = "采集异常"
						fmt.Println("monitor skipped", id)
					}
					done <- r
				}()
				r.m, r.x = measure(server(id), prev, track)
			}(shared[id])
		}
		select {
		case r := <-done:
			active--
			delete(pending, r.id)
			if known[r.id] {
				samples[r.id] = r.x
				if shared[r.id] && r.x.boot > 0 && r.x.txBytes >= 0 {
					if meters[r.id] == nil {
						meters[r.id] = loadMeter(r.id)
					}
					r.m.Egress = meters[r.id].record(r.id, r.x.boot, r.x.txBytes, r.x.at)
				}
				live.record(r.id, r.m, time.Now().UnixMilli())
			} else if r.x.client != nil {
				r.x.client.Close()
			}
		case <-tick.C:
			poll()
		}
	}
}

func events(w W, r R) {
	t := token(r)
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("X-Accel-Buffering", "no")
	tick := time.NewTicker(interval)
	defer tick.Stop()
	last := map[string]int64{}
	var sent int64
	ctrl := http.NewResponseController(w)
	for valid(r.Context(), t) {
		delta := live.changes(last)
		ctrl.SetWriteDeadline(time.Now().Add(10 * time.Second))
		if v := revision.Load(); v != sent {
			if _, err := fmt.Fprintf(w, "event: revision\ndata: %d\n\n", v); err != nil {
				return
			}
			sent = v
		}
		if _, e := fmt.Fprintf(w, "id: %d\ndata: %s\n\n", time.Now().UnixMilli(), encode(delta)); e != nil {
			return
		}
		if ctrl.Flush() != nil {
			return
		}
		select {
		case <-r.Context().Done():
			return
		case <-tick.C:
		}
	}
}
