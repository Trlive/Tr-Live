"use client";

import { useState } from "react";
import { fmtMoney, fmtNumber } from "@/core/api/api";
import { Body, EmptyBox, Help, Msg, Panel, PickPill, StatRow, Tag, Wait } from "@/shared/mobile/parts";
import { useData } from "@/shared/mobile/use-data";
import { center, monthLabel, pct } from "@/modules/agency/center/types";
import { dateText, periodText, type Period } from "@/modules/agency/shell/common";
import { t } from "@/shared/utils/i18n";

type Earnings = {
  role: string;
  period: Period;
  currency: string;
  closed: boolean;
  paidCents: string;
  paidAt: string | null;
  periods: Period[];
  days: { day: string; diamonds: string; primCents: string }[];
  hosts: { id: string; displayName?: string; username?: string; publicId?: string | null; agencyDiamonds: string; level: number | null; agencyCents: string }[];
  totals: { commissionCents?: string; assistantCents?: string; ownerCents?: string; teamDiamonds?: string; baseCents?: string; myCents?: string; shareBps?: number };
  statements: { id: string; periodKey: string; status: string; commissionCents?: string; ownerCents?: string; amountCents?: string; paidAt?: string | null }[];
};

const STATUS = { paid: ["Ödendi", "green"], pending: ["Bekliyor", "yellow"], void: ["İptal", "gray"] } as const;

/** Kazanç Dökümü: ay seçilir; toplam, temel komisyon, asistan payı, ödenen tutar ve gün gün dağılım. */
export default function AgencyEarningsPage() {
  const [key, setKey] = useState("");
  const { data, error, reload } = useData<Earnings>(center(`/earnings${key ? `?period=${encodeURIComponent(key)}` : ""}`));
  // Başka aya geçilirken ay düğmesi yerinde kalsın: dönem listesi son yanıttan okunur.
  const [periods, setPeriods] = useState<Period[]>([]);
  if (data && data.periods.length && data.periods !== periods) setPeriods(data.periods);
  const list = data?.periods ?? periods;
  const shown = data?.period.key ?? key;
  return (
    <Body>
      {list.length > 0 && (
        <PickPill title={t("Dönem")} value={shown} options={list.map((p) => ({ key: p.key, label: monthLabel(p.key) }))} onChange={(k) => setKey(k === list[0].key ? "" : k)} />
      )}
      {data ? <Report data={data} /> : <Wait error={error} onRetry={reload} />}
      {data && error && <Msg msg={{ tone: "error", text: error }} />}
    </Body>
  );
}

