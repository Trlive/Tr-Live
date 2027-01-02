"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowDownToLine, ChevronLeft, Loader2, X } from "lucide-react";
import { ApiError, api } from "@/core/api/api";
import { Pill } from "@/shared/mobile/parts";
import { lang, t } from "@/shared/utils/i18n";

export type ContractKind = "agency" | "broadcaster" | "dealer" | "invite";
type View = { kind: string; title: string; version: string; text: string; sha256: string };

/** Sayfadaki görseller: panel /yonetim altında yayınlanır. */
export const asset = (name: string) => `${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/img/${name}`;

const bold = (line: string): ReactNode[] => line.split(/\*\*(.+?)\*\*/g).map((x, i) => (i % 2 ? <strong key={i}>{x}</strong> : x));

/** Sözleşme metni (uygulamadaki biçimle aynı): "## " başlık, **kalın**, "- " madde. Hiçbir satır atlanmaz. Yön metnin kendi dilinden. */
export function DocText({ text }: { text: string }) {
  return (
    <div dir="auto" className="space-y-2.5 text-[15px] leading-6 text-[#e9e1cf]">
      {text.split("\n").filter((l) => l.trim()).map((l, i) => {
        if (l.trim() === "---") return <hr key={i} className="border-[#4d3c1c]" />;
        const h = l.match(/^#{1,6}\s+(.*)$/);
        if (h) return <h3 key={i} className="pt-3 text-[17px] font-extrabold text-[#f3cc73]">{bold(h[1])}</h3>;
        if (l.startsWith("- ")) return <p key={i} className="flex gap-2 ps-1"><span>•</span><span className="flex-1 text-justify">{bold(l.slice(2))}</span></p>;
        return <p key={i} className="text-justify">{bold(l)}</p>;
      })}
    </div>
  );
}

/** Kapak görseli yalnız Ajans ve Davet Merkezi sözleşmelerindedir; yayıncı ve bayi sözleşmesi düz sayfadır (birbirine karışmasın). */
const COVERED: ContractKind[] = ["agency", "invite"];

/**
 * Sözleşme penceresi: [COVERED] türlerinde üstte kapak, diğerlerinde geri oku ve ortada sözleşmenin adı; altında kaydırılan
 * metin. Kabul düğmesi metnin sonuna gelinince açılır; sunucu gösterilen metnin özetini karşılaştırır ve kabulü kaydeder.
 * readOnly: yalnız okuma (kabul edilmiş sözleşme).
 */
export function ContractSheet({ kind, readOnly = false, onAccepted, onClose }: { kind: ContractKind; readOnly?: boolean; onAccepted?: () => void; onClose: () => void }) {
  const [doc, setDoc] = useState<View | null>(null);
  const [error, setError] = useState("");
  const [end, setEnd] = useState(false);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const covered = COVERED.includes(kind);

  const load = useCallback(async () => {
    setError("");
    setEnd(false);
    try {
      setDoc(await api<View>(`/api/contracts/${kind}?lang=${lang()}`));
    } catch (e) {
      setError(e instanceof Error ? e.message : t("Veri alınamadı."));
    }
  }, [kind]);
  useEffect(() => {
    void load();
  }, [load]);

  const check = useCallback(() => {
    const el = box.current;
    if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 24) setEnd(true);
  }, []);
  useEffect(() => {
    if (!doc) return;
    box.current?.scrollTo({ top: 0, behavior: "instant" });
    check(); // kısa metin: kaydırmaya gerek yok
  }, [doc, check]);

  // Pencere açıkken arkadaki sayfa kaymasın.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  async function accept() {
    if (!doc || busy) return;
    setBusy(true);
    setError("");
    try {
      await api(`/api/contracts/${kind}/accept?lang=${lang()}`, { method: "POST", body: { sha256: doc.sha256 } });
      onAccepted?.();
    } catch (e) {
      // Metin bu arada güncellendiyse yenisi açılır ve baştan okunur.
      if (e instanceof ApiError && e.code === "contract_changed") await load();
      setError(e instanceof Error ? e.message : t("İşlem başarısız."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-[#0b0906]" role="dialog" aria-modal="true" aria-label={doc?.title}>
      {covered ? (
        <div className="relative h-[24vh] shrink-0 overflow-hidden">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={asset("agency_hero.webp")} alt="" className="absolute inset-0 h-full w-full object-cover" />
          <div className="absolute inset-0 bg-gradient-to-b from-[#0b0906]/35 to-[#0b0906]/80" />
          <button type="button" aria-label={t("Kapat")} onClick={onClose} className="absolute end-2 top-2 grid h-11 w-11 place-items-center rounded-full bg-black/30 text-white">
            <X size={22} />
          </button>
        </div>
      ) : (
        <div className="grid min-h-12 shrink-0 grid-cols-[44px_1fr_14px] items-center pt-[env(safe-area-inset-top)] text-[#f6efdf]">
          <button type="button" aria-label={t("Kapat")} onClick={onClose} className="grid h-11 w-11 place-items-center">
            <ChevronLeft size={26} className="rtl:rotate-180" />
          </button>
          <h2 className="py-1 text-center text-[16px] font-extrabold leading-snug">{doc?.title}</h2>
        </div>
      )}
      <div ref={box} onScroll={check} className={`min-h-0 flex-1 overflow-y-auto px-5 ${covered ? "relative -mt-5 rounded-t-[20px] border-t border-[#4d3c1c] bg-[#110e08] py-5" : "pb-5 pt-1"}`} tabIndex={0}>
        {doc ? (
          <>
            {covered && <h2 className="mb-4 text-center text-lg font-extrabold text-[#f3cc73]">{doc.title}</h2>}
            <DocText text={doc.text} />
          </>
        ) : (
          !error && <p className="flex justify-center py-16"><Loader2 size={22} className="animate-spin text-[#f2b92a]" /></p>
        )}
        {!doc && error && <p className="py-10 text-center text-sm text-red-400">{error}</p>}
      </div>
      <div className={`shrink-0 px-5 pb-[calc(16px+env(safe-area-inset-bottom))] pt-2 ${covered ? "bg-[#110e08]" : ""}`}>
        {doc && error && <p role="alert" className="mb-2 text-center text-sm text-red-400">{error}</p>}
        {readOnly ? (
          <Pill onClick={onClose}>{t("Kapat")}</Pill>
        ) : !doc && error ? (
          <Pill onClick={() => void load()}>{t("Tekrar dene")}</Pill>
        ) : (
          <>
            <p className={`mb-2 flex items-center justify-center gap-1.5 text-[13px] text-[#f2b92a] ${end ? "invisible" : ""}`}>
              <ArrowDownToLine size={14} /> {t("Okumayı bitirmek için sonuna kadar kaydırın.")}
            </p>
            <Pill disabled={!end || !doc} busy={busy} onClick={() => void accept()}>{t("Şartları kabul edin")}</Pill>
          </>
        )}
      </div>
    </div>
  );
}
