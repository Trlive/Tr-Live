"use client";

import { useState, type ReactNode } from "react";
import { ShieldCheck, Smartphone } from "lucide-react";
import { api, fmtDate } from "@/core/api/api";
import { useApi } from "@/core/api/use-api";
import { useIsOwner } from "@/core/api/use-owner";
import { UserPicker } from "@/modules/admin/users/user-picker";
import { Badge, Card, Empty, ErrorBox, Loading, Notice, PageHeader, StatCard, inputCls } from "@/shared/components/ui";
import { ActionMsg, Field, KV, Tabs, UserLink, btnDangerOutline, btnGhost, btnOk, btnSmall, hostStatusText, selectCls, useAction, type Brief } from "@/shared/components/kit";

type Tone = "gold" | "green" | "red" | "gray" | "blue";
type Settings = { mode: "off" | "observe" | "enforce"; attestation: "off" | "review" | "required"; personEnabled: boolean; personRequired: boolean; updatedAt: string };
type Ready = { key: string; ok: boolean };
type Overview = { settings: Settings; readiness: Ready[]; pilots: Brief[]; ready: { google: boolean; hashKey: boolean }; counts: { pending: number; accounts: number; restricted: number; refused30: number } };
type Req = {
  id: string; kind: string; status: string; risk: string; reasons: string[]; user: Brief; device: { platform?: string; label?: string; method?: string; attestation?: string; google?: unknown };
  message: string | null; newDevices: string[]; oldDevices: string[]; linked: Brief[]; createdAt: string; decidedAt: string | null; decidedBy: string | null; note: string | null;
};
type Account = { user: Brief; status: string; host: string | null; agency: string | null; personVerified: boolean; devices: number; conflicts: number; restrictedUntil: string | null; claimedAt: string };
type Ev = { id: string; type: string; risk: string; device: string | null; details: Record<string, unknown>; by: string | null; at: string; user?: Brief };
type Device = {
  id: string; device: string; kind: string; label: string | null; platform: string | null; status: string; attestation: string; source: string; claimedAt: string; lastAt: string;
  releasedAt: string | null; releasedBy: string | null; releaseReason: string | null;
};
type Detail = {
  user: Brief; host: string | null; restrictedUntil: string | null; account: { status: string; source: string; claimedAt: string; closedAt: string | null; reverify: string | null } | null;
  identity: { provider: string; reference: string | null; status: string; at: string } | null; devices: Device[]; linked: (Brief & { publisher: boolean })[]; events: Ev[];
};
type Existing = {
  total: number; registered: number; approved: number; unregisteredApproved: number; withoutDevice: number; inactiveApproved: Brief[];
  sharedDevices: { device: string; label: string | null; users: Brief[] }[]; sameLegalName: Brief[][];
};

