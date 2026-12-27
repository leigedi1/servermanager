import { AvatarEditor } from "./avatar";
import {
  useState,
  useEffect,
  useRef,
  lazy,
  Suspense,
  type ReactNode,
} from "react";
import {
  ArrowLeft,
  Copy,
  File,
  Folder,
  FolderOpen,
  Play,
  Terminal,
  Trash2,
  Upload,
  X,
  Pencil,
  Plus,
  Save,
} from "lucide-react";
import { motion, useIsPresent } from "motion/react";
import { Trend } from "./trend";
import { TariffCard, TariffEditor } from "./tariff";
import {
  api,
  copySSH,
  timeLabel,
  date,
  estimate,
  recorded,
  rate,
  saveFile,
  sshCmd,
  uptime,
  type Props,
  type Server,
  type Account,
  type Script,
  type Panel,
} from "./model";
import { DomainDrawer, CloudflareForm } from "./domains";
import { AliForm, ESA } from "./aliyun";
import { NoticeCenter } from "./notices";
import { Credit, Status, Usage } from "./ui";
const Console = lazy(() => import("./terminal"));
export function Field({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <label className="field">
      {label}
      {children}
    </label>
  );
}
export function inputFor<T extends object>(v: T, set: (a: T) => void) {
  return (
    k: keyof T,
    label: string,
    type = "text",
    required = false,
    placeholder = "",
  ) => {
    const opts = {
      value: String(v[k] ?? ""),
      required,
      placeholder,
      onChange: (e: { target: { value: string } }) =>
        set({
          ...v,
          [k]: type === "number" ? Number(e.target.value) : e.target.value,
        }),
    };
    return (
      <Field label={label}>
        {type === "area" ? (
          <textarea rows={4} {...opts} />
        ) : (
          <input type={type} step="any" {...opts} />
        )}
      </Field>
    );
  };
}
export function Select({
  label,
  value,
  options,
  change,
}: {
  label: string;
  value: string;
  options: string[][];
  change: (s: string) => void;
}) {
  return (
    <Field label={label}>
      <select value={value} onChange={(e) => change(e.target.value)}>
        {options.map(([key, title]) => (
          <option key={key} value={key}>
            {title || key}
          </option>
        ))}
      </select>
    </Field>
  );
}
type FormProps = { p: Props; id?: string };
function Actions({
  p,
  id,
  kind,
  body,
}: { kind: string; body: object } & FormProps) {
  const [busy, set] = useState(false);
  async function submit(del = false) {
    if (del && !confirm("确认删除此记录？")) return;
    set(true);
    try {
      await api(del ? "delete" : "save", { Kind: kind, ID: id, ...body });
      await p.refresh();
      p.open("");
      p.toast(del ? "已删除" : "已保存");
    } catch (e) {
      p.toast(String(e));
    } finally {
      set(false);
    }
  }
  return (
    <div className="actions flex gap-3 mt-5">
      {id && (
        <button
          type="button"
          className="btn red"
          disabled={busy}
          onClick={() => submit(true)}
        >
          <Trash2 />
          删除
        </button>
      )}
      <button
        className="btn primary flex-1"
        disabled={busy}
        onClick={(e) => {
          e.preventDefault();
          if (e.currentTarget.form?.reportValidity()) submit();
        }}
      >
        <Save />
        保存
      </button>
    </div>
  );
}
const templates: [string, string, number, number][] = [
  ["Google Cloud", "GCP 免费试用", 300, 90],
  ["Microsoft Azure", "Azure 学生认证", 100, 365],
  ["AWS", "AWS 试用抵扣金", 100, 90],
  ["阿里云", "阿里云代金券", 0, 365],
  ["Oracle Cloud", "Oracle Cloud", 300, 30],
  ["DigitalOcean", "DigitalOcean", 200, 60],
  ["Vultr", "Vultr", 100, 30],
  ["自定义", "", 0, 30],
];
function preset([Provider, Name, n, d]: (typeof templates)[number]) {
  return {
    ID: "",
    Name,
    Provider,
    Currency: Provider === "阿里云" ? "CNY" : "USD",
    Start: date(),
    End: date(d),
    Total: n * 100,
    Balance: n * 100,
  };
}
import { Billing } from "./billing";
function AccountForm({ p, id }: FormProps) {
  const existing = p.data.Accounts.find((a) => a.ID === id);
  const [revision, bump] = useState(0);
  const [a, set] = useState<Account>(existing || preset(templates[0]));
  const [custom, choose] = useState(
    !templates.some((t) => t[0] === a.Provider),
  );
  const field = inputFor(a, set);
  return (
    <form className="stack" onSubmit={(e) => e.preventDefault()}>
      <Select
        label="厂商模板 · 额度与期限可编辑"
        value={custom ? "自定义" : a.Provider}
        options={templates.map((t) => [t[0]])}
        change={(v) => {
          choose(v === "自定义");
          set(
            existing
              ? { ...a, Provider: v }
              : { ...preset(templates.find((t) => t[0] === v)!), ID: a.ID },
          );
        }}
      />
      {custom && field("Provider", "厂商名称", "text", true)}
      {field("Name", "账户名称", "text", true)}
      <Select
        label="币种"
        value={a.Currency}
        options={["USD", "CNY", "EUR", "JPY"].map((c) => [c])}
        change={(Currency) => set({ ...a, Currency })}
      />
      <div className="pair">
        {(["Total", "Balance"] as const).map((k) => (
          <Field
            key={k}
            label={
              k === "Total"
                ? "总额度（未知可留空）"
                : a.Pricing
                  ? "核对时余额"
                  : "剩余金额"
            }
          >
            <input
              key={revision + a.Provider + (a.Pricing ? "estimate" : "manual")}
              type="number"
              required={k === "Balance"}
              min={k === "Total" ? 0.01 : 0}
              step={k === "Total" ? ".01" : ".000001"}
              defaultValue={
                k === "Total"
                  ? a.Total / 100 || ""
                  : Number((recorded(a) / 100).toFixed(6))
              }
              onChange={(e) => {
                const micros = Math.round(Number(e.target.value) * 1e6);
                const cents = Math.round(micros / 1e4);
                set({
                  ...a,
                  [k]: cents,
                  ...(k === "Balance"
                    ? { RemainderMicros: micros - cents * 1e4 }
                    : {}),
                });
              }}
            />
          </Field>
        ))}
      </div>
      <div className="pair">
        <Field label="开始日期（选填）">
          <input
            type="date"
            value={a.Start}
            onChange={(e) => {
              const Start = e.target.value;
              set({
                ...a,
                Start,
                End:
                  !existing && Start
                    ? date(
                        templates.find((t) => t[0] === a.Provider)?.[3] ?? 30,
                        Start,
                      )
                    : a.End,
              });
            }}
          />
        </Field>
        {field("End", "到期日期", "date", true)}
      </div>
      {field("Notes", "核对记录与费用说明", "area")}
      <Billing
        key={a.Provider}
        a={a}
        set={(v) => {
          if (v.Balance !== a.Balance) bump(revision + 1);
          set(v);
        }}
        p={p}
      />
      {a.End && (
        <div className="info stack">
          <Credit a={a} />
          <small>{estimate(a)}</small>
        </div>
      )}
      <Actions p={p} id={id} kind="accounts" body={{ Account: a }} />
    </form>
  );
}
function ServerForm({ p, id }: FormProps) {
  const [s, set] = useState<Server>(
    p.data.Servers.find((s) => s.ID === id) || {
      ID: "",
      Name: "",
      Host: "",
      Port: 22,
      User: "root",
      Account: "",
      Region: "",
      Spec: "",
      Auth: "password",
      Tags: "",
      Secret: "",
      Notes: "",
      Fingerprint: "",
    },
  );
  const field = inputFor(s, (v) =>
    set({
      ...v,
      Fingerprint: v.Host !== s.Host || v.Port !== s.Port ? "" : v.Fingerprint,
    }),
  );
  async function probe() {
    try {
      const fp = await api("fingerprint", {
        Server: { Host: s.Host, Port: s.Port },
      });
      if (confirm("请通过云控制台核对以下主机指纹，确认一致后信任：\n" + fp))
        set({ ...s, Fingerprint: fp });
    } catch (e) {
      p.toast(String(e));
    }
  }
  return (
    <form className="stack" onSubmit={(e) => e.preventDefault()}>
      {field("Name", "服务器名称", "text", true)}
      <Select
        label="绑定账户"
        value={s.Account}
        options={[
          ["", "独立 VPS"],
          ...p.data.Accounts.map((a) => [a.ID, a.Name]),
        ]}
        change={(Account) => set({ ...s, Account })}
      />
      <div className="pair">
        {field("Host", "IP / 域名", "text", true)}
        {field("Port", "SSH 端口", "number", true)}
      </div>
      {!p.demo && (
        <>
          <div className="flex items-end gap-2">
            {field("Fingerprint", "SHA256 主机指纹", "text", true)}
            <button className="btn" type="button" onClick={probe}>
              获取指纹
            </button>
          </div>
          <small>请在可信控制台独立核对指纹后保存。</small>
        </>
      )}
      <div className="pair">
        {field("User", "用户名", "text", true)}
        <Select
          label="认证方式"
          value={s.Auth}
          options={[
            ["password", "密码"],
            ["key", "SSH 私钥"],
          ]}
          change={(Auth) => set({ ...s, Auth, Secret: "" })}
        />
      </div>
      {p.demo ? (
        <small>演示模式不需要凭据，所有指标均为模拟数据。</small>
      ) : (
        field(
          "Secret",
          s.Auth === "key" ? "SSH 私钥（无口令）" : "SSH 密码",
          s.Auth === "key" ? "area" : "password",
          !id,
          id ? "留空保留原凭据" : "",
        )
      )}
      <div className="pair">
        {field("Region", "地区")}
        {field("Spec", "硬件规格")}
      </div>
      {field("Tags", "标签（逗号分隔）")}
      {field("Notes", "备注", "area")}
      <Actions p={p} id={id} kind="servers" body={{ Server: s }} />
    </form>
  );
}
function Detail({ p, s }: { p: Props; s: Server }) {
  const a = p.data.Accounts.find((v) => v.ID === s.Account),
    m = p.metrics[s.ID],
    online = m?.Status === "在线";
  return (
    <div className="stack detail">
      <div className="flex justify-between">
        <h2>{s.Name}</h2>
        <Status value={m?.Stale ? "采样延迟" : m?.Status} />
      </div>
      <small>
        {[s.Region, s.Spec, m?.At ? "采样 " + timeLabel(m.At) : ""]
          .filter(Boolean)
          .join(" · ")}
      </small>
      <button
        className="btn justify-between"
        onClick={() => copySSH(s, p.toast)}
      >
        <code className="truncate" title={sshCmd(s)}>
          {sshCmd(s)}
        </code>
        <Copy />
      </button>
      <div className="flex gap-2 flex-wrap">
        {[
          ["终端", Terminal],
          ["文件", FolderOpen],
          ["执行", Play],
          ["服务器", Pencil],
        ].map(([t, I]) => (
          <button
            key={String(t)}
            className={"btn flex-1 " + (t === "终端" ? "primary" : "")}
            onClick={() => p.open(String(t), s.ID)}
          >
            <I />
            {t === "服务器" ? "编辑" : String(t)}
          </button>
        ))}
      </div>
      <Trend m={m} />
      <div className="info stack measurements">
        {(["CPU", "Mem", "Disk"] as const).map((k, i) => (
          <div key={k} className="flex justify-between items-center">
            {["CPU", "内存", "磁盘"][i]}
            <Usage n={online ? m[k] : undefined} />
          </div>
        ))}
        <div>
          {m?.ICMP ? "ICMP Ping" : "TCP 延迟"}　{m?.Ping ? m.Ping + " ms" : "—"}
        </div>
        <div>
          网络　{online ? "↑ " + rate(m.Up) + "　↓ " + rate(m.Down) : "—"}
        </div>
        <div>运行时长　{online ? uptime(m.Uptime) : "—"}</div>
      </div>
      <TariffCard p={p} s={s} />
      {a ? (
        <button
          className="info stack text-left"
          onClick={() => p.open("账户", a.ID)}
        >
          <b>{a.Name}</b>
          <Credit a={a} />
          <small>{estimate(a)}</small>
        </button>
      ) : (
        <b>独立 VPS</b>
      )}
      <div className="flex gap-1 flex-wrap">
        {s.Tags.split(/[,，]/)
          .filter(Boolean)
          .map((t, i) => (
            <span className="pill" key={i}>
              {t}
            </span>
          ))}
      </div>
      <small>备注</small>
      <p className="whitespace-pre-wrap">{s.Notes || "暂无备注"}</p>
    </div>
  );
}
function ScriptForm({ p, id }: FormProps) {
  const [s, set] = useState<Script>(
    p.data.Scripts.find((s) => s.ID === id) || {
      Name: "",
      ID: "",
      Command: "",
    },
  );
  const field = inputFor(s, set);
  return (
    <form className="stack" onSubmit={(e) => e.preventDefault()}>
      {field("Name", "脚本名称", "text", true)}
      {field("Command", "命令", "area", true)}
      <Actions p={p} id={id} kind="scripts" body={{ Script: s }} />
    </form>
  );
}
export function Scripts(p: Props) {
  return (
    <div className="cards">
      {p.data.Scripts.map((s) => (
        <div className="surface accountCard" key={s.ID}>
          <h2>{s.Name}</h2>
          <pre>{s.Command}</pre>
          <div className="flex gap-2">
            <button className="btn" onClick={() => p.open("脚本", s.ID)}>
              <Pencil />
              编辑
            </button>
            <button
              className="btn primary"
              onClick={() => p.open("执行", s.ID)}
            >
              <Play />
              执行
            </button>
          </div>
        </div>
      ))}
      <button className="surface empty newCard" onClick={() => p.open("脚本")}>
        <Plus className="inline" size={16} /> 新建脚本
      </button>
    </div>
  );
}
function Run({ p, id }: FormProps) {
  const [ids, set] = useState(
      p.data.Servers.filter((s) => s.ID === id).map((s) => s.ID),
    ),
    [cmd, edit] = useState(
      p.data.Scripts.find((s) => s.ID === id)?.Command || "",
    ),
    [out, result] = useState<Record<string, string>>({}),
    [busy, wait] = useState(false);
  async function start() {
    if (
      !confirm("确认在选中的 " + ids.length + " 台服务器上执行此命令？\n" + cmd)
    )
      return;
    wait(true);
    try {
      result(
        p.demo
          ? Object.fromEntries(ids.map((i) => [i, "[演示] 未向主机发送命令"]))
          : await api("run", { IDs: ids, Command: cmd }),
      );
    } catch (e) {
      p.toast(String(e));
    } finally {
      wait(false);
    }
  }
  return (
    <div className="stack">
      <select value="" onChange={(e) => edit(e.target.value)}>
        <option value="">从脚本库选择</option>
        {p.data.Scripts.map((s) => (
          <option key={s.ID} value={s.Command}>
            {s.Name}
          </option>
        ))}
      </select>
      <textarea
        rows={5}
        placeholder="输入命令"
        value={cmd}
        onChange={(e) => edit(e.target.value)}
      />
      {p.data.Servers.map((s) => (
        <label key={s.ID}>
          <input
            type="checkbox"
            checked={ids.includes(s.ID)}
            onChange={(e) =>
              set(
                e.target.checked
                  ? [...ids, s.ID]
                  : ids.filter((i) => i !== s.ID),
              )
            }
          />{" "}
          {s.Name} · {s.Host}
        </label>
      ))}
      <button
        className="btn primary"
        disabled={busy || !ids.length || !cmd}
        onClick={start}
      >
        {busy ? "执行中…" : "执行命令"}
      </button>
      {Object.entries(out).map(([i, t]) => (
        <pre key={i}>
          {p.data.Servers.find((s) => s.ID === i)?.Name}
          {"\n"}
          {t || "完成"}
        </pre>
      ))}
    </div>
  );
}
function Files({ p, id }: FormProps) {
  const [dir, set] = useState<{
    Path: string;
    Items: { Name: string; Size: number; Dir: boolean }[];
  }>({ Path: ".", Items: [] });
  const path = (n: string) => dir.Path.replace(/\/$/, "") + "/" + n;
  async function load(Path: string) {
    try {
      set(
        p.demo
          ? {
              Path: Path === "." || Path.endsWith("..") ? "/home/demo" : Path,
              Items: [{ Name: "demo.txt", Size: 9, Dir: false }],
            }
          : await api("files", { ID: id, Path }),
      );
    } catch (e) {
      p.toast(String(e));
    }
  }
  useEffect(() => {
    load(".");
  }, []);
  async function upload(f?: File) {
    if (!f) return;
    try {
      await api(
        "upload?id=" +
          encodeURIComponent(id!) +
          "&path=" +
          encodeURIComponent(path(f.name)),
        f,
      );
      await load(dir.Path);
      p.toast("已上传");
    } catch (e) {
      p.toast(String(e));
    }
  }
  return (
    <div className="stack">
      <b>{dir.Path}</b>
      <button className="btn" onClick={() => load(path(".."))}>
        <ArrowLeft />
        上一级
      </button>
      {p.demo ? (
        <small>演示文件 · 上传已禁用</small>
      ) : (
        <label className="btn">
          <Upload />
          上传文件
          <input
            type="file"
            hidden
            onChange={(e) => upload(e.target.files?.[0])}
          />
        </label>
      )}
      {dir.Items.map((f) => (
        <button
          key={f.Name}
          className="flex items-center gap-2"
          onClick={async () => {
            try {
              if (f.Dir) await load(path(f.Name));
              else
                saveFile(
                  p.demo
                    ? new Blob(["CloudDeck"])
                    : await api("download", { ID: id, Path: path(f.Name) }),
                  f.Name,
                );
            } catch (e) {
              p.toast(String(e));
            }
          }}
        >
          {f.Dir ? <Folder /> : <File />}
          {f.Name}
          <small>{!f.Dir && f.Size + " B"}</small>
        </button>
      ))}
    </div>
  );
}
export function Drawer({ p, panel: { type, id } }: { p: Props; panel: Panel }) {
  const ref = useRef<HTMLElement>(null);
  const close = () => {
    if (ref.current?.querySelector("[data-cf-busy]")) return;
    if (
      !ref.current?.querySelector("[data-cf-dirty]") ||
      confirm("放弃尚未提交的更改？")
    )
      p.open("");
  };
  const present = useIsPresent();
  useEffect(() => {
    const el = ref.current;
    if (!el || !present) return;
    if (!el.contains(document.activeElement)) el.focus({ preventScroll: true });
    const key = (e: KeyboardEvent) => {
      if (
        e.key === "Escape" &&
        type !== "终端" &&
        !e.defaultPrevented &&
        !e.isComposing
      )
        close();
      if (
        e.key !== "Tab" ||
        (type === "终端" &&
          el.querySelector(".xterm")?.contains(document.activeElement))
      )
        return;
      const items = Array.from(
        el.querySelectorAll<HTMLElement>(
          'button:enabled, a[href], input:enabled, select:enabled, textarea:enabled, [tabindex="0"]',
        ),
      ).filter((n) => n.getClientRects().length);
      const first = items.at(0),
        last = items.at(-1);
      if (!first || !last) return;
      if (
        e.shiftKey &&
        (document.activeElement === first || document.activeElement === el)
      ) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [type, present]);
  const s = p.data.Servers.find((s) => s.ID === id);
  return (
    <motion.div
      className="overlay"
      inert={!present}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      onClick={close}
    >
      <motion.aside
        className={
          type === "终端"
            ? "wide"
            : type === "ESA 边缘函数" ||
                ((type === "域名" || type === "Worker 应用") && id)
              ? "cf-panel"
              : ""
        }
        role="dialog"
        ref={ref}
        tabIndex={-1}
        aria-label={type === "到期" ? "即将到期" : type}
        aria-modal
        initial={{ x: "100%" }}
        animate={{ x: 0 }}
        exit={{ x: "100%" }}
        transition={{ type: "spring", stiffness: 390, damping: 38 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="drawerhead flex items-center gap-2">
          {s && type !== "详情" && (
            <button
              className="icon"
              title="返回服务器详情"
              onClick={() => p.open("详情", id)}
            >
              <ArrowLeft />
            </button>
          )}
          <h2>
            {["账户", "服务器", "脚本"].includes(type)
              ? id
                ? "编辑"
                : "添加"
              : ""}
            {type === "账户"
              ? "云账户"
              : type === "执行"
                ? "执行命令"
                : type === "到期"
                  ? "15 天内到期的账户与域名"
                  : type === "域名"
                    ? id
                      ? "域名详情"
                      : "添加域名"
                    : type === "提醒"
                      ? "告警中心"
                      : type === "详情"
                        ? "服务器详情"
                        : type}
          </h2>
          <button title="关闭" className="icon ml-auto" onClick={close}>
            <X />
          </button>
        </div>
        {type === "设置头像" ? (
          <AvatarEditor p={p} />
        ) : type === "阿里云连接" ? (
          <AliForm p={p} />
        ) : type === "ESA 边缘函数" ? (
          <ESA key={p.data.AliWrite + String(p.data.Aliyun)} p={p} />
        ) : type === "Cloudflare" ? (
          <CloudflareForm p={p} />
        ) : type === "域名" || type === "Worker 应用" ? (
          <DomainDrawer p={p} id={id} workers={type === "Worker 应用"} />
        ) : type === "账户" ? (
          <AccountForm p={p} id={id} />
        ) : type === "服务器" ? (
          <ServerForm p={p} id={id} />
        ) : type === "详情" && s ? (
          <Detail p={p} s={s} />
        ) : type === "基本资费" && s ? (
          <TariffEditor p={p} s={s} />
        ) : type === "脚本" ? (
          <ScriptForm p={p} id={id} />
        ) : type === "执行" ? (
          <Run p={p} id={id} />
        ) : type === "文件" ? (
          <Files p={p} id={id} />
        ) : type === "终端" && s ? (
          <Suspense fallback="加载终端…">
            <Console s={s} demo={p.demo} />
          </Suspense>
        ) : (
          <NoticeCenter p={p} dueOnly={type === "到期"} />
        )}
      </motion.aside>
    </motion.div>
  );
}
