export type Rate = {
  Name: string;
  Unit?: "GB" | "GiB";
  Monthly: number;
  Price: number;
  GB: number;
  DailyGB: number;
};
export type Account = {
  DisplayCurrency?: string;
  Pricing?: { Since: string; Rates: Rate[] } | null;
  ID: string;
  Name: string;
  Provider: string;
  Currency: string;
  Start: string;
  End: string;
  Total: number;
  Balance: number;
  RemainderMicros?: number;
  Notes?: string;
};
export type Tariff = {
  Currency: string;
  Period: "hour" | "month" | "year";
  Compute: number;
  DiskName: string;
  Disk: number;
  IPv4: number;
  Network: string;
  Egress: number | null;
  Unit: "GB" | "GiB";
  Note: string;
  Pending: boolean;
};
export const monthlyCompute = (t: Tariff) =>
  t.Compute * { hour: 730, month: 1, year: 1 / 12 }[t.Period];
export const monthlyFixed = (t: Tariff) => monthlyCompute(t) + t.Disk + t.IPv4;
export type Server = {
  PublicIPv4?: string;
  PublicIPv6?: string;
  Tariff?: Tariff;
  ID: string;
  Name: string;
  Account: string;
  Host: string;
  Port: number;
  User: string;
  Auth: string;
  Secret: string;
  Fingerprint: string;
  Region: string;
  Spec: string;
  Tags: string;
  Notes: string;
};
export type Point = [
  time: number,
  cpu: number,
  memory: number,
  ping: number,
  up: number,
  down: number,
];
export type Metric = {
  At: number;
  Samples: Point[];
  Stale?: boolean;
  Failures: number;
  Egress?: { Month: string; Bytes: number };
  Verifying?: boolean;
  Status: string;
  ICMP: boolean;
  CPU: number;
  Mem: number;
  Disk: number;
  Ping: number;
  Up: number;
  Down: number;
  Uptime: number;
};
export type Script = {
  ID: string;
  Name: string;
  Command: string;
  Targets?: string[] | null;
  Shared?: string[] | null;
  SharedGiB?: number;
  Quick?: boolean;
};
export type Exchange = { Date: string; Rates: Record<string, number> } | null;
export type Config = {
  FailureLimit: number;
  Channel: string;
  URL: string;
  Target: string;
  SMTP: string;
  User: string;
  Password: string;
};
export type DNSRecord = {
  Line?: string;
  Status?: string;
  Locked?: boolean;
  ID?: string;
  modified_on?: string;
  Name: string;
  Type: string;
  Content: string;
  TTL: number;
  Priority?: number;
  Proxied: boolean;
};
export type DNSInfo = {
  Checked: number;
  Synced: number;
  Source: string;
  Error: string;
  Count: number;
};
export type Domain = {
  DNSProvider?: string;
  DNSMode?: string;
  Detected?: string;
  EndSource?: string;
  ID: string;
  Version: string;
  Name: string;
  Registrar: string;
  End: string;
  Currency: string;
  RenewURL: string;
  Renewal: number | null;
  AutoRenew: boolean;
  Notes: string;
};
export type Notice = {
  ID: string;
  Kind: "account" | "domain" | "server";
  Target: string;
  Condition: string;
  State: "read" | "unread" | "cleared";
};
export type State = {
  DNSTargets: Record<string, { ID: string; Name: string; IP: string }[]>;
  Exchange: Exchange;
  Avatar: string;
  Domains: Domain[];
  Inventory?: {
    Running: boolean;
    Checked: number;
    Found: number;
    Dated: number;
    Updated: number;
    UnknownNS: number;
    Warnings: string[] | null;
  } | null;
  DNS: Record<string, DNSInfo>;
  Cloudflare: boolean;
  CFWrite: string;
  Aliyun: boolean;
  AliWrite: string;
  Notices: Notice[];
  Revision: number;
  Name: string;
  OTP: boolean;
  Accounts: Account[];
  Servers: Server[];
  Settings: Config;
  Scripts: Script[];
  Logs: { IP: string; Ts: number; OK: boolean }[];
};
export type Login = {
  Setup: boolean;
  Demo: boolean;
  Logged: boolean;
  OTP: boolean;
};
export async function api(path: string, body?: unknown) {
  const raw = body instanceof File;
  const res = await fetch("/api/" + path, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      "X-CloudDeck": "1",
      ...(raw ? {} : { "Content-Type": "application/json" }),
    },
    body: raw ? body : JSON.stringify(body),
  });
  if (res.status === 401) location.reload();
  if (!res.ok) throw Error((await res.text()).trim() || "请求失败，请重试");
  return path === "download" ? res.blob() : res.json();
}
export function saveFile(blob: Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
export function date(offset = 0, start?: string) {
  const d = start ? new Date(start + "T00:00:00") : new Date();
  d.setDate(d.getDate() + offset);
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
}
export const days = (a: { End: string }) =>
  (Date.parse(a.End) - Date.parse(date())) / 86400000;
const currencyFormats = new Map<string, Intl.NumberFormat>();
export function money(n: number, c = "USD") {
  let fmt = currencyFormats.get(c);
  if (!fmt) {
    fmt = new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: c,
      currencyDisplay: c === "JPY" ? "code" : "narrowSymbol",
      maximumFractionDigits: 2,
    });
    currencyFormats.set(c, fmt);
  }
  return fmt.format(n / 100);
}
export function bill(a: Account) {
  if (!a.Pricing) return 0;
  const h = Math.max(0, (Date.now() - Date.parse(a.Pricing.Since)) / 3600000);
  return Math.round(
    a.Pricing.Rates.reduce(
      (sum, r) =>
        sum + (r.Monthly * h) / 730 + r.Price * (r.GB + (r.DailyGB * h) / 24),
      0,
    ) * 100,
  );
}
export const recorded = (a: Account) =>
  (a.Balance * 10000 + (a.RemainderMicros ?? 0)) / 10000;