const kindText: Record<string, string> = { application: "Yayıncı başvurusu", device_transfer: "Yeni telefon", appeal: "İtiraz", conflict: "Çakışma" };
const riskText: Record<string, [string, Tone]> = { low: ["Düşük", "green"], medium: ["Orta", "gold"], high: ["Yüksek", "red"], confirmed: ["Kanıtlı ihlal", "red"] };
const reasonText: Record<string, string> = {
  device_taken: "telefon başka yayıncıya bağlı", device_taken_race: "telefon aynı anda başka hesaba bağlandı", person_taken: "aynı doğrulanmış kişinin başka yayıncı hesabı var",
  person_taken_race: "aynı kişi aynı anda iki hesapla başvurdu", no_device: "telefon bilgisi yok", person_unverified: "kimlik doğrulanmamış", account_closed: "kapatılmış yayıncı hesabı",
  contact_of_other_publisher: "numara ya da e-posta başka (belki silinmiş) bir yayıncıya aitti", legal_name_of_other_publisher: "kimlik onayındaki ad başka yayıncıyla aynı",
  used_other_publishers_device: "geçmişte başka yayıncının telefonunu kullanmış", emulator: "emülatör", platform_unverified: "iPhone doğrulaması yok", repeated_applications: "tekrarlanan reddedilmiş başvuru",
  attestation_failed: "Google telefonu ya da uygulamayı doğrulamadı", attestation_missing: "Google belgesi yok", new_account: "yeni hesap", many_accounts_on_device: "telefonda çok hesap",
  possible_reset: "kaybolan bir yayıncı telefonuna çok benziyor (sıfırlanmış olabilir, kesin değil)", unknown_device: "bağlı olmayan telefon", too_many_transfers: "ayda çok sık telefon değişikliği", no_strong_verification: "güçlü doğrulama yapılamadı", shared_device: "aynı telefonda birden çok yayıncı",
  restricted: "kısıtlı hesap", reverify_phone: "telefon numarası değişti",
};
const eventText: Record<string, string> = {
  application_rejected: "Başvuru reddedildi", application_held: "Başvuru incelemeye alındı", publisher_claimed: "Yayıncı oldu", publisher_claimed_observed: "Yayıncı oldu (izleme: engellenmedi)",
  broadcast_rejected: "Yayın engellendi", device_first_use: "İlk telefon bağlandı", device_transfer_held: "Yeni telefon incelemede", device_transfer_approved: "Yeni telefon bağlandı",
  device_transfer_rejected: "Yeni telefon reddedildi", device_released: "Telefon bağı kaldırıldı", phone_changed: "Telefon numarası değişti", publisher_closed: "Hesap silindi",
  publisher_restricted: "Kısıtlandı", publisher_restriction_lifted: "Kısıtlama kalktı", identity_verified: "Kişi doğrulandı", identity_revoked: "Kişi doğrulaması kaldırıldı", appeal_opened: "İtiraz etti",
  settings_changed: "Ayar değişti", existing_registered: "Mevcut yayıncılar kaydedildi", application_approved_by_admin: "Başvuru onaylandı", application_rejected_by_admin: "Başvuru yönetimce reddedildi",
  device_transfer_approved_by_admin: "Yeni telefon yönetimce onaylandı", device_transfer_rejected_by_admin: "Yeni telefon yönetimce reddedildi", appeal_approved_by_admin: "İtiraz kabul edildi",
  appeal_rejected_by_admin: "İtiraz reddedildi", conflict_approved_by_admin: "Çakışma uygun görüldü", conflict_rejected_by_admin: "Çakışma ihlal sayıldı",
};
const deviceStatus: Record<string, [string, Tone]> = { bound: ["Bağlı", "green"], conflict: ["Çakışma", "gold"], released: ["Bağ kaldırıldı", "gray"] };
const attText: Record<string, string> = { ok: "Google doğruladı", bad: "Google doğrulamadı", unknown: "Google cevap vermedi", none: "belge yok" };
/** Google'ın uygulama ve telefon sonucu ayrı ayrı gösterilir. */
const googleText = (g: unknown) => {
  if (!g || typeof g !== "object") return "";
  const { app, device } = g as { app?: string; device?: string[] };
  const good = ["MEETS_DEVICE_INTEGRITY", "MEETS_STRONG_INTEGRITY"].some((x) => device?.includes(x));
  return `Google: uygulama ${app === "PLAY_RECOGNIZED" ? "özgün" : "doğrulanmadı"}, telefon ${good ? "sağlam" : "doğrulanmadı"}`;
};
const readyText: Record<string, [string, string]> = {
  existing: ["Bütün mevcut yayıncılar kayıtlı", "Aşağıdaki 1. adımdaki düğmeye basın."],
  google: ["Gerçek Google doğrulaması", "Play Store'dan inen uygulamayla bir deneme hesabını yayıncı yapın."],
  second_account: ["İkinci hesap iki ayrı telefonda reddedildi", "Yayıncı deneme hesabının telefonunda öbür deneme hesabıyla davet kabul edin; ikinci telefonda tekrarlayın."],
  transfer: ["Yayıncı yeni telefona geçti", "Yayıncı deneme hesabıyla ikinci telefonda girin, yayın açın, gelen kodla doğrulayın."],
  appeal: ["İtiraz gönderildi ve sonuçlandı", "Reddedilen deneme hesabından itiraz edin, İnceleme sekmesinden karara bağlayın."],
};
const reasons = (r: unknown) => (Array.isArray(r) ? r.map((x) => reasonText[String(x)] ?? String(x)).join(", ") : "");
const forever = (d: string) => new Date(d).getFullYear() > 9000;

function Risk({ level }: { level: string }) {
  const [text, tone] = riskText[level] ?? [level, "gray"];
  return <Badge tone={tone}>{text}</Badge>;
}

