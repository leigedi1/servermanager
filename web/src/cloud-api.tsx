import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { api, type Domain, type Props } from "./model";
export type Scope = { p: Props; d: Domain };
export type APIContext = Scope | { p: Props; esa: true; d?: never };
export function request(
  { p, d }: APIContext,
  Action: string,
  extra: object = {},
) {
  if (!d || d.DNSProvider === "aliyun")
    return api("aliyun/manage", {
      Domain: d?.ID,
      Name: d?.Name,
      Revision: p.data.AliWrite,
      Action,
      ...extra,
    });
  return api("cloudflare/manage", {
    Domain: d.ID,
    Name: d.Name,
    Revision: p.data.CFWrite,
    Action,
    ...extra,
  });
}
export function useCloud<T>(scope: APIContext, action: string, worker = "") {
  const [data, setData] = useState<T>(),
    [error, report] = useState(""),
    [seq, next] = useState(0);
  const refresh = () => {
    setData(undefined);
    report("");
    next((s) => s + 1);
  };
  useEffect(() => {
    let active = true;
    request(scope, action, { Worker: worker })
      .then((x) => {
        if (active) setData(x);
      })
      .catch((e) => {
        if (active) report(e.message);
      });
    return () => {
      active = false;
    };
  }, [seq, action, scope.d?.ID, worker]);
  return { data, error, refresh };
}
export function CloudStatus({
  error,
  refresh,
}: {
  error: string;
  refresh: () => void;
}) {
  return (
    <div className="info cf-line" role="status">
      {error ? (
        <>
          <span className="orange flex-1">{error}</span>
          {error.includes("Workers Scripts") && (
            <small className="basis-full">
              请在令牌中添加账户策略，选中应用所属账户，授予 Workers
              脚本读取和编辑权限。区域策略里的 Workers 路由只管理访问入口。
            </small>
          )}
          {error.includes("权限") && !error.includes("RAM") && (
            <a
              className="btn"
              href="https://dash.cloudflare.com/profile/api-tokens"
              target="_blank"
              rel="noopener noreferrer"
            >
              调整令牌权限
            </a>
          )}
          <button className="btn" onClick={refresh}>
            重试
          </button>
        </>
      ) : (
        <>
          <RefreshCw className="animate-spin" size={16} />
          正在读取云端数据…
        </>
      )}
    </div>
  );
}
