import {
  useEffect,
  useState,
  useRef,
  useCallback,
  useLayoutEffect,
} from "react";
import { createRoot } from "react-dom/client";
import { AnimatePresence, motion, MotionConfig } from "motion/react";
import {
  LayoutDashboard,
  Globe2,
  Cloud,
  SquareTerminal,
  Settings as Gear,
  Bell,
  Sun,
  Moon,
  LogOut,
  Plus,
  ArrowRight,
  UserRound,
  LockKeyhole,
  ShieldCheck,
  ChevronDown,
  Eye,
  EyeOff,
} from "lucide-react";
import {
  api,
  type Login,
  type State,
  timeLabel,
  type Panel,
  type Props,
} from "./model";
import { Dashboard, Accounts, Brand, transition } from "./ui";
import { Domains } from "./domains";
import { Drawer } from "./forms";
import { Scripts } from "./scripts";
import Settings from "./settings";
import { Avatar } from "./avatar";
import { LoginSky } from "./art";
import { useLive } from "./live";
import { RefreshCw, WifiOff } from "lucide-react";
import "./style.css";
function LoginPage({ info, done }: { info: Login; done: () => Promise<void> }) {
  const [name, setName] = useState(info.Demo ? "demo" : ""),
    [password, setPassword] = useState(""),
    [code, setCode] = useState(""),
    [remember, setRemember] = useState(false),
    [error, show] = useState(""),
    [busy, set] = useState(false),
    [visible, eye] = useState(false);
  return (
    <div className="login">
      <LoginSky />
      <form
        className="surface loginCard stack"
        onSubmit={async (e) => {
          e.preventDefault();
          set(true);
          try {
            await api("login", {
              Name: name,
              Password: password,
              Setup: info.Setup,
              Code: code,
              Remember: remember,
            });
            await done();
          } catch (e) {
            show((e as Error).message);
          } finally {
            set(false);
          }
        }}
      >
        <Brand />
        <div className="my-2">
          <h1>{info.Setup ? "创建管理员" : "登录控制台"}</h1>
          <p>
            {info.Setup
              ? "首次使用，请设置唯一的管理员账号。"
              : "集中管理云服务器与试用额度"}
          </p>
        </div>
        <label className="field">
          账号
          <div className="loginInput">
            <UserRound />
            <input
              autoComplete="username"
              placeholder="请输入管理员账号"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
        </label>
        <label className="field">
          密码
          <div className="loginInput">
            <LockKeyhole />
            <input
              autoComplete={info.Setup ? "new-password" : "current-password"}
              placeholder={info.Setup ? "10–72 字节" : "请输入密码"}
              required
              type={visible ? "text" : "password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <button
              className="icon"
              type="button"
              onClick={() => eye(!visible)}
              title={visible ? "隐藏密码" : "显示密码"}
            >
              {visible ? <EyeOff /> : <Eye />}
            </button>
          </div>
        </label>
        {info.OTP && (
          <input
            inputMode="numeric"
            autoComplete="one-time-code"
            required
            placeholder="6 位动态码"
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\s/g, ""))}
          />
        )}
        <label className="flex gap-2 items-center text-sm">
          <input
            type="checkbox"
            checked={remember}
            onChange={(e) => setRemember(e.target.checked)}
          />
          记住登录 30 天
        </label>
        {error && (
          <div className="red" role="alert">
            {error}
          </div>
        )}
        <button className="btn primary" disabled={busy}>
          {busy ? "正在验证…" : info.Setup ? "创建并进入" : "登录"}
          <ArrowRight />
        </button>
        {info.Demo && (
          <button
            type="button"
            className="demoHint"
            onClick={() => {
              setName("demo");
              setPassword("CloudDeck!2026");
            }}
          >
            <ShieldCheck size={17} />
            <span>
              演示账号 <b>demo</b>　密码 <b>CloudDeck!2026</b>
            </span>
            <strong>填入</strong>
          </button>
        )}
      </form>
    </div>
  );
}
const tabs = ["资源概览", "云账户", "域名管理", "脚本库", "系统设置"];
function App() {
  const [info, init] = useState<Login>(),
    [data, set] = useState<State>(),
    [bootError, retryBoot] = useState(false),
    [tab, go] = useState(0),
    [all, toggle] = useState(localStorage.deckView === "list"),
    [panel, display] = useState<Panel>({ type: "" }),
    [msg, tell] = useState(""),
    [dark, theme] = useState(localStorage.theme === "dark"),
    [menu, drop] = useState(false);
  const timeout = useRef(0);
  const { connected, stamp, metrics, revision } = useLive(!!data);
  const toast = useCallback((s: string) => {
    tell(s);
    clearTimeout(timeout.current);
    timeout.current = window.setTimeout(() => tell(""), 3500);
  }, []);
  const opener = useRef<HTMLElement | null>(null);
  const open = useCallback((type: string, id?: string) => {
    if (type === "云账户") {
      go(1);
      return;
    }
    if (type && !document.querySelector('[role="dialog"]'))
      opener.current = document.activeElement as HTMLElement | null;
    display({ type, id });
  }, []);
  const refresh = useCallback(async () => {
    const next: State = await api("state");
    set((old) => (old && old.Revision > next.Revision ? old : next));
  }, []);
  useEffect(() => {
    if (!data || revision <= data.Revision || !connected) return;
    let stopped = false,
      timer = 0;
    const update = () =>
      refresh().catch(() => {
        if (!stopped) timer = window.setTimeout(update, 8000);
      });
    update();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [data, revision, refresh, connected]);
  useLayoutEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    localStorage.theme = dark ? "dark" : "light";
  }, [dark]);
  useEffect(() => {
    localStorage.deckView = all ? "list" : "group";
  }, [all]);
  useEffect(() => {
    api("login")
      .then(async (l: Login) => {
        init(l);
        if (l.Logged) await refresh();
      })
      .catch(() => retryBoot(true));
    return () => clearTimeout(timeout.current);
  }, [refresh]);
  useEffect(() => {
    if (!menu) return;
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape") drop(false);
    }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [menu]);
  const p: Props = {
    data: data!,
    metrics: Object.fromEntries(
      Object.entries(metrics).map(([id, m]) => [
        id,
        m.Status !== "在线" && m.Failures < (data?.Settings.FailureLimit ?? 3)
          ? { ...m, Verifying: true }
          : m,
      ]),
    ),
    demo: !!info?.Demo,
    refresh,
    open,
    toast,
  };
  const count = data?.Notices.filter((n) => n.State === "unread").length ?? 0;
  const mode = (
    <button
      className="icon"
      title="切换主题"
      onClick={() => transition(() => theme(!dark))}
    >
      {dark ? <Sun /> : <Moon />}
    </button>
  );
  return (
    <MotionConfig reducedMotion="user">
      <AnimatePresence mode="wait">
        {data ? (
          <motion.div
            key="app"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.26 }}
            onClick={() => drop(false)}
          >
            <header inert={!!panel.type}>
              <div className="wrap head">
                <Brand />
                <nav aria-label="主导航">
                  {tabs.map((t, i) => {
                    const I = [
                      LayoutDashboard,
                      Cloud,
                      Globe2,
                      SquareTerminal,
                      Gear,
                    ][i];
                    return (
                      <button
                        aria-current={tab === i ? "page" : undefined}
                        className={tab === i ? "active" : ""}
                        key={t}
                        onClick={() => {
                          go(i);
                          window.scrollTo(0, 0);
                        }}
                      >
                        <I />
                        {t}
                        {tab === i && (
                          <motion.span
                            className="underline"
                            layoutId="nav"
                            transition={{
                              type: "spring",
                              stiffness: 450,
                              damping: 38,
                            }}
                          />
                        )}
                      </button>
                    );
                  })}
                </nav>
                <div className="user flex items-center gap-3">
                  {info?.Demo && <span className="demoBadge">演示模式</span>}
                  {mode}
                  <button
                    className="icon bell"
                    onClick={() => open("提醒")}
                    title="告警中心"
                    aria-label={
                      count ? "告警中心，" + count + " 条未读" : "告警中心"
                    }
                  >
                    <Bell />
                    {count > 0 && <sup>{count}</sup>}
                  </button>
                  <span className="sep" />
                  <button
                    className="flex items-center gap-2"
                    onClick={(e) => {
                      e.stopPropagation();
                      drop(!menu);
                    }}
                  >
                    <Avatar data={data} />
                    <span className="username">{data.Name}</span>
                    <ChevronDown size={14} />
                  </button>
                  {menu && (
                    <div className="surface menu">
                      <button onClick={() => open("设置头像")}>
                        <UserRound size={16} />
                        设置头像
                      </button>
                      <button onClick={() => go(4)}>
                        <Gear size={16} />
                        系统设置
                      </button>
                      <button
                        onClick={async () => {
                          try {
                            await api("security", { Action: "logout" });
                            sessionStorage.removeItem("deck:filters");
                            location.reload();
                          } catch {
                            toast("退出失败，请检查连接后重试");
                          }
                        }}
                      >
                        <LogOut size={16} />
                        退出登录
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </header>
            <main className="wrap" inert={!!panel.type}>
              <div className="title flex items-center gap-3 flex-wrap">
                <h1>{tabs[tab]}</h1>
                {!tab && (
                  <span
                    className={"status sync " + (connected ? "mint" : "orange")}
                    title="监控数据每 4 秒推送一次"
                  >
                    <i />
                    {connected ? "实时同步" : stamp ? "正在重连" : "连接中"}
                    {stamp > 0 && <time>{timeLabel(stamp)}</time>}
                  </span>
                )}
                <div className="ml-auto flex gap-2">
                  {!tab && (
                    <button className="btn" onClick={() => open("账户")}>
                      <Cloud />
                      添加账户
                    </button>
                  )}
                  {tab < 4 && (
                    <button
                      className="btn primary"
                      onClick={() =>
                        open(["服务器", "账户", "域名", "脚本"][tab])
                      }
                    >
                      <Plus />
                      添加{["服务器", "云账户", "域名", "脚本"][tab]}
                    </button>
                  )}
                </div>
              </div>
              {!connected && stamp > 0 && (
                <div className="warning" role="status">
                  <WifiOff size={17} />
                  监控连接已中断，当前展示 {timeLabel(stamp)}{" "}
                  的数据。正在自动重连…
                </div>
              )}
              <motion.div
                key={tab}
                initial={{ opacity: 0, y: 5 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.18 }}
              >
                {tab === 0 ? (
                  <Dashboard p={p} all={all} toggle={toggle} />
                ) : tab === 1 ? (
                  <Accounts {...p} />
                ) : tab === 2 ? (
                  <Domains {...p} />
                ) : tab === 3 ? (
                  <Scripts {...p} />
                ) : (
                  <Settings {...p} />
                )}
              </motion.div>
            </main>
            <AnimatePresence
              onExitComplete={() => {
                if (!panel.type) {
                  opener.current?.focus({ preventScroll: true });
                  opener.current = null;
                }
              }}
            >
              {panel.type && (
                <Drawer key={panel.type + panel.id} p={p} panel={panel} />
              )}
            </AnimatePresence>
          </motion.div>
        ) : info && !info.Logged ? (
          <motion.div key="login" exit={{ opacity: 0, y: -12, scale: 0.99 }}>
            <div className="mode">{mode}</div>
            <LoginPage info={info} done={refresh} />
          </motion.div>
        ) : (
          <div key="loading" className="empty">
            {bootError ? (
              <div className="blank">
                <b>暂时无法连接 CloudDeck</b>
                <button className="btn" onClick={() => location.reload()}>
                  <RefreshCw />
                  重新连接
                </button>
              </div>
            ) : (
              "正在连接 CloudDeck…"
            )}
          </div>
        )}
      </AnimatePresence>
      {msg && (
        <div className="toast" role="status">
          {msg}
        </div>
      )}
    </MotionConfig>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
