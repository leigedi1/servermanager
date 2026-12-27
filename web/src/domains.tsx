import { useEffect, useState } from "react";
import {
  ArrowUpRight,
  ArrowLeft,
  Code2,
  Route,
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
import { AliCard, AliDomainFields } from "./aliyun";
import { request } from "./cloud-api";
import { DNSForm, CloudTools, recordTypes, type ToolPage } from "./cloudflare";

const blank: Domain = {
  DNSMode: "auto",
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
  const { Domains: domains, DNS, Cloudflare, Inventory: sync } = p.data;
  const [queueing, setQueueing] = useState(false);
  async function refreshInventory() {
    setQueueing(true);
    try {
      await api("inventory", {});
      p.toast("已请求同步域名和到期日");
      await p.refresh();
    } catch (e) {
      p.toast(String(e));
    } finally {
      setQueueing(false);
    }
  }
  const cfDomain = domains.find((d) => !d.DNSProvider);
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
          <b>Cloudflare · DNS 与 Workers</b>{" "}
          <span className={"pill " + (Cloudflare ? "mint" : "muted")}>
            {p.demo
              ? "演示"
              : Cloudflare
                ? p.data.CFWrite
                  ? "已启用编辑"
                  : "已连接 · 只读"
                : "未连接"}
          </span>
          <small className="block mt-1">
            {p.demo
              ? "演示模式仅展示模拟记录，不连接真实账户。"
              : Cloudflare
                ? "打开域名即可管理解析、配置路由或替换 Worker 脚本。"
                : "连接后自动同步子域名，还可管理路由和发布 Worker 脚本。"}
          </small>
        </div>
        {Cloudflare && cfDomain && (
          <button
            className="btn primary"
            onClick={() => p.open("Worker 应用", cfDomain.ID)}
          >
            <Code2 />
            Worker 应用
          </button>
        )}
        <button className="btn" onClick={() => p.open("Cloudflare")}>
          <Link2 />
          {Cloudflare ? "管理连接" : "连接 Cloudflare"}
        </button>
      </div>
      <AliCard p={p} />
      {!p.demo && (Cloudflare || p.data.Aliyun) && (
        <section className="surface cf-strip" aria-live="polite">
          <span className="domain-icon">
            <CalendarClock size={21} />
          </span>
          <div className="flex-1 min-w-0">
            <b>域名与到期日</b>{" "}
            <span className="pill mint">每 6 小时自动同步</span>
            <small className="block mt-1">
              {sync?.Running
                ? "正在获取注册信息并识别 DNS 服务商…"
                : sync?.Checked
                  ? new Date(sync.Checked).toLocaleString() +
                    " · 发现 " +
                    sync.Found +
                    " 个域名 · 读取 " +
                    sync.Dated +
                    " 个到期日 · 更新 " +
                    sync.Updated +
                    " 项"
                  : "连接后自动合并同名域名，保留续费资料。"}
            </small>
            {!!sync?.UnknownNS && (
              <small className="block mt-1 orange">
                {sync.UnknownNS} 个域名暂时无法核实 NS，已有 DNS 选择保持不变。
              </small>
            )}
            {sync?.Warnings?.map((s) => (
              <small key={s} className="block mt-1 orange">
                {s}
              </small>
            ))}
          </div>
          <button
            className="btn"
            disabled={queueing || sync?.Running}
            onClick={refreshInventory}
          >
            <RefreshCw />
            {sync?.Running ? "同步中" : "立即同步"}
          </button>
        </section>
      )}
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
          " 和本地解析缓存？云端记录不会改变。已连接账户中的域名会在下次同步时重新导入。",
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
      {p.demo ? (
        <small>演示模式将生成模拟记录。</small>
      ) : (
        <AliDomainFields p={p} d={d} patch={patch} />
      )}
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
            onChange={(e) => patch({ End: e.target.value, EndSource: "" })}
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

function RecordList({
  p,
  d,
  edit,
}: {
  p: Props;
  d: Domain;
  edit: (record?: DNSRecord) => void;
}) {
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
  const ali = d.DNSProvider === "aliyun";
  const writable =
    (ali
      ? !!p.data.AliWrite && info?.Source === "阿里云 DNS"
      : !d.DNSProvider && !!p.data.CFWrite && info?.Source === "Cloudflare") &&
    !loading &&
    !info.Error;
  async function toggle(r: DNSRecord) {
    const enable = r.Status === "disable",
      verb = enable ? "启用" : "暂停";
    if (
      !confirm(
        "确认在阿里云" +
          verb +
          " " +
          r.Type +
          " " +
          r.Name +
          " → " +
          r.Content +
          "？",
      )
    )
      return;
    wait(true);
    report("");
    try {
      await request({ p, d }, enable ? "dns.enable" : "dns.disable", {
        Record: r,
      });
      p.toast("已" + verb + "解析");
      await p.refresh();
    } catch (e) {
      report((e as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <>
      <div className="flex items-center gap-2 flex-wrap">
        <b className="mr-auto">DNS 记录 · {info?.Count || 0}</b>
        <button
          className="btn"
          disabled={loading}
          onClick={refresh}
          title="刷新解析"
        >
          <RefreshCw className={loading ? "animate-spin" : ""} />
          {loading ? "同步中" : "刷新"}
        </button>
        {writable && (
          <button className="btn primary" onClick={() => edit()}>
            <Plus />
            添加记录
          </button>
        )}
      </div>
      <small>
        {info?.Source || "DNS"}
        {!writable && " · 只读"}
        {info?.Synced ? " · " + new Date(info.Synced).toLocaleString() : ""}
      </small>
      {ali && !p.data.AliWrite && (
        <button className="cf-hint" onClick={() => p.open("阿里云连接")}>
          阿里云 DNS · {p.data.Aliyun ? "只读" : "未连接"}
          <span>管理连接 →</span>
        </button>
      )}
      {!p.demo && !d.DNSProvider && !p.data.Cloudflare && (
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
              {ali &&
                writable &&
                !r.Locked &&
                r.ID &&
                ["enable", "disable"].includes(r.Status || "") && (
                  <button className="btn" onClick={() => toggle(r)}>
                    {r.Status === "disable" ? "启用" : "暂停"}
                  </button>
                )}
              {writable &&
                !r.Locked &&
                r.ID &&
                r.modified_on &&
                recordTypes.includes(r.Type) && (
                  <button
                    className="icon"
                    title="编辑或删除记录"
                    onClick={() => edit(r)}
                  >
                    <Pencil />
                  </button>
                )}
            </div>
            <code>{r.Content}</code>
            <small className="flex gap-3 flex-wrap">
              {r.TTL > 0 && (
                <span>TTL {r.TTL === 1 ? "自动" : r.TTL + " 秒"}</span>
              )}
              {r.Priority != null && <span>优先级 {r.Priority}</span>}
              {ali ? (
                <>
                  <span>{r.Line === "default" ? "默认线路" : r.Line}</span>
                  <span className={r.Status === "enable" ? "mint" : "orange"}>
                    {r.Status === "enable"
                      ? "已启用"
                      : r.Status === "disable"
                        ? "已暂停"
                        : "未知状态"}
                  </span>
                  {r.Locked && <span>已锁定</span>}
                </>
              ) : (
                info?.Source !== "公开 DNS" && (
                  <span className={r.Proxied ? "orange" : ""}>
                    {r.Proxied ? "已代理" : "仅 DNS"}
                  </span>
                )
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

export function DomainDrawer({
  p,
  id,
  workers = false,
}: {
  p: Props;
  id?: string;
  workers?: boolean;
}) {
  const [edit, toggle] = useState(!id);
  const domain = p.data.Domains.find((d) => d.ID === id);
  if (id && !domain) return <small>域名已移除</small>;
  const d =
    domain ||
    (p.data.Aliyun && !p.data.Cloudflare
      ? { ...blank, DNSProvider: "aliyun" }
      : blank);
  if (edit) return <DomainForm p={p} initial={d} back={() => toggle(false)} />;
  return (
    <DomainTools
      workers={workers}
      p={p}
      d={d}
      change={() => toggle(true)}
      key={
        d.Name +
        d.DNSProvider +
        (d.DNSProvider === "aliyun"
          ? p.data.AliWrite + p.data.Aliyun
          : p.data.CFWrite + p.data.Cloudflare)
      }
    />
  );
}
function DomainTools({
  workers,
  p,
  d,
  change,
}: {
  p: Props;
  d: Domain;
  change: () => void;
  workers: boolean;
}) {
  const [page, setPage] = useState<ToolPage>({
    tab: workers ? "workers" : "dns",
  });
  const detail = !!page.tool;
  function go(next: ToolPage) {
    if (
      document.querySelector("[data-cf-dirty]") &&
      !confirm("放弃尚未提交的更改？")
    )
      return;
    navigate(next);
  }
  function navigate(next: ToolPage) {
    setPage(next);
    document.querySelector(".cf-panel")?.scrollTo(0, 0);
  }
  const back = () => go({ tab: page.tab });
  const done = () => navigate({ tab: page.tab });
  const tabs = [
    ["dns", "DNS 解析", Globe2],
    ["workers", "Worker 应用", Code2],
    ["routes", "路径路由", Route],
  ] as const;
  return (
    <div className="stack">
      <div className="flex items-center gap-2">
        {detail ? (
          <button
            className="icon"
            title="返回列表"
            onClick={() => {
              if (!document.querySelector("[data-cf-busy]")) back();
            }}
          >
            <ArrowLeft />
          </button>
        ) : (
          <span className="domain-icon">
            <Globe2 size={19} />
          </span>
        )}
        {workers && !detail && p.data.Domains.length > 1 ? (
          <label className="field">
            通过以下域名选择所属账户
            <select
              value={d.ID}
              onChange={(e) => p.open("Worker 应用", e.target.value)}
            >
              {p.data.Domains.filter((x) => !x.DNSProvider).map((x) => (
                <option key={x.ID} value={x.ID}>
                  {x.Name}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <h2 className="flex-1 min-w-0">
            {workers ? "Cloudflare Workers" : d.Name}
          </h2>
        )}
        {!workers && !detail && (
          <button className="btn" onClick={change}>
            <Pencil />
            编辑域名
          </button>
        )}
      </div>
      {!detail && page.tab === "dns" && (
        <div className="info stack">
          <div className="flex items-center justify-between gap-2">
            <span>{d.Registrar || "未填注册商"}</span>
            <Expiry d={d} />
          </div>
          <div className="flex justify-between gap-3 flex-wrap">
            <div>
              <small className="block">到期日期</small>
              <b>{d.End || "未填写"}</b>
              {d.EndSource && (
                <small className="block">{d.EndSource} · 注册到期日</small>
              )}
            </div>
            <div>
              <small className="block">NS 识别结果</small>
              <b>{d.Detected || "待核实"}</b>
              {d.DNSMode === "manual" && (
                <small className="block">使用手动选择</small>
              )}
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
      )}
      {!detail && !d.DNSProvider && p.data.Cloudflare && (
        <>
          {!workers && (
            <div className="cf-tabs">
              {tabs.map(([tab, label, Icon]) => (
                <button
                  key={tab}
                  aria-pressed={page.tab === tab}
                  onClick={() => go({ tab })}
                >
                  <Icon size={16} />
                  {label}
                </button>
              ))}
            </div>
          )}
          {!p.data.CFWrite && (
            <button className="cf-hint" onClick={() => p.open("Cloudflare")}>
              <ShieldCheck size={16} />
              当前为只读模式<span>管理连接 →</span>
            </button>
          )}
        </>
      )}
      {page.tool === "record" ? (
        <DNSForm p={p} d={d} initial={page.record} done={done} back={back} />
      ) : page.tab === "dns" ? (
        <RecordList
          p={p}
          d={d}
          edit={(record) => go({ tab: "dns", tool: "record", record })}
        />
      ) : (
        <CloudTools p={p} d={d} page={page} go={go} done={done} back={back} />
      )}
    </div>
  );
}

export function CloudflareForm({ p }: { p: Props }) {
  const [token, change] = useState(""),
    [busy, wait] = useState(false),
    [error, report] = useState("");
  const connected = p.data.Cloudflare;
  const [edit, setEdit] = useState(!!p.data.CFWrite);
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
        Edit: edit,
        Keep: connected && !token.trim(),
      });
      change("");
      await p.refresh();
      p.open("");
      p.toast(
        disconnect
          ? "已断开连接"
          : connected && !edit && !token.trim()
            ? "已切换至只读模式"
            : "已连接，正在同步解析",
      );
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
          Cloudflare · {connected ? "已连接" : "未连接"}
        </b>
        <p>
          在 Cloudflare 创建自定义 API
          令牌，将范围限定在需要管理的账户和区域。只查看 DNS
          时仅需前两项。同步在 Cloudflare 注册的域名到期日，还需账户级 Registrar
          Domains Read。
        </p>
        <code>
          Zone · Zone · Read
          <br />
          Zone · DNS · {edit ? "Edit" : "Read"}
          <br />
          Zone · Workers Routes · {edit ? "Edit" : "Read"}
          <br />
          Account · Workers Scripts · {edit ? "Edit" : "Read"}
        </code>
        <small>
          编辑代码需要在「账户」范围添加 Workers 脚本权限。若只看到 Workers
          路由，请从区域策略返回，添加账户策略并选择 Worker 所属账户。
        </small>
        <a
          className="btn"
          href="https://dash.cloudflare.com/profile/api-tokens"
          target="_blank"
          rel="noopener noreferrer"
        >
          前往 Cloudflare 管理令牌
          <ArrowUpRight />
        </a>
      </div>
      {p.demo ? (
        <small>演示模式不接受令牌，请在个人模式连接。</small>
      ) : (
        <>
          <label className="cf-check">
            <input
              type="checkbox"
              checked={edit}
              onChange={(e) => setEdit(e.target.checked)}
            />
            <span>
              允许在 CloudDeck 编辑和发布
              <small className="block mt-1">
                {edit
                  ? "保存更改会影响线上资源。脚本权限适用于所选账户的 Workers。"
                  : "默认只读。开启后还需要令牌具备对应的编辑权限。"}
              </small>
            </span>
          </label>
          <label className="field">
            {connected ? "更换令牌" : "API Token"}
            <input
              type="password"
              autoComplete="off"
              value={token}
              maxLength={1024}
              onChange={(e) => change(e.target.value)}
              required={!connected}
              placeholder={connected ? "留空沿用当前令牌" : "粘贴 API 令牌"}
            />
          </label>
          <small>
            令牌加密保存在服务器，不会回显或随备份导出。连接时仅读取区域与解析，其他权限在使用时检查。
          </small>
          {error && (
            <small role="alert" className="red">
              {error}
            </small>
          )}
          <button
            className="btn primary"
            disabled={
              busy ||
              (!token.trim() && (!connected || edit === !!p.data.CFWrite))
            }
          >
            {busy ? "正在处理…" : connected ? "保存连接设置" : "验证并连接"}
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
