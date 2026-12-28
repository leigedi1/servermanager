import { useState } from "react";
import {
  api,
  balance,
  bill,
  money,
  accountMoney,
  monthlyFixed,
  type Account,
  type Props,
  type Rate,
} from "./model";
import { Plus, Trash2 } from "lucide-react";
const blank = (Name = "") => ({
  Name,
  Monthly: 0,
  Price: 0,
  DailyGB: 0,
  GB: 0,
});
function localTime(t: string) {
  const d = new Date(t);
  return new Date(+d - d.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
}
export function Billing({
  a,
  set,
  p,
}: {
  a: Account;
  set: (v: Account) => void;
  p: Props;
}) {
  const plan = a.Pricing;
  const [token, key] = useState(""),
    [table, source] = useState(""),
    [credit, code] = useState(""),
    [busy, wait] = useState(false),
    [status, report] = useState("");
  const google = a.Provider === "Google Cloud";
  const rates = plan?.Rates || [];
  const linked = p.data.Servers.filter(
    (s) =>
      a.ID &&
      s.Account === a.ID &&
      s.Tariff &&
      !s.Tariff.Pending &&
      s.Tariff.Currency === a.Currency,
  );
  const setRates = (Rates: Rate[]) =>
    set({
      ...a,
      Pricing: { Since: plan?.Since || new Date().toISOString(), Rates },
    });
  function change(i: number, r: Rate) {
    setRates(rates.map((v, j) => (i === j ? r : v)));
  }
  async function fetchBill() {
    wait(true);
    report("");
    try {
      const res = await api("billing", {
        Provider: a.Provider,
        Token: token.trim(),
        Table: table.trim(),
        Credit: credit.trim(),
        Currency: a.Currency,
      });
      if (res.Snapshot !== undefined) {
        report(
          "官方本月账户净额 " +
            res.Snapshot +
            " USD · " +
            res.At +
            "。该金额包含当月使用费，请单独核对赠金。",
        );
        return;
      }
      const remaining = Math.max(0, a.Total - res.Used);
      if (
        confirm(
          "累计抵扣 " +
            money(res.Used, a.Currency) +
            "，推算剩余 " +
            money(remaining, a.Currency) +
            "。确认账单覆盖完整试用期？应用后将关闭本地估算，保存后生效。",
        )
      )
        set({ ...a, Balance: remaining, RemainderMicros: 0, Pricing: null });
    } catch (e) {
      report(String(e));
    } finally {
      wait(false);
      key("");
    }
  }
  return (
    <>
      {(google || a.Provider === "DigitalOcean") && (
        <details className="info">
          <summary className="cursor-pointer">
            {google ? "查询 GCP 账单抵扣" : "查询 DigitalOcean 官方净额"}
          </summary>
          <div className="stack mt-3">
            {p.demo ? (
              <small>个人模式可使用临时令牌查询，演示模式不访问云账户。</small>
            ) : (
              <>
                {google && (
                  <>
                    <small>
                      使用 Cloud Billing 导出表中同一赠金 ID
                      的累计抵扣额。数据可能延迟或不完整，查询可能收费，每次扫描计费上限
                      1 GiB。
                    </small>
                    <input
                      placeholder="项目 ID.数据集.账单表"
                      value={table}
                      onChange={(e) => source(e.target.value)}
                    />
                    <input
                      placeholder="赠金 ID（credits.id）"
                      value={credit}
                      onChange={(e) => code(e.target.value)}
                    />
                  </>
                )}
                <input
                  type="password"
                  autoComplete="off"
                  placeholder="临时访问令牌 · 仅本次使用"
                  value={token}
                  onChange={(e) => key(e.target.value)}
                />
                <button
                  type="button"
                  className="btn"
                  disabled={busy || !token || (google && !a.Total)}
                  onClick={fetchBill}
                >
                  {busy ? "查询中…" : "查询官方数据"}
                </button>
                <small>
                  {google && !a.Total ? "推算剩余赠金前需填写总额度" : status}
                </small>
              </>
            )}
          </div>
        </details>
      )}
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={!!plan}
          onChange={(e) =>
            e.target.checked
              ? setRates([
                  blank(
                    a.ID
                      ? p.data.Servers.find((s) => s.Account === a.ID)?.Name
                      : "",
                  ),
                ])
              : set({ ...a, Pricing: null })
          }
        />
        按资源费率估算余额
      </label>
      {plan && (
        <>
          <label className="field">
            余额核对时间 · 从此时开始计费
            <input
              type="datetime-local"
              required
              value={localTime(plan.Since)}
              onChange={(e) => {
                if (e.target.value)
                  set({
                    ...a,
                    Pricing: {
                      ...plan,
                      Since: new Date(e.target.value).toISOString(),
                    },
                  });
              }}
            />
          </label>
          <small>
            固定费按每月 730
            小时分摊。流量仅填扣除共享免费额度后的计费用量，或按日均计费用量推算。单价与账户币种一致。
          </small>
          {rates.map((r, i) => (
            <div key={i} className="info stack">
              <div className="flex items-center gap-2">
                <input
                  placeholder="资源名称"
                  value={r.Name}
                  onChange={(e) => change(i, { ...r, Name: e.target.value })}
                />
                {rates.length > 1 && (
                  <button
                    type="button"
                    className="icon"
                    onClick={() => setRates(rates.filter((_, j) => j !== i))}
                  >
                    <Trash2 />
                  </button>
                )}
              </div>
              {linked.length > 0 && (
                <label className="field">
                  从已绑定服务器复制费率（清空本项用量）
                  <select
                    value=""
                    onChange={(event) => {
                      const server = linked.find(
                        (s) => s.ID === event.target.value,
                      );
                      const t = server?.Tariff;
                      if (server && t)
                        change(i, {
                          ...blank(server.Name),
                          Monthly: Number(monthlyFixed(t).toFixed(9)),
                          Price: t.Egress ?? 0,
                          Unit: t.Unit,
                        });
                    }}
                  >
                    <option value="" disabled>
                      选择服务器 · 仅复制一次
                    </option>
                    {linked.map((s) => (
                      <option key={s.ID} value={s.ID}>
                        {s.Name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {p.demo && google && a.Currency === "USD" && (
                <button
                  type="button"
                  className="btn"
                  onClick={() =>
                    change(i, {
                      ...r,
                      Name: "东京 E2 · 2 GB / 10 GB 平衡盘 · Premium",
                      Monthly: 13.23,
                      Price: 0.12,
                      Unit: "GB",
                    })
                  }
                >
                  填入东京 E2 示例 · $13.23/月 + $0.12/GB
                </button>
              )}
              <div className="pair">
                {(["Monthly", "Price", "GB", "DailyGB"] as const).map(
                  (k, j) => (
                    <label key={k} className="field">
                      {
                        [
                          "固定月费",
                          "每 " + (r.Unit || "GB") + " 出站费",
                          "累计计费 " + (r.Unit || "GB"),
                          "预计 " + (r.Unit || "GB") + " / 天",
                        ][j]
                      }
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={r[k] || ""}
                        placeholder="0"
                        onChange={(e) =>
                          change(i, {
                            ...r,
                            [k]: Number(e.target.value),
                            ...(k === "GB"
                              ? { DailyGB: 0 }
                              : k === "DailyGB"
                                ? { GB: 0 }
                                : {}),
                          })
                        }
                      />
                    </label>
                  ),
                )}
              </div>
            </div>
          ))}
          <button
            className="btn"
            type="button"
            onClick={() => setRates([...rates, blank()])}
          >
            <Plus />
            添加资源
          </button>
          <small>
            估算扣费 {accountMoney(a, bill(a), p.data.Exchange)} · 剩余{" "}
            {accountMoney(a, balance(a), p.data.Exchange)}
            。更改费率会重算整个区间。重新核对时请同步修改金额、时间并清零累计流量。
          </small>
        </>
      )}
    </>
  );
}