export const balance = (a: Account) => Math.max(0, recorded(a) - bill(a));
export function conversion(from: string, to: string, fx: Exchange) {
  if (from === to) return 1;
  if (!fx?.Rates[from] || !fx.Rates[to]) return null;
  return fx.Rates[to] / fx.Rates[from];
}
export function accountMoney(a: Account, amount: number, fx: Exchange) {
  const to = a.DisplayCurrency;
  if (!to || to === a.Currency) return money(amount, a.Currency);
  const rate = conversion(a.Currency, to, fx);
  return rate === null ? money(amount, a.Currency) : money(amount * rate, to);
}
export function creditTotals(accounts: Account[], fx: Exchange) {
  let usd = 0;
  const separate: Record<string, number> = {};
  for (const a of accounts) {
    if (days(a) < 0) continue;
    const rate = conversion(a.Currency, "USD", fx);
    if (rate === null)
      separate[a.Currency] = (separate[a.Currency] || 0) + balance(a);
    else usd += balance(a) * rate;
  }
  return { usd, separate };
}
export const level = (a: Account) =>
  days(a) < 7 ||
  balance(a) === 0 ||
  (a.Total > 0 && balance(a) / a.Total < 0.05)
    ? "red"
    : days(a) < 30 || (a.Total > 0 && balance(a) / a.Total < 0.2)
      ? "orange"
      : "";
export const left = (a: { End: string }) =>
  days(a) < 0
    ? "已过期"
    : days(a) === 0
      ? "今日到期"
      : "剩余 " + days(a) + " 天";
export const uptime = (n: number) =>
  Math.floor(n / 86400) + " 天 " + Math.floor((n % 86400) / 3600) + " 小时";
export const rate = (n: number) =>
  n >= 1024 ? (n / 1024).toFixed(1) + " MB/s" : n + " KB/s";
export function estimate(a: Account, fx: Exchange) {
  if (!a.Pricing && (!a.Start || !a.Total))
    return balance(a) === 0 ? "余额已耗尽" : "手动核对余额 · 暂不推算日均消耗";
  const avg = a.Pricing
    ? a.Pricing.Rates.reduce(
        (sum, r) => sum + (r.Monthly * 24) / 730 + r.Price * r.DailyGB,
        0,
      ) * 100
    : (a.Total - balance(a)) /
      Math.max(1, (Date.parse(date()) - Date.parse(a.Start)) / 86400000);
  return (
    "日均 " +
    accountMoney(a, avg, fx) +
    " · " +
    (balance(a) === 0
      ? "已耗尽"
      : avg > 0
        ? "预计 " + date(Math.ceil(balance(a) / avg)) + " 耗尽"
        : "暂无消耗")
  );
}
export type Panel = { type: string; id?: string };
export type Props = {
  data: State;
  metrics: Record<string, Metric>;
  demo: boolean;
  open: (type: string, id?: string) => void;
  refresh: () => Promise<void>;
  toast: (s: string) => void;
};
export function timeLabel(ms: number) {
  const d = new Date(ms);
  return [d.getHours(), d.getMinutes(), d.getSeconds()]
    .map((v) => String(v).padStart(2, "0"))
    .join(":");
}
export async function copySSH(s: Server, toast: Props["toast"]) {
  try {
    await navigator.clipboard.writeText(sshCmd(s));
    toast("已复制 SSH 命令");
  } catch {
    toast("无法访问剪贴板，请在详情中手动复制命令");
  }
}
export const sshCmd = (s: Server) =>
  "ssh -p " + s.Port + " " + s.User + "@" + s.Host;
