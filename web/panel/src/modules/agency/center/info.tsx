"use client";

import { fmtNumber } from "@/core/api/api";
import { Body, InfoRow, Panel, Wait } from "@/shared/mobile/parts";
import { useData } from "@/shared/mobile/use-data";
import { center, utc, type Home } from "@/modules/agency/center/types";
import { t } from "@/shared/utils/i18n";

/** Ajans bilgisi: numara, ad, seviye, aylık sıra, yayıncı sayısı, katılma zamanı. */
export default function AgencyInfo() {
  const { data, error, reload } = useData<Home>(center("/home"));
  if (!data) return <Wait error={error} onRetry={reload} />;
  const { agency, grade, rank } = data;
  const gap = rank.gapToPrev ?? rank.gapNeeded;
  return (
    <Body>
      <Panel className="!p-0">
        <InfoRow label={`${t("Ajans ID'si")}:`} value={<span dir="ltr">{agency.agencyCode ?? "—"}</span>} />
        <InfoRow label={`${t("Ajans adı")}:`} value={agency.name} />
        {grade.enabled && <InfoRow label={`${t("Ajans leveli")}:`} value={grade.name ?? "—"} />}
        <InfoRow
          label={`${t("Aylık sıralama")}:`}
          value={rank.rank ? `${rank.rank} / ${rank.total}` : "—"}
          sub={gap && gap !== "0" ? (rank.rank ? t("En yakın rakibini yakalaman için {n} elmas", { n: fmtNumber(gap) }) : t("Sıralamaya girmek için {n} elmas", { n: fmtNumber(gap) })) : undefined}
        />
        <InfoRow label={`${t("Yayıncı sayısı")}:`} value={fmtNumber(agency.broadcasterCount ?? data.stats.broadcasters)} />
        <InfoRow label={`${t("Katılma zamanı")}:`} value={<span dir="ltr">{utc(agency.createdAt)}</span>} />
        {agency.owner && <InfoRow label={`${t("Ajans sahibi")}:`} value={agency.owner.displayName || agency.owner.username} />}
      </Panel>
    </Body>
  );
}
