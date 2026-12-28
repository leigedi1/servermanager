import { Avatar } from "./avatar";
import { Palette } from "./palette";
import { useEffect, useState } from "react";
import { KeyRound, RefreshCw, ShieldCheck } from "lucide-react";
import { api, saveFile, type Props } from "./model";
import { inputFor, Select } from "./forms";

type SecurityAction = "enable" | "disable" | "password";

function SecurityControls(p: Props) {
  const [action, choose] = useState<SecurityAction | "">("");
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [code, setCode] = useState("");
  const [qr, setQR] = useState<{
    image: string;
    secret: string;
    challenge: string;
  }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const title =
    action === "password"
      ? "更新密码"
      : action === "disable"
        ? "关闭两步验证"
        : "启用两步验证";

  function reset(mode: SecurityAction | "" = "") {
    choose(mode);
    setCurrent("");
    setNext("");
    setCode("");
    setError("");
    setQR(undefined);
  }
  useEffect(() => {
    if (!qr) return;
    const timer = window.setTimeout(
      () => {
        reset("enable");
        setError("二维码已过期，请重新生成并扫码");
      },
      10 * 60 * 1000,
    );
    return () => clearTimeout(timer);
  }, [qr]);
  async function generate() {
    reset("enable");
    setBusy(true);
    try {
      const qrcode = await import("qrcode");
      const v = await api("security", { Action: "generate" });
      const image = await qrcode.toDataURL(v.URL, { width: 196 });
      setQR({ image, secret: v.Secret, challenge: v.Challenge });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function submit() {
    if (!action || busy) return;
    if (!current) return setError("请输入当前 CloudDeck 登录密码");
    if (action === "password") {
      const length = new TextEncoder().encode(next).length;
      if (length < 10 || length > 72) return setError("新密码应为 10–72 字节");
    } else if (!/^\d{6}$/.test(code)) {
      return setError("请输入认证器中的 6 位动态码");
    }
    setError("");
    setBusy(true);
    try {
      await api("security", {
        Action: action,
        Password: current,
        ...(action === "password"
          ? { New: next }
          : { Code: code, Challenge: qr?.challenge }),
      });
      reset();
      const message =
        action === "password"
          ? "密码已更新"
          : action === "enable"
            ? "已启用两步验证"
            : "已关闭两步验证";
      try {
        await p.refresh();
        p.toast(message + "，其他设备已退出");
      } catch {
        p.toast(message + "，请刷新页面查看");
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (!action) {
    return (
      <>
        <div className="flex items-center justify-between gap-2">
          <strong className="flex items-center gap-2">
            <ShieldCheck size={17} />
            两步验证
          </strong>
          <small className={p.data.OTP ? "mint" : ""}>
            {p.data.OTP ? "已启用" : "未启用"}
          </small>
        </div>
        <button
          className={p.data.OTP ? "btn" : "btn primary"}
          disabled={busy}
          onClick={() => (p.data.OTP ? reset("disable") : generate())}
        >
          {p.data.OTP ? "关闭两步验证" : "设置两步验证"}
        </button>
        <button
          className="btn"
          disabled={busy}
          onClick={() => reset("password")}
        >
          <KeyRound size={15} />
          修改登录密码
        </button>
      </>
    );
  }
  return (
    <form
      className="stack securityForm"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <strong>{title}</strong>
      {action === "enable" && (
        <>
          {qr && (
            <>
              <small>
                用认证器扫描二维码，10 分钟内完成绑定。请勿分享二维码或密钥。
              </small>
              <img
                className="self-center rounded-xl"
                src={qr.image}
                alt="两步验证绑定二维码"
                width={196}
                height={196}
              />
              <details key={qr.challenge}>
                <summary>无法扫码？查看手动输入密钥</summary>
                <code>{qr.secret}</code>
              </details>
            </>
          )}
          <button
            type="button"
            className="btn"
            onClick={generate}
            disabled={busy}
          >
            <RefreshCw size={15} />
            {busy && !qr ? "正在生成…" : "重新生成二维码"}
          </button>
        </>
      )}
      {(action !== "enable" || qr) && (
        <>
          <input
            type="hidden"
            autoComplete="username"
            value={p.data.Name}
            readOnly
          />
          <label className="field">
            当前 CloudDeck 登录密码
            <input
              type="password"
              autoComplete="current-password"
              required
              disabled={busy}
              value={current}
              placeholder="输入登录此面板时使用的密码"
              onChange={(e) => {
                setCurrent(e.target.value);
                setError("");
              }}
            />
          </label>
          {action === "password" ? (
            <label className="field">
              新密码
              <input
                type="password"
                autoComplete="new-password"
                required
                disabled={busy}
                value={next}
                placeholder="10–72 字节"
                onChange={(e) => {
                  setNext(e.target.value);
                  setError("");
                }}
              />
            </label>
          ) : (
            <label className="field">
              认证器动态码
              <input
                inputMode="numeric"
                autoComplete="one-time-code"
                required
                disabled={busy}
                value={code}
                placeholder="6 位动态码"
                onChange={(e) => {
                  setCode(e.target.value.replace(/\s/g, ""));
                  setError("");
                }}
              />
            </label>
          )}
        </>
      )}
      {error && (
        <span role="alert" className="red text-sm">
          {error}
        </span>
      )}
      <div className="flex gap-2">
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={() => reset()}
        >
          取消
        </button>
        {(action !== "enable" || qr) && (
          <button type="submit" className="btn primary flex-1" disabled={busy}>
            {busy ? "正在验证…" : title}
          </button>
        )}
      </div>
    </form>
  );
}

export default function Settings(p: Props) {
  const [testing, wait] = useState(false);
  const [config, set] = useState(p.data.Settings),
    [pass, password] = useState("");
  const field = inputFor(config, set);
  async function perform(fn: () => Promise<void>) {
    try {
      await fn();
      await p.refresh();
      p.toast("操作成功");
    } catch (e) {
      p.toast((e as Error).message);
    }
  }
  function backup(file?: File) {
    perform(async () => {
      if (file) {
        if (confirm("将合并备份，并覆盖 ID 相同的账户和服务器。确认导入？"))
          await api("import", {
            Backup: JSON.parse(await file.text()),
            Password: pass,
          });
      } else
        saveFile(
          new Blob([JSON.stringify(await api("export", { Password: pass }))], {
            type: "application/json",
          }),
          "clouddeck.json",
        );
    });
  }
  return (
    <div className="settings">
      <Palette />
      <section className="surface stack">
        <h2>登录与安全</h2>
        <div className="flex items-center gap-3">
          <Avatar data={p.data} />
          <b className="flex-1 truncate">{p.data.Name}</b>
          <button className="btn" onClick={() => p.open("设置头像")}>
            设置头像
          </button>
        </div>
        {p.demo ? (
          <small>演示模式锁定密码和两步验证。个人模式可配置 TOTP。</small>
        ) : (
          <SecurityControls {...p} />
        )}
        <button
          className="btn"
          onClick={() => perform(() => api("security", { Action: "kick" }))}
        >
          退出其他设备
        </button>
        <h2>加密备份</h2>
        <small>
          包含账户、服务器、SSH 凭据和域名资料。Cloudflare
          令牌和解析缓存不随备份导出。
        </small>
        <input
          type="password"
          placeholder="备份密码（至少 10 字节）"
          value={pass}
          onChange={(e) => password(e.target.value)}
        />
        <div className="pair">
          <button className="btn" onClick={() => backup()}>
            导出 JSON
          </button>
          <label className="btn">
            导入 JSON
            <input
              type="file"
              hidden
              accept=".json"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) backup(f);
                e.target.value = "";
              }}
            />
          </label>
        </div>
      </section>
      <section className="surface stack">
        <h2>汇率与通知</h2>
        <small>每 1 美元折合以下金额，按手动汇率估算。</small>
        <div className="pair">
          {field("CNY", "人民币 CNY", "number")}
          {field("EUR", "欧元 EUR", "number")}
        </div>
        {field("JPY", "日元 JPY（填 0 则单独显示）", "number")}
        <Select
          label="服务器告警阈值"
          value={String(config.FailureLimit)}
          options={Array.from({ length: 10 }, (_, i) => [
            String(i + 1),
            "连续检测失败 " + (i + 1) + " 次",
          ])}
          change={(v) => set({ ...config, FailureLimit: Number(v) })}
        />
        <small>
          每台服务器单独计数。Ping 超时会再检查连接，成功一次即清零。等待 SSH
          重试期间不计数。
        </small>
        <Select
          label="账户与域名到期、余额不足及离线通知"
          value={config.Channel}
          options={[
            ["", "关闭"],
            ["PushPlus", "微信（PushPlus）"],
            ...["Telegram", "Bark", "飞书", "Email"].map((s) => [s]),
          ]}
          change={(Channel) =>
            set({ ...config, Channel, URL: "", Password: "" })
          }
        />
        {config.Channel === "Email" ? (
          <>
            {field("SMTP", "SMTP 服务器（STARTTLS，主机:端口）")}
            {field("User", "发件邮箱")}
            {field("Password", "授权码", "password", false, "留空保留")}
          </>
        ) : config.Channel === "PushPlus" ? (
          <label className="field">
            PushPlus Token
            <input
              type="password"
              autoComplete="off"
              disabled={p.demo}
              value={config.URL}
              onChange={(e) => set({ ...config, URL: e.target.value })}
              placeholder={
                p.demo
                  ? "请在个人模式配置"
                  : p.data.Settings.Channel === "PushPlus"
                    ? "已保存，留空保留原令牌"
                    : "粘贴个人令牌"
              }
            />
          </label>
        ) : (
          config.Channel &&
          field(
            "URL",
            config.Channel === "Telegram" ? "Bot Token" : "HTTPS Webhook URL",
            "password",
            false,
            "留空保留",
          )
        )}
        {["Telegram", "Email"].includes(config.Channel) &&
          field("Target", config.Channel === "Email" ? "收件邮箱" : "Chat ID")}
        {config.Channel === "PushPlus" && (
          <>
            <small>
              微信扫码登录{" "}
              <a
                className="underline-offset-2"
                style={{ color: "var(--accent)" }}
                href="https://www.pushplus.plus/"
                target="_blank"
                rel="noreferrer"
              >
                PushPlus 官网
              </a>
              ，复制个人令牌。测试仅发送一条消息，保存后启用微信告警。
            </small>
            <button
              className="btn"
              disabled={
                p.demo ||
                testing ||
                (!config.URL.trim() && p.data.Settings.Channel !== "PushPlus")
              }
              onClick={async () => {
                wait(true);
                try {
                  await api("pushplus-test", { Token: config.URL });
                  p.toast("PushPlus 已受理，请查看微信。测试不会保存设置。");
                } catch (e) {
                  p.toast(String(e));
                } finally {
                  wait(false);
                }
              }}
            >
              {testing ? "正在发送…" : "发送微信测试通知"}
            </button>
          </>
        )}
        {p.demo && <small>演示模式不发送外部通知。</small>}
        <button
          className="btn primary"
          disabled={
            config.Channel === "PushPlus" &&
            (testing ||
              p.demo ||
              (!config.URL.trim() && p.data.Settings.Channel !== "PushPlus"))
          }
          onClick={() =>
            perform(async () => {
              await api("save", { Kind: "settings", Settings: config });
              set({ ...config, URL: "", Password: "" });
            })
          }
        >
          保存设置
        </button>
      </section>
      <section className="surface stack">
        <h2>最近登录</h2>
        {p.data.Logs.map((l, i) => (
          <div
            className="flex items-center justify-between gap-2 text-xs"
            key={i}
          >
            <span>
              {new Date(l.Ts * 1000).toLocaleString("zh-CN", { hour12: false })}
            </span>
            <small>{l.IP}</small>
            <span className={l.OK ? "mint" : "red"}>
              {l.OK ? "成功" : "失败"}
            </span>
          </div>
        ))}
      </section>
    </div>
  );
}
