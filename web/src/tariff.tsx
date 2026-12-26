import { useState } from "react";
import { ChevronRight, Pencil, Plus, Save } from "lucide-react";
import {
  api,
  money,
  monthlyCompute,
  monthlyFixed,
  type Props,
  type Server,
  type Tariff,
} from "./model";

const periods = { hour: "小时", month: "月", year: "年" };
const currency = (t: Tariff, amount: number) => money(amount * 100, t.Currency);
const price = (t: Tariff, n: number) =>
  n.toLocaleString("en-US", {
    style: "currency",
    currency: t.Currency,
    currencyDisplay: "narrowSymbol",
    maximumFractionDigits: 9,
  });
function outbound(t: Tariff) {
  return t.Egress === null ? "未设置" : price(t, t.Egress) + "/" + t.Unit;
}
function Fixed({ t }: { t?: Tariff }) {
  if (!t || t.Pending)
    return <span className="pill orange">{t ? "待核实" : "未设置"}</span>;
  return (
    <b className="whitespace-nowrap">
      {currency(t, monthlyFixed(t))}
      <small> / 月</small>
    </b>
  );
}

export function TariffSummary({ data, open }: Props) {
  if (!data.Servers.length) return null;
  const totals = new Map<string, number>();
  let count = 0;
  for (const { Tariff: t } of data.Servers) {
    if (!t || t.Pending) continue;
    totals.set(t.Currency, (totals.get(t.Currency) ?? 0) + monthlyFixed(t));
    count++;
  }
  return (
    <section className="surface tariff-list mb-5">
      <header className="flex flex-wrap gap-3 items-center justify-between">
        <div>
          <h2>服务器基本资费</h2>
          <small>
            已计入 {count} / {data.Servers.length} 台 · 按每月 730
            小时估算，未含出站流量，不扣减账户余额
          </small>
        </div>
        <div className="flex gap-3 flex-wrap">
          {Array.from(totals, ([c, total]) => (
            <div key={c}>
              <strong>{money(total * 100, c)}</strong> <small>{c} / 月</small>
            </div>
          ))}
        </div>
      </header>
      {data.Servers.map((s) => {
        const t = s.Tariff;
        return (
          <button
            key={s.ID}
            onClick={() => open("基本资费", s.ID)}
            className="tariff-row"
          >
            <span className="min-w-0">
              <b className="block truncate">{s.Name}</b>
              <small className="block truncate">
                {[s.Region.split(" · ")[0], s.Spec.split(" · ")[0]]
                  .filter(Boolean)
                  .join(" · ")}
              </small>
            </span>
            <span className="tariff-disk truncate">{t?.DiskName || "—"}</span>
            <span className="tariff-net">
              <span className="block truncate">{t?.Network || "出站流量"}</span>
              <small>{t && !t.Pending ? outbound(t) : "—"}</small>
            </span>
            <span className="text-right">
              <Fixed t={t} />
            </span>
            <ChevronRight size={16} />
          </button>
        );
      })}
    </section>
  );
}

function Breakdown({ t }: { t: Tariff }) {
  return (
    <>
      {!t.Pending && (
        <dl className="tariff-costs">
          <dt>
            实例 / 套餐 · {price(t, t.Compute)}/{periods[t.Period]}
          </dt>
          <dd>{currency(t, monthlyCompute(t))}</dd>
          <dt>{t.DiskName || "磁盘"}</dt>
          <dd>{currency(t, t.Disk)}</dd>
          <dt>公网 IPv4</dt>
          <dd>{currency(t, t.IPv4)}</dd>
          <dt>出站 · {t.Network || "单价"}</dt>
          <dd>{outbound(t)}</dd>
        </dl>
      )}
      {t.Note && (
        <small className="block whitespace-pre-line leading-relaxed">
          {t.Note}
        </small>
      )}
    </>
  );
}

