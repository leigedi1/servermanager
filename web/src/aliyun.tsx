import { useState, useRef } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  Cloud,
  CloudCog,
  Code2,
  Copy,
  Link2,
  RefreshCw,
  ChevronRight,
  ShieldCheck,
} from "lucide-react";
import { api, type Domain, type Props } from "./model";
import { useCloud, CloudStatus } from "./cloud-api";
import { WorkerEditor } from "./worker-editor";

export function AliCard({ p }: { p: Props }) {
  if (p.demo) return null;
  return (
    <div className="surface cf-strip">
      <span className="domain-icon cf-icon">
        <CloudCog size={22} />
      </span>
      <div className="flex-1">
        <b>阿里云 · 云解析与 ESA</b>{" "}
        <span className={"pill " + (p.data.Aliyun ? "mint" : "muted")}>
          {p.data.Aliyun
            ? p.data.AliWrite
              ? "已启用编辑"
              : "已连接 · 只读"
            : "未连接"}
        </span>
        <small className="block mt-1">
          {p.data.Aliyun
            ? "添加域名时可从云解析选择，或直接管理账户下的边缘函数。"
            : "接入 RAM 用户后，可导入域名、查看解析和发布边缘函数。"}
        </small>
      </div>
      {p.data.Aliyun && (
        <button className="btn primary" onClick={() => p.open("ESA 边缘函数")}>
          <Code2 />
          ESA 边缘函数
        </button>
      )}
      <button className="btn" onClick={() => p.open("阿里云连接")}>
        <Link2 />
        {p.data.Aliyun ? "管理阿里云" : "连接阿里云"}
      </button>
    </div>
  );
}

