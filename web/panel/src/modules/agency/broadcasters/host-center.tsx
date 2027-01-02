"use client";

import { useState } from "react";
import { api, appMessage, fmtMoney, fmtNumber, inApp } from "@/core/api/api";
import { useApi } from "@/core/api/use-api";
import { t } from "@/shared/utils/i18n";
import { Badge, Empty, ErrorBox, Loading, Notice } from "@/shared/components/ui";
import { Section, Tile, btn, btnRed, dateText, durationText, periodText } from "@/modules/agency/shell/common";
import { kindText, transferStatus } from "@/modules/agency/family/agency-team";
import { useConfirm } from "@/shared/components/confirm";
import { DisputeForm, MyDisputes } from "@/modules/agency/family/disputes";
import { HostContract, HostInvites } from "@/modules/agency/broadcasters/host-join";

type Side = { seconds: number; validDays: number; diamonds: string; level: number | null; cents: string; shortfall?: boolean; balanceShort?: boolean };
type Next = { level: number; remaining: string; salaryCents: string } | null;
type Level = { level: number; days: number | null; hours: number | null; gameHours: number | null };
type Progress = {
  periodKey: string; startsAt: string; endsAt: string; daysLeft: number;
  seconds: number; todaySeconds: number; validDays: number; gameSeconds: number; diamonds: string; balance: string;
  method: number | null; salary1Cents: string; salary2Cents: string;
  tier: number | null; estimatedCents: string; atRisk?: boolean; split: boolean;
  audio: Side; video: (Side & { blocked: number | null; blockedBy: string[]; next: Next }) | null;
  next: Next;
  blocked?: { level: number } | null; blockedBy?: string[]; hoursMet: boolean; eventsMet?: boolean; eventCount?: number; requireOfficialEvents?: boolean; minEventCount?: number;
  payPref: number;
  requirements: { validDayMinutes: number; requireGameHours: boolean; methodChoice: boolean };
  currency: string;
};
type Transfer = { id: string; kind: string; status: string; createdAt: string; autoAt?: string | null; note?: string | null; from: { name: string | null } | null; to: { name: string | null } | null; canEscalate?: boolean };
type Me = {
  broadcaster: {
    status: string;
    agency: { id: string; name: string; logoUrl?: string | null } | null;
    announcement: { text: string; at: string } | null;
    joinedAgencyAt?: string | null;
    totalDiamonds: string;
    kycStatus: string;
    payPref: number;
    pendingTransfer: Transfer | null;
    rejectedTransfer: Transfer | null;
    progress?: Progress;
    config?: { payLevels: Level[]; videoPayLevels?: Level[] };
    withdrawEligible: boolean;
    unpaidSalaryCents: string;
    salaryStatus?: { reasons: { code: string; text: string }[] };
  } | null;
};

const kycText: Record<string, [string, "gold" | "green" | "red" | "gray"]> = {
  none: ["Doğrulanmadı", "gray"],
  pending: ["İnceleniyor", "gold"],
  approved: ["Onaylı", "green"],
  rejected: ["Reddedildi", "red"],
};

function useRun(after: () => void) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
      setMsg({ tone: "ok", text: ok });
      after();
    } catch (e) {
      setMsg({ tone: "error", text: e instanceof Error ? e.message : t("İşlem başarısız.") });
    } finally {
      setBusy(false);
    }
  };
  return { busy, msg, run };
}

/**
 * Sıradaki hedef. Sesli ve görüntülü maaş ayrı hesaplanır: yayıncının bu dönem yayın yaptığı taraf(lar) gösterilir.
 * Elması bir seviyeye yetip gün ya da saat şartı eksikse önce o seviyenin kalan şartları yazılır.
 */
