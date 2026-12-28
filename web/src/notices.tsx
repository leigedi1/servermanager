import { useState } from "react";
import {
  Bell,
  CheckCheck,
  ChevronRight,
  CircleAlert,
  Globe2,
  Inbox,
  Trash2,
  Undo2,
} from "lucide-react";
import {
  api,
  balance,
  days,
  left,
  level,
  accountMoney,
  type Notice,
  type Props,
} from "./model";

function items(p: Props) {
  const { Accounts, Servers, Domains, Notices } = p.data;
  const result = Notices.map((n) => {
    const server = Servers.find((s) => s.ID === n.Target);
    const account = Accounts.find((a) => a.ID === n.Target);
    const domain = Domains.find((d) => d.ID === n.Target);
    if (n.Kind === "account" && account)
      return {
        n,
        icon: Bell,
        panel: "账户",
        name: account.Name,
        color: level(account),
        days: days(account),
        detail:
          left(account) +
          " · " +
          (account.Pricing ? "估算余额 " : "余额 ") +
          accountMoney(account, balance(account), p.data.Exchange),
      };
    if (n.Kind === "domain" && domain)
      return {
        n,
        icon: Globe2,
        panel: "域名",
        name: domain.Name,
        color: days(domain) < 7 ? "red" : "orange",
        days: days(domain),
        detail: "域名" + left(domain) + " · " + domain.End + " 到期",
      };
    if (n.Kind === "server" && server)
      return {
        n,
        icon: CircleAlert,
        panel: "详情",
        name: server.Name,
        color: "red",
        days: Infinity,
        detail: n.Condition + " · " + server.Host,
      };
    return null;
  });
  return result.filter((v) => v !== null);
}
export function NoticeCenter({ p, dueOnly }: { p: Props; dueOnly: boolean }) {
  const [cleared, showCleared] = useState(false),
    [busy, wait] = useState(false);
  const list = items(p)
    .filter((x) =>
      dueOnly
        ? x.days >= 0 && x.days <= 15
        : (x.n.State === "cleared") === cleared,
    )
    .sort((a, b) =>
      dueOnly
        ? a.days - b.days
        : Number(b.n.State === "unread") - Number(a.n.State === "unread") ||
          Number(b.color === "red") - Number(a.color === "red"),
    );
  const unread = list.filter((x) => x.n.State === "unread");
  async function mark(ns: Notice[], State: Notice["State"]) {
    if (!ns.length || busy) return;
    wait(true);
    try {
      await api("notices", { IDs: ns.map((n) => n.ID), State });
      await p.refresh();
    } catch (e) {
      p.toast(String(e));
    } finally {
      wait(false);
    }
  }
  return (
    <div className="stack">
      {!dueOnly && (
        <>
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <button className="btn" onClick={() => showCleared(!cleared)}>
              {cleared ? <Inbox /> : <Trash2 />}
              {cleared ? "返回通知" : "已清除"}
            </button>
            {!cleared && (
              <div className="flex gap-3">
                <button
                  className="notice-action"
                  disabled={busy || !unread.length}
                  onClick={() =>
                    mark(
                      unread.map((x) => x.n),
                      "read",
                    )
                  }
                >
                  <CheckCheck size={16} />
                  全部已读
                </button>
                <button
                  className="notice-action"
                  disabled={busy || !list.length}
                  onClick={() =>
                    mark(
                      list.map((x) => x.n),
                      "cleared",
                    )
                  }
                >
                  全部清除
                </button>
              </div>
            )}
          </div>
          <small>
            {cleared
              ? "恢复后移回已读列表，仍暂停推送。"
              : "未读 " +
                unread.length +
                " 条 · 已读或清除后停止本次推送。风险升级或恢复后再次发生会重新提醒。"}
          </small>
        </>
      )}
      {list.map(({ n, icon: Icon, panel, name, detail, color }) => (
        <div className={"notice-box " + color} key={n.ID}>
          <button
            className="alertItem"
            disabled={busy}
            onClick={() => {
              if (n.State === "unread") void mark([n], "read");
              p.open(panel, n.Target);
            }}
          >
            <Icon />
            <span>
              <b>{name}</b>
              <small>{detail}</small>
            </span>
            {n.State === "unread" && !dueOnly && (
              <i className="notice-dot" aria-label="未读" />
            )}
            <ChevronRight size={16} />
          </button>
          {!dueOnly && (
            <div className="flex items-center justify-end gap-4">
              {cleared ? (
                <button
                  disabled={busy}
                  className="notice-action"
                  onClick={() => mark([n], "read")}
                >
                  <Undo2 size={14} />
                  恢复
                </button>
              ) : (
                <>
                  <button
                    className="notice-action"
                    disabled={busy}
                    onClick={() =>
                      mark([n], n.State === "read" ? "unread" : "read")
                    }
                  >
                    {n.State === "read" ? "标为未读" : "标为已读"}
                  </button>
                  <button
                    className="notice-action"
                    disabled={busy}
                    onClick={() => mark([n], "cleared")}
                  >
                    清除
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      ))}
      {!list.length && (
        <div className="blank empty">
          <Inbox />
          {dueOnly
            ? "近期没有到期项目"
            : cleared
              ? "没有已清除的通知"
              : "暂无通知"}
        </div>
      )}
    </div>
  );
}
