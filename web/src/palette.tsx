import { useState } from "react";
import { Check } from "lucide-react";
const options = [
  ["鸢尾紫", "#6054e8"],
  ["海蓝", "#2363d8"],
  ["松绿", "#087961"],
  ["青碧", "#08778c"],
  ["玫红", "#bf376a"],
  ["琥珀", "#ad550e"],
];
function apply(color: string) {
  const style = document.documentElement.style;
  style.setProperty("--brand", color);
  const rgb = [1, 3, 5]
    .map((i) => parseInt(color.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  const l = rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
  style.setProperty(
    "--solid",
    l > 0.18
      ? "color-mix(in srgb,var(--brand) " +
          Math.round(42 / Math.sqrt(l)) +
          "%,black)"
      : color,
  );
  style.setProperty(
    "--light",
    l < 0.35 ? "color-mix(in srgb,var(--brand) 53%,white)" : color,
  );
}
const initial = localStorage.deckColor || options[0][1];
apply(initial);
export function Palette() {
  const [color, set] = useState(localStorage.deckColor || initial);
  function pick(c: string) {
    set(c);
    apply(c);
    localStorage.deckColor = c;
  }
  return (
    <section className="surface stack palette">
      <div>
        <h2>页面配色</h2>
        <small>即时预览，自动保存在当前浏览器，适配深浅模式。</small>
      </div>
      <div className="flex gap-3 flex-wrap">
        {options.map(([name, c]) => (
          <button
            key={c}
            title={name}
            aria-label={name}
            aria-pressed={color === c}
            onClick={() => pick(c)}
            style={{ background: c }}
          >
            {color === c && <Check size={17} />}
          </button>
        ))}
      </div>
      <label className="flex gap-3 items-center">
        自定义颜色
        <input
          type="color"
          value={color}
          onChange={(e) => pick(e.target.value)}
        />
        <code>{color}</code>
        <button className="btn ml-auto" onClick={() => pick(options[0][1])}>
          恢复默认
        </button>
      </label>
    </section>
  );
}
