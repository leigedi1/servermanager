import { useId } from "react";

// Each illustration is a small inline vector. The wallet follows the user's accent.
const combinations = [
  ["#0a977e", "#36c7ab", "#a2fbe2"],
  [
    "var(--solid)",
    "color-mix(in srgb,var(--brand) 75%,white)",
    "color-mix(in srgb,var(--brand) 38%,white)",
  ],
  ["#e18112", "#ffb353", "#ffe19b"],
  ["#d84664", "#ff7480", "#ffc0bb"],
];
export function Illustration({ index }: { index: number }) {
  const [base, mid, glow] = combinations[index];
  const uid = useId();
  const fill = (n: number) => "url(#" + uid + n + ")";
  return (
    <svg aria-hidden className="art" viewBox="0 0 110 96" fill="none">
      <defs>
        {[
          [glow, mid],
          [mid, base],
          ["#ffffff", glow],
          [glow, base],
          ["#ffffff", "#f2f4ff"],
        ].map(([from, to], i) => (
          <linearGradient id={uid + i} key={i} x1="0" y1="0" x2="0.7" y2="1">
            <stop stopColor={from} />
            <stop offset="1" stopColor={to} />
          </linearGradient>
        ))}
        <radialGradient id={uid + "shadow"}>
          <stop stopColor={mid} stopOpacity=".42" />
          <stop offset="1" stopColor={mid} stopOpacity="0" />
        </radialGradient>
      </defs>
      <ellipse
        cx="57"
        cy="82"
        rx="48"
        ry="12"
        fill={"url(#" + uid + "shadow)"}
      />
      {index === 0 && (
        <g>
          {[28, 10, -8].map((dy, i) => (
            <g key={dy} transform={"translate(0 " + dy + ")"}>
              <path
                d="M21 37v10q0 3 4 5l26 12q4 2 8 0l26-12q4-2 4-5V37"
                fill={fill(1)}
              />
              <path
                d="M55 52v13q2 0 4-1l26-12q4-2 4-5V37Z"
                fill={base}
                opacity=".58"
              />
              <path
                d="M24 34 50 22q5-2 10 0l26 12q7 3 0 7L60 53q-5 2-10 0L24 41q-7-4 0-7Z"
                fill={fill(i === 2 ? 2 : 0)}
                stroke={glow}
              />
              <path
                d="m29 47 11 5"
                stroke="white"
                strokeOpacity=".88"
                strokeWidth="2.7"
                strokeLinecap="round"
              />
              <circle cx="78" cy="50" r="1.7" fill="white" />
              <circle cx="83" cy="47.5" r="1.7" fill={glow} />
            </g>
          ))}
          <path d="m44 29 11-5 11 5-11 5Z" fill={mid} opacity=".8" />
        </g>
      )}
      {index === 1 && (
        <g transform="rotate(-9 55 50)">
          <rect x="20" y="25" width="67" height="49" rx="10" fill={fill(1)} />
          <rect
            x="29"
            y="19"
            width="51"
            height="42"
            rx="6"
            transform="rotate(-12 29 19)"
            fill={fill(0)}
            stroke={glow}
          />
          <rect x="27" y="22" width="53" height="42" rx="6" fill={fill(4)} />
          <path
            d="M17 35q0-7 8-7h56q7 0 7 9v33q0 8-8 8H26q-9 0-9-8Z"
            fill={fill(1)}
          />
          <rect x="17" y="29" width="66" height="47" rx="9" fill={fill(0)} />
          <path
            d="M20 34q2-4 7-4h48"
            stroke="white"
            strokeOpacity=".65"
            strokeWidth="2"
          />
          <path
            d="M91 46H70a10 10 0 1 0 0 20h18q4 0 4-4V46"
            fill={base}
            opacity=".65"
          />
          <rect x="60" y="42" width="32" height="20" rx="9" fill={fill(4)} />
          <circle cx="70" cy="52" r="3.4" fill={base} />
          <path
            d="M28 65h15"
            stroke="white"
            strokeWidth="3"
            strokeLinecap="round"
            strokeOpacity=".8"
          />
        </g>
      )}
      {index === 2 && (
        <g transform="rotate(-9 55 50)">
          <rect x="23" y="21" width="63" height="59" rx="11" fill={fill(1)} />
          <rect x="18" y="18" width="63" height="59" rx="10" fill={fill(2)} />
          <path d="M18 39V28q0-10 10-10h43q10 0 10 10v11Z" fill={fill(1)} />
          {[34, 65].map((x) => (
            <g key={x}>
              <circle cx={x} cy="28" r="5" fill={base} />
              <rect
                x={x - 3}
                y="12"
                width="6"
                height="17"
                rx="3"
                fill={fill(4)}
              />
            </g>
          ))}
          {[30, 42, 54, 66].map((x) => (
            <path
              key={x}
              d={"M" + x + " 49h1m-1 12h1"}
              stroke={base}
              strokeOpacity=".55"
              strokeLinecap="round"
              strokeWidth="6"
            />
          ))}
          <circle cx="77" cy="68" r="18" fill={fill(1)} />
          <circle cx="77" cy="68" r="14" fill={fill(4)} />
          <path
            d="M77 59v9l6 4"
            stroke={base}
            strokeWidth="3.5"
            strokeLinecap="round"
          />
        </g>
      )}
      {index === 3 && (
        <g transform="rotate(9 55 50)">
          <path
            d="M54 13q4-2 8 0L88 24q4 1 4 6v15q0 25-31 41-3 2-7 0L42 77Z"
            fill={fill(1)}
          />
          <path
            d="M49 12q4-2 8 0L82 23q4 1 4 6v15q0 25-30 41-3 2-6 0Q20 68 20 44V29q0-5 4-6Z"
            fill={fill(3)}
            stroke={glow}
          />
          <path
            d="M53 19 79 30v14q0 21-26 35-26-14-26-35V30Z"
            fill={fill(1)}
            stroke={glow}
            strokeWidth="1.7"
          />
          <path
            d="M53 35v15"
            stroke="white"
            strokeWidth="7"
            strokeLinecap="round"
          />
          <circle cx="53" cy="61" r="3.7" fill="white" />
        </g>
      )}
    </svg>
  );
}

