"use client";

import { useState, type ReactNode } from "react";
import { ChevronsRight, CircleHelp, Gem, MessageCircleHeart, PackageOpen, UserRoundPlus } from "lucide-react";
import { api, appMessage, fmtMoney, fmtNumber } from "@/core/api/api";
import { useConfirm } from "@/shared/components/confirm";
import { Avatar } from "@/modules/admin/users/user-picker";
import { ContractSheet, asset } from "@/shared/mobile/contract";
import { Body, CopyPill, EmptyBox, LinkRow, MiniPill, Msg, Panel, Pill, Sheet, StatRow, StickyBar, Tag, Wait, shareText, short, type TagTone } from "@/shared/mobile/parts";
import { useNav } from "@/shared/mobile/center";
import { useData } from "@/shared/mobile/use-data";
import { center, isOwner, monthLabel, pct } from "@/modules/agency/center/types";
import { dateText, type Member } from "@/modules/agency/shell/common";
import { t } from "@/shared/utils/i18n";

type Data = {
  inviteCode: string | null; referralBps: number; currency: string;
  rewards: { todayCents: string; yesterdayCents: string; monthCents: string; lastMonthCents: string; paidCents: string; pendingCents: string };
  monthDiamonds: string;
  topAgencies: { id: string; name: string; logoUrl?: string | null; monthDiamonds: string }[];
  invited: { id: string; name: string; logoUrl?: string | null; status: string; createdAt: string; hosts: number; owner: Member; monthDiamonds: string; myRewardCents: string }[];
  applications: { id: string; name: string; status: string; createdAt: string; user: Member }[];
  statements: { id: string; periodKey: string; agencyName?: string; invitedAgencyName?: string; amountCents: string; status: string }[];
  ranking: { id: string; name: string; invited: number; isMe: boolean }[];
};
const SITE = "https://trlive.github.io/";

/** Bir sonraki durak: 30K, 100K, 300K, 1M, 3M, 10M… */
function milestone(n: bigint): bigint {
  for (let base = BigInt(10000); ; base *= BigInt(10)) {
    for (const k of [BigInt(3), BigInt(10)]) if (n < base * k) return base * k;
  }
}

/** Fark: "+$1.20" · "−$0.40" · "0". */
function diff(now: string, before: string, cur: string) {
  const d = BigInt(now || "0") - BigInt(before || "0");
  if (d === BigInt(0)) return "0";
  return `${d > BigInt(0) ? "+" : "−"}${fmtMoney((d < BigInt(0) ? -d : d).toString(), cur)}`;
}

/** Kart ve içindeki kutu (siyah-altın). */
const card = "rounded-2xl border border-[#4d3c1c] bg-gradient-to-b from-[#2a2011] to-[#17130c] p-4 text-[#f6efdf]";
const box = "rounded-xl border border-[#4d3c1c]/50 bg-[#0f0c07]";

/**
 * Davet Merkezi: davet kodu, ödüller, bu ayın elmasları, en çok kazanan ajanslar; altta sabit davet düğmesi.
 * İlk girişte Davet Merkezi Kullanıcı Sözleşmesi açılır; kabul edilmeden sayfa kullanılmaz.
 * standalone: profildeki simgeden ayrı pencere olarak açıldı (sözleşme kapatılırsa pencere de kapanır).
 */
