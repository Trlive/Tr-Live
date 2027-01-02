"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Check, ChevronDown, ChevronRight, CircleHelp, Copy, Loader2, PackageOpen, RefreshCw, X } from "lucide-react";
import { appAtLeast, appMessage } from "@/core/api/api";
import { t } from "@/shared/utils/i18n";

// Uygulama içi merkez sayfalarının ortak parçaları (koyu zemin, altın vurgu). Dokunma alanları en az 44 piksel.

export const cardCls = "rounded-2xl border border-[#2a2317] bg-[#15120c]";

/** Alt sayfanın gövdesi: yanlarda boşluk, altta sabit düğme için yer. */
export function Body({ children, sticky = false }: { children: ReactNode; sticky?: boolean }) {
  return <main className={`mx-auto max-w-xl space-y-3 px-3 pt-3 ${sticky ? "pb-28" : "pb-10"}`}>{children}</main>;
}

export function Panel({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <section className={`${cardCls} p-4 ${className}`}>{children}</section>;
}

export function Head({ title, action }: { title: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-3 flex items-center justify-between gap-3">
      <h2 className="text-base font-bold text-white">{title}</h2>
      {action}
    </div>
  );
}

/** Menü satırı: solda ad, sağda değer ve ok. */
export function LinkRow({ label, value, onClick, note }: { label: ReactNode; value?: ReactNode; onClick: () => void; note?: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="flex min-h-14 w-full items-center gap-3 border-b border-[#231d13] px-4 py-3 text-start last:border-0 active:bg-[#1d180f]">
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-medium text-white">{label}</span>
        {note && <span className="mt-0.5 block text-xs text-gray-500">{note}</span>}
      </span>
      {value !== undefined && <span className="shrink-0 text-[15px] font-semibold text-emerald-400">{value}</span>}
      <ChevronRight size={18} className="shrink-0 text-gray-600 rtl:rotate-180" />
    </button>
  );
}

/** Bilgi satırı: solda gri etiket, sağda değer; altında küçük not. */
export function InfoRow({ label, value, sub }: { label: ReactNode; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="border-b border-[#231d13] px-4 py-4 last:border-0">
      <div className="flex items-start justify-between gap-4">
        <span className="text-[15px] text-gray-400">{label}</span>
        <span className="min-w-0 break-words text-end text-[15px] font-medium text-white">{value}</span>
      </div>
      {sub && <p className="mt-1 text-end text-xs text-emerald-400">{sub}</p>}
    </div>
  );
}

/** İstatistik satırı (kart içinde). */
export function StatRow({ label, value, tone = "text-white" }: { label: ReactNode; value: ReactNode; tone?: string }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2 text-sm">
      <span className="text-gray-400">{label}</span>
      <span className={`shrink-0 text-end font-semibold tabular-nums ${tone}`}>{value}</span>
    </div>
  );
}

const PILL = {
  gold: "bg-gradient-to-r from-[#ffdc80] via-[#f2b92a] to-[#dd9d17] text-[#1a1204]",
  outline: "border border-[#5a4724] bg-[#17130b] text-[#f2b92a]",
  danger: "border border-red-500/50 bg-red-500/10 text-red-300",
};

/** Geniş, yuvarlak işlem düğmesi. Meşgulken döner simge, devre dışıyken soluk. */
export function Pill({ children, onClick, disabled, busy, kind = "gold", type = "button", className = "" }: {
  children: ReactNode; onClick?: () => void; disabled?: boolean; busy?: boolean; kind?: keyof typeof PILL; type?: "button" | "submit"; className?: string;
}) {
  const off = disabled && !busy;
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled || busy}
      className={`flex min-h-12 w-full items-center justify-center gap-2 rounded-full px-5 text-[15px] font-bold transition active:scale-[0.99] ${off ? "bg-[#2a2419] text-[#857a66]" : PILL[kind]} ${className}`}
    >
      {busy && <Loader2 size={17} className="animate-spin" />}
      {children}
    </button>
  );
}

/** Satır içi küçük düğme. */
export function MiniPill({ children, onClick, tone = "gold", disabled }: { children: ReactNode; onClick: () => void; tone?: "gold" | "red" | "gray"; disabled?: boolean }) {
  const c = { gold: "bg-[#f2b92a] text-[#1a1204]", red: "border border-red-500/50 text-red-300", gray: "border border-[#3a3121] text-gray-300" }[tone];
  return (
    <button type="button" onClick={onClick} disabled={disabled} className={`min-h-9 shrink-0 rounded-full px-4 text-[13px] font-semibold disabled:opacity-50 ${c}`}>
      {children}
    </button>
  );
}

