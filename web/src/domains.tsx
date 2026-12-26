import { useEffect, useState } from "react";
import {
  ArrowUpRight,
  CalendarClock,
  ChevronRight,
  Cloud,
  Copy,
  Globe2,
  Layers3,
  Link2,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Search,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import {
  api,
  days,
  left,
  money,
  type DNSRecord,
  type Domain,
  type Props,
} from "./model";
import "./domains.css";

const blank: Domain = {
  ID: "",
  Version: "",
  Name: "",
  Registrar: "",
  End: "",
  Currency: "CNY",
  Renewal: null,
  RenewURL: "",
  AutoRenew: false,
  Notes: "",
};
const fee = (d: Domain) =>
  d.Renewal === null ? "未填写" : money(d.Renewal, d.Currency);
const remaining = (d: Domain) => (d.End ? days(d) : Infinity);
function Expiry({ d }: { d: Domain }) {
  const n = remaining(d);
  return d.End ? (
    <span className={"pill " + (n < 7 ? "red" : n < 30 ? "orange" : "mint")}>
      <CalendarClock size={13} />
      {left(d)}
    </span>
  ) : (
    <small>到期日待填</small>
  );
}
function RenewalLink({ d }: { d: Domain }) {
  return d.RenewURL ? (
    <a
      className="btn"
      target="_blank"
      rel="noopener noreferrer"
      href={d.RenewURL}
    >
      去续费
      <ArrowUpRight />
    </a>
  ) : null;
}
export function Domains(p: Props) {
  const [query, search] = useState(""),
    [filter, choose] = useState(0);
  const { Domains: domains, DNS, Cloudflare } = p.data;
  const groups = [
    domains,
    domains.filter((d) => remaining(d) >= 0 && remaining(d) < 30),
    domains.filter((d) => remaining(d) < 0),
  ];
  const matches = groups[filter]
    .filter((d) =>
      [d.Name, d.Registrar, d.Notes]
        .join(" ")
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
    )
    .sort(
      (a, b) => remaining(a) - remaining(b) || a.Name.localeCompare(b.Name),
    );
  return (
    <div className="stack">
      <div className="surface cf-strip">
        <span className="domain-icon cf-icon">
          <Cloud size={22} />
        </span>
        <div className="flex-1">
          <b>Cloudflare DNS</b>{" "}
          <span className={"pill " + (Cloudflare ? "mint" : "muted")}>
            {p.demo ? "演示" : Cloudflare ? "已连接 · 只读" : "未连接"}
          </span>
          <small className="block mt-1">
            {p.demo
              ? "演示模式仅展示模拟记录，不连接真实账户。"
              : Cloudflare
                ? "添加域名后自动获取解析，每 6 小时更新。"
                : "目前只查询根域名的公开记录。连接后可自动获取子域名、记录值和代理状态。"}
          </small>
        </div>
        <button className="btn" onClick={() => p.open("Cloudflare")}>
          <Link2 />
          {Cloudflare ? "管理连接" : "连接 Cloudflare"}
        </button>
      </div>
      <div className="domain-toolbar">
        <div className="domain-filters">
          {["全部域名", "30 天内", "已过期"].map((text, i) => (
            <button
              key={i}
              aria-pressed={filter === i}
              onClick={() => choose(i)}
            >
              {text} <span>{groups[i].length}</span>
            </button>
          ))}
        </div>
        <label className="search">
          <Search size={16} />
          <input
            type="search"
            value={query}
            onChange={(e) => search(e.target.value)}
            placeholder="搜索域名、注册商或备注"
            aria-label="搜索域名"
          />
        </label>
      </div>
      <section className="surface domain-table">
        {matches.length > 0 && (
          <div className="domain-row domain-head">
            <span>域名 / 注册商</span>
            <span>DNS 记录</span>
            <span>续费金额</span>
            <span>到期日期 ↑</span>
            <span />
          </div>
        )}
        {matches.map((d) => {
          const info = DNS[d.ID];
          return (
            <button
              key={d.ID}
              className="domain-row"
              onClick={() => p.open("域名", d.ID)}
            >
              <span className="flex items-center gap-3 min-w-0 domain-id">
                <span className="domain-icon">
                  <Globe2 size={18} />
                </span>
                <span className="min-w-0">
                  <b className="block truncate">{d.Name}</b>
                  <small className="block truncate">
                    {d.Registrar || "未填注册商"}
                  </small>
                </span>
              </span>
              <span className="domain-sync">
                {!info?.Checked ? (
                  "同步中…"
                ) : info.Error ? (
                  <span className="orange">同步异常</span>
                ) : (
                  info.Count + " 条记录"
                )}
                <small className="block">{info?.Source || "DNS"}</small>
              </span>
              <span className="domain-fee">
                {fee(d)}
                <small className="block">
                  {d.AutoRenew ? "自动续费" : "手动续费"}
                </small>
              </span>
              <span className="domain-expiry">
                <Expiry d={d} />
                <small className="block">{d.End}</small>
              </span>
              <ChevronRight size={17} />
            </button>
          );
        })}
        {!matches.length && (
          <div className="blank empty">
            <Globe2 />
            <b>{domains.length ? "没有符合条件的域名" : "还没有添加域名"}</b>
            {!domains.length && (
              <>
                <small>添加已购买的域名，查看解析并跟踪续费日期。</small>
                <button className="btn" onClick={() => p.open("域名")}>
                  <Plus />
                  添加域名
                </button>
              </>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

function DomainForm({
  p,
  initial,
  back,
}: {
  p: Props;
  initial: Domain;
  back: () => void;
}) {
  const [d, set] = useState(initial),
    [busy, wait] = useState(false),
    [error, report] = useState("");
  const patch = (v: Partial<Domain>) => set((prev) => ({ ...prev, ...v }));
  async function save(del = false) {
    if (
      del &&
      !confirm(
        "从 CloudDeck 删除 " +
          initial.Name +
          " 和本地解析缓存？Cloudflare 记录不会改变。",
      )
    )
      return;
    wait(true);
    report("");
    try {
      const saved: Domain = await api("domain", {
        Action: del ? "delete" : "save",
        Domain: d,
      });
      await p.refresh();
      if (del) p.open("");
      else if (d.ID) back();
      else p.open("域名", saved.ID);
      p.toast(del ? "已移除域名" : "已保存域名");
    } catch (e) {
      report(String(e));
    } finally {
      wait(false);
    }
  }
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy) void save();
      }}
    >
      <label className="field">
        域名
        <input
          required
          placeholder="example.com"
          value={d.Name}
          onChange={(e) => patch({ Name: e.target.value })}
          autoCapitalize="none"
          spellCheck={false}
        />
      </label>
      <small>
        {p.demo
          ? "演示模式将生成模拟记录。"
          : p.data.Cloudflare
            ? "请填写 Cloudflare 中的区域名称。保存后自动同步只读记录。"
            : "保存后将通过系统 DNS 查询公开根记录，连接 Cloudflare 后可查看所有子域名。"}
      </small>
      <div className="pair">
        <label className="field">
          注册商
          <input
            value={d.Registrar}
            maxLength={95}
            placeholder="例如 Cloudflare"
            onChange={(e) => patch({ Registrar: e.target.value })}
          />
        </label>
        <label className="field">
          到期日期
          <input
            type="date"
            value={d.End}
            onChange={(e) => patch({ End: e.target.value })}
          />
        </label>
      </div>
      <div className="pair">
        <label className="field">
          续费金额
          <input
            type="number"
            min="0"
            step=".01"
            placeholder="未填写"
            defaultValue={d.Renewal === null ? "" : d.Renewal / 100}
            onChange={(e) =>
              patch({
                Renewal:
                  e.target.value === ""
                    ? null
                    : Math.round(Number(e.target.value) * 100),
              })
            }
          />
        </label>
        <label className="field">
          币种
          <select
            value={d.Currency}
            onChange={(e) => patch({ Currency: e.target.value })}
          >
            {["CNY", "USD", "EUR", "JPY"].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
      </div>
      <label className="field">
        续费网址
        <input
          type="url"
          value={d.RenewURL}
          placeholder="https://…"
          onChange={(e) => patch({ RenewURL: e.target.value })}
          maxLength={2048}
        />
      </label>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={d.AutoRenew}
          onChange={(e) => patch({ AutoRenew: e.target.checked })}
        />
        已在注册商处开启自动续费
      </label>
      <small>
        仅作记录，不会自动扣款或修改注册商设置。到期前不足 30 天开始提醒。
      </small>
      <label className="field">
        备注
        <textarea
          rows={3}
          maxLength={1800}
          value={d.Notes}
          onChange={(e) => patch({ Notes: e.target.value })}
          placeholder="用途、续费周期等，请勿填写密钥"
        />
      </label>
      {error && (
        <small role="alert" className="red">
          {error}
        </small>
      )}
      <div className="flex gap-2">
        {d.ID && (
          <>
            <button
              type="button"
              className="btn red"
              disabled={busy}
              onClick={() => save(true)}
            >
              <Trash2 />
              删除
            </button>
            <button type="button" className="btn" onClick={back}>
              取消
            </button>
          </>
        )}
        <button className="btn primary flex-1" disabled={busy}>
          <Save />
          保存域名
        </button>
      </div>
    </form>
  );
}

function RecordList({ p, d }: { p: Props; d: Domain }) {
  const info = p.data.DNS[d.ID];
  const [records, set] = useState<DNSRecord[]>([]),
    [query, search] = useState(""),
    [type, choose] = useState(""),
    [busy, wait] = useState(false),
    [error, report] = useState("");
  const path = "dns?id=" + encodeURIComponent(d.ID);
  useEffect(() => {
    let active = true;
    report("");
    if (info?.Synced)
      api(path)
        .then((rows) => {
          if (active) set(rows);
        })
        .catch((e) => {
          if (active) report(String(e));
        });
    else set([]);
    return () => {
      active = false;
    };
  }, [path, info?.Synced]);
  async function refresh() {
    wait(true);
    report("");
    try {
      await api(path, {});
      await p.refresh();
    } catch (e) {
      report(String(e));
    } finally {
      wait(false);
    }
  }
  const rows = records.filter(
    (r) =>
      (!type || r.Type === type) &&
      [r.Name, r.Content, r.Type]
        .join(" ")
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  const [limit, more] = useState(50);
  const loading = busy || !info?.Checked;
  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <b>DNS 记录 · {info?.Count || 0}</b>
        <button className="btn" disabled={loading} onClick={refresh}>
          <RefreshCw className={loading ? "animate-spin" : ""} />
          {loading ? "同步中" : "刷新解析"}
        </button>
      </div>
      <small>
        {info?.Source || "DNS"} · 只读
        {info?.Synced ? " · " + new Date(info.Synced).toLocaleString() : ""}
      </small>
      {!p.demo && !p.data.Cloudflare && (
        <button className="btn" onClick={() => p.open("Cloudflare")}>
          <Cloud />
          连接 Cloudflare 获取子域名
        </button>
      )}
      {(info?.Error || error) && (
        <small role="alert" className="orange">
          {error || info?.Error}
          {info?.Synced ? " · 仍显示上次成功的结果" : ""}
        </small>
      )}
      {!!records.length && (
        <div className="flex gap-2">
          <input
            type="search"
            placeholder="搜索子域名或记录值"
            aria-label="搜索解析记录"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
          <select
            className="dns-type"
            aria-label="记录类型"
            value={type}
            onChange={(e) => choose(e.target.value)}
          >
            <option value="">全部类型</option>
            {Array.from(new Set(records.map((r) => r.Type)))
              .sort()
              .map((t) => (
                <option key={t}>{t}</option>
              ))}
          </select>
        </div>
      )}
      <div className="dns-list">
        {rows.slice(0, limit).map((r, i) => (
          <div className="dns-row" key={i}>
            <div className="flex items-center gap-2">
              <span className="pill">{r.Type}</span>
              <b className="min-w-0">{r.Name}</b>
              <button
                className="icon ml-auto"
                title="复制记录值"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(r.Content);
                    p.toast("已复制记录值");
                  } catch {
                    p.toast("请手动复制记录值");
                  }
                }}
              >
                <Copy />
              </button>
            </div>
            <code>{r.Content}</code>
            <small className="flex gap-3 flex-wrap">
              {r.TTL > 0 && (
                <span>TTL {r.TTL === 1 ? "自动" : r.TTL + " 秒"}</span>
              )}
              {r.Priority != null && <span>优先级 {r.Priority}</span>}
              {info?.Source !== "公开 DNS" && (
                <span className={r.Proxied ? "orange" : ""}>
                  {r.Proxied ? "已代理" : "仅 DNS"}
                </span>
              )}
            </small>
          </div>
        ))}
        {!rows.length && !loading && !error && !info?.Error && (
          <div className="blank empty">
            <Layers3 />
            {records.length ? "没有匹配的记录" : "暂无解析记录"}
          </div>
        )}
        {rows.length > limit && (
          <button className="btn" onClick={() => more(limit + 50)}>
            显示更多（还剩 {rows.length - limit} 条）
          </button>
        )}
      </div>
    </>
  );
}

export function DomainDrawer({ p, id }: { p: Props; id?: string }) {
  const [edit, toggle] = useState(!id);
  const domain = p.data.Domains.find((d) => d.ID === id);
  if (id && !domain) return <small>域名已移除</small>;
  const d = domain || blank;
  if (edit) return <DomainForm p={p} initial={d} back={() => toggle(false)} />;
  return (
    <div className="stack">
      <div className="flex items-center gap-2">
        <span className="domain-icon">
          <Globe2 size={19} />
        </span>
        <h2 className="flex-1">{d.Name}</h2>
        <button className="btn" onClick={() => toggle(true)}>
          <Pencil />
          编辑域名
        </button>
      </div>
      <div className="info stack">
        <div className="flex items-center justify-between gap-2">
          <span>{d.Registrar || "未填注册商"}</span>
          <Expiry d={d} />
        </div>
        <div className="flex justify-between gap-3 flex-wrap">
          <div>
            <small className="block">到期日期</small>
            <b>{d.End || "未填写"}</b>
          </div>
          <div>
            <small className="block">
              {d.AutoRenew ? "自动续费" : "手动续费"}
            </small>
            <b>{fee(d)}</b>
          </div>
          <RenewalLink d={d} />
        </div>
        {d.Notes && <small className="whitespace-pre-line">{d.Notes}</small>}
      </div>
      <RecordList p={p} d={d} />
    </div>
  );
}

export function CloudflareForm({ p }: { p: Props }) {
  const [token, change] = useState(""),
    [busy, wait] = useState(false),
    [error, report] = useState("");
  const connected = p.data.Cloudflare;
  async function submit(disconnect = false) {
    if (
      disconnect &&
      !confirm(
        "移除本地令牌并清除解析缓存？域名资料和 Cloudflare 的记录都将保留。",
      )
    )
      return;
    wait(true);
    report("");
    try {
      await api("cloudflare", {
        Token: disconnect ? "" : token.trim(),
        Disconnect: disconnect,
      });
      change("");
      await p.refresh();
      p.open("");
      p.toast(disconnect ? "已断开连接" : "已连接，正在同步解析");
    } catch (e) {
      report(String(e));
    } finally {
      wait(false);
    }
  }
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy) void submit();
      }}
    >
      <div className="info stack">
        <b className="flex items-center gap-2">
          <ShieldCheck size={18} />
          只读同步 · {connected ? "已连接" : "未连接"}
        </b>
        <p>
          在 Cloudflare 创建自定义 API
          令牌，只授权需要管理的区域，并添加以下两项读取权限。
        </p>
        <code>
          Zone · Zone · Read
          <br />
          Zone · DNS · Read
        </code>
        <a
          className="btn"
          href="https://dash.cloudflare.com/profile/api-tokens"
          target="_blank"
          rel="noopener noreferrer"
        >
          前往 Cloudflare 创建令牌
          <ArrowUpRight />
        </a>
      </div>
      {p.demo ? (
        <small>演示模式不接受令牌，请在个人模式连接。</small>
      ) : (
        <>
          <label className="field">
            {connected ? "更换令牌" : "API Token"}
            <input
              type="password"
              autoComplete="off"
              value={token}
              maxLength={1024}
              onChange={(e) => change(e.target.value)}
              required
              placeholder="粘贴只读令牌"
            />
          </label>
          <small>
            令牌加密保存在本机数据库中，不会回显或随备份导出。连接后只同步你添加的域名，不会修改实际解析。
          </small>
          {error && (
            <small role="alert" className="red">
              {error}
            </small>
          )}
          <button className="btn primary" disabled={busy || !token.trim()}>
            {busy ? "正在处理…" : "验证并连接"}
          </button>
          {connected && (
            <button
              type="button"
              disabled={busy}
              className="btn red"
              onClick={() => submit(true)}
            >
              断开连接
            </button>
          )}
        </>
      )}
    </form>
  );
}