export default function InviteCenter({ standalone = false }: { standalone?: boolean }) {
  const nav = useNav();
  const owner = isOwner();
  const contracts = useData<{ contracts: { kind: string; published: boolean; accepted: unknown }[] }>(owner ? "/api/contracts" : null);
  const { data, error, reload } = useData<Data>(owner ? center("/invite-center") : null);
  const [read, setRead] = useState(false);
  const [help, setHelp] = useState(false);
  const [copied, setCopied] = useState(false);
  if (!owner) return <Body><EmptyBox text={t("Davet Merkezi ajans sahipleri içindir.")} /></Body>;
  if (!contracts.data) return <Wait error={contracts.error} onRetry={contracts.reload} />;
  const c = contracts.data.contracts.find((x) => x.kind === "invite");
  if (c?.published && !c.accepted) {
    return <ContractSheet kind="invite" onAccepted={contracts.reload} onClose={() => (standalone ? appMessage({ type: "close" }) : nav.back())} />;
  }
  if (!data) return <Wait error={error} onRetry={reload} />;

  const { rewards, currency: cur } = data;
  const month = BigInt(data.monthDiamonds || "0");
  const goal = milestone(month);
  const part = Number((month * BigInt(1000)) / goal) / 10;
  async function invite() {
    const text = t("TR Live'da kendi ajansını kur! Uygulamayı indir: {u} — Profil > Ajans Kur bölümünde davet kodumu yaz: {c}", { u: SITE, c: data?.inviteCode ?? "" });
    setCopied(await shareText(text));
  }

  return (
    <div className="min-h-screen bg-[#0b0906] pb-28">
      <div className="relative">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={asset("agency_hero.webp")} alt="" className="mx-auto h-[38vh] max-h-80 w-full max-w-xl object-cover" />
        <div className="absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-[#0b0906] to-transparent" />
        <h1
          className="absolute inset-x-4 bottom-3 -skew-x-6 bg-gradient-to-b from-[#fff3cf] via-[#ffd75e] to-[#d9971a] bg-clip-text text-center text-[23px] font-black leading-7 text-transparent"
          style={{ filter: "drop-shadow(0 2px 2px rgba(0,0,0,.9)) drop-shadow(0 0 10px rgba(11,9,6,.9))" }}
        >
          {t("TR Live'da ajans oluşturmaları için arkadaşlarını davet et")}
        </h1>
      </div>
      <main className="mx-auto max-w-xl space-y-3 px-4 pt-2">
        <section className={card}>
          <h2 className="text-center text-[15px] font-bold">{t("Ödüller kazanmaya devam edin!")}</h2>
          <div className="mt-4 grid grid-cols-[1.25fr_auto_1fr_auto_1fr] items-start text-center text-[13px] leading-4 text-[#cfc3a6]">
            <Step icon={<MessageCircleHeart size={28} className="text-[#f2b92a]" />} text={`1. ${t("Arkadaşlarını davet et")}`} />
            <Arrow />
            <Step icon={<UserRoundPlus size={28} className="text-[#ff9f1c]" />} text={`2. ${t("Ajans oluştur")}`} />
            <Arrow />
            <Step icon={<Gem size={28} className="text-[#ffe08a]" />} text={`3. ${t("Ödül kazan")}`} />
          </div>
          <p className="mt-4 flex flex-wrap items-center justify-center gap-2 text-sm">
            {t("Davet kodum")}: <b className="text-base tracking-wider" dir="ltr">{data.inviteCode ?? "—"}</b>
            {data.inviteCode && <CopyPill text={data.inviteCode} className="bg-[#f2b92a] text-[#1a1204]" />}
          </p>
        </section>

        <section className={card}>
          <h2 className="flex items-center justify-center gap-0.5 text-[15px] font-bold">
            {t("Davet Etme Ödülleri")}
            <button type="button" aria-label={t("{x} nedir?", { x: t("Davet Etme Ödülleri") })} onClick={() => setHelp(true)} className="-my-2 grid h-10 w-10 place-items-center text-[#b3a584]"><CircleHelp size={19} /></button>
          </h2>
          <div className="mt-3 grid grid-cols-2 gap-2.5">
            <Reward title={t("Bugün")} value={fmtMoney(rewards.todayCents, cur)} note={t("Düne kıyasla")} diff={diff(rewards.todayCents, rewards.yesterdayCents, cur)} />
            <Reward title={t("Bu ay")} value={fmtMoney(rewards.monthCents, cur)} note={t("Geçen aya kıyasla")} diff={diff(rewards.monthCents, rewards.lastMonthCents, cur)} />
          </div>
          <div className={`mt-2.5 ${box} p-3.5`}>
            <p className="text-sm font-semibold">{t("Bu ayın elmasları")}</p>
            <p className="mt-2 text-[13px] tabular-nums text-[#b3a584]" style={{ paddingInlineStart: `calc(16px + ${part * 0.72}%)` }}>{short(data.monthDiamonds)}</p>
            <div className="flex items-center gap-2 text-[13px] text-[#b3a584]">
              0
              <div className="h-2 flex-1 overflow-hidden rounded-full bg-[#2c2415]" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(part)}>
                <div className="h-2 rounded-full bg-gradient-to-r from-[#ffe08a] to-[#f2a01c]" style={{ width: `${part}%` }} />
              </div>
              {short(goal)}
            </div>
          </div>
        </section>

        <section className={card}>
          <h2 className="text-center text-[15px] font-bold">{t("Bu ay en çok kazanan ajanslar")}</h2>
          {data.topAgencies.length === 0 ? (
            <div className="flex justify-center py-6 text-[#857a62]"><PackageOpen size={40} strokeWidth={1.3} aria-label={t("Kayıt yok.")} /></div>
          ) : (
            <ol className="mt-3 space-y-2">
              {data.topAgencies.map((x, i) => (
                <li key={x.id} className={`flex items-center gap-3 ${box} px-3 py-2.5 text-sm`}>
                  <b className="w-5 text-center text-[#f2b92a]">{i + 1}</b>
                  <Avatar url={x.logoUrl} name={x.name} size={36} />
                  <span className="min-w-0 flex-1 truncate font-semibold">{x.name}</span>
                  <span className="tabular-nums">{short(x.monthDiamonds)} 💎</span>
                </li>
              ))}
            </ol>
          )}
        </section>

        <button type="button" onClick={() => nav.go("invited")} className="flex min-h-12 w-full items-center justify-between rounded-2xl border border-[#4d3c1c] bg-[#17130c] px-4 text-start text-[15px] font-semibold text-[#f6efdf]">
          {t("Davet ettiğim ajanslar")} <span className="tabular-nums">{data.invited.length} ›</span>
        </button>
        {c?.published && (
          <button type="button" onClick={() => setRead(true)} className="mx-auto block min-h-11 px-3 text-[13px] text-[#f2b92a] underline underline-offset-2">{t("Davet Merkezi Kullanıcı Sözleşmesi")}</button>
        )}
      </main>
      <StickyBar>
        {copied && <p role="status" className="mb-2 text-center text-sm font-semibold text-white">{t("Davet metni kopyalandı. Arkadaşına gönderebilirsin.")}</p>}
        <Pill disabled={!data.inviteCode} onClick={() => void invite()}>{t("Şimdi arkadaşlarını davet et")}</Pill>
      </StickyBar>
      {read && <ContractSheet kind="invite" readOnly onClose={() => setRead(false)} />}
      <Sheet open={help} title={t("Davet Etme Ödülleri")} onClose={() => setHelp(false)}>
        <div className="space-y-2 pb-2 text-sm leading-6 text-gray-300">
          <p>{t("Davet kodunuzla kurulan ajansın her ay kazandığı primin {p} kadarı size ödül olarak yazılır. Ödül, davet ettiğiniz ajansın priminden kesilmez.", { p: pct(data.referralBps) })}</p>
          <p>{t("Tutarlar ay kapanana kadar tahminidir. Ay kapanıp hesap özeti onaylanınca Fasulye cüzdanınıza geçer.")}</p>
        </div>
      </Sheet>
    </div>
  );
}

