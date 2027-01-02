"use client";

import { useState, type ReactNode } from "react";
import { ArrowLeftRight, CalendarX2, ChevronDown, ChevronRight, ClipboardCheck, Coins, FileText, Gift, IdCard, Megaphone, Mic, PackageOpen, Table2, TrendingDown, UserCog, Wallet } from "lucide-react";
import { appMessage, fmtMoney, fmtNumber } from "@/core/api/api";
import { Avatar } from "@/modules/admin/users/user-picker";
import { Bar, Body, Head, Help, MiniPill, Msg, Panel, Pill, StatRow, StickyBar, Wait } from "@/shared/mobile/parts";
import { ContractSheet } from "@/shared/mobile/contract";
import { RewardIcons } from "@/modules/agency/center/duty";
import { useNav } from "@/shared/mobile/center";
import { useData } from "@/shared/mobile/use-data";
import { center, change, pct, type Home } from "@/modules/agency/center/types";
import { t } from "@/shared/utils/i18n";

/** Ajansım: kazanç kartı, ajans ve yayıncı istatistikleri, görev, araçlar; altta sabit "Yayıncı davet et". */
export default function AgencyMain() {
  const nav = useNav();
  const { data, error, reload } = useData<Home>(center("/home"));
  const [more, setMore] = useState(false);
  const [contract, setContract] = useState(false);
  if (!data) return <Wait error={error} onRetry={reload} />;
  const { agency, stats, earnings, currency, grade } = data;
  const owner = data.role !== "assistant";
  const same = change(stats.monthDiamonds, stats.lastSameDiamonds);
  const month = change(stats.monthDiamonds, stats.lastMonthDiamonds);
  const task = data.tasks.find((x) => x.key === "new_hosts") ?? data.tasks[0];
  const active = agency.status === "active";

  return (
    <>
      <Body sticky>
        {error && <Msg msg={{ tone: "error", text: error }} />}
        {!active && <Msg msg={{ tone: "error", text: t("Ajans şu an aktif değil; davet ve duyuru gönderilemez. Ayrıntı için Yardım Merkezi'ne yazın.") }} />}

        <section className="rounded-2xl bg-[linear-gradient(115deg,#ffe9a3_0%,#f2b92a_52%,#c8901a_100%)] p-4 text-[#1c1405] shadow-[0_10px_28px_rgba(242,185,42,0.18)]">
          <div className="flex items-start gap-3">
            <span className="rounded-full border-2 border-[#1c1405]/60"><Avatar url={agency.logoUrl ?? agency.owner?.avatarUrl} name={agency.name} size={52} /></span>
            <div className="min-w-0 flex-1 pt-1">
              <p className="truncate text-lg font-bold">{agency.name}</p>
              <p className="whitespace-nowrap text-xs text-[#1c1405]/75"><bdi>ID:{agency.agencyCode ?? "—"}</bdi></p>
            </div>
            <button type="button" onClick={() => nav.go("earnings")} className="flex min-h-9 shrink-0 items-center gap-0.5 rounded-full bg-[#1c1405]/85 ps-3.5 pe-2 text-[13px] font-semibold text-[#ffe08a]">
              {t("Kazanç detayları")} <ChevronRight size={15} className="rtl:rotate-180" />
            </button>
          </div>
          <div className="mt-5 grid grid-cols-2 gap-3">
            {owner ? (
              <>
                <Gain value={fmtMoney(earnings.ownerYesterdayCents, currency)} label={t("Dünkü kazanç")} />
                <Gain value={fmtMoney(earnings.ownerCents, currency)} label={t("Bu ayın kazancı")} />
              </>
            ) : (
              <>
                <Gain value={fmtMoney(earnings.myCents, currency)} label={t("Bu ayın kazancı")} />
                <Gain value={pct(earnings.shareBps ?? 0)} label={t("Gelir paylaşımım")} />
              </>
            )}
          </div>
        </section>

        <Panel>
          <Head title={t("Ajans İstatistikleri")} />
          <StatRow label={t("Bu ayın toplam elmas sayısı")} value={fmtNumber(stats.monthDiamonds)} />
          {owner && (
            <StatRow
              label={
                <>
                  {t("Komisyon oranı")}{" "}
                  <Help title={t("Komisyon oranı")}>
                    <p>{t("Bu ayki ajans priminin, yayıncılarınızın ulaştığı seviyelerin tam maaşına oranıdır. Her seviyenin primi ayrıdır; tutarların tamamı Maaş tablosundadır.")}</p>
                  </Help>
                </>
              }
              value={stats.commissionBps === null ? "—" : pct(stats.commissionBps)}
            />
          )}
          {more && (
            <>
              {grade.enabled && <StatRow label={t("Sonraki seviyeye kalan ilerleme")} value={grade.next ? t("{n} elmas ({s})", { n: fmtNumber(grade.next.remaining), s: grade.next.name }) : t("En üst seviye")} />}
              <StatRow label={t("Geçen ayın aynı dönemindeki elmas sayısı")} value={fmtNumber(stats.lastSameDiamonds)} />
              <StatRow label={t("Geçen ayın toplam elmas sayısı")} value={fmtNumber(stats.lastMonthDiamonds)} />
              <StatRow label={t("Geçen ayın aynı dönemine kıyasla")} value={same.text} tone={same.tone} />
              <StatRow label={t("Geçen aya kıyasla")} value={month.text} tone={month.tone} />
            </>
          )}
          <button type="button" aria-expanded={more} onClick={() => setMore(!more)} className="mx-auto mt-1 flex min-h-10 items-center gap-1 px-4 text-sm text-gray-400">
            {more ? t("Daralt") : t("Genişlet")} <ChevronDown size={16} className={more ? "rotate-180" : ""} />
          </button>
        </Panel>

        <Panel>
          <Head
            title={t("Yayıncı İstatistikleri")}
            action={
              <button type="button" onClick={() => nav.go("hosts")} className="-my-2 flex min-h-11 items-center text-[13px] text-gray-400">
                {t("Detayları görüntüle")} <ChevronRight size={15} className="rtl:rotate-180" />
              </button>
            }
          />
          <Warn icon={<CalendarX2 size={18} />} text={t("Canlı yayın günlerini tamamlayamayan {n} yayıncı", { n: stats.behindDays })} onOpen={() => nav.go("hosts:risk")} />
          <Warn icon={<TrendingDown size={18} />} text={t("Elmaslarda büyük düşüş yaşayan (-%20) {n} yayıncı", { n: stats.dropped })} onOpen={() => nav.go("hosts:dropped")} />
        </Panel>

        {task && (
          <section>
            <h2 className="mb-2 px-1 text-base font-bold">{t("Görev Merkezi")}</h2>
            <button type="button" onClick={() => nav.go("tasks")} className="w-full rounded-2xl bg-[linear-gradient(110deg,#fff2c9_0%,#ffe0a1_55%,#ffcb7d_100%)] p-4 text-start text-[#5b3406]">
              <span className="flex items-center justify-between font-bold">
                {t("Yeni Yayıncı Alımı")} <ChevronRight size={18} className="rtl:rotate-180" />
              </span>
              <span className="mt-0.5 block text-[13px] text-[#8a5a1c]">{t("Bu ay geçerli {n} yeni yayıncı bul", { n: task.target })}</span>
              <span className="mt-3 flex items-center gap-2 text-xs font-semibold text-[#8a5a1c]">
                0 <Bar value={task.value} max={task.target} track="bg-[#b97a2c]/25" fill="from-[#ffb347] to-[#ff8a1f]" knob="bg-[#ff8a1f] text-white" /> {task.target}
              </span>
              {task.reward && (
                <span className="mt-2.5 flex items-center justify-between gap-3">
                  <RewardIcons reward={task.reward} />
                  {owner && task.reward.ready && <span className="rounded-full bg-[#ff8a1f] px-3 py-1 text-xs font-bold text-white">{t("Ödülünüz hazır")}</span>}
                  {task.reward.claimed && <span className="text-xs font-semibold text-[#8a5a1c]">{t("Ödül alındı")}</span>}
                </span>
              )}
            </button>
          </section>
        )}

        <Panel className="!px-2">
          <div className="px-2"><Head title={t("Aracım")} /></div>
          <div className="grid grid-cols-4 gap-y-4">
            <Tool icon={<IdCard size={22} />} label={t("Ajans bilgisi")} onClick={() => nav.go("info")} />
            <Tool icon={<Mic size={22} />} label={t("Yayıncı Merkezi")} onClick={() => nav.go("broadcasters")} badge={data.pendingInvites} />
            {owner && <Tool icon={<UserCog size={22} />} label={t("Ajans Asistan Merkezi")} onClick={() => nav.go("assistants")} />}
            <Tool icon={<Wallet size={22} />} label={t("Cüzdanım")} onClick={() => appMessage({ type: "open", screen: "usd_wallet" })} />
            <Tool icon={<ClipboardCheck size={22} />} label={t("Ajans görevi")} onClick={() => nav.go("tasks")} />
            <Tool icon={<ArrowLeftRight size={22} />} label={t("Transfer geçmişi")} onClick={() => nav.go("transfers")} badge={data.pendingTransfers} />
            <Tool icon={<Megaphone size={22} />} label={t("Ajans Duyurusu")} onClick={() => nav.go("announcement")} />
            {owner && <Tool icon={<Gift size={22} />} label={t("Davet Merkezi")} onClick={() => nav.go("invitecenter")} />}
            {owner && <Tool icon={<PackageOpen size={22} />} label={t("Hoş geldin paketi")} onClick={() => nav.go("welcome")} />}
            <Tool icon={<Table2 size={22} />} label={t("Maaş tablosu")} onClick={() => nav.go("paytable")} />
            {owner && <Tool icon={<FileText size={22} />} label={t("Ajans sözleşmesi")} onClick={() => setContract(true)} />}
          </div>
        </Panel>
      </Body>
      <StickyBar>
        <Pill onClick={() => nav.go("invite")} disabled={!active}>{t("Yayıncı davet et")}</Pill>
      </StickyBar>
      {contract && <ContractSheet kind="agency" readOnly onClose={() => setContract(false)} />}
    </>
  );
}

