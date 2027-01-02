"use client";

import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { ChevronRight, History, Loader2 } from "lucide-react";
import { api, fmtNumber } from "@/core/api/api";
import { useMoneyPost } from "@/shared/components/kit";
import { useConfirm } from "@/shared/components/confirm";
import { Body, Msg, Pill, RadioDot, Sheet, StickyBar, Wait } from "@/shared/mobile/parts";
import { useNav } from "@/shared/mobile/center";
import { useData } from "@/shared/mobile/use-data";
import { Person } from "@/modules/agency/center/person";
import type { Member } from "@/modules/agency/shell/common";
import { openWebTopup, type Me } from "@/modules/dealer/center/types";
import { t } from "@/shared/utils/i18n";

const box = "w-full rounded-xl border border-[#2a2317] bg-[#15120c] px-4 text-[15px] text-white outline-none placeholder:text-gray-600 focus:border-[#f2b92a]";

/** Coin simgesi (altın, yıldızlı). */
export const Coin = ({ size = 22 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden className="shrink-0">
    <defs><linearGradient id="trc" x1="0" y1="0" x2="0" y2="1"><stop stopColor="#ffe37a" /><stop offset="1" stopColor="#f0980f" /></linearGradient></defs>
    <circle cx="12" cy="12" r="11" fill="url(#trc)" stroke="#d77f05" />
    <path d="M12 5.6l1.9 4 4.4.5-3.3 3 .9 4.3L12 15.2l-3.9 2.2.9-4.3-3.3-3 4.4-.5z" fill="#fff6cf" />
  </svg>
);

function BalanceCard({ me }: { me: Me }) {
  const nav = useNav();
  return (
    <div className="rounded-2xl bg-[linear-gradient(110deg,#fff0bd_0%,#ffe391_50%,#ffcf5c_100%)] p-4 text-[#3a2a06]">
      <div className="flex items-start justify-between">
        <p className="text-sm text-[#7a5f1d]">{t("Coin Bakiyesi")}</p>
        <button type="button" aria-label={t("İşlem Geçmişi")} onClick={() => nav.go("history")} className="-me-1 -mt-1 grid h-11 w-11 place-items-center rounded-full bg-white/50"><History size={20} /></button>
      </div>
      <div className="mt-1 flex items-center justify-between gap-3">
        <p className="flex min-w-0 items-center gap-2 text-2xl font-extrabold tabular-nums"><Coin /> <span className="truncate">{fmtNumber(me.dealer.coinBalance)}</span></p>
        {me.webTopup && (
          <button type="button" onClick={() => openWebTopup(me.dealer.ownerPublicId)} className="-me-1 flex min-h-11 shrink-0 items-center gap-0.5 text-sm font-semibold text-[#7a5f1d]">
            {t("Yükleme")} <ChevronRight size={16} className="rtl:rotate-180" />
          </button>
        )}
      </div>
    </div>
  );
}

const Label = ({ children, action }: { children: ReactNode; action?: ReactNode }) => (
  <div className="flex items-center justify-between pt-2"><p className="text-[15px] font-semibold text-gray-200">{children}</p>{action}</div>
);

function Amount({ value, onChange, balance }: { value: string; onChange: (v: string) => void; balance: bigint }) {
  const over = value !== "" && BigInt(value) > balance;
  return (
    <>
      <Label>{t("Yükleme miktarı")}</Label>
      <div className="relative">
        <span className="pointer-events-none absolute inset-y-0 start-4 grid place-items-center"><Coin size={18} /></span>
        <input
          aria-label={t("Yükleme miktarı")}
          inputMode="numeric"
          value={value ? fmtNumber(value) : ""}
          onChange={(e) => onChange(e.target.value.replace(/\D/g, "").replace(/^0+/, "").slice(0, 15))}
          placeholder={t("Coin miktarını girin")}
          className={`${box} min-h-12 ps-11`}
        />
      </div>
      {over && <p role="alert" className="text-sm text-red-400">{t("Bakiyeniz yetersiz.")}</p>}
    </>
  );
}

/**
 * Kullanıcıya Coin Yükle: kişi ID ile aranır ve adı, fotoğrafı gösterilir; miktar, hesaba geçiş süresi ve not girilir.
 * "5 Dakika Sonra" seçilirse işlem, süresi dolana kadar İşlem Geçmişi'nden iptal edilebilir.
 */
export function LoadUser({ start = "" }: { start?: string }) {
  const nav = useNav();
  const me = useData<Me>("/api/dealer/me");
  const { ask, confirmNode } = useConfirm();
  const post = useMoneyPost();
  const [q, setQ] = useState(start);
  const [who, setWho] = useState<Member | null>(null);
  const [finding, setFinding] = useState(false);
  const [notFound, setNotFound] = useState("");
  const [coins, setCoins] = useState("");
  const [delay, setDelay] = useState<0 | 5>(0);
  const [note, setNote] = useState("");
  const [price, setPrice] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [how, setHow] = useState(false);
  // ID değişince önceki aramanın geç gelen yanıtı yanlış kişiyi seçmesin.
  const seq = useRef(0);
  const auto = useRef(start);

  async function find(id: string) {
    const v = id.trim().replace(/^@/, "");
    if (!v) return;
    const my = ++seq.current;
    setWho(null);
    setNotFound("");
    setMsg(null);
    setFinding(true);
    try {
      const r = await api<{ user: Member }>(`/api/dealer/lookup?q=${encodeURIComponent(v)}`);
      if (seq.current === my) setWho(r.user);
    } catch (e) {
      if (seq.current === my) setNotFound(e instanceof Error ? e.message : t("Kullanıcı bulunamadı."));
    } finally {
      if (seq.current === my) setFinding(false);
    }
  }
  // Müşteri listesinden gelindiyse kişi hemen aranır.
  if (auto.current && me.data) {
    const id = auto.current;
    auto.current = "";
    queueMicrotask(() => void find(id));
  }

  if (!me.data) return <Wait error={me.error} onRetry={me.reload} />;
  const balance = BigInt(me.data.dealer.coinBalance);
  const ready = who && coins !== "" && BigInt(coins) <= balance;

  async function send() {
    if (!who || !ready) return;
    const name = `${who.displayName || who.username} (ID ${who.publicId ?? "—"})`;
    const amount = fmtNumber(coins);
    if (!(await ask({
      title: t("{k} hesabına {n} Coin yüklensin mi?", { k: name, n: amount }),
      body: delay ? t("5 dakika sonra hesaba geçer. Süre dolana kadar İşlem Geçmişi'nden iptal edebilirsiniz.") : t("Anında hesaba geçer ve geri alınamaz."),
      okLabel: t("Onayla"), cancelLabel: t("Vazgeç"),
    }))) return;
    setBusy(true);
    setMsg(null);
    try {
      const again = await post(
        "/api/dealer/sell",
        { userId: who.id, amount: coins, delayMinutes: delay, description: note.trim() || undefined, priceTry: price.trim().replace(",", ".") || undefined },
        [who.id, coins, delay],
      );
      setMsg({ tone: "ok", text: again || (delay ? t("{k} için {n} Coin 5 dakika sonra hesaba geçecek.", { k: name, n: amount }) : t("{k} hesabına {n} Coin yüklendi.", { k: name, n: amount })) });
      setWho(null);
      setQ("");
      setCoins("");
      setNote("");
      setPrice("");
      me.reload();
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (e) {
      setMsg({ tone: "error", text: e instanceof Error ? e.message : t("İşlem başarısız.") });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Body sticky>
        <BalanceCard me={me.data} />
        <Msg msg={msg} />
        <Label action={<button type="button" onClick={() => nav.go("customers")} className="-my-2 min-h-11 text-sm font-semibold text-[#f2b92a]">{t("Müşterilerim")}</button>}>{t("Yüklenecek kişi")}</Label>
        <form className="relative" onSubmit={(e: FormEvent) => { e.preventDefault(); void find(q); }}>
          <input
            aria-label={t("Kullanıcının TR Live ID'sini girin")}
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              seq.current += 1;
              setWho(null);
              setNotFound("");
              setFinding(false);
            }}
            placeholder={t("Kullanıcının TR Live ID'sini girin")}
            autoComplete="off"
            className={`${box} min-h-12 pe-24`}
          />
          <button type="submit" disabled={!q.trim() || finding} className="absolute inset-y-1.5 end-1.5 min-w-[76px] rounded-full bg-[#f2b92a] px-4 text-sm font-bold text-[#1a1204] disabled:bg-[#2a2419] disabled:text-[#857a66]">
            {finding ? <Loader2 size={16} className="mx-auto animate-spin" /> : t("Ara")}
          </button>
        </form>
        <div className="grid min-h-[92px] place-items-center rounded-xl border border-[#2a2317] bg-[#110e09] px-4 py-3">
          {who ? (
            <div className="w-full"><Person m={who} /></div>
          ) : (
            <p role={notFound ? "alert" : undefined} className={`text-center text-sm leading-6 ${notFound ? "text-red-400" : "text-gray-500"}`}>{notFound || t("Kişiyi doğrulamak için TR Live ID'sini girip Ara'ya dokunun")}</p>
          )}
        </div>
        <div className="text-end"><button type="button" onClick={() => setHow(true)} className="-my-1 min-h-10 text-[13px] text-[#f2b92a] underline underline-offset-2">{t("TR Live ID nasıl alınır")}</button></div>
        <Amount value={coins} onChange={setCoins} balance={balance} />
        <Label>{t("Hesaba Geçiş Süresi")}</Label>
        <div role="radiogroup" aria-label={t("Hesaba Geçiş Süresi")} className="grid grid-cols-2 gap-2">
          <RadioDot on={delay === 0} onClick={() => setDelay(0)}><span className="text-start text-sm">{t("Anında Hesaba Geçiş")}</span></RadioDot>
          <RadioDot on={delay === 5} onClick={() => setDelay(5)}><span className="text-start text-sm">{t("5 Dakika Sonra Hesaba Geçiş")}</span></RadioDot>
        </div>
        <Label>{t("Not")}:</Label>
        <input aria-label={t("Not")} value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} className={`${box} min-h-12`} />
        <Label>{t("Müşteriden aldığınız tutar ₺ (isteğe bağlı)")}</Label>
        <input aria-label={t("Müşteriden aldığınız tutar ₺ (isteğe bağlı)")} inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value.replace(/[^\d.,]/g, "").slice(0, 14))} placeholder={t("Gelir-Gider raporu için")} className={`${box} min-h-12`} />
      </Body>
      <StickyBar><Pill disabled={!ready} busy={busy} onClick={() => void send()}>{t("Onayla")}</Pill></StickyBar>
      <Sheet open={how} title={t("TR Live ID nasıl alınır")} onClose={() => setHow(false)}>
        <ol className="list-decimal space-y-2 pb-2 ps-5 text-sm leading-6 text-gray-300">
          <li>{t("Kullanıcı uygulamada alttaki Profil sekmesini açar.")}</li>
          <li>{t("Adının altındaki ID numarasına dokununca numara kopyalanır.")}</li>
          <li>{t("Size gönderdiği numarayı buraya yazıp Ara'ya dokunun; adı ve fotoğrafı görünür.")}</li>
        </ol>
      </Sheet>
      {confirmNode}
    </>
  );
}

