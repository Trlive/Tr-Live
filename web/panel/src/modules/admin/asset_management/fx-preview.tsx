"use client";

import { useEffect, useRef, useState } from "react";
import { Volume2, VolumeX } from "lucide-react";
import { apiFile } from "@/core/api/api";
import { Tabs } from "@/shared/components/kit";
import { areaOf, fxOf, placeFx, type Stage, type Vapc } from "./fx-place";

/** full: hediye · entrance: oda girişi · seat: koltukta / fotoğraf çevresinde oynayan küçük dosya */
export type FxMode = "full" | "entrance" | "seat";

type VapInfo = NonNullable<Vapc["info"]>;
type Loaded = { src: string; vapc: Vapc | null };
type Scene = "voice" | "live" | "light";

// Ön izlemedeki telefon (dp): uygulamadaki odanın ölçüleri.
const W = 360;
const H = 800;
const BAR = 46;
const HEAD = 83;
const VOICE: Stage = { top: HEAD, chatTop: 348, keepBottom: BAR };
const STAGES: Record<Scene, Stage> = { voice: VOICE, live: { top: HEAD, keepTop: H * 0.36, chatTop: 445, keepBottom: BAR }, light: VOICE };
const IMAGES: Record<string, string> = { webp: "image/webp", gif: "image/gif", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg" };

function readVapc(buf: ArrayBuffer): Vapc | null {
  const v = new DataView(buf);
  for (let o = 0; o + 8 <= buf.byteLength; ) {
    let size = v.getUint32(o);
    let head = 8;
    if (size === 1 && o + 16 <= buf.byteLength) {
      size = Number(v.getBigUint64(o + 8));
      head = 16;
    }
    if (size < head || o + size > buf.byteLength) return null;
    if (v.getUint32(o + 4) === 0x76617063) {
      try {
        return JSON.parse(new TextDecoder().decode(new Uint8Array(buf, o + head, size - head)));
      } catch {
        return null;
      }
    }
    o += size;
  }
  return null;
}

/** Uygulamadaki oynatıcıyla aynı hesap: renk olduğu gibi (siyahla çarpılmış), saydamlık maskenin kırmızısından. */
function draw(canvas: HTMLCanvasElement, video: HTMLVideoElement, info: VapInfo): () => void {
  const gl = canvas.getContext("webgl", { alpha: true, premultipliedAlpha: true, antialias: false });
  if (!gl) return () => {};
  const shader = (type: number, src: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    return s;
  };
  const p = gl.createProgram()!;
  gl.attachShader(p, shader(gl.VERTEX_SHADER, "attribute vec2 a;varying vec2 v;void main(){v=vec2(a.x,1.-a.y);gl_Position=vec4(a*2.-1.,0.,1.);}"));
  gl.attachShader(
    p,
    shader(gl.FRAGMENT_SHADER, "precision mediump float;varying vec2 v;uniform sampler2D t;uniform vec4 c,m;void main(){gl_FragColor=vec4(texture2D(t,c.xy+v*c.zw).rgb,texture2D(t,m.xy+v*m.zw).r);}")
  );
  gl.linkProgram(p);
  gl.useProgram(p);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
  const a = gl.getAttribLocation(p, "a");
  gl.enableVertexAttribArray(a);
  gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  for (const [k, val] of [
    [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
    [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
    [gl.TEXTURE_MIN_FILTER, gl.LINEAR],
    [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
  ])
    gl.texParameteri(gl.TEXTURE_2D, k, val);
  const rect = (name: string, r: number[]) => gl.uniform4f(gl.getUniformLocation(p, name), r[0] / info.videoW, r[1] / info.videoH, r[2] / info.videoW, r[3] / info.videoH);
  rect("c", info.rgbFrame);
  rect("m", info.aFrame);
  gl.viewport(0, 0, canvas.width, canvas.height);
  let id = 0;
  const loop = () => {
    if (video.readyState >= 2) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, video);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    id = requestAnimationFrame(loop);
  };
  loop();
  return () => cancelAnimationFrame(id);
}

const pct = (v: number, of: number) => `${(v / of) * 100}%`;

/**
 * Dosyanın telefondaki görünüşü: sunucunun kaydettiği son hâli, uygulamadaki saydamlık ve yer kuralıyla oynar.
 * Kaydetmeden önce (ve Medya Bütçesi'nde kayıtlı dosyalar için) kenar, siyah hale, boyut ve yüzü örtme denetimi.
 */
export function FxPreview({ url, mode = "full" }: { url: string; mode?: FxMode }) {
  const [scene, setScene] = useState<Scene>("voice");
  const [file, setFile] = useState<Loaded | null>(null);
  const [err, setErr] = useState("");
  const [sound, setSound] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const video = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    let live = true;
    let src = "";
    setFile(null);
    setErr("");
    setSound(false);
    const [, id, ext] = /^\/media\/([0-9a-f-]{36})(?:\.s\d{3})?\.([a-z0-9]+)$/.exec(url) ?? [];
    if (!id || !(ext === "mp4" || IMAGES[ext])) {
      setErr("Bu biçimin panelde ön izlemesi yok; uygulamada oynar. Şeffaf MP4 ya da WebM yüklerseniz burada da görürsünüz.");
      return;
    }
    void (async () => {
      try {
        const buf = await (await apiFile(`/api/admin/media/${id}/raw`)).arrayBuffer();
        if (!live) return;
        src = URL.createObjectURL(new Blob([buf], { type: IMAGES[ext] ?? "video/mp4" }));
        const box = ext === "mp4" ? readVapc(buf) : null;
        if (ext === "mp4" && !(box?.info?.rgbFrame?.length === 4 && box.info.aFrame?.length === 4)) setErr("Dosyada şeffaflık ayarı yok.");
        else setFile({ src, vapc: box });
      } catch (e) {
        if (live) setErr(e instanceof Error ? e.message : "Dosya açılamadı.");
      }
    })();
    return () => {
      live = false;
      if (src) URL.revokeObjectURL(src);
    };
  }, [url]);

  useEffect(() => {
    if (!file?.vapc?.info || !canvas.current || !video.current) return;
    return draw(canvas.current, video.current, file.vapc.info);
  }, [file, mode]);

  if (err) return <p className="mt-2 text-xs text-gray-500">{err}</p>;
  if (!file) return <p className="mt-2 text-xs text-gray-500">Ön izleme hazırlanıyor…</p>;

  const seat = mode === "seat";
  const info = file.vapc?.info;
  const stage = { ...STAGES[scene], entrance: mode === "entrance" };
  const box = seat ? { x: 0, y: 0, w: W, h: W } : placeFx(W, H, fxOf(file.vapc), stage) || areaOf(W, H, stage);
  const screenH = seat ? W : H;
  const style = {
    left: pct(box.x, W),
    top: pct(box.y, screenH),
    width: pct(box.w, W),
    height: pct(box.h, screenH),
    // Uygulamadaki gibi: barların üstüne taşan kısım görünmez.
    clipPath: seat ? undefined : `inset(${pct(Math.max(0, HEAD - box.y), box.h)} 0 ${pct(Math.max(0, box.y + box.h - (H - BAR)), box.h)} 0)`,
  };
  const k = info ? Math.min(1, 1100 / Math.max(info.w, info.h)) : 1;
  return (
    <div className="mt-3">
      <Tabs
        tabs={[
          { key: "voice", label: seat ? "Koyu zemin" : "Sesli oda" },
          ...(seat ? [] : [{ key: "live" as const, label: "Yayın" }]),
          { key: "light", label: "Açık zemin" },
        ]}
        value={scene}
        onChange={setScene}
      />
      <div className={`relative overflow-hidden rounded-2xl border border-[#3a3122] ${seat ? "w-[200px]" : "w-[240px]"}`} style={{ aspectRatio: `${W} / ${screenH}` }}>
        <Backdrop scene={scene} seat={seat} />
        {info ? (
          <canvas ref={canvas} width={Math.round(info.w * k)} height={Math.round(info.h * k)} className="absolute max-w-none object-contain" style={style} />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={file.src} alt="" className="absolute max-w-none object-contain" style={style} />
        )}
        {info && <video ref={video} src={file.src} muted={!sound} loop autoPlay playsInline className="pointer-events-none absolute h-px w-px opacity-0" />}
        {info && (
          <button type="button" className="absolute right-2 top-2 rounded-full bg-black/60 p-2 text-white" title={sound ? "Sesi kapat" : "Sesi aç"} onClick={() => setSound(!sound)}>
            {sound ? <Volume2 size={14} /> : <VolumeX size={14} />}
          </button>
        )}
      </div>
      <p className="mt-2 text-xs text-gray-500">
        {info ? `${info.w}×${info.h}. ` : ""}
        {file.vapc?.src?.length ? "Gönderenin adı ve fotoğrafı için yeri var; uygulamada dolar. " : ""}
        Kenarlarda koyu hale ya da delik görürseniz dosyayı kaydetmeyin.
      </p>
    </div>
  );
}

/** Uygulamadaki ekranın sadeleştirilmiş hâli: hediyenin neyin önünde oynadığı görülsün. */
function Backdrop({ scene, seat }: { scene: Scene; seat: boolean }) {
  const light = scene === "light";
  if (seat)
    return (
      <svg viewBox="0 0 360 360" className="absolute inset-0 h-full w-full">
        <rect width="360" height="360" fill={light ? "#ffffff" : "#1c1233"} />
        <circle cx="180" cy="180" r="112" fill={light ? "#d9d4e4" : "#4a3a78"} />
        <circle cx="180" cy="150" r="38" fill={light ? "#b9b0cc" : "#7a68ad"} />
        <path d="M112 262a68 58 0 0 1 136 0a112 112 0 0 1-136 0z" fill={light ? "#b9b0cc" : "#7a68ad"} />
      </svg>
    );
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="absolute inset-0 h-full w-full">
      <defs>
        <linearGradient id="fx-voice" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#3b1c6b" />
          <stop offset="1" stopColor="#120a24" />
        </linearGradient>
        <linearGradient id="fx-live" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#b98f6f" />
          <stop offset="1" stopColor="#4d3a36" />
        </linearGradient>
      </defs>
      <rect width={W} height={H} fill={light ? "#ffffff" : scene === "live" ? "url(#fx-live)" : "url(#fx-voice)"} />
      {scene === "live" && (
        <>
          <path d="M40 800V470c0-70 60-104 140-104s140 34 140 104v330z" fill="#7d2f4b" />
          <rect x="150" y="280" width="60" height="100" rx="24" fill="#d9a583" />
          <ellipse cx="180" cy="205" rx="68" ry="86" fill="#efc09d" />
          <path d="M108 210c-6-88 34-122 72-122s78 34 72 122c-8-46-28-66-72-66s-64 20-72 66z" fill="#3a2320" />
        </>
      )}
      {scene === "voice" &&
        Array.from({ length: 8 }, (_, i) => <circle key={i} cx={54 + (i % 4) * 84} cy={150 + Math.floor(i / 4) * 104} r="29" fill="#ffffff22" stroke="#ffffff44" />)}
      {!light && [560, 594, 628, 662, 696].map((y, i) => <rect key={y} x="12" y={y} width={150 + ((i * 47) % 90)} height="24" rx="12" fill="#00000055" />)}
      {!light && <rect x="0" y={H - BAR} width={W} height={BAR} fill="#00000066" />}
      {!light && <rect x="0" y="0" width={W} height={HEAD} fill="#00000033" />}
    </svg>
  );
}