function Gain({ value, label }: { value: string; label: string }) {
  return (
    <div className="min-w-0">
      <p className="flex items-center gap-1.5 text-xl font-extrabold tabular-nums">
        <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-[#1c1405] text-[#ffd75e]"><Coins size={13} /></span>
        <span className="truncate">{value}</span>
      </p>
      <p className="mt-0.5 text-xs text-[#1c1405]/75">{label}</p>
    </div>
  );
}

function Warn({ icon, text, onOpen }: { icon: ReactNode; text: string; onOpen: () => void }) {
  return (
    <div className="flex min-h-14 items-center gap-3 border-b border-[#231d13] py-2 last:border-0 last:pb-0">
      <span className="shrink-0 text-[#f2b92a]">{icon}</span>
      <p className="flex-1 text-sm leading-5 text-gray-200">{text}</p>
      <MiniPill onClick={onOpen}>{t("Görüntüle")}</MiniPill>
    </div>
  );
}

function Tool({ icon, label, onClick, badge = 0 }: { icon: ReactNode; label: string; onClick: () => void; badge?: number }) {
  return (
    <button type="button" onClick={onClick} className="flex flex-col items-center gap-1.5 px-1 text-center">
      <span className="relative grid h-12 w-12 place-items-center rounded-2xl border border-[#3a2f1a] bg-[#211a0e] text-[#f2b92a]">
        {icon}
        {badge > 0 && <span className="absolute -end-1.5 -top-1.5 grid h-5 min-w-5 place-items-center rounded-full bg-red-500 px-1 text-[11px] font-bold text-white">{badge > 99 ? "99+" : badge}</span>}
      </span>
      <span className="text-xs leading-4 text-gray-300">{label}</span>
    </button>
  );
}