const permissions = [
  [
    "domain:QueryCommonInfo",
    "alidns:DescribeDomains",
    "alidns:DescribeDomainRecords",
    "alidns:DescribeDomainRecordInfo",
  ],
  [
    "esa:ListUserRoutines",
    "esa:GetRoutine",
    "esa:ListRoutineCodeVersions",
    "esa:GetRoutineCodeVersion",
    "esa:ListRoutineRoutes",
    "esa:ListRoutineRelatedRecords",
  ],
  [
    "alidns:AddDomainRecord",
    "alidns:UpdateDomainRecord",
    "alidns:DeleteDomainRecord",
    "alidns:SetDomainRecordStatus",
  ],
  [
    "esa:GetRoutineStagingCodeUploadInfo",
    "esa:CommitRoutineStagingCode",
    "esa:PublishRoutineCodeVersion",
  ],
];
export function AliForm({ p }: { p: Props }) {
  const connected = p.data.Aliyun;
  const [ID, id] = useState(""),
    [Secret, secret] = useState(""),
    [Edit, edit] = useState(!!p.data.AliWrite),
    [busy, wait] = useState(false),
    [error, report] = useState(""),
    [dns, setDns] = useState(true),
    [esa, setEsa] = useState(true);
  const Keep = connected && !ID.trim() && !Secret.trim();
  const Action = permissions
    .filter((_, i) => (i < 2 || Edit) && (i % 2 ? esa : dns))
    .flat();
  const policy = JSON.stringify(
    { Version: "1", Statement: [{ Effect: "Allow", Action, Resource: "*" }] },
    null,
    2,
  );
  async function submit(Disconnect = false) {
    if (
      busy ||
      (Disconnect &&
        !confirm(
          "断开阿里云连接并移除本地密钥和阿里云解析缓存？域名资料与云端配置将保留。",
        ))
    )
      return;
    wait(true);
    report("");
    try {
      await api(
        "aliyun",
        Disconnect
          ? { Disconnect }
          : { ID: ID.trim(), Secret: Secret.trim(), Keep, Edit },
      );
      id("");
      secret("");
      await p.refresh();
      p.open("");
      p.toast(
        Disconnect
          ? "已断开阿里云连接"
          : Edit
            ? "已允许阿里云编辑与发布"
            : "已连接阿里云 · 只读",
      );
    } catch (e) {
      report((e as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <form
      className="stack"
      data-cf-busy={busy || undefined}
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className="info stack">
        <b className="cf-line">
          <ShieldCheck size={18} />
          使用专用 RAM 用户
        </b>
        <small>
          使用中国站接口和杭州 ESA 接入点。请为 RAM 用户启用 OpenAPI
          访问，按需授权，不要填写主账号密钥。
        </small>
        <a
          className="btn"
          href="https://ram.console.aliyun.com/users"
          target="_blank"
          rel="noopener noreferrer"
        >
          前往 RAM 控制台 <ArrowUpRight />
        </a>
      </div>
      <label className="cf-check">
        <input
          type="checkbox"
          checked={Edit}
          onChange={(e) => edit(e.target.checked)}
        />
        <span>
          允许修改解析和发布 ESA 代码
          <small className="block mt-1">
            默认只读。实际权限仍由 RAM 策略限制。
          </small>
        </span>
      </label>
      <details className="cf-details">
        <summary>生成 RAM 自定义权限策略</summary>
        <div className="cf-line mt-3">
          <label>
            <input
              type="checkbox"
              checked={dns}
              onChange={(e) => setDns(e.target.checked)}
            />{" "}
            域名与 DNS
          </label>
          <label>
            <input
              type="checkbox"
              checked={esa}
              onChange={(e) => setEsa(e.target.checked)}
            />{" "}
            ESA 函数
          </label>
        </div>
        <small className="block my-3">
          选项仅影响复制的策略。当前模板包含所选服务的{Edit ? "读写" : "读取"}
          权限，适用于所有资源。可在 RAM 进一步限定支持资源级授权的操作。
        </small>
        {!!Action.length && (
          <>
            <textarea
              className="font-mono"
              rows={6}
              readOnly
              value={policy}
              aria-label="RAM 权限策略"
            />
            <button
              type="button"
              className="btn mt-2"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(policy);
                  p.toast("已复制策略 JSON");
                } catch {
                  p.toast("请手动复制策略");
                }
              }}
            >
              <Copy />
              复制策略 JSON
            </button>
          </>
        )}
      </details>
      <label className="field">
        AccessKey ID
        <input
          autoComplete="off"
          spellCheck={false}
          value={ID}
          required={!Keep}
          placeholder={connected ? "留空沿用原密钥" : "RAM 用户的 AccessKey ID"}
          onChange={(e) => id(e.target.value)}
        />
      </label>
      <label className="field">
        AccessKey Secret
        <input
          type="password"
          autoComplete="new-password"
          value={Secret}
          required={!Keep}
          placeholder="密钥仅在服务器加密保存"
          onChange={(e) => secret(e.target.value)}
        />
      </label>
      <small>
        连接时验证云解析或 ESA 列表读取权限。密钥不回显，不包含在导出的备份中。
      </small>
      {error && (
        <small role="alert" className="red">
          {error}
        </small>
      )}
      <button
        className="btn primary"
        disabled={busy || (Keep && Edit === !!p.data.AliWrite)}
      >
        {busy ? "处理中…" : connected ? "保存连接设置" : "验证并连接"}
      </button>
      {connected && (
        <button
          type="button"
          className="btn red"
          disabled={busy}
          onClick={() => submit(true)}
        >
          断开阿里云连接
        </button>
      )}
    </form>
  );
}