export default function AdminPublisherSecurity() {
  const ov = useApi<Overview>("/api/admin/publisher");
  const [tab, setTab] = useState<"requests" | "accounts" | "events" | "settings">("requests");
  const [open, setOpen] = useState<string | null>(null);
  const c = ov.data?.counts;
  return (
    <div>
      <PageHeader icon={<ShieldCheck size={18} />} kicker="Destek ve Güvenlik" title="Yayıncı Güvenliği" description="Bir telefonda ve bir kişide tek yayıncı hesabı. Normal kullanıcı hesapları bu kuralın dışındadır." />
      {ov.error && <ErrorBox message={ov.error} onRetry={ov.reload} />}
      {ov.data && ov.data.settings.mode !== "enforce" && (
        <div className="mb-4">
          <Notice tone="error">{ov.data.settings.mode === "observe" ? "Şu an yalnız izleniyor: kurala uymayan başvurular kaydedilir ama engellenmez." : "Denetim kapalı."} Ayarlar sekmesinden işletme sahibi açar.</Notice>
        </div>
      )}
      {c && (
        <div className="mb-6 grid grid-cols-2 gap-3 xl:grid-cols-4">
          <StatCard label="Bekleyen inceleme" value={c.pending} tone={c.pending ? "red" : "green"} />
          <StatCard label="Kayıtlı yayıncı" value={c.accounts} tone="blue" />
          <StatCard label="Kısıtlı" value={c.restricted} tone="red" />
          <StatCard label="Son 30 gün ret / inceleme" value={c.refused30} />
        </div>
      )}
      {open ? (
        <AccountDetail id={open} onBack={() => setOpen(null)} />
      ) : (
        <>
          <Tabs
            tabs={[
              { key: "requests", label: "İnceleme", count: c?.pending },
              { key: "accounts", label: "Yayıncılar" },
              { key: "events", label: "Olaylar" },
              { key: "settings", label: "Ayarlar" },
            ]}
            value={tab}
            onChange={setTab}
          />
          {tab === "requests" && <Requests onOpen={setOpen} onChanged={ov.reload} />}
          {tab === "accounts" && <Accounts onOpen={setOpen} />}
          {tab === "events" && <EventsTab />}
          {tab === "settings" && ov.data && <SettingsTab ov={ov.data} onChanged={ov.reload} />}
        </>
      )}
    </div>
  );
}

