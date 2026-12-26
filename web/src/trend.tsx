import { useId, useState } from "react";
import { Activity, ArrowDown, ArrowUp } from "lucide-react";
import { rate, timeLabel, type Point, type Metric } from "./model";

const series = [
  { label: "CPU", keys: [1], format: (v: number) => v + "%" },
  { label: "内存", keys: [2], format: (v: number) => v + "%" },
  { label: "网络", keys: [4, 5], format: rate },
  { label: "延迟", keys: [3], format: (v: number) => v + " ms" },
];
function plot(
  points: Point[],
  key: number,
  top: number,
  width: number,
  height: number,
) {
  const start = points[0][0];
  const span = points[points.length - 1][0] - start || 1;
  const x = (p: Point) => Math.round(((p[0] - start) * width) / span);
  const y = (p: Point) => height - (height * p[key]) / top;
  // Split lines when the collector missed samples. Never draw across an outage.
  let line = "",
    area = "";
  for (let i = 0; i < points.length; i++) {
    const p = points[i],
      px = x(p),
      py = y(p).toFixed(1);
    if (!i || p[0] - points[i - 1][0] > 16000) {
      line += "M" + px + " " + py;
      area += "M" + px + " " + height + "L" + px + " " + py;
    } else {
      const l = "L" + px + " " + py;
      line += l;
      area += l;
    }
    if (!points[i + 1] || points[i + 1][0] - p[0] > 16000)
      area += "L" + px + " " + height + "Z";
  }
  return { line, area, x, y };
}

export function Spark({ m }: { m: Metric }) {
  const points = m.Samples.slice(-26);
  if (points.length < 2) return null;
  const top = Math.max(1, ...points.map((p) => Math.max(p[4], p[5]))) * 1.1;
  return (
    <svg className="spark" viewBox="0 0 80 28" aria-hidden>
      {[5, 4].map((k) => {
        const { line, area } = plot(points, k, top, 80, 26);
        return (
          <g key={k} color={k === 4 ? "var(--accent)" : "var(--ok)"}>
            <path d={area} fill="currentColor" opacity=".09" />
            <path
              d={line}
              stroke="currentColor"
              fill="none"
              strokeWidth="1.6"
              strokeLinejoin="round"
            />
          </g>
        );
      })}
    </svg>
  );
}

function duration(ms: number) {
  const sec = Math.max(1, Math.round(ms / 1000));
  if (sec < 60) return sec + " 秒";
  return (
    Math.floor(sec / 60) + " 分钟" + (sec % 60 ? " " + (sec % 60) + " 秒" : "")
  );
}
export function Trend({ m }: { m?: Metric }) {
  const id = useId();
  const [mode, pick] = useState(0),
    [cursor, point] = useState<number | null>(null);
  const points = m?.Samples || [],
    last = points.at(-1);
  const { keys, format } = series[mode];
  if (!last) return null;
  const top =
    mode < 2
      ? 100
      : Math.ceil(
          Math.max(1, ...points.flatMap((p) => keys.map((k) => p[k]))) * 1.15,
        );
  const start = points[0][0];
  const shown =
    cursor === null
      ? last
      : points.reduce((a, b) =>
          Math.abs(b[0] - cursor) < Math.abs(a[0] - cursor) ? b : a,
        );
  const current =
    mode === 2 ? (
      <>
        {" "}
        <ArrowUp />
        {rate(shown[4])} <ArrowDown />
        {rate(shown[5])}
      </>
    ) : (
      format(shown[keys[0]])
    );
  return (
    <section className="trend">
      <div className="flex gap-2 items-center">
        <Activity size={16} />
        <b>负载趋势</b>
        <small className="ml-auto">
          {m?.Stale
            ? "采样延迟"
            : points.length < 2
              ? "等待下一次采样"
              : "最近 " + duration(last[0] - start)}
        </small>
      </div>
      <div className="trendTabs">
        {series.map((s, i) => (
          <button
            key={s.label}
            aria-pressed={mode === i}
            onClick={() => pick(i)}
          >
            {s.label}
          </button>
        ))}
      </div>
      <div className="reading">
        <b>{current}</b>
        <small>{timeLabel(shown[0])}</small>
      </div>
      {points.length > 1 && (
        <>
          <svg
            className="plot"
            viewBox="0 -5 400 115"
            preserveAspectRatio="none"
            role="img"
            aria-label={series[mode].label + " 历史趋势"}
            onPointerLeave={() => point(null)}
            onPointerMove={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              point(
                start +
                  ((last[0] - start) * (e.clientX - rect.left)) / rect.width,
              );
            }}
          >
            {[0, 33, 66, 100].map((y) => (
              <path
                key={y}
                d={"M0 " + y + "h400"}
                stroke="var(--border)"
                strokeDasharray="3 4"
              />
            ))}
            {keys.map((k) => {
              const { x, y, area, line } = plot(points, k, top, 400, 100);
              return (
                <g key={k} color={k === 5 ? "var(--ok)" : "var(--accent)"}>
                  <defs>
                    <linearGradient id={id + k} x1="0" y1="0" x2="0" y2="1">
                      <stop stopColor="currentColor" stopOpacity=".22" />
                      <stop
                        offset="1"
                        stopColor="currentColor"
                        stopOpacity=".02"
                      />
                    </linearGradient>
                  </defs>
                  <path d={area} fill={"url(#" + id + k + ")"} />
                  <path
                    d={line}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinejoin="round"
                  />
                  {cursor !== null && (
                    <path
                      d={"M" + x(shown) + " 0v100"}
                      stroke="currentColor"
                      opacity=".4"
                    />
                  )}
                  <circle
                    cx={x(shown)}
                    cy={y(shown)}
                    r="4"
                    fill="currentColor"
                    stroke="var(--paper)"
                    strokeWidth="1.5"
                  />
                </g>
              );
            })}
          </svg>
          <div className="flex justify-between">
            <small>{timeLabel(start)}</small>
            <small>{timeLabel(last[0])}</small>
          </div>
        </>
      )}
    </section>
  );
}