/** Kendine yükle: bayinin stokundan kendi kullanıcı hesabına, anında. */
export function LoadSelf() {
  const me = useData<Me>("/api/dealer/me");
  const { ask, confirmNode } = useConfirm();
  const post = useMoneyPost();
  const [coins, setCoins] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  if (!me.data) return <Wait error={me.error} onRetry={me.reload} />;
  const balance = BigInt(me.data.dealer.coinBalance);
  const ready = coins !== "" && BigInt(coins) <= balance;

  async function send() {
    const amount = fmtNumber(coins);
    if (!(await ask({ title: t("Kendi hesabınıza {n} Coin yüklensin mi?", { n: amount }), body: t("Bayi stokunuzdan düşer, anında hesabınıza geçer ve geri alınamaz."), okLabel: t("Onayla"), cancelLabel: t("Vazgeç") }))) return;
    setBusy(true);
    setMsg(null);
    try {
      const again = await post("/api/dealer/self", { amount: coins }, [coins]);
      setMsg({ tone: "ok", text: again || t("Hesabınıza {n} Coin yüklendi.", { n: amount }) });
      setCoins("");
      me.reload();
    } catch (e) {
      setMsg({ tone: "error", text: e instanceof Error ? e.message : t("İşlem başarısız.") });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Body sticky>
        <BalanceCard me={me.data} />
        <Msg msg={msg} />
        <Label>{t("Yüklenecek kişi")}</Label>
        <p className={`${box} flex min-h-12 items-center justify-between`}>{t("Kendi hesabım")} <span className="text-gray-400" dir="ltr">ID:{me.data.dealer.ownerPublicId ?? "—"}</span></p>
        <Amount value={coins} onChange={setCoins} balance={balance} />
      </Body>
      <StickyBar><Pill disabled={!ready} busy={busy} onClick={() => void send()}>{t("Onayla")}</Pill></StickyBar>
      {confirmNode}
    </>
  );
}