function Report({ data }: { data: Earnings }) {
  const { totals, currency: cur } = data;
  const owner = data.role !== "assistant";
  const money = (v?: string) => fmtMoney(v ?? "0", cur);
  const net = owner ? totals.ownerCents : totals.myCents;
  const days = data.days.filter((d) => d.primCents !== "0" || d.diamonds !== "0").reverse();
  const st = data.statements.length ? data.statements : [];
  return (
    <>
      <p className="px-1 text-xs text-gray-500">{periodText(data.period)}{!data.closed && ` · ${t("kesinleşmedi")}`}</p>
      <Panel>
        <p className="text-sm text-gray-300">{t("Toplam Kazanç")}:</p>
        <p className="mt-1 text-3xl font-extrabold tabular-nums text-emerald-400">{money(net)}</p>
        <p className="mt-2 text-xs text-gray-500">{owner ? t("Toplam Kazanç = Temel komisyon − Asistan payları") : t("Toplam Kazanç = Yayıncılarımın komisyonu × Gelir paylaşımım")}</p>
      </Panel>
      <Panel>
        <p className="text-sm text-gray-300">
          {t("Temel komisyon")}:{" "}
          <Help title={t("Temel komisyon")}>
            <p>{t("Yayıncılarınızın ajansınızdayken topladığı elmasa göre, ulaştıkları seviye için ajansa yazılan prim. Yayıncının maaşından kesilmez.")}</p>
            {!data.closed && <p>{t("Dönem kapanana kadar tutar değişebilir.")}</p>}
          </Help>
        </p>
        <p className="mt-1 text-2xl font-bold tabular-nums text-[#f2b92a]">{money(owner ? totals.commissionCents : totals.baseCents)}</p>
        <div className="mt-2 border-t border-[#231d13] pt-1">
          {owner ? (
            <>
              <StatRow label={t("Ajans tarafından alınan toplam elmas sayısı")} value={fmtNumber(totals.teamDiamonds)} />
              <StatRow label={t("Prim getiren yayıncı")} value={data.hosts.filter((h) => h.agencyCents !== "0").length} />
            </>
          ) : (
            <StatRow label={t("Gelir paylaşımım")} value={pct(totals.shareBps ?? 0)} />
          )}
        </div>
      </Panel>
      {owner && (
        <Panel>
          <p className="text-sm text-gray-300">{t("Ajans asistanlarının payı")}:</p>
          <p className="mt-1 text-2xl font-bold tabular-nums">{money(totals.assistantCents)}</p>
        </Panel>
      )}
      <Panel>
        <p className="text-sm text-gray-300">
          {t("Ödenen Kazanç")}:{" "}
          <Help title={t("Ödenen Kazanç")}>
            <p>{t("Dönem kapanıp hesap özeti onaylandığında Fasulye cüzdanınıza geçen tutar.")}</p>
          </Help>
        </p>
        <p className="mt-1 text-2xl font-bold tabular-nums">{money(data.paidCents)}</p>
        {data.paidAt && <p className="mt-1 text-xs text-gray-500">{dateText(data.paidAt)}</p>}
        <p className="mb-1 mt-4 border-t border-[#231d13] pt-3 text-sm font-semibold">{t("Günlük komisyon")}</p>
        {days.length === 0 ? (
          <EmptyBox text={t("Bu dönemde henüz veri yok.")} />
        ) : (
          days.map((d) => (
            <div key={d.day} className="flex items-center justify-between border-b border-[#1e1910] py-2.5 text-sm last:border-0">
              <span className="text-gray-400" dir="ltr">{d.day}</span>
              <span className="text-end">
                <span className="block font-semibold tabular-nums">{money(d.primCents)}</span>
                <span className="block text-[11px] tabular-nums text-gray-500">{t("{n} elmas", { n: fmtNumber(d.diamonds) })}</span>
              </span>
            </div>
          ))
        )}
      </Panel>
      {data.hosts.length > 0 && (
        <Panel>
          <p className="mb-1 text-sm font-semibold">{t("Yayıncı bazında prim")}</p>
          {data.hosts.map((h) => (
            <div key={h.id} className="flex items-center justify-between gap-3 border-b border-[#1e1910] py-2.5 text-sm last:border-0">
              <span className="min-w-0">
                <span className="block truncate">{h.displayName || h.username || "—"}</span>
                <span className="block text-[11px] text-gray-500">
                  {t("{n} elmas", { n: fmtNumber(h.agencyDiamonds) })}{h.level ? ` · ${t("Seviye {n}", { n: h.level })}` : ""}
                </span>
              </span>
              <span className="shrink-0 font-semibold tabular-nums text-[#f2b92a]">{money(h.agencyCents)}</span>
            </div>
          ))}
        </Panel>
      )}
      {st.length > 0 && (
        <Panel>
          <p className="mb-1 text-sm font-semibold">{t("Ödeme geçmişi")}</p>
          {st.map((s) => {
            const [text, tone] = STATUS[s.status as keyof typeof STATUS] ?? [s.status, "gray"];
            return (
              <div key={s.id} className="flex items-center justify-between border-b border-[#1e1910] py-2.5 text-sm last:border-0">
                <span>
                  <span className="block" dir="ltr">{monthLabel(s.periodKey)}</span>
                  <span className="block text-[11px] text-gray-500">{s.paidAt ? dateText(s.paidAt, false) : "—"}</span>
                </span>
                <span className="flex items-center gap-2 font-semibold tabular-nums">
                  {money(owner ? s.ownerCents ?? s.commissionCents : s.amountCents)} <Tag tone={tone}>{t(text)}</Tag>
                </span>
              </div>
            );
          })}
        </Panel>
      )}
    </>
  );
}
