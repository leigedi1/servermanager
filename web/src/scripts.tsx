import { useRef, useState } from "react";
import {
  Play,
  Pencil,
  Terminal,
  Search,
  Gauge,
  FileUp,
  Save,
  Trash2,
  RotateCw,
  Copy,
  Server as NodeIcon,
  Plus,
} from "lucide-react";
import { api, type Props, type Script } from "./model";
import "./scripts.css";

const quota = "sudo -n /usr/local/sbin/vpn-quota-ctl status";
const isQuota = (c: string) =>
  [quota, quota.replace(" -n", "")].includes(c.trim());
const bat = (c: string) =>
  /^\s*(?:@?echo\s+off|chcp\s+65001|@?setlocal|powershell(?:\.exe)?\s|ssh(?:\.exe)?\s+-i\s)/im.test(
    c,
  ) || /powershell\.exe.*\.ps1/i.test(c);
type FormProps = { p: Props; id?: string };
type Result = { Output: string; Error: string; at: number };
const blank: Script = { Name: "", Command: "", ID: "", Targets: [] };

function useExecution(p: Props) {
  const [results, show] = useState<Record<string, Result | null>>({});
  const busy = Object.values(results).includes(null);
  const lock = useRef(false);
  async function run(cmd: string, ids: string[], quick = false) {
    if (lock.current || !cmd.trim() || !ids.length) return;
    if (bat(cmd)) return p.toast("请在脚本编辑器中先转换 BAT 文件");
    const names = ids.map(
      (id) => p.data.Servers.find((v) => v.ID === id)?.Name,
    );
    if (names.includes(undefined))
      return p.toast("目标节点已删除，请重新编辑脚本");
    if (
      !quick &&
      !confirm("确认执行命令？\n" + names.join("、") + "\n\n" + cmd)
    )
      return;
    lock.current = true;
    show(Object.fromEntries(ids.map((id) => [id, null])));
    const pending = [...ids];
    async function worker() {
      while (pending.length) {
        const id = pending.shift()!;
        let entry: Result;
        try {
          if (p.demo) {
            const sample = p.data.Servers.findIndex((v) => v.ID === id) % 2;
            entry = {
              Error: "",
              Output: isQuota(cmd)
                ? "Billing Month : 2026-12 (resets 1st 00:00:00 UTC)\nStatus : OK\nLimit : 107374182400 bytes (100 GiB)\nUsed : " +
                  (sample ? "89120571392" : "26843545600") +
                  " bytes\nRemaining : " +
                  (sample ? "18253611008" : "80530636800") +
                  " bytes"
                : "演示模式，未执行命令",
              at: Date.now(),
            };
          } else {
            const r = await api("run", {
              IDs: [id],
              Command: cmd,
              Detailed: true,
            });
            if (!r[id] || typeof r[id].Output !== "string")
              throw Error("未收到执行结果，请核对连接状态");
            entry = { ...r[id], at: Date.now() };
          }
        } catch (e) {
          entry = { Error: String(e), Output: "", at: Date.now() };
        }
        show((prev) => ({ ...prev, [id]: entry }));
      }
    }
    try {
      await Promise.all(
        Array.from({ length: Math.min(3, ids.length) }, worker),
      );
    } finally {
      lock.current = false;
    }
  }
  return { results, busy, run };
}

