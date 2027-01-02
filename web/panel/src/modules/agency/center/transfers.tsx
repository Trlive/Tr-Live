"use client";

import { useState } from "react";
import { api } from "@/core/api/api";
import { useConfirm } from "@/shared/components/confirm";
import { Body, EmptyBox, MiniPill, Msg, Panel, PickPill, Tag, Wait, type TagTone } from "@/shared/mobile/parts";
import { useData } from "@/shared/mobile/use-data";
import { Person } from "@/modules/agency/center/person";
import { center, utc } from "@/modules/agency/center/types";
import { currentAgency, dateText, type Member } from "@/modules/agency/shell/common";
import { DisputeForm, MyDisputes } from "@/modules/agency/family/disputes";
import { t } from "@/shared/utils/i18n";

type Side = { id: string; name: string | null; agencyCode?: string | null } | null;
type Transfer = {
  id: string; kind: string; status: string; createdAt: string; autoAt?: string | null; note?: string | null;
  direction: "in" | "out"; canDecide: boolean; from: Side; to: Side; user?: Member;
};
type Transfers = { role: string; counts: { joined: number; left: number; pending: number }; transfers: Transfer[] };

const KIND: Record<string, string> = { join: "Ajansa katılma", transfer: "Ajans değiştirme", leave: "Ajanstan ayrılma", removed: "Ajanstan çıkarılma" };
const STATUS: Record<string, [string, TagTone]> = {
  pending_source: ["Ajans onayı bekliyor", "yellow"],
  pending_platform: ["TR Live inceliyor", "yellow"],
  approved: ["Onaylandı", "green"],
  rejected: ["Reddedildi", "red"],
  cancelled: ["İptal", "gray"],
};
const side = (x: Side) => (x ? <bdi dir="ltr">{x.agencyCode ?? "—"}({x.name ?? "—"})</bdi> : "—");

/** Transfer geçmişi: tür ve durum süzgeci; ajansın onayını bekleyen istekler buradan yanıtlanır. */
export default function TransferHistory() {
  const { ask, askText, confirmNode } = useConfirm();
  const { data, error, reload } = useData<Transfers>(center("/transfers"));
  const [kind, setKind] = useState("all");
  const [status, setStatus] = useState("all");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [disputeFor, setDisputeFor] = useState("");
  const [sent, setSent] = useState(0);
  if (!data) return <Wait error={error} onRetry={reload} />;
  const rows = data.transfers.filter((x) => (kind === "all" || x.kind === kind) && (status === "all" || (status === "pending" ? x.status.startsWith("pending") : x.status === status)));

  async function decide(x: Transfer, approve: boolean) {
    let note = "";
    if (approve) {
      if (!(await ask({ title: t("İstek onaylansın mı?"), okLabel: t("Onayla"), cancelLabel: t("Vazgeç") }))) return;
    } else {
      // Vazgeçilirse null döner; neden yazmak zorunlu değil.
      const typed = await askText({ title: t("İstek reddedilsin mi?"), input: { label: t("Reddetme nedeni (isteğe bağlı)"), optional: true, maxLength: 200 }, okLabel: t("Reddet"), cancelLabel: t("Vazgeç"), danger: true });
      if (typed === null) return;
      note = typed.trim().slice(0, 200);
    }
    setBusy(true);
    setMsg(null);
    try {
      await api(`/api/agency-transfers/${x.id}/respond`, { method: "POST", body: { approve, ...(note ? { note } : {}) } });
      setMsg({ tone: "ok", text: approve ? t("Onaylandı.") : t("Reddedildi.") });
      reload();
    } catch (e) {
      setMsg({ tone: "error", text: e instanceof Error ? e.message : t("İşlem başarısız.") });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Body>
      <div className="flex flex-wrap gap-2">
        <PickPill title={t("Tüm türler")} value={kind} onChange={setKind} options={[{ key: "all", label: t("Tüm türler") }, ...Object.entries(KIND).map(([key, label]) => ({ key, label: t(label) }))]} />
        <PickPill
          title={t("Tüm durumlar")}
          value={status}
          onChange={setStatus}
          options={[
            { key: "all", label: t("Tüm durumlar") },
            { key: "pending", label: t("Onay bekleyen") },
            { key: "approved", label: t("Onaylandı") },
            { key: "rejected", label: t("Reddedildi") },
            { key: "cancelled", label: t("İptal") },
          ]}
        />
      </div>
      <p className="px-1 text-xs text-gray-500">{t("Katılan {a} · Ayrılan {b} · Onay bekleyen {c}", { a: data.counts.joined, b: data.counts.left, c: data.counts.pending })}</p>
      <Msg msg={msg} />
      {rows.length === 0 && <EmptyBox text={t("Kayıt yok.")} />}
      {rows.map((x) => {
        const [label, tone] = STATUS[x.status] ?? [x.status, "gray" as TagTone];
        const owner = data.role === "owner";
        return (
          <Panel key={x.id}>
            <div className="mb-3 flex items-start justify-between gap-3">
              <p className="text-[15px] font-bold">{t(KIND[x.kind] ?? x.kind)}</p>
              <Tag tone={tone}>{t(label)}</Tag>
            </div>
            <p className="mb-2 text-sm text-gray-400">{t("Yayıncı")}:</p>
            {x.user ? <Person m={x.user} /> : "—"}
            <dl className="mt-3 space-y-1.5 border-t border-[#231d13] pt-3 text-sm">
              {x.from && <Row k={t("Ajanstan ayrıl")} v={side(x.from)} />}
              {x.to && <Row k={t("Ajansa katıl")} v={side(x.to)} />}
              <Row k={t("İstek zamanı")} v={<span dir="ltr">{utc(x.createdAt)}</span>} />
              {x.note && <Row k={t("Not")} v={x.note} />}
            </dl>
            {x.status === "pending_source" && x.autoAt && (
              <p className="mt-2 text-xs leading-5 text-amber-200">{t("{d} tarihine kadar yanıt verilmezse istek kendiliğinden onaylanır.", { d: dateText(x.autoAt) })}</p>
            )}
            {(x.canDecide || owner) && (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                {x.canDecide && <MiniPill disabled={busy} onClick={() => void decide(x, true)}>{t("Onayla")}</MiniPill>}
                {x.canDecide && <MiniPill tone="red" disabled={busy} onClick={() => void decide(x, false)}>{t("Reddet")}</MiniPill>}
                {owner && x.user && disputeFor !== x.id && (
                  <button type="button" onClick={() => setDisputeFor(x.id)} className="ms-auto py-1 text-xs text-gray-500 underline underline-offset-2">{t("Uyuşmazlık bildir")}</button>
                )}
              </div>
            )}
            {disputeFor === x.id && x.user && (
              <DisputeForm agencyId={currentAgency().id} userId={x.user.id} transferId={x.id} onDone={() => setSent((n) => n + 1)} onCancel={() => setDisputeFor("")} />
            )}
          </Panel>
        );
      })}
      <MyDisputes agencyId={currentAgency().id} reloadKey={sent} />
      {confirmNode}
    </Body>
  );
}

const Row = ({ k, v }: { k: string; v: React.ReactNode }) => (
  <div className="flex gap-2"><dt className="shrink-0 text-gray-400">{k}:</dt><dd className="min-w-0 break-words text-gray-100">{v}</dd></div>
);