type Zone = { DomainName: string; AliDomain: boolean; RecordCount: number };
export function AliDomainFields({
  p,
  d,
  patch,
}: {
  p: Props;
  d: Domain;
  patch: (v: Partial<Domain>) => void;
}) {
  const [zones, set] = useState<Zone[]>(),
    [busy, wait] = useState(false),
    [error, report] = useState("");
  const current = useRef(d.Name);
  current.current = d.Name;
  async function load(expiry = false) {
    wait(true);
    report("");
    try {
      if (expiry) {
        const End = await api("aliyun/manage", {
          Action: "expiry",
          Name: d.Name,
        });
        if (
          current.current === d.Name &&
          (!d.End || d.End === End || confirm("将到期日更新为 " + End + "？"))
        )
          patch({ End, Registrar: "阿里云" });
      } else set(await api("aliyun/manage", { Action: "zones" }));
    } catch (e) {
      report((e as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <>
      <label className="field">
        DNS 服务商
        <select
          value={
            d.DNSMode === "auto" || (!d.DNSMode && !d.DNSProvider)
              ? "auto"
              : d.DNSProvider || ""
          }
          onChange={(e) =>
            patch(
              e.target.value === "auto"
                ? { DNSMode: "auto" }
                : { DNSMode: "manual", DNSProvider: e.target.value },
            )
          }
        >
          <option value="auto">
            自动识别{d.Detected ? " · " + d.Detected : " · 根据 NS 判断"}
          </option>
          <option value="">Cloudflare</option>
          <option
            value="aliyun"
            disabled={!p.data.Aliyun && d.DNSProvider !== "aliyun"}
          >
            阿里云 DNS{!p.data.Aliyun ? "（未连接）" : ""}
          </option>
          <option value="public">公开 DNS · 仅根域名</option>
        </select>
      </label>
      {p.data.Aliyun && (
        <>
          <div className="cf-line">
            {!d.ID && (
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() => load()}
              >
                <Cloud />
                从阿里云解析选择
              </button>
            )}
            <button
              type="button"
              className="btn"
              disabled={busy || !d.Name.trim()}
              onClick={() => load(true)}
            >
              <RefreshCw />
              查询阿里云到期日
            </button>
          </div>
          {zones &&
            (!zones.length ? (
              <small>没有可选的云解析域名</small>
            ) : (
              <select
                aria-label="阿里云域名列表"
                value=""
                onChange={(e) => {
                  const z = zones.find((x) => x.DomainName === e.target.value);
                  if (z)
                    patch({
                      Name: z.DomainName,
                      DNSProvider: "aliyun",
                      DNSMode: "auto",
                      Registrar: z.AliDomain ? "阿里云" : "",
                      End: "",
                    });
                }}
              >
                <option value="">选择域名并填入表单</option>
                {zones.map((z) => (
                  <option
                    key={z.DomainName}
                    disabled={p.data.Domains.some(
                      (x) => x.Name === z.DomainName,
                    )}
                    value={z.DomainName}
                  >
                    {z.DomainName} · {z.RecordCount} 条解析
                  </option>
                ))}
              </select>
            ))}
          {error && (
            <small className="orange" role="alert">
              {error}
            </small>
          )}
        </>
      )}
      <small>
        选择实际托管解析的服务商。保存只会更新本地资料与缓存，不会迁移 DNS
        或修改 NS。{p.data.Aliyun && "到期日查询仅适用于阿里云注册域名。"}
      </small>
    </>
  );
}
type Routine = {
  RoutineName: string;
  DefaultRelatedRecord: string;
  HasAssets: boolean;
  CreateTime: string;
};
type Links = {
  Hosts: { RecordName: string; Env: string }[];
  Routes: {
    RouteName: string;
    Rule: string;
    RouteEnable: string;
    SiteName: string;
  }[];
  Warning: string;
};
function Bindings({ p, worker }: { p: Props; worker: string }) {
  const { data, error, refresh } = useCloud<Links>(
    { p, esa: true },
    "links",
    worker,
  );
  if (!data) return <CloudStatus error={error} refresh={refresh} />;
  return (
    <div className="dns-list mt-3">
      {data.Warning && <small className="orange">{data.Warning}</small>}
      {!data.Warning && !data.Hosts.length && !data.Routes.length && (
        <small>未配置额外关联域名或路径路由</small>
      )}
      {data.Hosts.map((h) => (
        <div key={h.RecordName + h.Env} className="cf-line">
          <b>{h.RecordName}</b>
          <small>{h.Env}</small>
        </div>
      ))}
      {data.Routes.map((r, i) => (
        <div key={i} className="dns-row">
          <b>{r.RouteName}</b> · {r.SiteName} · {r.RouteEnable}
          <code>{r.Rule}</code>
        </div>
      ))}
    </div>
  );
}
export function ESA({ p }: { p: Props }) {
  const { data, error, refresh } = useCloud<Routine[]>(
    { p, esa: true },
    "workers",
  );
  const [q, search] = useState(""),
    [active, open] = useState<Routine>(),
    [links, show] = useState(false);
  if (!p.data.Aliyun) return <small>阿里云已断开连接</small>;
  if (!data) return <CloudStatus error={error} refresh={refresh} />;
  if (active)
    return (
      <div className="stack">
        <div className="cf-line">
          <button
            className="icon"
            title="返回函数列表"
            onClick={() => {
              if (
                document.querySelector("[data-cf-busy]") ||
                (document.querySelector("[data-cf-dirty]") &&
                  !confirm("放弃尚未发布的更改？"))
              )
                return;
              show(false);
              open(undefined);
            }}
          >
            <ArrowLeft />
          </button>
          <b>{active.RoutineName}</b>
          <span className="pill orange">生产环境</span>
        </div>
        <details
          className="cf-details"
          onToggle={(e) => {
            if (e.currentTarget.open) show(true);
          }}
        >
          <summary>域名与路由 · 查看</summary>
          {active.DefaultRelatedRecord && (
            <small className="block mt-2">{active.DefaultRelatedRecord}</small>
          )}
          {links && <Bindings p={p} worker={active.RoutineName} />}
        </details>
        {active.HasAssets ? (
          <div className="info">
            该应用包含静态资源，请在 ESA 控制台管理部署包。
          </div>
        ) : (
          <WorkerEditor p={p} esa worker={active.RoutineName} />
        )}
      </div>
    );
  const items = data.filter((x) =>
    (x.RoutineName + " " + x.DefaultRelatedRecord)
      .toLowerCase()
      .includes(q.toLowerCase().trim()),
  );
  return (
    <div className="stack">
      <div className="cf-line">
        <b className="mr-auto">边缘函数 · {data.length}</b>
        <button className="btn" onClick={refresh}>
          <RefreshCw />
          刷新
        </button>
      </div>
      <small>
        打开已有函数可查看绑定和路由。单文件 JS 支持下载、查找替换与版本恢复。
      </small>
      {!p.data.AliWrite && (
        <button className="cf-hint" onClick={() => p.open("阿里云连接")}>
          当前为只读模式<span>管理连接 →</span>
        </button>
      )}
      <input
        type="search"
        placeholder="搜索函数名称或默认域名"
        value={q}
        onChange={(e) => search(e.target.value)}
      />
      <div className="dns-list">
        {items.map((r) => (
          <button
            key={r.RoutineName}
            className="dns-row cf-line cf-worker text-left"
            onClick={() => open(r)}
          >
            <span className="domain-icon">
              <Code2 size={18} />
            </span>
            <span className="min-w-0 flex-1">
              <b>{r.RoutineName}</b>
              <small className="block mt-1">
                {r.DefaultRelatedRecord || "未设置默认域名"}
              </small>
            </span>
            <span className="cf-link">
              {r.HasAssets
                ? "查看详情"
                : p.data.AliWrite
                  ? "编辑代码"
                  : "查看代码"}
              <ChevronRight size={15} />
            </span>
          </button>
        ))}
        {!items.length && (
          <div className="blank empty">
            {data.length ? "未找到匹配项" : "该账户暂无 ESA 函数"}
          </div>
        )}
      </div>
    </div>
  );
}