function Requests({ onOpen, onChanged }: { onOpen: (id: string) => void; onChanged: () => void }) {
  const [status, setStatus] = useState<"pending" | "decided">("pending");
  const { data, error, loading, reload } = useApi<{ requests: Req[] }>(`/api/admin/publisher/requests?status=${status}`);
  const { busy, msg, run } = useAction();
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [release, setRelease] = useState<Record<string, boolean>>({});
  const owner = useIsOwner();
  const decide = (r: Req, approve: boolean) =>
    run(approve ? "Onaylandı." : "Reddedildi.", async () => {
      await api(`/api/admin/publisher/requests/${r.id}/decide`, { method: "POST", body: { approve, note: notes[r.id] ?? "", releaseDevices: approve && release[r.id] === true } });
      reload();
      onChanged();
    });
  return (
    <Card
      title="İnceleme kuyruğu"
      subtitle="Yeni telefon ve çakışma kararları işletme sahibinindir."
      action={
        <select value={status} onChange={(e) => setStatus(e.target.value === "decided" ? "decided" : "pending")} className={selectCls} aria-label="Durum">
          <option value="pending">Bekleyen</option>
          <option value="decided">Karara bağlanan</option>
        </select>
      }
    >
      <ActionMsg msg={msg} />
      {loading && !data && <Loading />}
      {error && <ErrorBox message={error} onRetry={reload} />}
      {data?.requests.length === 0 && <Empty title={status === "pending" ? "Bekleyen istek yok" : "Kayıt yok"} />}
      <div className="space-y-3">
        {data?.requests.map((r) => {
          const mayDecide = owner || r.kind === "application" || r.kind === "appeal";
          return (
            <div key={r.id} className="space-y-3 rounded-2xl border border-[#262117] bg-[#141210] p-4">
              <div className="flex flex-wrap items-center gap-3">
                <UserLink user={r.user} />
                <Badge tone="blue">{kindText[r.kind] ?? r.kind}</Badge>
                <Risk level={r.risk} />
                <span className="ml-auto text-xs text-gray-500">{fmtDate(r.createdAt)}</span>
              </div>
              {r.reasons.length > 0 && <p className="text-sm text-gray-300">Neden: {reasons(r.reasons)}.</p>}
              {r.message && <p className="whitespace-pre-wrap rounded-xl bg-[#1b1812] px-3 py-2 text-sm text-gray-200">{r.message}</p>}
              <p className="text-xs text-gray-500">
                Telefon: {r.device.label ?? "bilinmiyor"}
                {r.newDevices.length > 0 && ` (${r.newDevices.join(", ")})`}
                {r.oldDevices.length > 0 && ` · Önceki: ${r.oldDevices.join(", ")}`}
                {r.device.attestation && ` · ${googleText(r.device.google) || (attText[r.device.attestation] ?? r.device.attestation)}`}
              </p>
              {r.linked.length > 0 && (
                <div className="flex flex-wrap items-center gap-3 text-xs text-gray-400">
                  Bu telefonun bağlı olduğu yayıncı:
                  {r.linked.map((u) => (
                    <UserLink key={u.id} user={u} size={24} />
                  ))}
                </div>
              )}
              {r.status === "pending" && mayDecide && (
                <div className="space-y-3">
                  {r.kind === "appeal" && owner && r.linked.length > 0 && (
                    <label className="flex items-start gap-2 text-sm text-gray-300">
                      <input type="checkbox" className="mt-1" checked={release[r.id] === true} onChange={(e) => setRelease({ ...release, [r.id]: e.target.checked })} />
                      Onaylarsam telefonun eski yayıncıyla bağı kaldırılsın (yanlış eşleşme ya da el değiştirmiş telefon). Geçmiş kaydı durur.
                    </label>
                  )}
                  <input value={notes[r.id] ?? ""} onChange={(e) => setNotes({ ...notes, [r.id]: e.target.value })} placeholder="Gerekçe (en az 5 karakter)" className={inputCls} aria-label="Gerekçe" maxLength={500} />
                  <div className="flex flex-wrap gap-2">
                    <button type="button" className={btnOk} disabled={busy || (notes[r.id] ?? "").trim().length < 5} onClick={() => decide(r, true)}>
                      {r.kind === "conflict" ? "Sorun yok, kapat" : "Onayla"}
                    </button>
                    <button type="button" className={btnDangerOutline} disabled={busy || (notes[r.id] ?? "").trim().length < 5} onClick={() => decide(r, false)}>
                      {r.kind === "conflict" ? "İhlal" : "Reddet"}
                    </button>
                    <button type="button" className={btnGhost} onClick={() => onOpen(r.user.id)}>
                      Dosyayı aç
                    </button>
                  </div>
                </div>
              )}
              {r.status !== "pending" && (
                <p className="text-xs text-gray-400">
                  {r.status === "approved" ? "Onaylandı" : "Reddedildi"} · {r.decidedBy ?? "kendiliğinden"} · {fmtDate(r.decidedAt)} · {r.note}
                </p>
              )}
            </div>
          );
        })}
      </div>
    </Card>
  );
}

function Accounts({ onOpen }: { onOpen: (id: string) => void }) {
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  const { data, error, loading, reload } = useApi<{ accounts: Account[] }>(`/api/admin/publisher/accounts?q=${encodeURIComponent(q)}`);
  return (
    <Card title="Yayıncı hesapları" subtitle="En yeni 100 kayıt; ad ya da ID ile arayın.">
      <form
        className="mb-4 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setQ(text.trim());
        }}
      >
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Ad, kullanıcı adı ya da ID" className={inputCls} aria-label="Ara" />
        <button type="submit" className={btnGhost}>
          Ara
        </button>
      </form>
      {loading && !data && <Loading />}
      {error && <ErrorBox message={error} onRetry={reload} />}
      {data?.accounts.length === 0 && <Empty title="Kayıt yok" note="Mevcut yayıncılar Ayarlar sekmesinden kaydedilir." />}
      <div className="space-y-2">
        {data?.accounts.map((a) => (
          <div key={a.user.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-[#262117] bg-[#141210] px-4 py-3">
            <UserLink user={a.user} sub={a.agency ?? undefined} />
            <Badge tone={a.host === "approved" ? "green" : "gray"}>{a.status === "closed" ? "Hesap silinmiş" : (hostStatusText[a.host ?? ""] ?? "Yayıncı değil")}</Badge>
            {a.restrictedUntil && <Badge tone="red">Kısıtlı</Badge>}
            {a.conflicts > 0 && <Badge tone="gold">Çakışma</Badge>}
            {a.personVerified && <Badge tone="blue">Kişi doğrulandı</Badge>}
            <span className="text-xs text-gray-500">{a.devices} bağlı kimlik</span>
            <button type="button" className={`${btnSmall} ml-auto`} onClick={() => onOpen(a.user.id)}>
              Dosyayı aç
            </button>
          </div>
        ))}
      </div>
    </Card>
  );
}