/** Ekranın altına sabitlenen düğme alanı. */
export function StickyBar({ children, tone = "from-[#0b0906] via-[#0b0906]" }: { children: ReactNode; tone?: string }) {
  return (
    <div className={`fixed inset-x-0 bottom-0 z-20 bg-gradient-to-t ${tone} via-60% to-transparent px-4 pb-[calc(16px+env(safe-area-inset-bottom))] pt-8`}>
      <div className="mx-auto max-w-xl">{children}</div>
    </div>
  );
}

/** Alttan açılan pencere. */
export function Sheet({ open, title, onClose, children }: { open: boolean; title: ReactNode; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden"; // arkadaki sayfa kaymasın
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70" role="dialog" aria-modal="true" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="max-h-[80vh] w-full max-w-xl overflow-y-auto rounded-t-3xl border-t border-[#3a2f1a] bg-[#15120c] pb-[calc(20px+env(safe-area-inset-bottom))]">
        <div className="sticky top-0 flex items-center justify-between bg-[#15120c] px-5 pb-2 pt-4">
          <p className="text-base font-bold text-white">{title}</p>
          <button type="button" aria-label={t("Kapat")} onClick={onClose} className="grid h-10 w-10 place-items-center rounded-full text-gray-400 active:bg-[#241d11]">
            <X size={20} />
          </button>
        </div>
        <div className="px-5 pb-2">{children}</div>
      </div>
    </div>
  );
}

/** Süzgeç düğmesi: dokununca seçenekler alttan açılır. */
export function PickPill<K extends string>({ title, value, options, onChange }: { title: string; value: K; options: { key: K; label: string }[]; onChange: (k: K) => void }) {
  const [open, setOpen] = useState(false);
  const cur = options.find((o) => o.key === value);
  return (
    <>
      <button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)} className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-[#3a2f1a] bg-[#1a160e] px-4 text-sm font-medium text-white">
        {cur?.label ?? title} <ChevronDown size={16} className="text-gray-400" />
      </button>
      <Sheet open={open} title={title} onClose={() => setOpen(false)}>
        {options.map((o) => (
          <button
            key={o.key}
            type="button"
            aria-pressed={o.key === value}
            onClick={() => {
              setOpen(false);
              onChange(o.key);
            }}
            className={`flex min-h-12 w-full items-center justify-between border-b border-[#231d13] text-start text-[15px] last:border-0 ${o.key === value ? "font-semibold text-[#f2b92a]" : "text-gray-200"}`}
          >
            {o.label}
            {o.key === value && <Check size={18} />}
          </button>
        ))}
      </Sheet>
    </>
  );
}

/** Soru işareti: açıklamayı alttan açar. */
export function Help({ title, children, tone = "text-gray-500" }: { title: string; children: ReactNode; tone?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" aria-label={t("{x} nedir?", { x: title })} onClick={() => setOpen(true)} className={`-m-2 inline-grid h-9 w-9 place-items-center align-middle ${tone}`}>
        <CircleHelp size={17} />
      </button>
      <Sheet open={open} title={title} onClose={() => setOpen(false)}>
        <div className="space-y-2 pb-2 text-start text-sm font-normal leading-6 text-gray-300">{children}</div>
      </Sheet>
    </>
  );
}

export function EmptyBox({ text, tone = "text-gray-500" }: { text: string; tone?: string }) {
  return (
    <div className={`flex flex-col items-center gap-2 py-10 text-center text-sm ${tone}`}>
      <PackageOpen size={40} strokeWidth={1.3} />
      {text}
    </div>
  );
}

const TAG = { green: "bg-emerald-500/15 text-emerald-300", yellow: "bg-amber-400/15 text-amber-300", red: "bg-red-500/15 text-red-300", gray: "bg-white/10 text-gray-300", blue: "bg-sky-500/15 text-sky-300" };
export type TagTone = keyof typeof TAG;
export function Tag({ children, tone = "gray" }: { children: ReactNode; tone?: TagTone }) {
  return <span className={`inline-block shrink-0 rounded-md px-2 py-0.5 text-xs font-semibold ${TAG[tone]}`}>{children}</span>;
}

/** İlerleme çubuğu; değer çubuğun ucunda yuvarlak içinde gösterilir. */
export function Bar({ value, max, label, fill = "from-[#ffdc80] to-[#f2902a]", track = "bg-black/25", knob = "bg-[#f2902a] text-white" }: { value: number; max: number; label?: string; fill?: string; track?: string; knob?: string }) {
  const p = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;
  return (
    <div className="relative h-6 flex-1" role="progressbar" aria-valuemin={0} aria-valuemax={max} aria-valuenow={Math.min(value, max)}>
      <div className={`absolute inset-x-0 top-2 h-2 rounded-full ${track}`}>
        <div className={`h-2 rounded-full bg-gradient-to-r ${fill}`} style={{ width: `${p * 100}%` }} />
      </div>
      <span className={`absolute top-0 grid h-6 min-w-6 place-items-center rounded-full px-1.5 text-[11px] font-bold ${knob}`} style={{ insetInlineStart: `calc(${p * 100}% - ${p * 24}px)` }}>
        {label ?? value}
      </span>
    </div>
  );
}

