"use client";

// Ajans ↔ yayıncı uyuşmazlığını platforma bildirme ve kendi kayıtlarını izleme (yayıncı merkezi ve ajans merkezi).
// Yetki ve ilişki kontrolü sunucudadır; bu bileşen yalnız formu ve listeyi gösterir. Karar yalnız yazılı sonuçtur.
import { useState } from "react";
import { api } from "@/core/api/api";
import { useApi } from "@/core/api/use-api";
import { t } from "@/shared/utils/i18n";
import { Badge, Notice, inputCls } from "@/shared/components/ui";
import { btn, dateText } from "@/modules/agency/shell/common";

export const disputeTopics: [string, string][] = [
  ["earnings", "Kazanç / maaş"],
  ["transfer", "Transfer"],
  ["contract", "Sözleşme"],
  ["conduct", "Davranış"],
  ["other", "Diğer"],
];
const statusText: Record<string, [string, "gold" | "blue" | "green" | "gray"]> = {
  open: ["Platforma iletildi", "gold"],
  in_review: ["İnceleniyor", "blue"],
  resolved: ["Sonuçlandı", "green"],
  rejected: ["Kapatıldı", "gray"],
};

type Dispute = {
  id: string; topic: string; status: string; body: string; resolution: string | null; createdAt: string;
  openerSide: "broadcaster" | "agency"; agency: { id: string; name: string }; user: { id: string; displayName: string; username: string };
};

/** Bildirim formu. userId verilirse ajans sahibi o yayıncı hakkında bildirir; verilmezse oturumdaki yayıncı ajansı hakkında. */
export function DisputeForm({ agencyId, userId, transferId, onDone, onCancel }: {
  agencyId: string; userId?: string; transferId?: string; onDone?: () => void; onCancel?: () => void;
}) {
  const [topic, setTopic] = useState(transferId ? "transfer" : "earnings");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  async function send() {
    setBusy(true);
    setMsg(null);
    try {
      await api("/api/agency-disputes", { method: "POST", body: { agencyId, topic, body: body.trim(), ...(userId ? { userId } : {}), ...(transferId ? { transferId } : {}) } });
      setBody("");
      setMsg({ tone: "ok", text: t("Bildiriminiz platforma iletildi.") });
      onDone?.();
    } catch (e) {
      setMsg({ tone: "error", text: e instanceof Error ? e.message : t("İşlem başarısız.") });
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="mt-2 space-y-2 rounded-xl border border-[#30291e] p-3">
      <select className={inputCls} value={topic} onChange={(e) => setTopic(e.target.value)} aria-label={t("Konu")}>
        {disputeTopics.map(([k, v]) => (
          <option key={k} value={k}>
            {t(v)}
          </option>
        ))}
      </select>
      <textarea
        className={inputCls}
        rows={3}
        maxLength={1000}
        value={body}
        onChange={(e) => setBody(e.target.value)}
        placeholder={t("Ne oldu? (en az 10 karakter)")}
        aria-label={t("Açıklama")}
      />
      <p className="text-[11px] text-gray-500">{t("Platform inceler ve sonucu yazılı bildirir. Bu bildirim tek başına Coin, maaş ya da ajans üyeliğini değiştirmez.")}</p>
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      <div className="flex gap-2">
        <button type="button" className={btn} disabled={busy || body.trim().length < 10} onClick={() => void send()}>
          {t("Platforma bildir")}
        </button>
        {onCancel && (
          <button type="button" className={btn} disabled={busy} onClick={onCancel}>
            {t("Vazgeç")}
          </button>
        )}
      </div>
    </div>
  );
}

/** Kullanıcının taraf olduğu kayıtlar (yayıncı olarak ya da sahibi olduğu ajans adına). agencyId verilirse o ajansla sınırlı. */
export function MyDisputes({ agencyId, reloadKey = 0 }: { agencyId?: string; reloadKey?: number }) {
  const { data } = useApi<{ disputes: Dispute[] }>(`/api/agency-disputes/mine?k=${reloadKey}`);
  const list = (data?.disputes ?? []).filter((d) => !agencyId || d.agency.id === agencyId);
  if (!list.length) return null;
  return (
    <div className="mt-4 space-y-2">
      <p className="text-xs font-semibold text-gray-400">{t("Uyuşmazlık bildirimleri")}</p>
      {list.map((d) => {
        const st = statusText[d.status] ?? [d.status, "gray"];
        const topic = disputeTopics.find(([k]) => k === d.topic)?.[1] ?? d.topic;
        return (
          <div key={d.id} className="rounded-xl border border-[#262117] bg-[#141210] p-3 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-gray-300">
                {t(topic)} · {d.agency.name} · {d.user.displayName || d.user.username}
              </span>
              <Badge tone={st[1]}>{t(st[0])}</Badge>
            </div>
            <p className="mt-1 text-gray-500">{dateText(d.createdAt)}</p>
            {d.resolution && <p className="mt-1 text-gray-300">{t("Sonuç")}: {d.resolution}</p>}
          </div>
        );
      })}
    </div>
  );
}