function EventLine({ e, withUser }: { e: Ev; withUser?: boolean }) {
  const why = reasons(e.details.reasons);
  const note = typeof e.details.note === "string" && e.type !== "publisher_claimed" ? e.details.note : "";
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-[#1f1b14] py-2.5 text-sm last:border-0">
      <span className="w-36 shrink-0 text-xs text-gray-500">{fmtDate(e.at)}</span>
      {withUser && e.user && <UserLink user={e.user} size={24} />}
      <span className="text-white">{eventText[e.type] ?? e.type}</span>
      {e.risk !== "low" && <Risk level={e.risk} />}
      <span className="min-w-0 text-xs text-gray-400">{[why, googleText(e.details.google) || note, e.device && `telefon ${e.device}`, e.by && `işlemi yapan: ${e.by}`].filter(Boolean).join(" · ")}</span>
    </div>
  );
}

function EventsTab() {
  const { data, error, loading, reload } = useApi<{ events: Ev[] }>("/api/admin/publisher/events");
  return (
    <Card title="Güvenlik olayları" subtitle="Son 200 olay. Bu kayıtlar kimse tarafından değiştirilemez ya da silinemez.">
      {loading && !data && <Loading />}
      {error && <ErrorBox message={error} onRetry={reload} />}
      {data?.events.length === 0 && <Empty title="Olay yok" />}
      {data?.events.map((e) => (
        <EventLine key={e.id} e={e} withUser />
      ))}
    </Card>
  );
}