export function TariffCard({ s, p }: { s: Server; p: Props }) {
  return (
    <button
      className="info stack text-left"
      onClick={() => p.open("基本资费", s.ID)}
    >
      <span className="flex gap-2 items-center">
        <b className="mr-auto">基本资费</b>
        <Fixed t={s.Tariff} />
        {s.Tariff ? <Pencil size={15} /> : <Plus size={15} />}
      </span>
      {s.Tariff && <Breakdown t={s.Tariff} />}
    </button>
  );
}

export function TariffEditor({ s, p }: { s: Server; p: Props }) {
  const [t, set] = useState<Tariff>(
    s.Tariff ?? {
      Currency: "USD",
      Period: "month",
      Compute: 0,
      DiskName: "",
      Disk: 0,
      IPv4: 0,
      Network: "",
      Egress: null,
      Unit: "GB",
      Note: "",
      Pending: false,
    },
  );
  const [busy, wait] = useState(false);
  function amount(key: "Compute" | "Disk" | "IPv4" | "Egress", label: string) {
    return (
      <label className="field">
        {label}
        <input
          type="number"
          min="0"
          max="1000000000"
          step="any"
          required={key !== "Egress" && !t.Pending}
          defaultValue={t[key] ?? ""}
          placeholder={key === "Egress" ? "未设置" : "0"}
          onChange={(e) =>
            set({
              ...t,
              [key]:
                key === "Egress" && !e.target.value
                  ? null
                  : Number(e.target.value),
            })
          }
        />
      </label>
    );
  }
  async function save() {
    wait(true);
    try {
      await api("save", { Kind: "tariffs", ID: s.ID, Server: { Tariff: t } });
      await p.refresh();
      p.open("");
      p.toast("已保存基本资费");
    } catch (e) {
      p.toast(String(e));
    } finally {
      wait(false);
    }
  }
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy) save();
      }}
    >
      <div>
        <h2>{s.Name}</h2>
        <small>{[s.Region, s.Spec].filter(Boolean).join(" · ")}</small>
      </div>
      <div className="info">
        <div className="flex items-center justify-between mb-2">
          <b>固定费用估算</b>
          <Fixed t={t} />
        </div>
        <small>
          每月按 730 小时折算，年费按 12
          个月平摊。出站流量另计，套餐已含的项目填 0。
        </small>
      </div>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={t.Pending}
          onChange={(e) => set({ ...t, Pending: e.target.checked })}
        />
        资费待核实，暂不计入合计
      </label>
      <div className="pair">
        <label className="field">
          币种
          <select
            value={t.Currency}
            onChange={(e) => set({ ...t, Currency: e.target.value })}
          >
            {["USD", "CNY", "EUR"].map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        </label>
        <label className="field">
          实例 / 套餐计费周期
          <select
            value={t.Period}
            onChange={(e) =>
              set({ ...t, Period: e.target.value as Tariff["Period"] })
            }
          >
            {Object.entries(periods).map(([v, name]) => (
              <option value={v} key={v}>
                按{name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="pair">
        {amount("Compute", "实例 / 套餐单价（每" + periods[t.Period] + "）")}
        {amount("IPv4", "公网 IPv4 月费")}
      </div>
      <div className="pair">
        <label className="field">
          磁盘类型及容量
          <input
            maxLength={80}
            value={t.DiskName}
            onChange={(e) => set({ ...t, DiskName: e.target.value })}
          />
        </label>
        {amount("Disk", "磁盘月费")}
      </div>
      <label className="field">
        网络类型
        <input
          maxLength={80}
          value={t.Network}
          onChange={(e) => set({ ...t, Network: e.target.value })}
        />
      </label>
      <div className="pair">
        {amount("Egress", "出站首档单价")}
        <label className="field">
          计费单位
          <select
            value={t.Unit}
            onChange={(e) =>
              set({ ...t, Unit: e.target.value as Tariff["Unit"] })
            }
          >
            <option>GB</option>
            <option>GiB</option>
          </select>
        </label>
      </div>
      <label className="field">
        计费说明与优惠
        <textarea
          rows={4}
          maxLength={1000}
          value={t.Note}
          onChange={(e) => set({ ...t, Note: e.target.value })}
        />
      </label>
      <button className="btn primary" disabled={busy}>
        <Save />
        保存资费
      </button>
    </form>
  );
}