function parseQuota(out: string) {
  const bytes = (key: string) =>
    Number(
      out
        .match(
          new RegExp("^\\s*" + key + "\\s*:\\s*([\\d,]+)\\s+bytes", "im"),
        )?.[1]
        .replaceAll(",", ""),
    );
  const limit = bytes("Limit"),
    used = bytes("Used"),
    left = bytes("Remaining");
  if (
    ![limit, used, left].every(Number.isSafeInteger) ||
    limit <= 0 ||
    used < 0 ||
    left < 0
  )
    return null;
  return {
    limit,
    used,
    left,
    percent: (100 * used) / limit,
    month: out.match(/Billing Month\s*:\s*(\d{4}-\d\d)/i)?.[1],
    status: out.match(/^Status\s*:\s*(.+)$/im)?.[1].trim(),
    reset: out.includes("resets 1st 00:00:00 UTC"),
  };
}
const gib = (v: number) => (v / 2 ** 30).toFixed(2);
function Results({
  p,
  results,
}: {
  p: Props;
  results: Record<string, Result | null>;
}) {
  if (!Object.keys(results).length) return null;
  return (
    <div className="job-results" aria-live="polite">
      {Object.entries(results).map(([id, r]) => {
        const q = r && !r.Error ? parseQuota(r.Output) : null;
        const tone =
          q && (q.percent >= 95 || (q.status && q.status !== "OK"))
            ? "var(--bad)"
            : q && q.percent >= 80
              ? "var(--warm)"
              : "var(--ok)";
        const output = r ? [r.Output, r.Error].filter(Boolean).join("\n") : "";
        return (
          <section key={id} className="job-node">
            <div className="job-line">
              <NodeIcon size={15} />
              <b className="flex-1 truncate">
                {p.data.Servers.find((v) => v.ID === id)?.Name || "已删除节点"}
              </b>
              <small>
                {p.demo ? "演示 · " : ""}
                {r ? new Date(r.at).toLocaleTimeString() : "查询中…"}
              </small>
              {r && (
                <strong style={{ color: r.Error ? "var(--bad)" : tone }}>
                  {r.Error ? "失败" : q?.status || "完成"}
                </strong>
              )}
            </div>
            {q && (
              <>
                <div className="job-line mt-4">
                  <span className="flex-1">
                    <small>{q.month} 剩余流量</small>
                    <br />
                    <strong className="job-amount">{gib(q.left)}</strong> GiB
                  </span>
                  <b style={{ color: tone }}>已用 {q.percent.toFixed(2)}%</b>
                </div>
                <div className="quota-meter">
                  <div
                    style={{
                      background: tone,
                      transform: "scaleX(" + Math.min(1, q.percent / 100) + ")",
                    }}
                  />
                </div>
                <div className="job-line justify-between">
                  <small>
                    已用 {gib(q.used)} / {gib(q.limit)} GiB
                  </small>
                  {q.reset && <small>每月 1 日 00:00 UTC 重置</small>}
                </div>
              </>
            )}
            {r && (
              <details open={!q}>
                <summary>执行输出</summary>
                <pre>{output || "执行成功，无文本输出"}</pre>
                {output && (
                  <button
                    className="btn"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(output);
                        p.toast("已复制");
                      } catch {
                        p.toast("请手动选择文本复制");
                      }
                    }}
                  >
                    <Copy />
                    复制结果
                  </button>
                )}
              </details>
            )}
          </section>
        );
      })}
    </div>
  );
}

function Targets({
  p,
  ids,
  change,
}: {
  p: Props;
  ids: string[];
  change: (ids: string[]) => void;
}) {
  const all = p.data.Servers;
  return (
    <div className="job-targets">
      <div className="job-line justify-between">
        <b>
          目标服务器 · {ids.length} / {all.length}
        </b>
        <button
          type="button"
          onClick={() => change(ids.length ? [] : all.map((v) => v.ID))}
        >
          {ids.length ? "清空" : "全选"}
        </button>
      </div>
      {all.map((v) => (
        <label className="job-line" key={v.ID}>
          <input
            type="checkbox"
            checked={ids.includes(v.ID)}
            onChange={(e) =>
              change(
                e.target.checked
                  ? [...ids, v.ID]
                  : ids.filter((i) => i !== v.ID),
              )
            }
          />
          <span className="flex-1 truncate">{v.Name}</span>
          <small>{v.Host}</small>
        </label>
      ))}
      {!all.length && <small>请先在资源概览添加服务器。</small>}
    </div>
  );
}

