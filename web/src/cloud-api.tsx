import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { api, type Domain, type Props } from "./model";
export type Scope = { p: Props; d: Domain };
export function request({ p, d }: Scope, Action: string, extra: object = {}) {
  return api("cloudflare/manage", {
    Domain: d.ID,
    Name: d.Name,
    Revision: p.data.CFWrite,
    Action,
    ...extra,
  });
}
export function useCloud<T>(scope: Scope, action: string, worker = "") {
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
  }, [seq, action, scope.d.ID, worker]);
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
          {error.includes("权限") && (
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
          正在读取 Cloudflare…
        </>
      )}
    </div>
  );
}
