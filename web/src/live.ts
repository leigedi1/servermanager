import { useEffect, useState } from "react";
import { api, type Metric } from "./model";

type Metrics = Record<string, Metric>;
type Delta = Record<
  string,
  (Omit<Metric, "Samples"> & Partial<Pick<Metric, "Samples">>) | null
>;

function merge(prev: Metrics, delta: Delta, stamp: number): Metrics {
  const next = { ...prev };
  for (const [id, m] of Object.entries(delta)) {
    if (!m) {
      delete next[id];
      continue;
    }
    const last = prev[id];
    const samples =
      m.Status === "在线"
        ? [...(last?.Samples || []), ...(m.Samples || [])].slice(-76)
        : [];
    next[id] = { ...m, Samples: samples };
  }
  for (const [id, m] of Object.entries(next)) {
    if (stamp - m.At > 16000 && !m.Stale) next[id] = { ...m, Stale: true };
  }
  return next;
}

export function useLive(enabled: boolean) {
  const [revision, setRevision] = useState(0);
  const [state, set] = useState({
    connected: false,
    stamp: 0,
    metrics: {} as Metrics,
  });
  useEffect(() => {
    if (!enabled) return;
    let stopped = false,
      attempt = 0,
      timer = 0,
      es: EventSource | undefined;
    function schedule() {
      if (stopped) return;
      clearTimeout(timer);
      es?.close();
      es = undefined;
      set((s) => (s.connected ? { ...s, connected: false } : s));
      timer = window.setTimeout(
        connect,
        Math.min(15000, 1000 * 2 ** attempt++),
      );
    }
    function connect() {
      if (stopped) return;
      clearTimeout(timer);
      es?.close();
      const stream = new EventSource("/api/events");
      es = stream;
      stream.addEventListener("revision", (event) => {
        if (!stopped && stream === es) setRevision(Number(event.data));
      });
      let first = true;
      timer = window.setTimeout(schedule, 16000);
      stream.onmessage = (e) => {
        if (stopped || es !== stream) return;
        const stamp = Number(e.lastEventId) || Date.now();
        const fresh = first;
        try {
          const delta: Delta = JSON.parse(e.data);
          set((prev) => ({
            connected: true,
            stamp,
            metrics: merge(fresh ? {} : prev.metrics, delta, stamp),
          }));
        } catch {
          schedule();
          return;
        }
        first = false;
        attempt = 0;
        clearTimeout(timer);
        timer = window.setTimeout(schedule, 16000);
      };
      stream.onerror = () => {
        if (stopped || es !== stream) return;
        // A revoked session must return to login; a transport interruption must not discard edits.
        if (attempt === 0 || stream.readyState === EventSource.CLOSED) {
          api("login")
            .then((l) => {
              if (!stopped && !l.Logged) location.reload();
            })
            .catch(() => {});
        }
        schedule();
      };
    }
    function offline() {
      schedule();
    }
    connect();
    window.addEventListener("online", connect);
    window.addEventListener("offline", offline);
    return () => {
      stopped = true;
      clearTimeout(timer);
      es?.close();
      window.removeEventListener("online", connect);
      window.removeEventListener("offline", offline);
    };
  }, [enabled]);
  return { ...state, revision };
}