export function ScriptForm({ p, id }: FormProps) {
  const [s, set] = useState(p.data.Scripts.find((v) => v.ID === id) || blank);
  const [busy, wait] = useState(false),
    [hint, report] = useState(""),
    input = useRef<HTMLInputElement>(null);
  const ids = (s.Targets || []).filter((i) =>
    p.data.Servers.some((v) => v.ID === i),
  );
  const shared = isQuota(s.Command)
    ? (s.Shared || []).filter((i) => ids.includes(i))
    : [];
  async function convert(text: string, name = s.Name) {
    report("");
    wait(true);
    try {
      if (/powershell\.exe.*\.ps1/i.test(text))
        throw Error(
          "这是 Windows 本机 PowerShell 启动器，请在桌面运行。面板无法控制电脑上的 SSH 隧道。",
        );
      if (/-----BEGIN .*PRIVATE KEY-----/.test(text))
        throw Error("请勿导入私钥");
      const parsed: Script = await api("scripts/preview", {
        Text: text.replace(/(\s-i\s+)(?:"[^"]+"|\S+)/gi, '$1"local-key"'),
      });
      set({ ...s, ...parsed, ID: s.ID, Name: name || "SSH 查询" });
      report(
        "已匹配 " +
          parsed.Targets?.length +
          " 台服务器。请核对命令和目标，保存后使用面板 SSH 凭据。",
      );
    } catch (e) {
      report(String(e));
    } finally {
      wait(false);
    }
  }
  async function load(file: File) {
    if (file.size > 65536) return report("文件不能超过 64 KiB");
    try {
      const raw = await file.arrayBuffer();
      let text: string;
      try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(raw);
      } catch {
        text = new TextDecoder("gb18030").decode(raw);
      }
      const name = s.Name || file.name.replace(/\.[^.]+$/, "");
      if (/\.(bat|cmd)$/i.test(file.name) || bat(text))
        return convert(text, name);
      if (!/\.(sh|txt)$/i.test(file.name) || text.includes("\0"))
        throw Error("请选择 BAT、CMD、SH 或 TXT 文件");
      set({ ...s, Name: name, Command: text, Quick: false });
      report("");
    } catch (e) {
      report(String(e));
    }
  }
  async function save(del = false) {
    if (del && !confirm("确定删除此脚本？")) return;
    wait(true);
    try {
      await api(del ? "delete" : "save", {
        Kind: "scripts",
        ID: id,
        Script: {
          ...s,
          Targets: ids,
          Shared: shared,
          SharedGiB: shared.length ? (s.SharedGiB ?? 200) : 0,
          Quick: !!ids.length && !!s.Quick,
        },
      });
      await p.refresh();
      p.open("");
      p.toast(del ? "已删除" : "脚本与目标已保存");
    } catch (e) {
      report(String(e));
    } finally {
      wait(false);
    }
  }
  return (
    <div className="stack">
      <label className="field">
        脚本名称
        <input
          value={s.Name}
          placeholder="例如 月度流量查询"
          onChange={(e) => set({ ...s, Name: e.target.value })}
        />
      </label>
      <div className="job-line">
        <button
          className="btn"
          disabled={busy}
          onClick={() => input.current?.click()}
        >
          <FileUp />
          导入文件
        </button>
        <input
          hidden
          ref={input}
          type="file"
          accept=".bat,.cmd,.sh,.txt"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) void load(f);
          }}
        />
        <button
          className="btn"
          onClick={() => {
            set({
              ...s,
              Name: s.Name || "VPN 月度流量",
              Command: quota,
              Quick: true,
            });
            report("");
          }}
        >
          <Gauge />
          流量查询模板
        </button>
      </div>
      <small>
        支持 SH、TXT 和包含相同 SSH 命令的 BAT、CMD。仅转换远程命令，不运行
        Windows 程序。请勿粘贴密码或私钥。
      </small>
      <label className="field">
        Linux 命令
        <textarea
          className="font-mono"
          rows={5}
          value={s.Command}
          onChange={(e) => {
            set({ ...s, Command: e.target.value, Quick: false });
            report("");
          }}
          placeholder="输入命令或粘贴 SSH 批处理脚本"
        />
      </label>
      {bat(s.Command) && (
        <button
          disabled={busy}
          className="btn"
          onClick={() => convert(s.Command)}
        >
          转换 BAT 并匹配节点
        </button>
      )}
      {hint && (
        <div className="info" role="status">
          {hint}
        </div>
      )}
      {isQuota(s.Command) && (
        <small>
          独立节点使用 vpn-quota-ctl，需要免密
          sudo。共享节点使用主网卡出站统计。查询不会修改网络限制。
        </small>
      )}
      <Targets p={p} ids={ids} change={(Targets) => set({ ...s, Targets })} />
      {isQuota(s.Command) && ids.length >= 2 && (
        <div className="job-targets stack">
          <b>共用月度额度（可选）</b>
          <small>
            选中的节点共用一份额度，其他目标继续独立查询。每月 1 日 00:00 UTC
            重新计量。
          </small>
          {ids.map((i) => (
            <label className="job-line" key={i}>
              <input
                type="checkbox"
                checked={shared.includes(i)}
                onChange={(e) =>
                  set({
                    ...s,
                    Shared: e.target.checked
                      ? [...shared, i]
                      : shared.filter((x) => x !== i),
                    SharedGiB: s.SharedGiB || 200,
                  })
                }
              />
              {p.data.Servers.find((v) => v.ID === i)?.Name}
            </label>
          ))}
          {!!shared.length && (
            <label className="field">
              共享上限（GiB）
              <input
                type="number"
                min={1}
                max={1000000}
                value={s.SharedGiB || ""}
                onChange={(e) =>
                  set({ ...s, SharedGiB: Number(e.target.value) })
                }
              />
            </label>
          )}
          {shared.length === 1 && <small>请至少选择两台共享节点。</small>}
        </div>
      )}
      {ids.length ? (
        <label className="job-line">
          <input
            type="checkbox"
            checked={!!s.Quick}
            onChange={(e) => set({ ...s, Quick: e.target.checked })}
          />
          允许一键执行，点击后不再确认
        </label>
      ) : (
        <small>留空可保存为模板，运行时选择节点。</small>
      )}
      <div className="actions flex gap-2">
        {id && (
          <button
            className="btn red"
            disabled={busy}
            onClick={() => save(true)}
          >
            <Trash2 />
            删除
          </button>
        )}
        <button
          className="btn primary flex-1"
          disabled={
            busy || !s.Name.trim() || !s.Command.trim() || bat(s.Command)
          }
          onClick={() => save()}
        >
          <Save />
          保存脚本
        </button>
      </div>
    </div>
  );
}

