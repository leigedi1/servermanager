import { useEffect, useRef, useState } from "react";
import {
  Check,
  CloudUpload,
  Download,
  FileCode2,
  History,
  Replace,
  Undo2,
  Upload,
} from "lucide-react";
import { saveFile } from "./model";
import {
  CloudStatus,
  request,
  useCloud,
  type APIContext as Scope,
} from "./cloud-api";

type Source = {
  File: string;
  Code: string;
  Version: string;
  Files: number;
  History: { Version: string; Time: string }[];
};
const limit = 1024 * 1024;
const bytes = (s: string) => new TextEncoder().encode(s).length;
const size = (s: string) => (bytes(s) / 1024).toFixed(1) + " KiB";

function Changes({ before, after }: { before: string; after: string }) {
  let first = 0,
    end = 0;
  const common = Math.min(before.length, after.length);
  while (first < common && before[first] === after[first]) first++;
  while (
    end < common - first &&
    before[before.length - 1 - end] === after[after.length - 1 - end]
  )
    end++;
  const snippet = (s: string) => {
    const change = s.slice(first, Math.min(s.length - end, first + 320));
    return (
      <>
        {first > 80 ? "…" : ""}
        {s.slice(Math.max(0, first - 80), first)}
        <mark>{change || "∅"}</mark>
        {first + 320 < s.length - end
          ? "…"
          : s.slice(s.length - end, s.length - end + 80) +
            (end > 80 ? "…" : "")}
      </>
    );
  };
  return (
    <div className="cf-diff">
      <small>
        首处变化在第 {before.slice(0, first).split("\n").length} 行 ·
        变更范围节选
      </small>
      <div>
        <b>线上</b>
        <code>{snippet(before)}</code>
      </div>
      <div>
        <b>草稿</b>
        <code>{snippet(after)}</code>
      </div>
    </div>
  );
}

