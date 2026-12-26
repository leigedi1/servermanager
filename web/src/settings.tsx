import { Palette } from "./palette";
import { useState } from "react";
import { api, saveFile, type Props } from "./model";
import { inputFor, Select } from "./forms";
export default function Settings(p: Props) {
  const [testing, wait] = useState(false);
  const [config, set] = useState(p.data.Settings),
    [auth, edit] = useState({ Password: "", New: "", Secret: "", Code: "" }),
    [qr, setQR] = useState(""),
    [pass, password] = useState("");
  const field = inputFor(config, set),
    security = inputFor(auth, edit);
  async function perform(fn: () => Promise<void>) {
    try {
      await fn();
      await p.refresh();
      p.toast("操作成功");
    } catch (e) {
      p.toast(String(e));
    }
  }
  function secure(Action: string) {
    perform(async () => {
      await api("security", { ...auth, Action });
      setQR("");
      edit({ Password: "", New: "", Secret: "", Code: "" });
    });
  }
  async function generate() {
    const v = await api("security", { Action: "generate" });
    edit({ ...auth, Secret: v.Secret });
    setQR(await (await import("qrcode")).toDataURL(v.URL));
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
        {p.demo ? (
          <small>演示模式锁定密码和两步验证。个人模式可配置 TOTP。</small>
        ) : (
          <>
            {security("Password", "当前密码", "password")}
            {security("New", "新密码（10–72 字节）", "password")}
            <button className="btn" onClick={() => secure("password")}>
              更新密码
            </button>
            {!p.data.OTP && !qr && (
              <button className="btn" onClick={generate}>
                设置两步验证
              </button>
            )}
            {qr && (
              <>
                <img src={qr} width="170" />
                <code>{auth.Secret}</code>
                <small>请使用认证器扫码并妥善备份密钥。</small>
              </>
            )}
            {(p.data.OTP || qr) && (
              <>
                {security("Code", "认证器动态码")}
                <button
                  className="btn"
                  onClick={() => secure(p.data.OTP ? "disable" : "enable")}
                >
                  {p.data.OTP ? "关闭" : "启用"}两步验证
                </button>
              </>
            )}
          </>
        )}
        <button className="btn" onClick={() => secure("kick")}>
          退出其他设备
        </button>
        <h2>加密备份</h2>
        <small>包含账户、服务器及 SSH 凭据。请妥善保管独立备份密码。</small>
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
        <Select
          label="到期、余额不足及离线通知"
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
