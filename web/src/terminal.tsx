import { useRef, useEffect } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import type { Server } from "./model";
export default function Console({ s, demo }: { s: Server; demo: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const term = new Terminal({
        cursorBlink: true,
        fontSize: 14,
        theme: { background: "#111729" },
      }),
      fit = new FitAddon();
    term.loadAddon(fit);
    term.open(ref.current!);
    fit.fit();
    term.focus();
    let ws: WebSocket | undefined;
    const resize = () => {
      fit.fit();
      if (ws?.readyState === 1)
        ws.send(JSON.stringify({ cols: term.cols, rows: term.rows }));
    };
    const observer = new ResizeObserver(resize);
    observer.observe(ref.current!);
    if (demo) {
      term.writeln(
        "CloudDeck · 模拟终端（仅支持 help、whoami、hostname、clear）",
      );
      const prompt = () =>
        term.write("\x1b[92m" + s.User + "@" + s.Name + "\x1b[0m:~$ ");
      prompt();
      let line = "";
      term.onData((t) => {
        if (t === "\r") {
          term.writeln("");
          if (line === "clear") term.clear();
          else if (line)
            term.writeln(
              line === "whoami"
                ? s.User
                : line === "hostname"
                  ? s.Name
                  : line === "help"
                    ? "whoami hostname clear"
                    : "演示模式不会执行远程命令",
            );
          line = "";
          prompt();
        } else if (t === "\x7f" && line) {
          line = line.slice(0, -1);
          term.write("\b \b");
        } else if (t >= " " && t !== "\x7f") {
          term.write(t);
          line += t;
        }
      });
    } else {
      ws = new WebSocket(
        (location.protocol === "https:" ? "wss://" : "ws://") +
          location.host +
          "/api/terminal?id=" +
          encodeURIComponent(s.ID),
      );
      ws.binaryType = "arraybuffer";
      ws.onopen = resize;
      ws.onmessage = (e) => term.write(new Uint8Array(e.data));
      ws.onclose = () => term.writeln("\r\n连接已关闭");
      term.onData((t) => {
        if (ws?.readyState === 1) ws.send(new TextEncoder().encode(t));
      });
    }
    return () => {
      observer.disconnect();
      if (ws) {
        ws.onclose = null;
        ws.close();
      }
      term.dispose();
    };
  }, [s.ID]);
  return <div className="console" ref={ref} />;
}