export function WorkerEditor({ worker, ...scope }: Scope & { worker: string }) {
  const { data, error, refresh } = useCloud<Source>(scope, "code", worker);
  const [published, setPublished] = useState("");
  if (!data) return <CloudStatus error={error} refresh={refresh} />;
  if (published)
    return (
      <div className="info stack" role="status">
        <b className="cf-line mint">
          <Check size={19} />
          {worker} 已提交发布
        </b>
        <span>
          新版本 {published} · 上一版 {data.Version}
        </span>
        <small>
          {scope.d ? "Cloudflare" : "阿里云 ESA"}{" "}
          已接收发布请求。请重新读取确认生效版本，需要恢复时可在历史版本中载入旧代码。
        </small>
        <button
          className="btn"
          onClick={() => {
            setPublished("");
            refresh();
          }}
        >
          重新读取线上代码
        </button>
      </div>
    );
  return (
    <Editor {...scope} source={data} worker={worker} published={setPublished} />
  );
}
function Editor({
  source,
  worker,
  published,
  ...scope
}: Scope & { source: Source; worker: string; published: (v: string) => void }) {
  const esa = !scope.d;
  const writable = esa ? !!scope.p.data.AliWrite : !!scope.p.data.CFWrite;
  const short = (v: string) => (esa ? v : v.slice(0, 8));
  const [code, set] = useState(source.Code),
    [error, report] = useState(""),
    [busy, wait] = useState(""),
    [find, search] = useState(""),
    [replacement, replace] = useState(""),
    [history, choose] = useState(""),
    [drag, hover] = useState(false),
    [origin, label] = useState("");
  const picker = useRef<HTMLInputElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const dirty = source.Code !== code;
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true;
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  const discard = () => !dirty || confirm("覆盖当前未发布的草稿？");
  function draft(value: string, from: string) {
    if (!value.trim() || bytes(value) > limit || value.includes("\0")) {
      report("请选择 1 MiB 以内的非空 UTF-8 JavaScript 文件");
      return;
    }
    set(value);
    report("");
    label(from);
  }
  async function load(file?: File) {
    if (!writable || busy || !file) return;
    if (!/\.m?js$/i.test(file.name) || file.size > limit) {
      report("请选择 1 MiB 以内的 .js 或 .mjs 文件");
      return;
    }
    if (!discard()) return;
    wait("读取中");
    try {
      draft(
        new TextDecoder("utf-8", { fatal: true }).decode(
          await file.arrayBuffer(),
        ),
        file.name,
      );
    } catch {
      report("文件读取失败，请检查 UTF-8 编码");
    } finally {
      wait("");
    }
  }
  async function restore() {
    if (!history || !discard()) return;
    wait("读取中");
    report("");
    try {
      const old: Source = await request(scope, "code", {
        Worker: worker,
        Version: history,
      });
      if (
        old.File !== source.File &&
        !confirm(
          "历史版本入口为 " +
            old.File +
            "，仍将其内容载入 " +
            source.File +
            "？",
        )
      )
        return;
      draft(old.Code, "历史版本 " + short(old.Version));
    } catch (e) {
      report((e as Error).message);
    } finally {
      wait("");
    }
  }
  function substitute() {
    if (!find) return;
    const count =
      (code.length - code.replaceAll(find, "").length) / find.length;
    if (!count) {
      report("没有找到指定文本");
      return;
    }
    if (bytes(code) + count * (bytes(replacement) - bytes(find)) > limit) {
      report("替换后代码超过 1 MiB");
      return;
    }
    if (count > 1 && !confirm("在草稿中替换全部 " + count + " 处匹配文本？"))
      return;
    draft(
      code.replaceAll(find, () => replacement),
      "已替换 " + count + " 处",
    );
  }
  async function publish() {
    if (!dirty || busy || !writable) return;
    if (
      !confirm(
        "将 " +
          source.File +
          (esa ? " 发布到 ESA 生产函数「" : " 发布到 Worker「") +
          worker +
          "」？\n\n" +
          size(source.Code) +
          " → " +
          size(code) +
          (esa ? "\n将覆盖共享测试代码槽，生成新版本并发布到生产环境。" : "") +
          "\n关联域名和路由均会生效。请确认代码来源可信。",
      )
    )
      return;
    wait("发布中…");
    report("");
    try {
      const result = await request(scope, "publish", {
        Worker: worker,
        Version: source.Version,
        File: source.File,
        Code: code,
      });
      published(result.ID);
    } catch (e) {
      report((e as Error).message);
    } finally {
      wait("");
    }
  }
  return (
    <fieldset
      className="stack cf-editor min-w-0"
      disabled={!!busy}
      data-cf-busy={busy || undefined}
      data-cf-dirty={dirty || undefined}
    >
      <div className="cf-line">
        <span className="domain-icon">
          <FileCode2 size={19} />
        </span>
        <span className="flex-1 min-w-0">
          <b>{worker}</b>
          <small className="block mt-1">
            {source.File} · 线上 {short(source.Version)}
          </small>
        </span>
        <button
          className="btn"
          onClick={() =>
            saveFile(
              new Blob([code], { type: "text/javascript" }),
              worker + (dirty ? "-draft" : "-" + short(source.Version)) + ".js",
            )
          }
        >
          <Download />
          {dirty ? "下载草稿" : "下载 JS"}
        </button>
      </div>
      {writable && (
        <>
          <input
            hidden
            type="file"
            accept=".js,.mjs"
            ref={picker}
            onChange={(e) => {
              void load(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
          <button
            className={"cf-drop" + (drag ? " over" : "")}
            onClick={() => picker.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              hover(true);
            }}
            onDragLeave={() => hover(false)}
            onDrop={(e) => {
              e.preventDefault();
              hover(false);
              void load(e.dataTransfer.files[0]);
            }}
          >
            <Upload size={19} />
            <span>
              <b>选择或拖入 JS 文件替换</b>
              <small className="block mt-1">
                .js / .mjs · 最大 1 MiB · 先载入草稿
              </small>
            </span>
          </button>
          <details className="cf-details">
            <summary>
              <Replace size={16} />
              查找与替换
            </summary>
            <div className="cf-line mt-3">
              <input
                aria-label="查找内容"
                placeholder="查找文本"
                value={find}
                onChange={(e) => search(e.target.value)}
              />
              <input
                aria-label="替换内容"
                placeholder="替换为"
                value={replacement}
                onChange={(e) => replace(e.target.value)}
              />
              <button
                className="btn"
                disabled={!find}
                onClick={() => {
                  const el = editor.current;
                  if (!el) return;
                  const index = el.value.indexOf(find, el.selectionEnd);
                  const pos = index === -1 ? el.value.indexOf(find) : index;
                  if (pos < 0) {
                    report("没有找到指定文本");
                    return;
                  }
                  report("");
                  el.focus();
                  el.setSelectionRange(pos, pos + find.length);
                }}
              >
                查找
              </button>
              <button
                className="btn"
                disabled={!find || find === replacement}
                onClick={substitute}
              >
                全部替换
              </button>
            </div>
          </details>
          <details className="cf-details">
            <summary>
              <History size={16} />
              历史版本 · 恢复入口代码
            </summary>
            <small className="block mt-2">
              {esa
                ? "载入可用版本的 JS，包括未上线版本。发布时使用生产环境配置。"
                : "仅恢复旧版 JS 到草稿，发布后才生效。其他文件、变量和绑定沿用当前设置。"}
            </small>
            {source.History.length > 1 ? (
              <div className="cf-line mt-3">
                <select
                  aria-label="历史版本"
                  value={history}
                  onChange={(e) => choose(e.target.value)}
                >
                  <option value="">选择历史版本</option>
                  {source.History.slice(1).map((v) => (
                    <option value={v.Version} key={v.Version}>
                      {new Date(v.Time).toLocaleString()} · {short(v.Version)}
                    </option>
                  ))}
                </select>
                <button className="btn" disabled={!history} onClick={restore}>
                  载入草稿
                </button>
              </div>
            ) : (
              <small className="block mt-2">暂无可用的历史版本</small>
            )}
          </details>
        </>
      )}
      <div className="cf-source">
        <div className="cf-line">
          <b>{dirty ? "未发布 · " + (origin || "手动编辑") : "线上代码"}</b>
          <small className="ml-auto">{size(code)}</small>
          {dirty && (
            <button
              className="icon"
              title="还原线上代码"
              onClick={() => {
                if (discard()) {
                  set(source.Code);
                  label("");
                  report("");
                }
              }}
            >
              <Undo2 />
            </button>
          )}
        </div>
        <textarea
          ref={editor}
          aria-label={esa ? "ESA 入口代码" : "Worker 入口代码"}
          readOnly={!writable}
          spellCheck={false}
          autoCapitalize="none"
          autoComplete="off"
          autoCorrect="off"
          wrap="off"
          value={code}
          onChange={(e) => {
            set(e.target.value);
            report("");
            label("");
          }}
        />
      </div>
      {dirty && <Changes before={source.Code} after={code} />}
      {error && (
        <p role="alert" className="red">
          {error}
        </p>
      )}
      {writable && (
        <div className="cf-footer cf-line">
          <small className="min-w-0 flex-1">
            {esa
              ? "提交后会生成一个新版本，发布到生产环境。"
              : source.Files > 1
                ? "保留其他 " + (source.Files - 1) + " 个文件与设置。"
                : "保留环境变量和绑定。"}
            影响全部关联路由。
          </small>
          <button
            className="btn primary"
            disabled={!dirty || !code.trim() || bytes(code) > limit}
            onClick={publish}
          >
            <CloudUpload />
            {busy || "发布新版本"}
          </button>
        </div>
      )}
      {bytes(code) > limit && (
        <small className="red">入口文件已超过 1 MiB</small>
      )}
    </fieldset>
  );
}