function AccountDetail({ id, onBack }: { id: string; onBack: () => void }) {
  const base = `/api/admin/publisher/accounts/${id}`;
  const { data, error, loading, reload } = useApi<Detail>(base);
  const ov = useApi<Overview>("/api/admin/publisher");
  const { busy, msg, run } = useAction();
  const [note, setNote] = useState("");
  const [days, setDays] = useState("7");
  const [person, setPerson] = useState({ provider: "", subject: "", country: "TR", reference: "" });
  const owner = useIsOwner();
  const short = note.trim().length < 5;
  const post = (label: string, path: string, body: Record<string, unknown>) =>
    run(label, async () => {
      await api(path, { method: "POST", body });
      setNote("");
      reload();
    });
  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox message={error} onRetry={reload} />;
  if (!data) return null;
  const items: [string, ReactNode][] = [
    ["Yayıncı durumu", data.account?.status === "closed" ? "Hesap silinmiş" : (hostStatusText[data.host ?? ""] ?? "Yayıncı değil")],
    ["Sahiplik kaydı", data.account ? fmtDate(data.account.claimedAt) : "Yok"],
    ["Kişi doğrulaması", data.identity ? `${data.identity.status === "verified" ? "Doğrulandı" : "Kaldırıldı"} (${data.identity.provider})` : "Yok"],
    ["Kısıtlama", data.restrictedUntil ? (forever(data.restrictedUntil) ? "Süresiz" : fmtDate(data.restrictedUntil)) : "Yok"],
  ];
  return (
    <div className="space-y-6">
      <button type="button" className={btnGhost} onClick={onBack}>
        ← Listeye dön
      </button>
      <Card title="Hesap">
        <div className="mb-4">
          <UserLink user={data.user} />
        </div>
        <KV items={items} cols={4} />
        {data.account?.reverify && <p className="mt-3 text-sm text-[#e5c77e]">Telefon numarası değişti; kişi telefonunu yeniden doğrulayana kadar yayın açamaz.</p>}
      </Card>
      <Card title="Telefonlar" subtitle="Bir telefon iki kimlikle görünebilir: uygulama kurulumu ve Android kimliği.">
        {data.devices.length === 0 && <Empty title="Bağlı telefon yok" />}
        {data.devices.map((d) => {
          const [text, tone] = deviceStatus[d.status] ?? [d.status, "gray"];
          return (
            <div key={d.id} className="flex flex-wrap items-center gap-3 border-b border-[#1f1b14] py-3 text-sm last:border-0">
              <Smartphone size={16} className="text-gray-500" />
              <span className="text-white">{d.label ?? "Bilinmeyen telefon"}</span>
              <span className="font-mono text-xs text-gray-500">{d.device}</span>
              <span className="text-xs text-gray-500">{d.kind === "android" ? "Android kimliği" : "uygulama kurulumu"}</span>
              <Badge tone={tone}>{text}</Badge>
              <span className="text-xs text-gray-500">
                {fmtDate(d.claimedAt)} · {attText[d.attestation] ?? d.attestation}
                {d.releasedAt && ` · ${d.releasedBy ?? ""} ${fmtDate(d.releasedAt)}: ${d.releaseReason ?? ""}`}
              </span>
              {owner && d.status !== "released" && (
                <button type="button" className={`${btnSmall} ml-auto`} disabled={busy || short} title={short ? "Önce aşağıya gerekçe yazın" : undefined} onClick={() => post("Telefon bağı kaldırıldı.", `/api/admin/publisher/devices/${d.id}/release`, { note })}>
                  Bağı kaldır
                </button>
              )}
            </div>
          );
        })}
      </Card>
      <Card title="İşlemler" subtitle="Her işlem gerekçesiyle olay günlüğüne yazılır. Bakiye, ajans ve seviye değişmez.">
        <ActionMsg msg={msg} />
        <div className="space-y-4">
          <Field label="Gerekçe">
            <input value={note} onChange={(e) => setNote(e.target.value)} className={inputCls} maxLength={500} placeholder="En az 5 karakter" />
          </Field>
          <div className="flex flex-wrap items-end gap-2">
            <select value={days} onChange={(e) => setDays(e.target.value)} className={selectCls} aria-label="Kısıtlama süresi">
              <option value="1">1 gün</option>
              <option value="7">7 gün</option>
              <option value="30">30 gün</option>
              {owner && <option value="0">Süresiz (kanıtlı ihlal)</option>}
            </select>
            <button type="button" className={btnDangerOutline} disabled={busy || short} onClick={() => post("Yayıncılık kısıtlandı, açık yayını kapatıldı.", `${base}/restrict`, { days: days === "0" ? null : Number(days), note })}>
              Yayıncılığı kısıtla
            </button>
            {owner && data.restrictedUntil && (
              <button type="button" className={btnOk} disabled={busy || short} onClick={() => post("Kısıtlama kaldırıldı.", `${base}/unrestrict`, { note })}>
                Kısıtlamayı kaldır
              </button>
            )}
            {owner && data.identity?.status === "verified" && (
              <button type="button" className={btnGhost} disabled={busy || short} onClick={() => post("Kişi doğrulaması kaldırıldı.", `${base}/identity/revoke`, { note })}>
                Kişi doğrulamasını kaldır
              </button>
            )}
          </div>
          {owner && ov.data?.settings.personEnabled && (
            <div className="space-y-3 border-t border-[#1f1b14] pt-4">
              <p className="text-sm text-gray-300">Kişi doğrulaması ekle. Kimlik numarası saklanmaz, yalnız geri çevrilemeyen özeti tutulur.</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Doğrulama yöntemi / sağlayıcı">
                  <input value={person.provider} onChange={(e) => setPerson({ ...person, provider: e.target.value })} className={inputCls} maxLength={40} />
                </Field>
                <Field label="Kişi referansı (sağlayıcının kişi numarası ya da kimlik no)">
                  <input value={person.subject} onChange={(e) => setPerson({ ...person, subject: e.target.value })} className={inputCls} autoComplete="off" maxLength={120} />
                </Field>
                <Field label="Ülke kodu">
                  <input value={person.country} onChange={(e) => setPerson({ ...person, country: e.target.value.toUpperCase().slice(0, 2) })} className={inputCls} />
                </Field>
                <Field label="Dosya no (isteğe bağlı; kimlik no yazmayın)">
                  <input value={person.reference} onChange={(e) => setPerson({ ...person, reference: e.target.value })} className={inputCls} maxLength={120} />
                </Field>
              </div>
              <button
                type="button"
                className={btnGhost}
                disabled={busy || person.provider.trim().length < 2 || person.subject.trim().length < 5}
                onClick={() =>
                  run("Kişi doğrulaması kaydedildi.", async () => {
                    const r = await api<{ conflict: boolean }>(`${base}/identity`, { method: "POST", body: person });
                    setPerson({ provider: "", subject: "", country: "TR", reference: "" });
                    reload();
                    if (r.conflict) return "Kaydedildi. Bu kişinin başka bir yayıncı hesabı var; inceleme kuyruğuna düştü.";
                  })
                }
              >
                Kaydet
              </button>
            </div>
          )}
        </div>
      </Card>
      {data.linked.length > 0 && (
        <Card title="Aynı telefonu kullanmış hesaplar" subtitle="Yalnız bilgi: aile üyeleri ya da ikinci el telefon olabilir.">
          <div className="flex flex-wrap gap-4">
            {data.linked.map((u) => (
              <span key={u.id} className="inline-flex items-center gap-2">
                <UserLink user={u} size={28} />
                {u.publisher && <Badge tone="gold">Yayıncı</Badge>}
              </span>
            ))}
          </div>
        </Card>
      )}
      <Card title="Geçmiş">{data.events.length === 0 ? <Empty title="Olay yok" /> : data.events.map((e) => <EventLine key={e.id} e={e} />)}</Card>
    </div>
  );
}

