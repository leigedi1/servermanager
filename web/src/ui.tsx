import {
  Cloud,
  Terminal,
  Copy,
  ChevronDown,
  Clock3,
  ArrowDown,
  ArrowUp,
  ChevronRight,
  Pencil,
  Plus,
  Server as Machine,
  ArrowDownWideNarrow,
  MapPin,
  X,
  SearchX,
  ListFilter,
  Search,
  SlidersHorizontal,
  Layers3,
  List,
} from "lucide-react";
import { memo, useState, useRef, useMemo, useEffect } from "react";
import { flushSync } from "react-dom";
import { Spark } from "./trend";
import { Illustration } from "./art";
import { TariffSummary } from "./tariff";
import { AnimatePresence, motion } from "motion/react";
import {
  balance,
  accountMoney,
  type Exchange,
  creditTotals,
  days,
  estimate,
  left,
  money,
  rate,
  copySSH,
  type Metric,
  type Account,
  type Props,
  type Server,
} from "./model";
export function Brand() {
  return (
    <div className="brand flex items-center gap-2">
      <svg width="34" height="34" viewBox="0 0 36 36" fill="none">
        <rect x="1" y="1" width="34" height="34" rx="10" fill="var(--solid)" />
        <path d="M7 15L18 9L29 15L18 21Z" fill="white" />
        <path
          d="M7 19L18 25L29 19M7 23L18 29L29 23"
          stroke="white"
          strokeWidth="1.8"
          strokeLinejoin="round"
        />
      </svg>
      CloudDeck
    </div>
  );
}
export function Provider({ name }: { name: string }) {
  return (
    <span className="provider">
      {name === "Google Cloud" ? (
        <svg viewBox="0 0 40 32">
          <path
            fill="#EA4335"
            d="M8 13A13 13 0 0 1 31 6L26 11A7 7 0 0 0 14 14Z"
          />
          <path
            fill="#4285F4"
            d="M27 3A14 14 0 0 1 34 13A10 10 0 0 1 29 32H19V25H29A4 4 0 1 0 26 18V14Q26 10 22 8Z"
          />
          <path fill="#34A853" d="M20 32H11Q6 32 3 28L8 23Q9 25 12 25H20Z" />
          <path fill="#FBBC04" d="M3 28A11 11 0 1 1 22 21H15A4 4 0 1 0 8 23Z" />
        </svg>
      ) : name === "Microsoft Azure" ? (
        <svg viewBox="0 0 36 32">
          <path fill="#0078d4" d="M11 1H22L12 31H1Z" />
          <path fill="#005ba1" d="M12 18H27L34 31H25Z" />
          <path fill="#29a6ef" d="M14 1H25L35 31H25Z" />
        </svg>
      ) : name === "AWS" ? (
        <svg viewBox="0 0 40 32">
          <text x="0" y="20" fontSize="23" fontWeight="600" fill="#25364b">
            aws
          </text>
          <path
            d="M3 23Q18 33 36 23"
            fill="none"
            strokeWidth="2.3"
            stroke="#ff9900"
          />
          <path d="M30 22L38 21L36 28" fill="#ff9900" />
        </svg>
      ) : (
        <Cloud />
      )}
    </span>
  );
}
export function Bar({ n, color = "" }: { n: number; color?: string }) {
  return (
    <span className={"bar " + color}>
      <i style={{ transform: "scaleX(" + n / 100 + ")" }} />
    </span>
  );
}
export function Credit({
  a,
  edit,
  fx,
}: {
  a: Account;
  edit?: () => void;
  fx: Exchange;
}) {
  const remaining = balance(a),
    percent = a.Total ? (remaining * 100) / a.Total : 0;
  return (
    <>
      <div
        className="credit"
        {...(edit
          ? {
              onClick: edit,
              role: "button",
              title: "核对余额与费用估算 · " + estimate(a, fx),
              tabIndex: 0,
              onKeyDown: (e: React.KeyboardEvent) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  edit();
                }
              },
            }
          : {})}
      >
        <div className="flex items-center justify-between">
          <span>
            <strong>
              {a.Pricing ? "估算 " : ""}
              {accountMoney(a, remaining, fx)}
            </strong>{" "}
            {a.Total > 0 && <small>/ {accountMoney(a, a.Total, fx)}</small>}
          </span>
          <small>{a.Total > 0 ? Math.round(percent) + "%" : "总额待核"}</small>
        </div>
        {a.Total > 0 && (
          <Bar
            n={percent}
            color={percent < 5 ? "red" : percent < 20 ? "orange" : ""}
          />
        )}
      </div>
      <div
        className={
          "expiry " + (days(a) < 7 ? "red" : days(a) < 30 ? "orange" : "")
        }
      >
        <span className="pill">
          <Clock3 size={13} />
          {left(a)}
        </span>
        <small>{a.End} 到期</small>
      </div>
    </>
  );
}
function Overview({
  p,
  showErrors,
  showList,
}: {
  p: Props;
  showErrors: () => void;
  showList: () => void;
}) {
  const { data: d, metrics: m, open } = p;
  const on = d.Servers.filter(
      (s) => m[s.ID]?.Status === "在线" && !m[s.ID]?.Stale,
    ).length,
    due = [...d.Accounts, ...d.Domains].filter(
      (x) => days(x) >= 0 && days(x) <= 15,
    );
  const { usd: sum, separate } = creditTotals(d.Accounts, d.Exchange);
  return (
    <div className="kpis">
      {[
        {
          label: "在线服务器",
          value: on,
          suffix: "/ " + d.Servers.length,
          color: "mint",
          action: "列表",
        },
        {
          label: d.Accounts.some((a) => a.Pricing)
            ? "剩余额度 · 含估算"
            : "剩余试用额度",
          value: money(sum),
          suffix: "USD",
          color: "violet",
          action: "云账户",
        },
        {
          label: "即将到期",
          value: due.length,
          suffix: "项",
          color: "orange",
          action: "到期",
        },
        {
          label: "异常告警",
          value: d.Servers.filter(
            (s) =>
              m[s.ID] &&
              !m[s.ID].Verifying &&
              (m[s.ID].Status !== "在线" || m[s.ID].Stale),
          ).length,
          suffix: "台服务器",
          color: "red",
          action: "提醒",
        },
      ].map((x, i) => (
        <button
          key={x.label}
          className={"surface kpi " + x.color}
          onClick={() =>
            i === 3 ? showErrors() : i === 0 ? showList() : open(x.action)
          }
          title={
            [
              "查看全部服务器",
              d.Exchange
                ? "美元合计 · 参考汇率 " + d.Exchange.Date + " · 排除已过期账户"
                : "暂无参考汇率，其他币种单列",
              "未来 15 天内到期的账户和域名",
              "离线或采集异常",
            ][i]
          }
        >
          <div>
            <div className="klabel">
              {x.label}
              {i === 2 && <small>≤ 15 天</small>}
            </div>
            <div className={String(x.value).length > 7 ? "num large" : "num"}>
              {x.value}
              <small>{x.suffix}</small>
            </div>
            {i === 1 &&
              Object.entries(separate).map(([code, amount]) => (
                <small key={code} className="block mt-1">
                  + {money(amount, code)}
                </small>
              ))}
          </div>
          <Illustration index={i} />
        </button>
      ))}
    </div>
  );
}
export function Usage({ n }: { n?: number }) {
  const tone = n == null ? "" : n >= 90 ? "red" : n >= 75 ? "orange" : "mint";
  return (
    <div className={"usage " + tone}>
      <Bar n={n ?? 0} color={tone} />
      <span>{n === undefined ? "—" : n + "%"}</span>
    </div>
  );
}
export function Status({ value }: { value?: string }) {
  return (
    <span
      className={
        "status " +
        (!value || value === "采样延迟" || value === "复核中"
          ? "muted"
          : value === "在线"
            ? "mint"
            : "red")
      }
    >
      <i />
      {value || "检测中"}
    </span>
  );
}
const Row = memo(function Row({
  s,
  m,
  open,
  toast,
  provider,
  position,
}: {
  position: number;
  s: Server;
  m?: Metric;
  open: Props["open"];
  toast: Props["toast"];
  provider?: string;
}) {
  const v = m?.Status === "在线" ? m : undefined;
  return (
    <motion.div
      layout="position"
      layoutDependency={position}
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      className="row gridrow"
      onClick={() => open("详情", s.ID)}
    >
      <button
        type="button"
        className="identity"
        title={s.Name + " · " + s.Host}
        aria-label={"查看 " + s.Name + " 详情"}
      >
        {provider ? (
          <Provider name={provider} />
        ) : (
          <span className="machine">
            <Machine size={18} />
          </span>
        )}
        <span className="truncate">
          <b>{s.Name}</b>
          <small className="block truncate">{s.Host}</small>
        </span>
      </button>
      <div className="region">
        <MapPin size={14} />
        <span className="truncate">{s.Region || "—"}</span>
      </div>
      <Status
        value={m?.Verifying ? "复核中" : m?.Stale ? "采样延迟" : m?.Status}
      />
      <div className="ping" title={m?.ICMP ? "ICMP Ping" : "TCP 握手延迟"}>
        {m?.Ping ? m.Ping + " ms" : "—"}
      </div>
      <Usage n={v?.CPU} />
      <Usage n={v?.Mem} />
      <Usage n={v?.Disk} />
      <div className="network">
        {v ? (
          <>
            <Spark m={v} />
            <div>
              <span>
                <ArrowUp size={13} />
                {rate(v.Up)}
              </span>
              <span>
                <ArrowDown size={13} />
                {rate(v.Down)}
              </span>
            </div>
          </>
        ) : (
          "—"
        )}
      </div>
      <div className="rowActions" onClick={(e) => e.stopPropagation()}>
        <button
          className="icon"
          title="复制 SSH 命令"
          onClick={() => copySSH(s, toast)}
        >
          <Copy />
        </button>
        <button
          className="icon term"
          title="SSH 终端"
          onClick={() => open("终端", s.ID)}
        >
          <Terminal />
        </button>
        <button
          className="icon"
          title="详情与管理"
          onClick={() => open("详情", s.ID)}
        >
          <ChevronRight />
        </button>
      </div>
    </motion.div>
  );
});
const labels = [
  "服务器名称 / IP",
  "地区",
  "状态",
  "延迟",
  "CPU",
  "内存",
  "磁盘",
  "网络速率",
  "操作",
];
function Group({
  p,
  a,
  rows,
  accounts,
  filtered,
}: {
  p: Props;
  a?: Account;
  rows: Server[];
  accounts?: Map<string, Account>;
  filtered: boolean;
}) {
  const key = "fold:" + (a?.ID || "independent");
  const [collapsed, set] = useState(() => sessionStorage.getItem(key) === "1");
  const [override, change] = useState(false);
  const fold = filtered ? override : collapsed;
  useEffect(() => {
    if (!filtered) change(false);
  }, [filtered]);
  const toggle = () => {
    if (filtered) change(!fold);
    else {
      set(!fold);
      sessionStorage.setItem(key, fold ? "0" : "1");
    }
  };
  return (
    <motion.section
      layout="position"
      className={"surface groupbox" + (accounts ? " ungrouped" : "")}
    >
      {!accounts && (
        <div className="grouphead">
          <div className="groupname flex items-center gap-3">
            <button
              className="flex items-center gap-2"
              aria-expanded={!fold}
              title="展开或折叠"
              onClick={toggle}
            >
              <ChevronDown
                size={16}
                style={{ transform: fold ? "rotate(-90deg)" : "" }}
              />
              <Provider name={a?.Provider || ""} />
            </button>
            <div className="text-left">
              {a ? (
                <button
                  className="rename"
                  title="修改账户名称"
                  onClick={() => p.open("账户", a.ID)}
                >
                  <b className="truncate">{a.Name}</b>
                  <Pencil size={13} />
                </button>
              ) : (
                <b>独立 VPS</b>
              )}
              <small className="block truncate">
                {a?.Provider || "未绑定云账户"} <span className="mx-1">·</span>{" "}
                {rows.length} 台服务器
              </small>
            </div>
          </div>
          {a && (
            <>
              <Credit
                a={a}
                fx={p.data.Exchange}
                edit={() => p.open("账户", a.ID)}
              />
              <button
                title="账户详情与记账"
                className="icon more"
                onClick={() => p.open("账户", a.ID)}
              >
                <ChevronRight />
              </button>
            </>
          )}
        </div>
      )}
      <AnimatePresence initial={false}>
        {(!fold || accounts) && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.16 }}
          >
            {rows.length ? (
              <>
                <div className="gridrow labels">
                  {labels.map((t) => (
                    <span
                      key={t}
                      title={
                        t === "延迟"
                          ? "优先 ICMP Ping，不可用时显示 TCP 握手耗时"
                          : undefined
                      }
                    >
                      {t}
                    </span>
                  ))}
                </div>
                {rows.map((s, position) => (
                  <Row
                    key={s.ID}
                    position={position}
                    s={s}
                    m={p.metrics[s.ID]}
                    open={p.open}
                    toast={p.toast}
                    provider={accounts?.get(s.Account)?.Provider}
                  />
                ))}
              </>
            ) : (
              <div className="empty">暂无关联服务器</div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </motion.section>
  );
}
export function transition(fn: () => void) {
  if (
    document.startViewTransition &&
    !matchMedia("(prefers-reduced-motion: reduce)").matches
  )
    document.startViewTransition(() => flushSync(fn));
  else fn();
}
const defaultFilters = {
  provider: "",
  status: "",
  urgent: "",
  sort: "",
  q: "",
};
type Filters = typeof defaultFilters;
function FilterSelect({
  name,
  value,
  options,
  update,
}: {
  name: string;
  value: string;
  options: string[];
  update: (s: string) => void;
}) {
  return (
    <select
      aria-label={name}
      value={value}
      onChange={(e) => update(e.target.value)}
    >
      <option value="">{name}</option>
      {options.map((t) => (
        <option key={t} value={t}>
          {t}
        </option>
      ))}
    </select>
  );
}
function storedFilters(): Filters {
  try {
    return {
      ...defaultFilters,
      ...JSON.parse(sessionStorage.getItem("deck:filters") || "{}"),
    };
  } catch {
    return defaultFilters;
  }
}
export function Dashboard({
  p,
  all,
  toggle,
}: {
  p: Props;
  all: boolean;
  toggle: (v: boolean) => void;
}) {
  const { data, metrics } = p;
  const [filter, set] = useState(storedFilters),
    [filters, show] = useState(false);
  const { provider, status, urgent, q, sort } = filter;
  const update = (v: Partial<Filters>) => {
    const next = { ...filter, ...v };
    set(next);
    sessionStorage.setItem("deck:filters", JSON.stringify(next));
  };
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const focus = (e: KeyboardEvent) => {
      if (
        (e.target instanceof HTMLElement &&
          e.target.closest("input,textarea,select,[contenteditable]")) ||
        document.querySelector("[role=dialog]")
      )
        return;
      if (
        e.key === "/" ||
        ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k")
      ) {
        e.preventDefault();
        search.current?.focus();
        search.current?.select();
      }
    };
    window.addEventListener("keydown", focus);
    return () => window.removeEventListener("keydown", focus);
  }, []);
  const accounts = useMemo(
    () => new Map(data.Accounts.map((a) => [a.ID, a])),
    [data.Accounts],
  );
  const query = q.trim().toLowerCase();
  const active = !!(provider || status || urgent || query);
  const entries = useMemo(
    () =>
      data.Servers.map((s) => ({
        s,
        a: accounts.get(s.Account),
        text: [
          s.Name,
          s.Host,
          s.Region,
          s.Tags,
          accounts.get(s.Account)?.Name,
          accounts.get(s.Account)?.Provider,
        ]
          .join(" ")
          .toLowerCase(),
      })),
    [data.Servers, accounts],
  );
  const rows = useMemo(() => {
    const list = entries.filter(({ s, a, text }) => {
      if (provider && (a?.Provider || "独立 VPS") !== provider) return false;
      const m = metrics[s.ID];
      if (
        status === "异常" &&
        (!m || m.Verifying || (m.Status === "在线" && !m.Stale))
      )
        return false;
      if (status === "在线" && (m?.Status !== "在线" || m.Stale)) return false;
      if (
        urgent &&
        (!a ||
          (urgent === "已过期"
            ? days(a) >= 0
            : days(a) < 0 || days(a) > parseInt(urgent)))
      )
        return false;
      return text.includes(query);
    });
    const byLoad = (s: Server) =>
      metrics[s.ID]?.Status === "在线" ? metrics[s.ID].CPU : -1;
    list.sort((x, y) =>
      sort === "到期时间"
        ? (x.a ? days(x.a) : Infinity) - (y.a ? days(y.a) : Infinity)
        : sort === "CPU 负载"
          ? byLoad(y.s) - byLoad(x.s)
          : sort === "名称"
            ? x.s.Name.localeCompare(y.s.Name)
            : sort === "延迟"
              ? (metrics[x.s.ID]?.Ping || Infinity) -
                (metrics[y.s.ID]?.Ping || Infinity)
              : 0,
    );
    return list.map((x) => x.s);
  }, [entries, metrics, provider, status, urgent, query, sort]);
  const groups = useMemo(
    () =>
      [...data.Accounts].sort((a, b) =>
        sort === "到期时间" ? days(a) - days(b) : 0,
      ),
    [sort, data.Accounts],
  );
  const buckets = new Map<string, Server[]>();
  for (const s of rows) {
    const bucket = buckets.get(s.Account);
    if (bucket) bucket.push(s);
    else buckets.set(s.Account, [s]);
  }
  const count = [provider, status, urgent].filter(Boolean).length;
  const clear = () => update(defaultFilters);
  const focusRows = (errors: boolean) => {
    toggle(true);
    update({ ...defaultFilters, status: errors ? "异常" : "" });
    show(false);
  };
  return (
    <>
      <Overview
        p={p}
        showErrors={() => focusRows(true)}
        showList={() => focusRows(false)}
      />
      <div className="toolbar flex items-center gap-3 flex-wrap">
        <div className="switch flex">
          {["按云账户分组", "全部服务器"].map((t, i) => (
            <button
              key={t}
              className={all === !!i ? "selected" : ""}
              aria-pressed={all === !!i}
              onClick={() => transition(() => toggle(!!i))}
            >
              {all === !!i && (
                <motion.span layoutId="view" className="switchbg" />
              )}
              {i ? <List /> : <Layers3 />}
              {t}
            </button>
          ))}
        </div>
        <div className="search">
          <Search size={16} />
          <input
            ref={search}
            aria-label="搜索服务器"
            placeholder="搜索名称、IP、标签…"
            value={q}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                update({ q: "" });
                e.currentTarget.blur();
              }
            }}
            onChange={(e) => update({ q: e.target.value })}
          />
          {q ? (
            <button
              title="清空搜索"
              onClick={() => {
                update({ q: "" });
                search.current?.focus();
              }}
            >
              <X size={15} />
            </button>
          ) : (
            <kbd>/</kbd>
          )}
        </div>
        <button
          className={"btn" + (filters || count ? " chosen" : "")}
          aria-expanded={filters}
          onClick={() => show(!filters)}
        >
          <SlidersHorizontal />
          筛选{count > 0 && <b>{count}</b>}
        </button>
        <label className="btn relative sort">
          <ArrowDownWideNarrow />
          {sort || "排序"}
          <FilterSelect
            name="默认排序"
            value={sort}
            options={["名称", "到期时间", "CPU 负载", "延迟"]}
            update={(sort) => update({ sort })}
          />
        </label>
      </div>
      <AnimatePresence initial={false}>
        {(filters || active) && (
          <motion.div
            key="filters"
            className="filters flex items-center gap-2 mb-4 flex-wrap"
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
          >
            {filters ? (
              <>
                <FilterSelect
                  name="全部厂商"
                  value={provider}
                  options={[
                    ...new Set([
                      ...data.Accounts.map((a) => a.Provider),
                      "独立 VPS",
                    ]),
                  ]}
                  update={(provider) => update({ provider })}
                />
                <FilterSelect
                  name="全部状态"
                  value={status}
                  options={["在线", "异常"]}
                  update={(status) => update({ status })}
                />
                <FilterSelect
                  name="全部到期日"
                  value={urgent}
                  options={[
                    "7 天内到期",
                    "15 天内到期",
                    "30 天内到期",
                    "已过期",
                  ]}
                  update={(urgent) => update({ urgent })}
                />
              </>
            ) : (
              <>
                <ListFilter size={16} />
                {(["provider", "status", "urgent"] as const).map(
                  (k) =>
                    filter[k] && (
                      <button
                        key={k}
                        className="pill"
                        onClick={() => update({ [k]: "" })}
                      >
                        {filter[k]}
                        <X size={13} />
                      </button>
                    ),
                )}
              </>
            )}
            <small>匹配 {rows.length} 台</small>
            <button className="reset" onClick={clear}>
              重置
            </button>
          </motion.div>
        )}
      </AnimatePresence>
      {all ? (
        rows.length > 0 && (
          <Group
            key="all"
            rows={rows}
            accounts={accounts}
            p={p}
            filtered={active}
          />
        )
      ) : (
        <>
          {groups.map((a) => {
            const r = buckets.get(a.ID) || [];
            return (
              (!active || r.length > 0) && (
                <Group key={a.ID} a={a} rows={r} p={p} filtered={active} />
              )
            );
          })}
          {buckets.has("") && (
            <Group rows={buckets.get("")!} p={p} filtered={active} />
          )}
        </>
      )}
      {!rows.length && (all || active || !data.Accounts.length) && (
        <div className="surface empty blank">
          {active ? <SearchX /> : <Machine />}
          <b>{active ? "没有匹配的服务器" : "还没有服务器"}</b>
          <button
            className="btn"
            onClick={active ? clear : () => p.open("服务器")}
          >
            {active ? "清空搜索与筛选" : "添加服务器"}
          </button>
        </div>
      )}
    </>
  );
}
export function Accounts(p: Props) {
  const counts = useMemo(() => {
    const result = new Map<string, number>();
    for (const s of p.data.Servers)
      result.set(s.Account, (result.get(s.Account) ?? 0) + 1);
    return result;
  }, [p.data.Servers]);
  return (
    <>
      <TariffSummary {...p} />
      <div className="cards">
        {p.data.Accounts.map((a) => (
          <button
            key={a.ID}
            className="surface accountCard"
            onClick={() => p.open("账户", a.ID)}
          >
            <div className="flex items-center gap-3">
              <Provider name={a.Provider} />
              <span className="truncate">
                <b>{a.Name}</b>
                <small className="block truncate">
                  {a.Provider} · {counts.get(a.ID) ?? 0} 台服务器
                </small>
              </span>
              <Pencil className="ml-auto" size={16} />
            </div>
            <Credit a={a} fx={p.data.Exchange} />
            <small>{estimate(a, p.data.Exchange)}</small>
            {a.DisplayCurrency && (
              <small>
                {p.data.Exchange
                  ? a.Currency +
                    " → " +
                    a.DisplayCurrency +
                    " · 参考汇率 " +
                    p.data.Exchange.Date
                  : "汇率暂不可用，显示原币"}
              </small>
            )}
            {a.Notes && (
              <small className="leading-relaxed whitespace-pre-line">
                {a.Notes}
              </small>
            )}
          </button>
        ))}
        <button
          className="surface empty newCard"
          onClick={() => p.open("账户")}
        >
          <Plus className="inline" size={16} /> 添加云账户
        </button>
      </div>
    </>
  );
}
