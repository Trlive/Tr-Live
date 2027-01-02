"use client";

import { useState, type ReactNode } from "react";
import { Calculator, ChevronDown, ChevronRight, FileText, History, KeyRound, Network, ShoppingBag, UserRoundCheck, UserRoundSearch, UsersRound } from "lucide-react";
import { fmtMoney, fmtNumber } from "@/core/api/api";
import { Body, Head, Msg, Panel, Pill, Wait } from "@/shared/mobile/parts";
import { useNav } from "@/shared/mobile/center";
import { ContractSheet } from "@/shared/mobile/contract";
import { useData } from "@/shared/mobile/use-data";
import { openCenter, type Me, type Stats } from "@/modules/dealer/center/types";
import { t } from "@/shared/utils/i18n";

/** Bayi Merkezi: satışa sunulan Coin, bağlı ajans, işletme verileri ve araçlar. */
export default function DealerMain() {
  const nav = useNav();
  const me = useData<Me>("/api/dealer/me");
  const stats = useData<Stats>("/api/dealer/stats");
  const [more, setMore] = useState(false);
  const [contract, setContract] = useState(false);
  if (!me.data) return <Wait error={me.error} onRetry={me.reload} />;
  const { dealer, agency, stockPurchase } = me.data;
  const s = stats.data;
  const n = (v: string | undefined) => (s ? fmtNumber(v) : "…");
  return (
    <Body>
      {me.error && <Msg msg={{ tone: "error", text: me.error }} />}
      <Panel>
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-[17px] font-bold">{t("Satışa Sunulan Coin")}</h2>
          <button type="button" onClick={() => nav.go("self")} className="min-h-10 rounded-full border border-[#5a4724] px-4 text-[13px] font-semibold text-[#f2b92a]">{t("Kendine yükle")}</button>
        </div>
        <p className="mb-4 mt-2 text-[28px] font-extrabold tabular-nums text-emerald-400">{fmtNumber(dealer.coinBalance)}</p>
        <Pill onClick={() => nav.go("load")}>{t("Kullanıcıya Coin Yükle")}</Pill>
      </Panel>

      {agency && (
        <Panel>
          <h2 className="mb-2 text-base font-bold">{t("Bağlı ajans")}</h2>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="truncate text-[15px] font-semibold">{agency.name}</p>
              <p className="mt-0.5 truncate text-xs text-gray-500">{t("Ajans ID")} <span dir="ltr">{agency.agencyCode ?? "—"}</span></p>
            </div>
            {agency.monthDiamonds !== null && (
              <div className="shrink-0 text-end">
                <p className="text-[15px] font-semibold tabular-nums">💎 {fmtNumber(agency.monthDiamonds)}</p>
                <p className="mt-0.5 text-xs text-gray-500">{t("Bu Ay Alınan Ajans Elmasları")}</p>
              </div>
            )}
          </div>
        </Panel>
      )}

      <Panel>
        <button type="button" onClick={() => nav.go("finance")} className="-my-2 mb-1 flex min-h-11 w-full items-center justify-between text-start">
          <span className="text-base font-bold">{t("İşletme Verileri")}</span>
          <ChevronRight size={20} className="text-gray-500 rtl:rotate-180" />
        </button>
        <p className="mb-2.5 text-sm font-semibold text-gray-300">{t("İşletmeye Genel Bakış")}</p>
        {stats.error && !s && <div className="mb-2"><Msg msg={{ tone: "error", text: stats.error }} /></div>}
        <div className="grid grid-cols-2 gap-2.5">
          {/* USD karşılığı hesaplanamıyorsa (geçerli kur yok) tutar TL gösterilir. */}
          {s && s.total.cashUsdCents === null
            ? <Box value={`${Number(s.total.cashTry).toLocaleString("tr-TR")} ₺`} label={`${t("Nakit Yükleme")} · TRY`} />
            : <Box value={s ? fmtMoney(s.total.cashUsdCents ?? 0, "USD").replace(/^\$/, "") : "…"} label={`${t("Nakit Yükleme")} · USD`} />}
          <Box value={n(s?.total.boughtCoins)} label={t("Alınan Coin")} />
          <Box value={n(s?.total.coins)} label={t("Satılan Geçerli Coin")} />
          <Box value={s ? fmtNumber(s.total.customers) : "…"} label={t("Tekil Müşteriler")} />
          <Box value={s ? t("{n} sipariş", { n: fmtNumber(s.total.orders) }) : "…"} label={t("Başarılı İşlemler")} />
          {more && s && (
            <>
              <Box value={fmtNumber(s.today.coins)} label={`${t("Bugün satılan")} · ${t("{n} sipariş", { n: s.today.count })}`} />
              <Box value={fmtNumber(s.week.coins)} label={`${t("Son 7 gün")} · ${t("{n} sipariş", { n: s.week.count })}`} />
              <Box value={fmtNumber(s.month.coins)} label={`${t("Son 30 gün")} · ${t("{n} sipariş", { n: s.month.count })}`} />
              <Box value={fmtNumber(s.month.buyers)} label={t("Son 30 günün müşterileri")} />
              <Box value={fmtNumber(s.total.scheduled)} label={t("Hesaba geçmeyi bekleyen")} />
            </>
          )}
        </div>
        <button type="button" aria-expanded={more} onClick={() => setMore(!more)} className="mx-auto mt-2 flex min-h-10 items-center gap-1 px-4 text-sm text-gray-400">
          {more ? t("Daralt") : t("Daha Fazlasını Görüntüle")} <ChevronDown size={16} className={more ? "rotate-180" : ""} />
        </button>
      </Panel>

      <section className="px-1 pt-1">
        <Head title={t("Araçlarım")} />
        <div className="grid grid-cols-4 gap-y-4">
          <Tool icon={<UserRoundCheck size={22} />} label={t("Yöneticilerim")} onClick={() => nav.go("managers")} />
          <Tool icon={<UserRoundSearch size={22} />} label={t("Müşteri Bul")} onClick={() => nav.go("customers")} />
          <Tool icon={<History size={22} />} label={t("İşlem Geçmişi")} onClick={() => nav.go("history")} />
          {agency && <Tool icon={<UsersRound size={22} />} label={t("Ajansım")} onClick={() => openCenter(agency.role === "broadcaster" ? "host" : "agency")} />}
          {stockPurchase && <Tool icon={<ShoppingBag size={22} />} label={t("Stok Al")} onClick={() => nav.go("stock")} />}
          <Tool icon={<Calculator size={22} />} label={t("Gelir-Gider")} onClick={() => nav.go("finance")} />
          {!dealer.isSub && <Tool icon={<Network size={22} />} label={t("Alt Bayiler")} onClick={() => nav.go("subs")} />}
          <Tool icon={<KeyRound size={22} />} label={t("API")} onClick={() => nav.go("api")} />
          <Tool icon={<FileText size={22} />} label={t("Bayilik Sözleşmesi")} onClick={() => setContract(true)} />
        </div>
      </section>
      {contract && <ContractSheet kind="dealer" readOnly onClose={() => setContract(false)} />}
    </Body>
  );
}

function Box({ value, label }: { value: string; label: string }) {
  return (
    <div className="rounded-xl border border-[#2a2317] bg-[#1a160e] px-3.5 py-3.5">
      <p className="break-words text-[17px] font-bold tabular-nums">{value}</p>
      <p className="mt-1.5 text-xs leading-4 text-gray-500">{label}</p>
    </div>
  );
}

function Tool({ icon, label, onClick }: { icon: ReactNode; label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="flex flex-col items-center gap-1.5 px-1 text-center">
      <span className="grid h-12 w-12 place-items-center rounded-2xl border border-[#3a2f1a] bg-[#211a0e] text-[#f2b92a]">{icon}</span>
      <span className="text-xs leading-4 text-gray-300">{label}</span>
    </button>
  );
}
