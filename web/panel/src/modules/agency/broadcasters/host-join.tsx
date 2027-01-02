"use client";

import { useState } from "react";
import { FileSignature } from "lucide-react";
import { api, appAtLeast, appMessage } from "@/core/api/api";
import { useApi } from "@/core/api/use-api";
import { Avatar } from "@/modules/admin/users/user-picker";
import { dateText, type Member } from "@/modules/agency/shell/common";
import { ContractSheet } from "@/shared/mobile/contract";
import { Msg, Panel, Pill } from "@/shared/mobile/parts";
import { t } from "@/shared/utils/i18n";

type Invite = {
  id: string; state: string; createdAt: string; expiresAt: string; transfer: boolean;
  inviter: Member | null;
  agency: { id: string; name: string; logoUrl?: string | null; agencyCode?: string | null; hosts: number };
};

/**
 * Bekleyen ajans davetleri. Yeni uygulamada davet, sohbetteki Ajans Mesajı ekranında yanıtlanır (telefon bağlama da oradadır);
 * eski uygulamada burada yanıtlanır. Kabul Et, Yayıncı Kayıt Anlaşması'nın da kabulüdür.
 */
export function HostInvites({ member, onDone }: { member: boolean; onDone: () => void }) {
  const { data, error, loading, reload } = useApi<{ invites: Invite[]; inviteDays: number; phoneRequired: boolean }>("/api/broadcaster/invites");
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [read, setRead] = useState(false);
  const open = (data?.invites ?? []).filter((x) => x.state === "pending");
  const native = appAtLeast("2.199.0");

  async function answer(x: Invite, accept: boolean) {
    setBusy(x.id);
    setMsg(null);
    try {
      const r = await api<{ transfer?: string }>(`/api/agency-requests/${x.id}/respond`, { method: "POST", body: accept ? { accept: true, contract: true } : { accept: false } });
      setMsg({
        tone: "ok",
        text: !accept ? t("Davet reddedildi.") : r.transfer === "pending" ? t("Transfer isteğin gönderildi; mevcut ajansın onaylayınca yeni ajansa geçersin.") : t("Ajansa katıldın, artık yayıncısın! 🎉"),
      });
      onDone();
    } catch (e) {
      setMsg({ tone: "error", text: e instanceof Error ? e.message : t("İşlem başarısız.") });
    } finally {
      setBusy("");
      reload();
    }
  }

  return (
    <>
      <Msg msg={msg ?? (error && !data ? { tone: "error", text: error } : null)} />
      {open.map((x) => (
        <Panel key={x.id}>
          <h2 className="text-base font-bold">{t("Ajansa katılmaya davetlisiniz.")}</h2>
          <div className="mt-3 flex items-center gap-3 rounded-xl border border-[#2a2317] bg-[#0f0c07] p-3">
            <Avatar url={x.agency.logoUrl} name={x.agency.name} size={42} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-[15px] font-semibold">{x.agency.name}</p>
              <p className="mt-0.5 text-xs text-gray-500">
                {x.agency.agencyCode && <><bdi>ID:{x.agency.agencyCode}</bdi> · </>}
                <bdi>{t("{n} yayıncı", { n: x.agency.hosts })}</bdi>
              </p>
            </div>
          </div>
          <p className="mt-2 text-xs leading-5 text-gray-500">
            {x.inviter && `${t("Davet eden")}: ${x.inviter.displayName || x.inviter.username} · `}
            {t("Son gün: {d}", { d: dateText(x.expiresAt) })}
          </p>
          {x.transfer && <p className="mt-2 text-xs leading-5 text-amber-300">{t("Kabul edersen mevcut ajansından bu ajansa geçiş isteği oluşur.")}</p>}
          {native ? (
            <Pill className="mt-3" onClick={() => appMessage({ type: "open", screen: "agency_invites" })}>{t("Daveti aç")}</Pill>
          ) : (
            <>
              {data?.phoneRequired && <p className="mt-2 text-xs leading-5 text-amber-300">{t("Önce telefon numaranı doğrula: Ayarlar > Hesap & Güvenlik > Telefon numarası.")}</p>}
              <div className="mt-3 grid grid-cols-2 gap-2.5">
                <Pill kind="outline" disabled={busy !== ""} onClick={() => void answer(x, false)}>{t("Reddet")}</Pill>
                <Pill busy={busy === x.id} disabled={busy !== "" || data?.phoneRequired} onClick={() => void answer(x, true)}>{t("Kabul Et")}</Pill>
              </div>
              <p className="mt-3 text-center text-xs leading-5 text-gray-500">
                {t("Okuduğumu ve kabul ettiğimi onaylıyorum:")}{" "}
                <button type="button" onClick={() => setRead(true)} className="font-semibold text-[#f2b92a] underline underline-offset-2">{t("Yayıncı Kayıt Anlaşması")}</button>
              </p>
            </>
          )}
        </Panel>
      ))}
      {!member && !loading && open.length === 0 && (
        <Panel>
          <h2 className="text-base font-bold">{t("Yayıncı Merkezi")}</h2>
          <p className="mt-2 text-sm leading-6 text-gray-400">{t("Henüz onaylı bir yayıncı değilsin. Bir ajanstan davet gelince burada görünür; davetler Mesajlar'a da düşer.")}</p>
        </Panel>
      )}
      {read && <ContractSheet kind="broadcaster" readOnly onClose={() => setRead(false)} />}
    </>
  );
}

/** Yayıncılığı sözleşmeden önce başlamış kişi: anlaşma okunup onaylanana kadar maaş cüzdana yatmaz. */
export function HostContract({ onDone }: { onDone: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <section className="rounded-2xl border border-[#7a5a1c] bg-gradient-to-br from-[#3a2a0d] to-[#17120a] p-4">
      <div className="flex gap-3">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[#f2b92a] text-[#1a1204]"><FileSignature size={22} /></span>
        <div>
          <h2 className="text-base font-bold">{t("Yayıncı Kayıt Anlaşması")}</h2>
          <p className="mt-1 text-sm leading-6 text-gray-300">{t("Maaşının cüzdanına yatması için anlaşmayı okuyup onayla. Bekleyen maaşın onaydan sonra kendiliğinden yatar.")}</p>
        </div>
      </div>
      <Pill className="mt-4" onClick={() => setOpen(true)}>{t("Oku ve onayla")}</Pill>
      {open && <ContractSheet kind="broadcaster" onClose={() => setOpen(false)} onAccepted={() => { setOpen(false); onDone(); }} />}
    </section>
  );
}