export function Msg({ msg }: { msg: { tone: "ok" | "error"; text: string } | null }) {
  if (!msg) return null;
  const c = msg.tone === "ok" ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200" : "border-red-500/30 bg-red-500/10 text-red-200";
  return <p role={msg.tone === "ok" ? "status" : "alert"} className={`rounded-xl border px-3.5 py-2.5 text-sm leading-5 ${c}`}>{msg.text}</p>;
}

/** Veri gelene kadar bekleme; gelmezse neden ve "Tekrar dene". Eski veri ekrandaysa yalnız hata şeridi görünür. */
export function Wait({ error, onRetry }: { error: string; onRetry: () => void }) {
  if (!error) {
    return (
      <div className="flex items-center justify-center gap-3 py-20 text-sm text-gray-400">
        <Loader2 size={18} className="animate-spin text-[#f2b92a]" /> {t("Yükleniyor...")}
      </div>
    );
  }
  return (
    <div className="flex flex-col items-center gap-4 px-6 py-16 text-center text-sm text-red-300">
      {error}
      <MiniPill onClick={onRetry}><span className="inline-flex items-center gap-2"><RefreshCw size={14} /> {t("Tekrar dene")}</span></MiniPill>
    </div>
  );
}

/** Açık / kapalı anahtarı (temanın renkleriyle; telefonun beyaz onay kutusu yerine). */
export function Switch({ on, onChange, label, disabled }: { on: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)} className="-m-2 shrink-0 p-2 disabled:opacity-50">
      <span className={`flex h-7 w-12 items-center rounded-full p-1 transition-colors ${on ? "justify-end bg-[#f2b92a]" : "justify-start bg-[#3a3121]"}`}>
        <span className={`h-5 w-5 rounded-full ${on ? "bg-[#15120c]" : "bg-[#9c8f76]"}`} />
      </span>
    </button>
  );
}

/** Seçenek dairesi (gelir paylaşımı, teslim süresi). */
export function RadioDot({ on, onClick, children, disabled }: { on: boolean; onClick: () => void; children: ReactNode; disabled?: boolean }) {
  return (
    <button type="button" role="radio" aria-checked={on} disabled={disabled} onClick={onClick} className="inline-flex min-h-11 items-center gap-2 text-[15px] text-gray-200 disabled:opacity-40">
      <span className={`grid h-[22px] w-[22px] shrink-0 place-items-center rounded-full border-2 ${on ? "border-emerald-500 bg-emerald-500 text-white" : "border-[#5b513d]"}`}>{on && <Check size={14} strokeWidth={3.5} />}</span>
      {children}
    </button>
  );
}

/** Panoya kopyalar; eski telefonlarda (pano izni olmayan sayfa) gizli alanla dener. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const el = document.createElement("textarea");
    el.value = text;
    el.style.position = "fixed";
    el.style.opacity = "0";
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand("copy");
    el.remove();
    return ok;
  }
}

export function CopyPill({ text, className = "" }: { text: string; className?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        if (!(await copyText(text))) return;
        setDone(true);
        setTimeout(() => setDone(false), 1800);
      }}
      className={`inline-flex min-h-8 items-center gap-1 rounded-full px-3 text-[13px] font-semibold ${className}`}
    >
      {done ? <Check size={14} /> : <Copy size={13} />} {done ? t("Kopyalandı") : t("Kopyala")}
    </button>
  );
}

/** Telefonun paylaşma penceresi; uygulama bilmiyorsa metin kopyalanır. Dönüş: kopyalandı mı. */
export async function shareText(text: string): Promise<boolean> {
  if (appAtLeast("2.199.0")) {
    appMessage({ type: "share", text });
    return false;
  }
  return copyText(text);
}

/** Sayaç kısaltması (uygulamadaki fmtCompact ile aynı): 999 · 1.5K · 27.34K · 2.3M. Kesir kırpılır, yuvarlanmaz. */
export function short(v: unknown): string {
  const s = String(v ?? "0").trim();
  if (!/^-?\d+$/.test(s)) return s;
  const neg = s.startsWith("-") ? "-" : "";
  const n = BigInt(neg ? s.slice(1) : s);
  for (const [e, u] of [[12, "T"], [9, "B"], [6, "M"], [3, "K"]] as const) {
    const d = BigInt(10) ** BigInt(e);
    if (n < d) continue;
    const frac = (((n % d) * BigInt(100)) / d).toString().padStart(2, "0").replace(/0+$/, "");
    return `${neg}${n / d}${frac ? `.${frac}` : ""}${u}`;
  }
  return `${neg}${n}`;
}