// An isolated decorative layer keeps the login form readable at narrow widths.
export function LoginSky() {
  return (
    <div className="loginSky" aria-hidden>
      <div className="orbits">
        {Array.from({ length: 5 }, (_, i) => (
          <div
            key={i}
            style={{
              transform: "rotate(-23deg) scale(" + (1 + i * 0.14) + ")",
            }}
          />
        ))}
      </div>
      {["server", "cloud"].map((node, i) => (
        <svg
          key={node}
          viewBox="0 0 230 210"
          className={"skyNode " + node}
          fill="none"
        >
          <defs>
            <linearGradient id={node + "Side"} x1="0" x2=".9" y1="0" y2=".4">
              <stop stopColor="var(--light)" />
              <stop offset=".6" stopColor="var(--solid)" />
              <stop offset="1" stopColor="var(--light)" />
            </linearGradient>
            <linearGradient id={node + "Top"} x1="0" x2=".45" y1="0" y2="1">
              <stop stopColor="white" />
              <stop offset="1" stopColor="var(--light)" />
            </linearGradient>
            <linearGradient id={node + "Face"} x1=".65" x2=".15" y1="0" y2="1">
              <stop stopColor="white" />
              <stop offset="1" stopColor="var(--light)" />
            </linearGradient>
          </defs>
          <g stroke="var(--accent)" strokeOpacity=".35">
            <ellipse cx="115" cy="146" rx="108" ry="47" strokeDasharray="3 6" />
            <ellipse cx="115" cy="146" rx="92" ry="39" />
            <ellipse
              cx="115"
              cy="146"
              rx="73"
              ry="31"
              fill="var(--accent)"
              fillOpacity=".06"
            />
          </g>
          <g className="drift">
            {(i ? [8] : [12, -10, -32]).map((offset, j) => (
              <g key={j} transform={"translate(0 " + offset + ")"}>
                <path
                  d="M54 115v12q0 6 6 9l46 21q9 4 18 0l46-21q6-3 6-9v-12"
                  fill={"url(#" + node + "Side)"}
                />
                <path
                  d="M60 109 106 88q9-4 18 0l46 21q12 6 0 12l-46 21q-9 4-18 0l-46-21q-12-6 0-12Z"
                  fill={"url(#" + node + "Top)"}
                  stroke="white"
                  strokeWidth="1.3"
                />
                <path
                  d="m65 130 18 8"
                  stroke="white"
                  strokeWidth="3"
                  strokeLinecap="round"
                />
                <circle cx="154" cy="134" r="2" fill="white" />
                <circle cx="162" cy="130" r="2" fill="white" />
              </g>
            ))}
            {i ? (
              <g transform="rotate(-12 110 86)">
                <path
                  d="M82 118a20 20 0 0 1-8-39 32 32 0 0 1 61-10 25 25 0 0 1 1 49Z"
                  fill={"url(#" + node + "Side)"}
                />
                <path
                  d="M78 113a20 20 0 0 1-8-39 32 32 0 0 1 61-10 25 25 0 0 1 1 49Z"
                  fill={"url(#" + node + "Face)"}
                  stroke="white"
                  strokeWidth="1.6"
                />
              </g>
            ) : (
              <path
                d="M95 83 115 74 135 83 115 92Z"
                stroke="white"
                strokeWidth="2.5"
              />
            )}
          </g>
          <path
            d="m42 55 2-8 2 8 8 2-8 2-2 8-2-8-8-2Z M174 30l3-12 3 12 12 3-12 3-3 12-3-12-12-3Z"
            fill="var(--light)"
          />
          <circle cx="197" cy="76" r="4.5" fill="var(--accent)" opacity=".6" />
        </svg>
      ))}
    </div>
  );
}
