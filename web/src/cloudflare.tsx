import { useEffect, useState, type ReactNode } from "react";
import {
  Cloud,
  Code2,
  FileCode2,
  Pencil,
  Plus,
  RefreshCw,
  Route as RouteIcon,
  Trash2,
  ArrowRight,
  Save,
  ShieldCheck,
} from "lucide-react";
import { api, type DNSRecord } from "./model";
import { WorkerEditor } from "./worker-editor";
import { CloudStatus, request, useCloud, type Scope } from "./cloud-api";

export type ToolPage = {
  tab: "dns" | "routes" | "workers";
  tool?: "record" | "route" | "script";
  record?: DNSRecord;
  route?: Route;
  script?: string;
};
type Route = { ID: string; Pattern: string; Script: string };
type Worker = {
  Name: string;
  updated_on: string;
  Hosts?: string[];
  HostsUnavailable?: boolean;
};
type Tools = Scope & {
  page: ToolPage;
  go: (a: ToolPage) => void;
  done: () => void;
  back: () => void;
};
export const recordTypes = ["A", "AAAA", "CNAME", "TXT", "MX", "NS"];
const proxied = ["A", "AAAA", "CNAME"];
function ChangeForm({
  scope,
  kind,
  hasID,
  original,
  values,
  remove,
  dirty,
  back,
  done,
  children,
  preview,
}: {
  scope: Scope;
  kind: "dns" | "route";
  hasID: boolean;
  original: string;
  values: object;
  remove: object;
  dirty: boolean;
  back: () => void;
  done: () => void;
  children: ReactNode;
  preview: string;
}) {
  const [busy, wait] = useState(false),
    [error, report] = useState("");
  const title = kind === "dns" ? "解析记录" : " Worker 路由";
  const provider = scope.d.DNSProvider === "aliyun" ? "阿里云" : "Cloudflare";
  async function submit(del = false) {
    if (busy) return;
    const verb = del ? "删除" : hasID ? "更新" : "创建";
    if (
      !confirm(
        "确认在 " +
          provider +
          " " +
          verb +
          title +
          "？\n\n" +
          (del
            ? original
            : (hasID ? "原来  " + original + "\n改为  " : "") + preview) +
          "\n\n将直接影响线上访问。",
      )
    )
      return;
    wait(true);
    report("");
    try {
      await request(
        scope,
        kind + (del ? ".delete" : ".save"),
        del ? remove : values,
      );
      scope.p.toast("已" + verb + title);
      if (kind === "dns")
        void scope.p
          .refresh()
          .catch(() => scope.p.toast("已提交，请刷新查看解析"));
      done();
    } catch (e) {
      report((e as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      data-cf-dirty={dirty || undefined}
      data-cf-busy={busy || undefined}
    >
      <fieldset disabled={busy} className="stack min-w-0">
        <h2>
          {hasID ? "编辑" : "添加"}
          {title}
        </h2>
        {children}
        <div className="cf-preview">
          <small>提交预览</small>
          <code>{preview}</code>
        </div>
        {error && (
          <p className="red" role="alert">
            {error}
          </p>
        )}
        <div className="cf-line">
          {hasID && (
            <button
              type="button"
              className="btn red"
              onClick={() => submit(true)}
            >
              <Trash2 />
              删除
            </button>
          )}
          <button type="button" className="btn ml-auto" onClick={back}>
            取消
          </button>
          <button className="btn primary" disabled={!dirty}>
            <Save />
            {busy ? "提交中…" : "保存到 " + provider}
          </button>
        </div>
      </fieldset>
    </form>
  );
}
const newRecord: DNSRecord = {
  Type: "A",
  Name: "@",
  TTL: 1,
  Content: "",
  Proxied: false,
};
function summarize(r: DNSRecord) {
  return [
    r.Type,
    r.Name,
    "→",
    r.Content,
    r.Type === "MX" ? "优先级 " + r.Priority : "",
    r.Line
      ? "线路 " + (r.Line === "default" ? "默认" : r.Line)
      : r.Proxied
        ? "已代理"
        : proxied.includes(r.Type)
          ? "仅 DNS"
          : "",
    "TTL " + (r.TTL === 1 ? "自动" : r.TTL + " 秒"),
  ]
    .filter(Boolean)
    .join("  ");
}
export function DNSForm({
  initial: previous,
  back,
  done,
  ...scope
}: Scope & { initial?: DNSRecord; back: () => void; done: () => void }) {
  const root = scope.d.Name;
  const ali = scope.d.DNSProvider === "aliyun";
  const empty = ali ? { ...newRecord, TTL: 600, Line: "default" } : newRecord;
  const initial = previous || empty;
  const [r, set] = useState(initial);
  const patch = (v: Partial<DNSRecord>) => set((x) => ({ ...x, ...v }));
  const t = r.Type,
    address = t === "A" || t === "AAAA",
    canProxy = !ali && proxied.includes(t);
  const input = r.Name.trim().toLowerCase().replace(/\.$/, "");
  const Name =
    input === "@" || input === root
      ? root
      : input.endsWith("." + root)
        ? input
        : input + "." + root;
  const record = { ...r, Name };
  const choices = new Map<string, string[]>();
  if (address) {
    for (const server of scope.p.data.DNSTargets?.[t] ?? []) {
      const names = choices.get(server.IP) ?? [];
      names.push(server.Name);
      choices.set(server.IP, names);
    }
  }
  const family = t === "A" ? "IPv4" : "IPv6";
  const targets: Record<string, string> = {
    A: "192.0.2.1",
    AAAA: "2001:db8::1",
    CNAME: "target.example.com",
    MX: "mail.example.com",
    NS: "ns.example.com",
  };
  return (
    <ChangeForm
      scope={scope}
      kind="dns"
      hasID={!!r.ID}
      original={summarize(initial)}
      values={{ Record: record }}
      remove={{ Record: initial }}
      dirty={
        JSON.stringify(record) !==
        JSON.stringify({
          ...initial,
          Name: initial.Name === "@" ? root : initial.Name,
        })
      }
      preview={summarize(record)}
      back={back}
      done={done}
    >
      <div className="pair">
        <label className="field">
          记录类型
          <select
            value={t}
            disabled={!!r.ID}
            onChange={(e) =>
              set({
                ...empty,
                Name: r.Name,
                Type: e.target.value,
                Priority: e.target.value === "MX" ? 10 : undefined,
              })
            }
          >
            {recordTypes.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </label>
        <label className="field">
          名称
          <input
            required
            value={r.Name}
            placeholder="@ 或 www"
            onChange={(e) => patch({ Name: e.target.value })}
            spellCheck={false}
          />
        </label>
      </div>
      <small>填 @ 代表根域名。填 www 会自动补全为 www.{root}。</small>
      {address && (
        <label className="field">
          从服务器选择公网 {family}
          <select
            disabled={!choices.size}
            value={choices.has(r.Content) ? r.Content : ""}
            onChange={(e) => patch({ Content: e.target.value })}
          >
            <option value="">
              {choices.size ? "手动输入" : "暂无可用的公网 " + family}
            </option>
            {Array.from(choices, ([ip, names]) => (
              <option key={ip} value={ip}>
                {names.join(" / ")} · {ip}
              </option>
            ))}
          </select>
          <small>
            {choices.size
              ? "选择后自动填入下方地址，可继续编辑。服务器 IP 变化时不会自动修改解析。"
              : "可直接在下方输入，或前往编辑服务器 → DNS 公网地址补充。"}
          </small>
        </label>
      )}
      <label className="field">
        {address ? "IP 地址" : t === "TXT" ? "文本内容" : "目标域名"}
        {t === "TXT" ? (
          <textarea
            required
            rows={4}
            value={r.Content}
            onChange={(e) => patch({ Content: e.target.value })}
          />
        ) : (
          <input
            required
            value={r.Content}
            placeholder={targets[t]}
            spellCheck={false}
            onChange={(e) => patch({ Content: e.target.value })}
          />
        )}
      </label>
      {canProxy && (
        <label className="cf-check">
          <input
            type="checkbox"
            checked={r.Proxied}
            onChange={(e) => patch({ Proxied: e.target.checked, TTL: 1 })}
          />
          <span>
            通过 Cloudflare 代理
            <small className="block mt-1">
              Worker 路由需要代理。仅 DNS 会公开源站地址。
            </small>
          </span>
          <Cloud size={19} className={r.Proxied ? "orange" : ""} />
        </label>
      )}
      <div className="pair">
        <label className="field">
          TTL
          <select
            value={r.TTL}
            disabled={r.Proxied}
            onChange={(e) => patch({ TTL: Number(e.target.value) })}
          >
            {Array.from(
              new Set([
                ...(ali ? [] : [1]),
                60,
                120,
                300,
                600,
                1800,
                3600,
                86400,
                r.TTL,
              ]),
            ).map((x) => (
              <option key={x} value={x}>
                {x === 1 ? "自动" : x + " 秒"}
              </option>
            ))}
          </select>
        </label>
        {t === "MX" && (
          <label className="field">
            优先级
            <input
              type="number"
              required
              min={ali ? 1 : 0}
              max={ali ? 50 : 65535}
              value={r.Priority ?? ""}
              onChange={(e) =>
                patch({
                  Priority:
                    e.target.value === "" ? undefined : Number(e.target.value),
                })
              }
            />
          </label>
        )}
      </div>
    </ChangeForm>
  );
}

function RouteForm({ page, back, done, ...scope }: Tools) {
  const root = scope.d.Name;
  const prior = page.route || { ID: "", Pattern: root + "/*", Script: "" };
  const [route, set] = useState(prior),
    [skip, bypass] = useState(!!prior.ID && !prior.Script);
  const { data, error } = useCloud<Worker[]>(scope, "workers");
  const [hosts, setHosts] = useState<string[]>([]);
  const domain = scope.d.ID,
    synced = scope.p.data.DNS[domain]?.Synced;
  useEffect(() => {
    if (!synced) return;
    let active = true;
    api("dns?id=" + encodeURIComponent(domain))
      .then((records: DNSRecord[]) => {
        const names = records.filter((r) => r.Proxied).map((r) => r.Name);
        if (active) setHosts([...new Set(names)].sort());
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [domain, synced]);
  const selected = {
    ...route,
    Pattern: route.Pattern.trim(),
    Script: skip ? "" : route.Script.trim(),
  };
  const preview = (x: Route) =>
    x.Pattern + "  →  " + (x.Script || "跳过 Worker");
  const pattern = route.Pattern.replace(/^https?:\/\//, "");
  const host = pattern.split("/")[0] || root;
  const edited = preview(selected) !== preview(prior);
  return (
    <ChangeForm
      scope={scope}
      kind="route"
      hasID={!!route.ID}
      original={preview(prior)}
      values={{ Route: selected, Previous: prior, Bypass: skip }}
      remove={{ Route: prior, Previous: prior }}
      dirty={edited || (!route.ID && skip)}
      preview={
        !skip && !selected.Script
          ? selected.Pattern + "  →  请选择目标脚本"
          : preview(selected)
      }
      back={back}
      done={done}
    >
      {hosts.length > 0 && (
        <label className="field">
          从已代理的域名选择
          <select
            value={hosts.includes(host) ? host : ""}
            onChange={(e) => {
              if (e.target.value)
                set({
                  ...route,
                  Pattern:
                    (route.Pattern.match(/^https?:\/\//)?.[0] || "") +
                    e.target.value +
                    (pattern.includes("/")
                      ? pattern.slice(pattern.indexOf("/"))
                      : "/*"),
                });
            }}
          >
            <option value="">自定义匹配规则</option>
            {hosts.map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        </label>
      )}
      <label className="field">
        匹配规则
        <input
          required
          value={route.Pattern}
          onChange={(e) => set({ ...route, Pattern: e.target.value })}
          placeholder={"www." + root + "/*"}
          spellCheck={false}
        />
      </label>
      <div className="cf-chips">
        {[
          ["根域名", root + "/*"],
          ["全部子域名", "*." + root + "/*"],
          ["根域名和子域名", "*" + root + "/*"],
          [
            "订阅路径",
            (route.Pattern.match(/^https?:\/\//)?.[0] || "") + host + "/sub*",
          ],
        ].map(([text, v]) => (
          <button
            key={text}
            type="button"
            onClick={() => set({ ...route, Pattern: v })}
          >
            {text}
          </button>
        ))}
      </div>
      <small>
        星号匹配任意字符。带参数的地址请在路径末尾加 *，例如 /sub* 也会匹配
        /subscribe。更具体的路由优先。
      </small>
      <label className="field">
        目标 Worker
        {data?.length ? (
          <select
            required={!skip}
            disabled={skip}
            value={route.Script}
            onChange={(e) => set({ ...route, Script: e.target.value })}
          >
            <option value="">请选择脚本</option>
            {Array.from(new Set([...data.map((x) => x.Name), prior.Script]))
              .filter(Boolean)
              .map((x) => (
                <option key={x}>{x}</option>
              ))}
          </select>
        ) : (
          <input
            required={!skip}
            pattern="[a-z0-9_][a-z0-9_\-]*"
            disabled={skip}
            value={route.Script}
            placeholder="填写 Worker 名称"
            onChange={(e) => set({ ...route, Script: e.target.value })}
          />
        )}
      </label>
      {error && (
        <small className="orange">{error}。也可直接输入已知脚本名称。</small>
      )}
      <label className="cf-check">
        <input
          type="checkbox"
          checked={skip}
          onChange={(e) => bypass(e.target.checked)}
        />
        此路径跳过 Worker，作为例外规则
      </label>
      <div className="cf-hint">
        <Cloud size={18} />
        {hosts.includes(host)
          ? host + " 已开启代理。"
          : "请确认 " + host + " 的 DNS 已开启代理。"}
        保存路由不会自动修改 DNS。
      </div>
    </ChangeForm>
  );
}

function CloudList({
  scope,
  kind,
  render,
  create,
}: {
  scope: Scope;
  kind: "workers" | "routes";
  render: (item: Route | Worker) => ReactNode;
  create?: () => void;
}) {
  const { data, error, refresh } = useCloud<Array<Route | Worker>>(scope, kind);
  const [query, search] = useState("");
  const routes = kind === "routes";
  if (!data) return <CloudStatus error={error} refresh={refresh} />;
  const rows = data.filter((x) =>
    ("Name" in x
      ? [x.Name, ...(x.Hosts || [])].join(" ")
      : x.Pattern + " " + x.Script
    )
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );
  return (
    <>
      <div className="cf-line">
        <b className="mr-auto">
          {routes ? "域名路由" : "生产应用"} · {data.length}
        </b>
        <button className="btn" onClick={refresh}>
          <RefreshCw />
          刷新
        </button>
        {create && (
          <button className="btn primary" onClick={create}>
            <Plus />
            添加路由
          </button>
        )}
      </div>
      <small>
        {routes
          ? "这里仅列出路径路由。通过自定义域名访问的脚本，请到「Worker 应用」编辑代码。"
          : "选择应用即可查看入口 JS。使用自定义域名的应用无需创建路径路由。发布会影响该应用的全部访问地址。"}
      </small>
      {data.length > 0 && (
        <input
          type="search"
          placeholder={
            routes ? "搜索域名、路径或脚本" : "搜索应用名称或自定义域名"
          }
          value={query}
          onChange={(e) => search(e.target.value)}
        />
      )}
      <div className="dns-list">
        {rows.map(render)}
        {!rows.length && (
          <div className="blank empty">
            {routes ? <RouteIcon /> : <Code2 />}
            {data.length
              ? "没有匹配结果"
              : routes
                ? "尚未添加路由"
                : "该账户暂无 Worker 脚本"}
          </div>
        )}
      </div>
    </>
  );
}
export function CloudTools(props: Tools) {
  const { page, go, p } = props;
  const writable = !!p.data.CFWrite;
  const open = (script: string) =>
    go({ tab: page.tab, tool: "script", script });
  if (page.tool === "route") return <RouteForm {...props} />;
  if (page.tool === "script" && page.script)
    return <WorkerEditor {...props} worker={page.script} />;
  if (page.tab === "routes")
    return (
      <CloudList
        key="routes"
        kind="routes"
        scope={props}
        create={
          writable ? () => go({ tab: "routes", tool: "route" }) : undefined
        }
        render={(item) => {
          const r = item as Route;
          return (
            <div key={r.ID} className="dns-row cf-line">
              <RouteIcon className="cf-symbol" size={18} />
              <div className="flex-1 min-w-0">
                <b>{r.Pattern}</b>
                {r.Script ? (
                  <button className="cf-link" onClick={() => open(r.Script)}>
                    <Code2 size={15} />
                    {r.Script}
                    <ArrowRight size={14} />
                  </button>
                ) : (
                  <small className="block mt-1">跳过 Worker</small>
                )}
              </div>
              {writable && (
                <button
                  className="btn"
                  onClick={() => go({ tab: "routes", tool: "route", route: r })}
                >
                  <Pencil />
                  编辑
                </button>
              )}
            </div>
          );
        }}
      />
    );
  return (
    <CloudList
      key="workers"
      kind="workers"
      scope={props}
      render={(item) => {
        const w = item as Worker;
        return (
          <button
            key={w.Name}
            className="dns-row cf-line text-left cf-worker"
            onClick={() => open(w.Name)}
          >
            <span className="domain-icon">
              <FileCode2 size={19} />
            </span>
            <span className="flex-1 min-w-0">
              <b>{w.Name}</b>
              {w.Hosts?.map((host) => (
                <span className="block mt-1 text-[var(--accent)]" key={host}>
                  {host}
                </span>
              ))}
              {w.HostsUnavailable && (
                <small className="block orange">自定义域名列表未完整加载</small>
              )}
              {w.updated_on && (
                <small className="block mt-1">
                  更新于 {new Date(w.updated_on).toLocaleString()}
                </small>
              )}
            </span>
            <span className="cf-link">
              {writable ? (
                <>
                  <Code2 size={16} />
                  编辑代码
                </>
              ) : (
                <>
                  <ShieldCheck size={16} />
                  查看代码
                </>
              )}
              <ArrowRight size={15} />
            </span>
          </button>
        );
      }}
    />
  );
}