function SharedTraffic({ p, s }: { p: Props; s: Script }) {
  const ids = s.Shared || [],
    limit = s.SharedGiB || 200;
  const rows = ids.map((id) => {
    const m = p.metrics[id];
    const fresh =
      m?.Status === "在线" && !m.Stale && Math.abs(Date.now() - m.At) < 30000;
    return {
      id,
      name: p.data.Servers.find((v) => v.ID === id)?.Name || "节点已删除",
      data: fresh ? m.Egress : undefined,
    };
  });
  const month = rows[0]?.data?.Month;
  const ready = !!month && rows.every((r) => r.data?.Month === month);
  const used = rows.reduce((total, row) => total + (row.data?.Bytes || 0), 0);
  const cap = limit * 2 ** 30,
    ratio = used / cap;
  const tone =
    ratio >= 0.95 ? "var(--bad)" : ratio >= 0.8 ? "var(--warm)" : "var(--ok)";
  return (
    <section className="job-node mt-4">
      <div className="job-line">
        <Gauge size={17} />
        <b className="flex-1">
          {p.demo ? "演示 · " : ""}共享流量 · {limit} GiB
        </b>
        <small>{month} · 每月 1 日 UTC 重置</small>
      </div>
      {ready ? (
        <>
          <div className="job-line mt-4">
            <span className="flex-1">
              <small>{ratio > 1 ? "预估超出" : "预估剩余"}</small>
              <br />
              <strong className="job-amount">
                {gib(Math.abs(cap - used))}
              </strong>{" "}
              GiB
            </span>
            <b style={{ color: tone }}>
              合计已用 {gib(used)} GiB · {(100 * ratio).toFixed(2)}%
            </b>
          </div>
          <div className="quota-meter">
            <div
              style={{
                background: tone,
                transform: "scaleX(" + Math.min(1, ratio) + ")",
              }}
            />
          </div>
        </>
      ) : (
        <p className="orange my-3">
          等待所有节点返回同一账期的数据，暂不计算剩余额度。
        </p>
      )}
      <div className="job-line mt-3">
        {rows.map((r) => (
          <div
            key={r.id}
            className="job-line flex-1 rounded-lg p-3"
            style={{ background: "var(--soft)", minWidth: "min(100%,210px)" }}
          >
            <NodeIcon size={15} />
            <span className="flex-1">{r.name}</span>
            <b>{r.data ? gib(r.data.Bytes) + " GiB" : "暂无数据"}</b>
          </div>
        ))}
      </div>
      <small className="block mt-3">
        按主网卡出站流量估算，包含非 VPN
        流量。首次接入前的重启可能导致漏计，仅供参考，不会自动断网。
      </small>
    </section>
  );
}
function Job({ p, s }: { p: Props; s: Script }) {
  const { run, busy, results } = useExecution(p);
  const ids = s.Targets || [],
    names = ids.map((i) => p.data.Servers.find((v) => v.ID === i)?.Name);
  const isTraffic = isQuota(s.Command),
    missing = names.includes(undefined),
    legacy = bat(s.Command);
  const shared = isTraffic ? s.Shared || [] : [];
  const single = ids.filter((id) => !shared.includes(id));
  const [queried, setQueried] = useState(false);
  return (
    <article className="surface job">
      <div className="job-line">
        <span className="job-symbol">
          {isTraffic ? <Gauge /> : <Terminal />}
        </span>
        <div className="job-title">
          <h2>{s.Name}</h2>
          <small>
            {legacy
              ? "请先编辑并转换 BAT"
              : missing
                ? "部分目标已删除，请重新选择"
                : ids.length
                  ? names.join(" · ")
                  : "运行时选择服务器"}
          </small>
        </div>
        <button
          className="btn"
          disabled={busy}
          onClick={() => p.open("脚本", s.ID)}
        >
          <Pencil />
          编辑
        </button>
        <button
          className="btn primary"
          disabled={busy || missing || legacy}
          onClick={() => {
            if (!ids.length) return p.open("执行", s.ID);
            setQueried(true);
            if (single.length) void run(s.Command, single, s.Quick);
          }}
        >
          {busy ? <RotateCw className="animate-spin" /> : <Play />}
          {busy
            ? "执行中…"
            : !ids.length
              ? "选择节点"
              : s.Quick
                ? isTraffic
                  ? "查询流量"
                  : "一键执行"
                : "确认执行"}
        </button>
      </div>
      {!legacy && !isTraffic && <pre className="job-command">{s.Command}</pre>}
      {!!shared.length &&
        (queried ? (
          <SharedTraffic p={p} s={s} />
        ) : (
          <small className="block mt-3">
            其中{" "}
            {shared
              .map((id) => p.data.Servers.find((v) => v.ID === id)?.Name)
              .join("、")}{" "}
            共用 {s.SharedGiB} GiB / 月
          </small>
        ))}
      <Results p={p} results={results} />
    </article>
  );
}
export function Scripts(p: Props) {
  const [q, set] = useState("");
  const items = p.data.Scripts.filter((s) =>
    [
      s.Name,
      s.Command,
      ...(s.Targets || []).map(
        (id) => p.data.Servers.find((v) => v.ID === id)?.Name,
      ),
    ]
      .join(" ")
      .toLowerCase()
      .includes(q.trim().toLowerCase()),
  );
  return (
    <div className="stack">
      <div className="job-line justify-between">
        <small>
          共 {p.data.Scripts.length} 个脚本 ·{" "}
          {p.data.Scripts.filter((s) => s.Targets?.length && s.Quick).length}{" "}
          个可一键执行
        </small>
        <label className="job-search">
          <Search size={16} />
          <input
            value={q}
            placeholder="搜索脚本、命令、服务器"
            onChange={(e) => set(e.target.value)}
          />
        </label>
      </div>
      {[...p.data.Scripts]
        .sort((a, b) => Number(!!b.Quick) - Number(!!a.Quick))
        .map((s) => (
          <div
            key={s.ID + s.Command + JSON.stringify([s.Targets, s.Shared])}
            hidden={!items.includes(s)}
          >
            <Job s={s} p={p} />
          </div>
        ))}
      {!items.length && (
        <div className="surface empty">
          {q ? (
            "没有匹配的脚本"
          ) : (
            <button className="btn" onClick={() => p.open("脚本")}>
              <Plus />
              创建脚本或导入 BAT
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function Run({ p, id }: FormProps) {
  const script = p.data.Scripts.find((s) => s.ID === id);
  const [ids, set] = useState<string[]>(
    script?.Targets ||
      p.data.Servers.filter((v) => v.ID === id).map((v) => v.ID),
  );
  const [cmd, edit] = useState(script?.Command || "");
  const { run, busy, results } = useExecution(p);
  return (
    <div className="stack">
      <select
        value=""
        onChange={(e) =>
          edit(
            p.data.Scripts.find((s) => s.ID === e.target.value)?.Command || "",
          )
        }
      >
        <option value="">从脚本库选择</option>
        {p.data.Scripts.map((s) => (
          <option key={s.ID} value={s.ID}>
            {s.Name}
          </option>
        ))}
      </select>
      <textarea
        rows={5}
        placeholder="输入 Linux 命令"
        value={cmd}
        onChange={(e) => edit(e.target.value)}
      />
      <Targets p={p} ids={ids} change={set} />
      <button
        disabled={busy || !cmd.trim() || !ids.length}
        className="btn primary"
        onClick={() => run(cmd, ids)}
      >
        {busy ? "执行中…" : "执行命令"}
      </button>
      <Results p={p} results={results} />
    </div>
  );
}