function Targets({ p, levels, videoLevels }: { p: Progress; levels: Level[]; videoLevels: Level[] }) {
  const used = (s: Side | null) => Boolean(s && (s.seconds > 0 || Number(s.diamonds) > 0));
  const video = p.split && used(p.video);
  const sides = [
    ...(!video || used(p.audio) ? [{ name: t("Sesli oda"), side: p.audio, table: levels, blocked: p.blocked?.level ?? null, by: p.blockedBy ?? [], next: p.next }] : []),
    ...(video && p.video ? [{ name: t("Görüntülü yayın"), side: p.video, table: videoLevels, blocked: p.video.blocked, by: p.video.blockedBy, next: p.video.next }] : []),
  ];
  return (
    <div className="space-y-4">
      {sides.map((x) => {
        const need = x.table.find((l) => l.level === x.blocked);
        return (
          <div key={x.name}>
            {p.split && <p className="mb-1 text-xs font-semibold text-gray-500">{x.name}</p>}
            {need && (
              <div className="mb-2 rounded-xl border border-[#4b3c22] bg-[#1a150b] p-3">
                <p className="text-sm text-gray-200">{t("Seviye {n} için elmasın tamam. Eksik kalan:", { n: need.level })}</p>
                <p className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm font-semibold text-[#f2b92a]">
                  {x.by.includes("days") && <span>{t("Gün: {a} / {b}", { a: x.side.validDays, b: need.days })}</span>}
                  {x.by.includes("hours") && <span>{t("Saat: {a} / {b}", { a: Math.floor(x.side.seconds / 3600), b: need.hours })}</span>}
                  {x.by.includes("game") && <span>{t("Oyun saati: {a} / {b}", { a: Math.floor(p.gameSeconds / 3600), b: need.gameHours })}</span>}
                </p>
              </div>
            )}
            {x.side?.balanceShort && (
              <p className="mb-2 rounded-xl border border-red-500/30 bg-red-500/5 p-3 text-sm text-red-200">{t("Bozdurduğun elmaslar maaşa sayılmaz. Seviyenin elması kadar elmas bakiyende durmalı.")}</p>
            )}
            {x.next ? (
              <>
                <p className="text-sm text-gray-300">{t("Seviye {l} için {n} elmas daha gerekiyor (maaş {s}).", { l: x.next.level, n: fmtNumber(x.next.remaining), s: fmtMoney(x.next.salaryCents, p.currency) })}</p>
                {/* Günlük tempo: dönem sonuna kadar kalan günlere bölünmüş hedef (Bigo / Yoho günlük görev gibi). */}
                {p.daysLeft > 0 && (
                  <p className="mt-1 text-sm font-semibold text-[#f2b92a]">
                    {t("Günde ortalama {n} elmas ile dönem sonunda bu seviyeye ulaşırsın.", { n: fmtNumber(((BigInt(x.next.remaining) + BigInt(p.daysLeft) - BigInt(1)) / BigInt(p.daysLeft)).toString()) })}
                  </p>
                )}
              </>
            ) : (
              <p className="text-sm text-gray-300">{t("En üst seviyedesin.")}</p>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** Yayıncı Merkezi: bu dönem yayın süresi, elmas, seviye, tahmini maaş; davetler, ödeme yöntemi, kimlik, ajans işlemleri. */
export function HostHome() {
  const me = useApi<Me>("/api/broadcaster/me");
  const reload = me.reload;
  const { busy, msg, run } = useRun(reload);
  if (me.loading && !me.data) return <Loading label={t("Yükleniyor...")} />;
  if (me.error) return <ErrorBox message={me.error} onRetry={me.reload} />;
  const b = me.data?.broadcaster ?? null;
  const p = b?.progress;
  const cur = p?.currency ?? "USD";
  const needsContract = b?.salaryStatus?.reasons.some((x) => x.code === "contract_missing") ?? false;
  return (
    <div className="space-y-4">
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      <HostInvites member={b?.status === "approved"} onDone={reload} />
      {needsContract && <HostContract onDone={reload} />}
      {b && b.status === "approved" && (
        <>
          <div className="rounded-2xl border border-[#4b3c22] bg-gradient-to-br from-[#2a2010] to-[#111] p-4">
            <p className="text-xs text-[#f2b92a]">{t("Ajans")}</p>
            <h2 className="mt-1 text-lg font-black text-white">{b.agency?.name ?? t("Ajansa bağlı değil")}</h2>
            {p && <p className="mt-1 text-xs text-gray-400">{periodText({ key: p.periodKey, startsAt: p.startsAt, endsAt: p.endsAt, daysLeft: p.daysLeft })}</p>}
          </div>
          {b.announcement && (
            <Section title={t("Ajans duyurusu")} sub={dateText(b.announcement.at)}>
              <p dir="auto" className="whitespace-pre-wrap text-sm text-gray-300">{b.announcement.text}</p>
            </Section>
          )}
          {p && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <Tile label={t("Yayın süresi (dönem)")} value={durationText(p.seconds)} note={`${t("Bugün")}: ${durationText(p.todaySeconds)}`} tone="blue" />
                <Tile label={t("Geçerli gün")} value={String(p.validDays)} note={t("Günde en az {m} dk", { m: p.requirements.validDayMinutes })} tone="blue" />
                <Tile label={t("Elmas (dönem)")} value={fmtNumber(p.diamonds)} note={p.tier ? t("Seviye {n}", { n: p.tier }) : t("Seviye yok")} />
                <Tile label={t("Tahmini maaş")} value={fmtMoney(p.estimatedCents, cur)} note={p.atRisk ? t("Şartlar eksik: maaş düşebilir") : t("Dönem sonunda kesinleşir")} tone={p.atRisk ? "red" : "green"} />
              </div>
              {p.split && (
                <Section title={t("Sesli / görüntülü")}>
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    {([[t("Sesli oda"), p.audio], [t("Görüntülü yayın"), p.video]] as const).map(([name, s]) =>
                      s ? (
                        <div key={name} className="rounded-lg bg-[#1a1712] p-2.5">
                          <p className="font-semibold text-white">{name}</p>
                          <p className="mt-1 text-gray-400">{durationText(s.seconds)} · {t("{n} gün", { n: s.validDays })}</p>
                          <p className="text-gray-400">
                            {fmtNumber(s.diamonds)} {t("elmas")} · {s.level ? t("Seviye {n}", { n: s.level }) : "—"}
                          </p>
                          <p className="mt-1 font-semibold text-[#f2b92a]">{fmtMoney(s.cents, cur)}</p>
                          {s.shortfall && <p className="mt-1 text-red-300">{t("Süre şartı eksik: kesinti uygulanır.")}</p>}
                        </div>
                      ) : null
                    )}
                  </div>
                </Section>
              )}
              <Section title={t("Hedef")}>
                <Targets p={p} levels={b.config?.payLevels ?? []} videoLevels={b.config?.videoPayLevels ?? b.config?.payLevels ?? []} />
                {/* Bugünün geçerli gün ilerlemesi: süre çubuğu. */}
                {(() => {
                  const need = p.requirements.validDayMinutes * 60;
                  const pct = need > 0 ? Math.min(100, Math.round((p.todaySeconds / need) * 100)) : 100;
                  const left = Math.max(0, need - p.todaySeconds);
                  return (
                    <div className="mt-3">
                      <div className="flex justify-between text-xs text-gray-400">
                        <span>{t("Bugünkü geçerli gün")}</span>
                        <span className={left === 0 ? "text-emerald-300" : ""}>{left === 0 ? t("Tamamlandı") : t("{d} kaldı", { d: durationText(left) })}</span>
                      </div>
                      <div className="mt-1 h-2 overflow-hidden rounded-full bg-[#2a2418]">
                        <div className={`h-full rounded-full ${left === 0 ? "bg-emerald-400" : "bg-[#f2b92a]"}`} style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  );
                })()}
                {p.requireOfficialEvents && (
                  <p className={`mt-2 text-sm ${p.eventsMet ? "text-emerald-300" : "text-red-300"}`}>
                    {t("Resmi etkinlik: {a} / {b}", { a: p.eventCount ?? 0, b: p.minEventCount ?? 0 })}
                  </p>
                )}
              </Section>
              {p.requirements.methodChoice && (
                <Section title={t("Maaş yöntemi")} sub={t("Yüksek maaşta seviyenin elması bakiyenden düşülür. İstersen elmasların sende kalır, maaşın düşük tablodan ödenir.")}>
                  <div className="grid grid-cols-2 gap-2">
                    {[0, 1].map((v) => (
                      <button
                        key={v}
                        type="button"
                        disabled={busy || b.payPref === v}
                        onClick={() => run(() => api("/api/broadcaster/pay-pref", { method: "POST", body: { pref: v } }), t("Kaydedildi."))}
                        className={`rounded-xl border p-3 text-start text-sm ${b.payPref === v ? "border-[#f2b92a] bg-[#292114] text-white" : "border-[#30291e] text-gray-400"}`}
                      >
                        <p className="font-semibold">{v === 0 ? t("Yüksek maaş") : t("Elmaslarım kalsın")}</p>
                      </button>
                    ))}
                  </div>
                </Section>
              )}
            </>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Tile label={t("Toplam aldığın elmas")} value={fmtNumber(b.totalDiamonds)} />
            <Tile label={t("Ödenmemiş maaş")} value={fmtMoney(b.unpaidSalaryCents, cur)} tone="green" />
          </div>
          <Section title={t("Kimlik doğrulama")} sub={t("Maaşın cüzdanına yatması için gerekmez; kazancını çekerken istenir.")}>
            <div className="flex items-center justify-between gap-3">
              <Badge tone={(kycText[b.kycStatus] ?? kycText.none)[1]}>{t((kycText[b.kycStatus] ?? kycText.none)[0])}</Badge>
              {(b.kycStatus === "none" || b.kycStatus === "rejected") && (
                <button type="button" className={btn} disabled={busy} onClick={() => run(() => api("/api/me/kyc/request", { method: "POST" }), t("Başvurun alındı."))}>
                  {t("Doğrulama iste")}
                </button>
              )}
            </div>
          </Section>
          {inApp() && (
            <button type="button" className="gold-button w-full" onClick={() => appMessage({ type: "open", screen: "usd_wallet" })}>
              {t("Fasulye cüzdanını aç")}
            </button>
          )}
          <AgencyActions b={b} busy={busy} run={run} />
        </>
      )}
    </div>
  );
}

function AgencyActions({ b, busy, run }: { b: NonNullable<Me["broadcaster"]>; busy: boolean; run: (fn: () => Promise<unknown>, ok: string) => void }) {
  // Tarayıcının kendi onay kutusu DEĞİL: bu sayfa uygulama içinde WebView'de açılıyor ve
  // window.confirm kutunun başlığında sunucu adresini gösteriyordu.
  const { ask, confirmNode } = useConfirm();
  const tr = b.pendingTransfer;
  const rej = b.rejectedTransfer;
  return (
    <Section title={t("Ajans işlemleri")}>
      {tr && (
        <div className="mb-3 rounded-xl border border-[#30291e] p-3 text-sm">
          <p className="text-white">
            {t(kindText[tr.kind] ?? tr.kind)}: {tr.from?.name ?? "—"} → {tr.to?.name ?? "—"}
          </p>
          <p className="mt-1 text-xs text-gray-500">
            {t((transferStatus[tr.status] ?? [tr.status])[0])}
            {tr.autoAt ? ` · ${t("Otomatik onay: {d}", { d: dateText(tr.autoAt) })}` : ""}
          </p>
          <button type="button" className={`${btnRed} mt-2`} disabled={busy} onClick={() => run(() => api(`/api/agency-transfers/${tr.id}/cancel`, { method: "POST" }), t("İstek geri alındı."))}>
            {t("İsteği geri al")}
          </button>
        </div>
      )}
      {rej && rej.canEscalate && (
        <div className="mb-3 rounded-xl border border-red-500/30 p-3 text-sm">
          <p className="text-red-300">{t("Ajansın isteğini reddetti.")}{rej.note ? ` ${rej.note}` : ""}</p>
          <button type="button" className={`${btn} mt-2`} disabled={busy} onClick={() => run(() => api(`/api/agency-transfers/${rej.id}/escalate`, { method: "POST" }), t("İstek platforma iletildi."))}>
            {t("Platforma ilet")}
          </button>
        </div>
      )}
      {b.agency && !tr && (
        <button
          type="button"
          className={btnRed}
          disabled={busy}
          onClick={async () => {
            // Doğrudan ayrılma YOK: sunucu bir TALEP oluşturuyor, ajans onaylıyor (ya da
            // bekleme süresi dolunca otomatik onaylanıyor). Etiket de bunu söylüyor.
            const ok = await ask({
              title: t("Ajanstan ayrılma talebi oluşturulsun mu?"),
              body: t("Talebin ajansına iletilir. Ajans onaylayana kadar ajansta kalmaya devam edersin."),
              okLabel: t("Talep oluştur"),
              danger: true,
            });
            if (!ok) return;
            run(() => api("/api/broadcaster/leave-agency", { method: "POST" }), t("Ayrılma talebin oluşturuldu."));
          }}
        >
          {t("Ajanstan ayrılma talebi oluştur")}
        </button>
      )}
      <HostTransfers />
      {b.agency && <HostDispute agencyId={b.agency.id} />}
      {confirmNode}
    </Section>
  );
}

/** Ajansla anlaşmazlığı platforma bildirme (form kapalı başlar; tasarım değişmez, yalnız bir düğme eklenir). */
function HostDispute({ agencyId }: { agencyId: string }) {
  const [open, setOpen] = useState(false);
  const [k, setK] = useState(0);
  return (
    <div className="mt-3">
      {!open && (
        <button type="button" className={btn} onClick={() => setOpen(true)}>
          {t("Ajansımla ilgili sorun bildir")}
        </button>
      )}
      {open && <DisputeForm agencyId={agencyId} onDone={() => { setOpen(false); setK((x) => x + 1); }} onCancel={() => setOpen(false)} />}
      <MyDisputes reloadKey={k} />
    </div>
  );
}

function HostTransfers() {
  const { data } = useApi<{ transfers: Transfer[] }>("/api/broadcaster/transfers");
  if (!data?.transfers.length) return null;
  return (
    <div className="mt-4 space-y-1.5">
      <p className="text-xs font-semibold text-gray-400">{t("Geçmiş")}</p>
      {data.transfers.map((x) => (
        <div key={x.id} className="flex justify-between gap-2 text-xs text-gray-400">
          <span>
            {t(kindText[x.kind] ?? x.kind)}: {x.from?.name ?? "—"} → {x.to?.name ?? "—"}
          </span>
          <span>{t((transferStatus[x.status] ?? [x.status])[0])}</span>
        </div>
      ))}
    </div>
  );
}

// ---------------- Geçmiş dönemler ----------------
type WeightPart = {
  key: string; label: string; weightBps: number; earnedBps: number; met: boolean;
  // Gün/saat koşulunda hangisinin eksik olduğu (yalnızca attendance parçasında).
  daysOk?: boolean; hoursOk?: boolean;
  completedDays?: number; requiredDays?: number; completedSeconds?: number; requiredSeconds?: number;
};
type Weighted = {
  contractTier: number | null; baseCents: string; earnedBps: number; earnedCents: string;
  required: { days: number; seconds: number; diamonds: string };
  diamondTargetOk: boolean | null; parts: WeightPart[];
  daysOk?: boolean; hoursOk?: boolean; attendanceOk?: boolean;
};
type St = { id: string; periodKey: string; startsAt: string; endsAt: string; agencyName?: string; seconds: number; validDays: number; diamonds: string; tier: number | null; salaryCents: string; penaltyApplied?: boolean; status: string; paidAt?: string | null;
  weighted?: Weighted | null; salaryBasis?: string; video?: { level: number | null; diamonds?: string; cents?: string } | null; convertedDiamonds?: string; convertedCoins?: string };

/**
 * Hak ediş kırılımı: hangi koşul ne kadarını kattı.
 *
 * Yayıncının "maaşım neden bu kadar" sorusunun yanıtı. Toplamı tek sayı olarak göstermek
 * yetmiyordu: hangi koşulun ne kaybettirdiği görünmezse yayıncı neyi düzelteceğini bilmiyor.
 */
function EarnedBreakdown({ w, basis }: { w: Weighted; basis?: string }) {
  const pct = (bps: number) => `${(bps / 100).toFixed(bps % 100 === 0 ? 0 : 1)}%`;
  return (
    <div className="mt-2 rounded-xl border border-[#30291e] bg-[#0f0f0f] p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-gray-400">
          {t("Hak ediş")}
          {w.contractTier != null && <> · {t("Kademe {n}", { n: w.contractTier })}</>}
        </span>
        <span className="text-sm font-bold text-[#f2b92a]">{pct(w.earnedBps)}</span>
      </div>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-[#2a2317]">
        <div className="h-full rounded-full bg-[#f2b92a]" style={{ width: `${Math.min(100, w.earnedBps / 100)}%` }} />
      </div>
      <div className="mt-2 space-y-1">
        {w.parts.map((p) => (
          <div key={p.key}>
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className={p.met ? "text-gray-300" : "text-[#d7b56d]"}>
                {p.met ? "✓" : "✗"} {t(p.label)}
              </span>
              <span className={p.met ? "text-gray-400" : "text-[#d7b56d]"}>
                {p.met ? pct(p.weightBps) : t("eksik — {n} kayıp", { n: pct(p.weightBps) })}
              </span>
            </div>
            {/* Gün/saat koşulu tutmadıysa HANGİSİ eksik: yayıncı neyi düzelteceğini bilsin. */}
            {!p.met && p.key === "attendance" && p.requiredDays !== undefined && (
              <div className="ml-4 text-[11px] text-gray-500">
                {p.daysOk === false && (
                  <div>{t("Gün: {a} / {b}", { a: p.completedDays ?? 0, b: p.requiredDays })}</div>
                )}
                {p.hoursOk === false && p.requiredSeconds !== undefined && (
                  <div>{t("Saat: {a} / {b}", { a: durationText(p.completedSeconds ?? 0), b: durationText(p.requiredSeconds) })}</div>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
      <p className="mt-2 text-[11px] text-gray-500">
        {t("Koşul ya tutar ya tutmaz; eksik kalan koşul hiç puan katmaz.")}
      </p>
      {/* Bayrak kapalıyken bu hesap ödemeye esas DEĞİL: yayıncıyı yanıltmamak için yazıyoruz. */}
      {basis !== "weighted" && (
        <p className="mt-2 text-[11px] text-gray-500">{t("Bu hesap bilgi amaçlıdır; bu dönemin maaşı kademe tablosundan ödendi.")}</p>
      )}
    </div>
  );
}
/** Dönemin seviyesi: sesli ve görüntülü ayrı hesaplanır, ulaşılan hangisiyse o yazılır. */
const levelText = (s: St) =>
  [s.tier != null ? `${s.tier}` : "", s.video?.level != null ? t("{n} (görüntülü)", { n: s.video.level }) : ""].filter(Boolean).join(" · ") || "—";
const stText: Record<string, [string, "green" | "gold" | "gray"]> = { paid: ["Ödendi", "green"], pending: ["Bekliyor", "gold"], void: ["İptal", "gray"] };

export function HostStatements() {
  const { data, error, loading, reload } = useApi<{ statements: St[] }>("/api/broadcaster/statements");
  if (loading && !data) return <Loading label={t("Yükleniyor...")} />;
  if (error) return <ErrorBox message={error} onRetry={reload} />;
  if (!data) return null;
  if (!data.statements.length) return <Empty title={t("Henüz kapanmış dönem yok.")} />;
  return (
    <div className="space-y-2">
      {data.statements.map((s) => {
        const st = stText[s.status] ?? [s.status, "gray"];
        return (
          <div key={s.id} className="rounded-2xl border border-[#30291e] bg-[#111111] p-3.5">
            <div className="flex items-center justify-between gap-2">
              <p className="font-semibold text-white">{periodText({ key: s.periodKey, startsAt: s.startsAt, endsAt: s.endsAt })}</p>
              <Badge tone={st[1]}>{t(st[0])}</Badge>
            </div>
            {s.agencyName && <p className="text-xs text-gray-500">{s.agencyName}</p>}
            <div className="mt-2 grid grid-cols-2 gap-2 text-xs text-gray-400">
              <span>{t("Yayın süresi")}: {durationText(s.seconds)}</span>
              <span>{t("Geçerli gün")}: {s.validDays}</span>
              <span>{t("Elmas")}: {fmtNumber(s.diamonds)}</span>
              <span>{t("Seviye")}: {levelText(s)}</span>
            </div>
            <p className="mt-2 text-lg font-bold text-[#f2b92a]">{fmtMoney(s.salaryCents)}</p>
            {s.weighted && <EarnedBreakdown w={s.weighted} basis={s.salaryBasis} />}
            {s.penaltyApplied && <p className="text-xs text-red-300">{t("Şart eksikliği kesintisi uygulandı.")}</p>}
            {Number(s.convertedCoins ?? 0) > 0 && (
              <p className="text-xs text-gray-400">{t("Kalan {d} elmas {c} Coin'e çevrildi.", { d: fmtNumber(s.convertedDiamonds), c: fmtNumber(s.convertedCoins) })}</p>
            )}
            {s.paidAt && <p className="text-xs text-gray-500">{t("Ödeme: {d}", { d: dateText(s.paidAt, false) })}</p>}
          </div>
        );
      })}
    </div>
  );
}

// ---------------- Maaş tablosu ----------------
type Lvl = { level: number; days: number | null; hours: number | null; gameHours: number | null; diamonds: string; salary1Cents: string; salary2Cents: string; agencyCents: string; vipLevel: number | null; vipDays: number | null; badge: string | null };
type PT = {
  currency: string; levels: Lvl[]; videoLevels: Lvl[]; split: boolean; badges: Record<string, string>;
  paid: { audio: 1 | 2; video: 1 | 2 }; methodChoice: boolean;
  settings: { validDayMinutes: number; requireGameHours: boolean; keepDiamonds: boolean; unmetBps: { audio: number; video: number } };
};

/** Maaş tablosu: sağda şartlar tamken ödenen maaş. agency: ajans sayfasında seviye başına ajans primi de yazılır. */
export function PayTable({ agency = false }: { agency?: boolean }) {
  const { data, error, loading, reload } = useApi<PT>("/api/agency-center/pay-table");
  const [kind, setKind] = useState<"audio" | "video">("audio");
  if (loading && !data) return <Loading label={t("Yükleniyor...")} />;
  if (error) return <ErrorBox message={error} onRetry={reload} />;
  if (!data) return null;
  const side = kind === "video" && data.split ? "video" : "audio";
  const levels = side === "video" ? data.videoLevels : data.levels;
  const full = data.paid[side] === 2;
  const unmet = data.settings.unmetBps[side];
  const rules = [
    t("Elmas, gün ve saat şartlarının hepsi tamamsa maaşın tamamı ödenir."),
    unmet > 0 ? t("Elması tamam ama gün ya da saati eksikse maaşın %{n} kadarı ödenir.", { n: unmet / 100 }) : t("Gün ya da saat eksikse o seviye ödenmez."),
    ...(data.settings.keepDiamonds ? [t("Seviyenin elması kadar elmas yayıncının bakiyesinde durmalı; bozdurulan elmas maaşa sayılmaz.")] : []),
    t("Geçerli gün: günde en az {m} dakika yayın.", { m: data.settings.validDayMinutes }),
  ];
  return (
    <div className="space-y-3">
      {data.split && (
        <div className="flex gap-2">
          {(["audio", "video"] as const).map((k) => (
            <button key={k} type="button" onClick={() => setKind(k)} className={`rounded-full px-4 py-1.5 text-sm ${kind === k ? "bg-[#292114] text-[#f2b92a] ring-1 ring-[#8c713d]" : "border border-[#30291e] text-gray-400"}`}>
              {k === "audio" ? t("Sesli oda") : t("Görüntülü yayın")}
            </button>
          ))}
        </div>
      )}
      <ul className="list-disc space-y-1 rounded-xl border border-[#30291e] bg-[#15120c] py-3 pe-3 ps-7 text-xs leading-5 text-gray-400 marker:text-[#f2b92a]">
        {rules.map((x) => <li key={x}>{x}</li>)}
      </ul>
      <div className="space-y-2">
        {levels.map((l) => (
          <div key={l.level} className="rounded-xl border border-[#30291e] bg-[#15120c] p-3 text-sm">
            <div className="flex items-center justify-between">
              <p className="font-bold text-white">{t("Seviye {n}", { n: l.level })}</p>
              <p className="font-bold text-[#f2b92a]">{fmtMoney(full ? l.salary2Cents : l.salary1Cents, data.currency)}</p>
            </div>
            <p className="mt-1 text-xs text-gray-400">
              {fmtNumber(l.diamonds)} {t("elmas")} · {[l.days ? t("{n} gün", { n: l.days }) : "", l.hours ? t("{n} saat", { n: l.hours }) : ""].filter(Boolean).join(" · ") || t("gün ve saat şartı yok")}
              {data.settings.requireGameHours && l.gameHours ? ` · ${t("oyun {h} sa", { h: l.gameHours })}` : ""}
            </p>
            {data.methodChoice && side === "audio" && (
              <p className="text-xs text-gray-500">{full ? t("Elmaslar yayıncıda kalırsa: {s}", { s: fmtMoney(Math.floor((Number(l.salary2Cents) * unmet) / 1e6) * 100, data.currency) }) : t("Elmas bakiyeden düşülürse: {s}", { s: fmtMoney(l.salary2Cents, data.currency) })}</p>
            )}
            {agency && <p className="text-xs text-gray-400">{t("Ajans primi")}: <span className="text-emerald-300">{fmtMoney(l.agencyCents, data.currency)}</span></p>}
            {(l.vipLevel || l.badge) && (
              <p className="text-xs text-sky-300">
                {[l.vipLevel ? `WIP ${l.vipLevel} · ${t("{n} gün", { n: l.vipDays ?? 0 })}` : "", l.badge ? t(data.badges[l.badge] ?? l.badge) : ""].filter(Boolean).join(" · ")}
              </p>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