const modeText = { off: "Kapalı", observe: "Yalnız izle", enforce: "Engelle" } as const;

function SettingsTab({ ov, onChanged }: { ov: Overview; onChanged: () => void }) {
  const s = ov.settings;
  const owner = useIsOwner();
  const { busy, msg, run } = useAction();
  const pre = useApi<Existing>("/api/admin/publisher/existing");
  const [legal, setLegal] = useState(false);
  const missing = ov.readiness.filter((x) => !x.ok).length;
  const save = (body: Record<string, unknown>) =>
    run("Kaydedildi.", async () => {
      await api("/api/admin/publisher/settings", { method: "PUT", body });
      onChanged();
    });
  const p = pre.data;
  return (
    <div className="space-y-6">
      <ActionMsg msg={msg} />
      {!owner && <Notice tone="error">Ayarları yalnızca işletme sahibi değiştirebilir.</Notice>}
      <Card title="1. Mevcut yayıncılar" subtitle="Önce sonuç gösterilir, siz basmadan hiçbir şey yazılmaz. Kayıt kimsenin hakkını, bakiyesini ya da ajansını değiştirmez.">
        {pre.loading && !p && <Loading />}
        {pre.error && <ErrorBox message={pre.error} onRetry={pre.reload} />}
        {p && (
          <div className="space-y-4">
            <KV
              cols={4}
              items={[
                ["Onaylı yayıncı", p.approved],
                ["Kaydı olmayan", p.unregisteredApproved],
                ["Telefonu bilinmeyen", p.withoutDevice],
                ["Aynı telefonu paylaşan grup", p.sharedDevices.length],
              ]}
            />
            {p.sharedDevices.map((d) => (
              <div key={d.device} className="flex flex-wrap items-center gap-3 text-sm text-gray-300">
                <span className="text-xs text-gray-500">{d.label ?? "Telefon"} ({d.device})</span>
                {d.users.map((u) => (
                  <UserLink key={u.id} user={u} size={24} />
                ))}
              </div>
            ))}
            {p.sameLegalName.map((g) => (
              <div key={g.map((u) => u.id).join()} className="flex flex-wrap items-center gap-3 text-sm text-gray-300">
                <span className="text-xs text-gray-500">Kimlik onayında aynı ad</span>
                {g.map((u) => (
                  <UserLink key={u.id} user={u} size={24} />
                ))}
              </div>
            ))}
            {owner && (
              <button
                type="button"
                className={btnGhost}
                disabled={busy}
                onClick={() =>
                  run("Kaydedildi.", async () => {
                    const r = await api<{ added: number; devices: number; conflicts: number }>("/api/admin/publisher/existing", { method: "POST" });
                    pre.reload();
                    onChanged();
                    return `${r.added} yayıncı ve ${r.devices} telefon kimliği kaydedildi. İncelemeye düşen: ${r.conflicts}.`;
                  })
                }
              >
                Mevcut yayıncıları kaydet
              </button>
            )}
          </div>
        )}
      </Card>
      <Card title="2. Deneme hesapları" subtitle="Engelleme yalnız buradaki hesaplarda çalışır; başka hiçbir yayıncı etkilenmez. Gerçek telefon denemesi için en az iki hesap ekleyin (en çok 10).">
        <div className="space-y-3">
          {ov.pilots.map((u) => (
            <div key={u.id} className="flex items-center gap-3">
              <UserLink user={u} size={28} />
              {owner && (
                <button type="button" className={`${btnSmall} ml-auto`} disabled={busy} onClick={() => save({ pilotUsers: ov.pilots.filter((x) => x.id !== u.id).map((x) => x.id) })}>
                  Çıkar
                </button>
              )}
            </div>
          ))}
          {ov.pilots.length === 0 && <p className="text-sm text-gray-500">Deneme hesabı yok.</p>}
          {owner && ov.pilots.length < 10 && <UserPicker key={ov.pilots.length} onPick={(u) => save({ pilotUsers: [...new Set([...ov.pilots.map((x) => x.id), u.id])] })} placeholder="Deneme hesabı ekle: ad, kullanıcı adı ya da ID" />}
        </div>
      </Card>
      <Card title="3. Hazırlık" subtitle="Bu maddeler elle işaretlenmez, yapılan gerçek denemelerden okunur. Hepsi tamamlanmadan engelleme açılamaz.">
        <ul className="space-y-3">
          {ov.readiness.map((x) => {
            const [title, how] = readyText[x.key] ?? [x.key, ""];
            return (
              <li key={x.key} className="flex items-start gap-3 text-sm">
                <Badge tone={x.ok ? "green" : "red"}>{x.ok ? "Tamam" : "Bekliyor"}</Badge>
                <span className="min-w-0">
                  <span className="text-white">{title}</span>
                  {!x.ok && <span className="block text-xs text-gray-400">{how}</span>}
                </span>
              </li>
            );
          })}
        </ul>
      </Card>
      <Card title="4. Denetim" subtitle="Engelle seçilince ikinci yayıncı hesabı ve bağlı olmayan telefondan yayın durdurulur. Önce yeni uygulama sürümü yayılmalı: eski sürümle yayıncı olunamaz.">
        <div className="flex flex-wrap gap-2">
          {(Object.keys(modeText) as Settings["mode"][]).map((m) => (
            <button key={m} type="button" disabled={!owner || busy || s.mode === m || (m === "enforce" && missing > 0)} className={s.mode === m ? btnOk : btnGhost} onClick={() => save({ mode: m })}>
              {modeText[m]}
            </button>
          ))}
        </div>
      </Card>
      <Card title="5. Google telefon doğrulaması" subtitle={ov.ready.google ? "Zorunlu yapılırsa belge gönderemeyen her başvuru incelemeye düşer." : "Google bağlantısı kurulmamış."}>
        <select value={s.attestation} disabled={!owner || busy} onChange={(e) => save({ attestation: e.target.value })} className={selectCls} aria-label="Google telefon doğrulaması">
          <option value="off">Kapalı</option>
          <option value="review">Sahte çıkan incelemeye düşsün</option>
          <option value="required">Zorunlu</option>
        </select>
      </Card>
      <Card title="6. Kişi doğrulaması" subtitle="Farklı telefondaki aynı kişi yalnız bununla kesin tanınır. Açmadan önce hukuki değerlendirme (KVKK) gerekir.">
        {!ov.ready.hashKey && <p className="mb-3 text-sm text-[#e5c77e]">Sunucuda finans şifreleme anahtarı tanımlı değil; önce o gerekir.</p>}
        {!s.personEnabled ? (
          <div className="space-y-3">
            <label className="flex items-start gap-2 text-sm text-gray-300">
              <input type="checkbox" className="mt-1" checked={legal} disabled={!owner} onChange={(e) => setLegal(e.target.checked)} />
              KVKK değerlendirmesi, aydınlatma metni ve açık rıza hazır.
            </label>
            <button type="button" className={btnGhost} disabled={!owner || busy || !legal || !ov.ready.hashKey} onClick={() => save({ personEnabled: true, legalApproved: true })}>
              Aç
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            <button type="button" className={s.personRequired ? btnOk : btnGhost} disabled={!owner || busy} onClick={() => save({ personRequired: !s.personRequired })}>
              {s.personRequired ? "Yayıncı olmak için zorunlu" : "Zorunlu yap"}
            </button>
            <button type="button" className={btnDangerOutline} disabled={!owner || busy} onClick={() => save({ personEnabled: false, personRequired: false })}>
              Kapat
            </button>
          </div>
        )}
      </Card>
    </div>
  );
}