function Step({ icon, text }: { icon: ReactNode; text: string }) {
  return (
    <div className="flex flex-col items-center gap-2">
      <span className="grid h-16 w-16 place-items-center rounded-full border border-[#4d3c1c] bg-[#0f0c07] shadow-[0_0_14px_rgba(242,185,42,0.14)]">{icon}</span>
      {text}
    </div>
  );
}
const Arrow = () => <ChevronsRight size={22} className="mt-5 text-[#f2b92a] rtl:rotate-180" />;

function Reward({ title, value, note, diff }: { title: string; value: string; note: string; diff: string }) {
  return (
    <div className={`${box} p-3.5`}>
      <p className="text-sm font-semibold">{title}</p>
      <p className="mt-1 text-2xl font-extrabold tabular-nums text-[#f2b92a]">{value}</p>
      <p className="mt-1 text-xs text-[#b3a584]">{note} <span dir="ltr" className="inline-block whitespace-nowrap">{diff}</span></p>
    </div>
  );
}

// ---------------- Davet ettiğim ajanslar ----------------

const APP: Record<string, [string, TagTone]> = { pending: ["İnceleniyor", "yellow"], approved: ["Onaylandı", "green"], rejected: ["Reddedildi", "red"], cancelled: ["İptal", "gray"] };
const AGENCY: Record<string, [string, TagTone]> = { active: ["Aktif", "green"], pending: ["İnceleniyor", "yellow"], suspended: ["Askıda", "red"] };
const PAID: Record<string, [string, TagTone]> = { paid: ["Ödendi", "green"], pending: ["Bekliyor", "yellow"], void: ["İptal", "gray"] };

