import { useRef, useState, useEffect } from "react";
import { ImagePlus, RotateCcw, Check } from "lucide-react";
import { type Props, type State } from "./model";

const path = (v: string) => "/api/avatar?v=" + encodeURIComponent(v);
export function Avatar({ data }: { data: State }) {
  const [failed, setFailed] = useState("");
  return (
    <span className="avatar shrink-0 overflow-hidden">
      {data.Avatar && failed !== data.Avatar ? (
        <img
          className="w-full h-full"
          src={path(data.Avatar)}
          alt=""
          onError={() => setFailed(data.Avatar)}
        />
      ) : (
        Array.from(data.Name)[0]?.toUpperCase()
      )}
    </span>
  );
}

const center = { x: 0, y: 0, zoom: 1 };
export function AvatarEditor({ p }: { p: Props }) {
  const [version] = useState(p.data.Avatar);
  const [photo, setPhoto] = useState<ImageBitmap>();
  const [crop, setCrop] = useState(center);
  const [busy, wait] = useState(false);
  const [error, report] = useState("");
  const input = useRef<HTMLInputElement>(null),
    canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => () => photo?.close(), [photo]);
  const scale = photo ? 256 / Math.min(photo.width, photo.height) : 1;
  function move(x: number, y: number, zoom: number) {
    if (!photo) return;
    const limit = (n: number, size: number) => {
      const max = Math.max(0, (size * scale * zoom - 256) / 2);
      return Math.min(max, Math.max(-max, n));
    };
    setCrop({ x: limit(x, photo.width), y: limit(y, photo.height), zoom });
  }
  useEffect(() => {
    const ctx = canvas.current?.getContext("2d");
    if (!photo || !ctx) return;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, 256, 256);
    ctx.imageSmoothingQuality = "high";
    const w = photo.width * scale * crop.zoom,
      h = photo.height * scale * crop.zoom;
    ctx.drawImage(photo, (256 - w) / 2 + crop.x, (256 - h) / 2 + crop.y, w, h);
  }, [photo, crop, scale]);
  async function choose(f: File) {
    report("");
    if (
      !["image/png", "image/jpeg", "image/webp"].includes(f.type) ||
      f.size > 10 * 1024 * 1024
    ) {
      report("请选择不超过 10 MB 的 JPG、PNG 或 WebP 图片");
      return;
    }
    wait(true);
    try {
      const img = await createImageBitmap(f);
      setPhoto(img);
      setCrop(center);
    } catch {
      report("图片无法打开，请重新选择");
    } finally {
      wait(false);
    }
  }
  async function save(remove: boolean) {
    if (remove && !confirm("移除当前头像，恢复默认首字符？")) return;
    wait(true);
    report("");
    try {
      const body = remove
        ? null
        : await new Promise<Blob>((resolve, reject) =>
            canvas.current!.toBlob(
              (b) => (b ? resolve(b) : reject(Error("无法生成头像"))),
              "image/jpeg",
              0.94,
            ),
          );
      const res = await fetch(path(version), {
        method: remove ? "DELETE" : "POST",
        headers: { "X-CloudDeck": "1" },
        body,
      });
      if (res.status === 401) {
        location.reload();
        return;
      }
      if (!res.ok) throw Error((await res.text()).trim());
      await p.refresh();
      if (canvas.current || !photo) p.open("");
      p.toast(remove ? "已恢复默认头像" : "已更新头像");
    } catch (e) {
      report((e as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <div className="stack">
      <div className="info flex flex-col items-center gap-3 py-6">
        {photo ? (
          <canvas
            ref={canvas}
            width={256}
            height={256}
            aria-label="头像预览，拖动或按方向键调整位置"
            tabIndex={0}
            className="w-48 max-w-full rounded-full touch-none cursor-grab active:cursor-grabbing"
            onKeyDown={(e) => {
              if (!e.key.startsWith("Arrow")) return;
              e.preventDefault();
              move(
                crop.x +
                  (e.key === "ArrowRight" ? 4 : e.key === "ArrowLeft" ? -4 : 0),
                crop.y +
                  (e.key === "ArrowDown" ? 4 : e.key === "ArrowUp" ? -4 : 0),
                crop.zoom,
              );
            }}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              drag.current = { x: e.clientX, y: e.clientY };
            }}
            onLostPointerCapture={() => (drag.current = null)}
            onPointerMove={(e) => {
              if (
                !drag.current ||
                !e.currentTarget.hasPointerCapture(e.pointerId)
              )
                return;
              const k = 256 / e.currentTarget.clientWidth;
              move(
                crop.x + (e.clientX - drag.current.x) * k,
                crop.y + (e.clientY - drag.current.y) * k,
                crop.zoom,
              );
              drag.current = { x: e.clientX, y: e.clientY };
            }}
          />
        ) : (
          <div className="avatar-preview">
            <Avatar data={p.data} />
          </div>
        )}
        <b>{p.data.Name}</b>
        <small>
          {photo
            ? "拖动图片调整位置，圆形区域为显示效果"
            : "支持 JPG、PNG、WebP，最大 10 MB"}
        </small>
      </div>
      {photo && (
        <div className="flex items-center gap-3">
          <label htmlFor="avatar-zoom">缩放</label>
          <input
            type="range"
            className="flex-1 min-w-0"
            id="avatar-zoom"
            min="1"
            max="4"
            step="0.01"
            value={crop.zoom}
            onChange={(e) => {
              const z = Number(e.target.value);
              move((crop.x * z) / crop.zoom, (crop.y * z) / crop.zoom, z);
            }}
          />
          <button
            className="icon"
            title="重置位置和缩放"
            onClick={() => setCrop(center)}
          >
            <RotateCcw size={16} />
          </button>
        </div>
      )}
      <input
        ref={input}
        hidden
        type="file"
        accept="image/jpeg,image/png,image/webp"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) void choose(f);
        }}
      />
      {error && (
        <div role="alert" className="orange">
          {error}
        </div>
      )}
      <button
        disabled={busy}
        className={photo ? "btn" : "btn primary"}
        onClick={() => input.current?.click()}
      >
        <ImagePlus />
        {photo ? "重新选择" : "选择图片"}
      </button>
      {photo ? (
        <button
          disabled={busy}
          className="btn primary"
          onClick={() => save(false)}
        >
          <Check />
          保存头像
        </button>
      ) : (
        version && (
          <button className="btn" disabled={busy} onClick={() => save(true)}>
            移除头像
          </button>
        )
      )}
      <small>仅上传裁剪后的头像，登录后在所有设备上同步显示。</small>
    </div>
  );
}