export function InvitedAgencies() {
  const { ask, confirmNode } = useConfirm();
  const { data, error, reload } = useData<Data>(isOwner() ? center("/invite-center") : null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [all, setAll] = useState(false);
  if (!data) return <Wait error={error} onRetry={reload} />;
  const cur = data.currency;
  const me = data.ranking.findIndex((x) => x.isMe);

  async function cancel(id: string, name: string) {
    if (!(await ask({ title: t("{n} için gönderilen öneri geri alınsın mı?", { n: name }), okLabel: t("Geri al"), cancelLabel: t("Vazgeç"), danger: true }))) return;
    setBusy(true);
    setMsg(null);
    try {
      await api(center(`/referrals/${id}/cancel`), { method: "POST" });
      setMsg({ tone: "ok", text: t("Öneri geri alındı.") });
      reload();
    } catch (e) {
      setMsg({ tone: "error", text: e instanceof Error ? e.message : t("İşlem başarısız.") });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Body>
      <Panel>
        <StatRow label={t("Ödenen")} value={fmtMoney(data.rewards.paidCents, cur)} />
        <StatRow label={t("Bekleyen")} value={fmtMoney(data.rewards.pendingCents, cur)} />
        <StatRow label={t("Ödül oranı")} value={pct(data.referralBps)} />
      </Panel>
      <Msg msg={msg} />
      {data.invited.length === 0 && data.applications.length === 0 && <EmptyBox text={t("Henüz davet ettiğiniz ajans yok.")} />}
      {data.invited.map((x) => {
        const [label, tone] = AGENCY[x.status] ?? [x.status, "gray" as TagTone];
        return (
          <Panel key={x.id} className="!p-3.5">
            <div className="flex items-center gap-3">
              <Avatar url={x.logoUrl ?? x.owner.avatarUrl} name={x.name} size={44} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[15px] font-semibold">{x.name}</p>
                <p className="text-xs text-gray-500">{t("{n} yayıncı", { n: x.hosts })} · {dateText(x.createdAt, false)}</p>
              </div>
              <Tag tone={tone}>{t(label)}</Tag>
            </div>
            <div className="mt-2 flex justify-between border-t border-[#231d13] pt-2 text-sm">
              <span className="text-gray-400">{t("{n} elmas", { n: fmtNumber(x.monthDiamonds) })}</span>
              <span className="font-semibold tabular-nums text-emerald-400">{fmtMoney(x.myRewardCents, cur)}</span>
            </div>
          </Panel>
        );
      })}
      {data.applications.filter((x) => x.status !== "approved").map((x) => {
        const [label, tone] = APP[x.status] ?? [x.status, "gray" as TagTone];
        return (
          <Panel key={x.id} className="!p-3.5">
            <div className="flex items-center gap-3">
              <Avatar url={x.user.avatarUrl} name={x.name} size={44} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[15px] font-semibold">{x.name}</p>
                <p className="text-xs text-gray-500">{t("Başvuru")} · {dateText(x.createdAt, false)}</p>
              </div>
              <Tag tone={tone}>{t(label)}</Tag>
            </div>
            {x.status === "pending" && <div className="mt-2 text-end"><MiniPill tone="red" disabled={busy} onClick={() => void cancel(x.id, x.name)}>{t("Geri al")}</MiniPill></div>}
          </Panel>
        );
      })}
      {data.statements.length > 0 && (
        <Panel>
          <p className="mb-1 text-sm font-semibold">{t("Ödeme geçmişi")}</p>
          {data.statements.map((s) => {
            const [label, tone] = PAID[s.status] ?? [s.status, "gray" as TagTone];
            return (
              <div key={s.id} className="flex items-center justify-between gap-3 border-b border-[#1e1910] py-2.5 text-sm last:border-0">
                <span className="min-w-0"><span dir="ltr">{monthLabel(s.periodKey)}</span><span className="block truncate text-[11px] text-gray-500">{s.invitedAgencyName ?? s.agencyName ?? "—"}</span></span>
                <span className="flex items-center gap-2 font-semibold tabular-nums">{fmtMoney(s.amountCents, cur)} <Tag tone={tone}>{t(label)}</Tag></span>
              </div>
            );
          })}
        </Panel>
      )}
      {data.ranking.length > 0 && (
        <Panel className="!p-0">
          <LinkRow label={t("Davet sıralaması")} value={me >= 0 ? t("{n}. sıradasınız", { n: me + 1 }) : undefined} onClick={() => setAll(true)} />
        </Panel>
      )}
      <Sheet open={all} title={t("Davet sıralaması")} onClose={() => setAll(false)}>
        {data.ranking.map((r, i) => (
          <div key={r.id} className={`flex justify-between border-b border-[#231d13] py-3 text-sm last:border-0 ${r.isMe ? "font-semibold text-[#f2b92a]" : "text-gray-200"}`}>
            <span>{i + 1}. {r.name}</span>
            <span>{t("{n} ajans", { n: r.invited })}</span>
          </div>
        ))}
      </Sheet>
      {confirmNode}
    </Body>
  );
}
