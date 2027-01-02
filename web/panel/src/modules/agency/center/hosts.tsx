"use client";

import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import { api, appMessage, fmtMoney, fmtNumber } from "@/core/api/api";
import { useConfirm } from "@/shared/components/confirm";
import { Avatar } from "@/modules/admin/users/user-picker";
import { Body, EmptyBox, LinkRow, MiniPill, Msg, Panel, PickPill, Pill, Tag, Wait, type TagTone } from "@/shared/mobile/parts";
import { useNav } from "@/shared/mobile/center";
import { useData } from "@/shared/mobile/use-data";
import { center, isOwner, type Home, type Host, type Hosts } from "@/modules/agency/center/types";
import { currentAgency, dateText, durationText, periodText, type Member } from "@/modules/agency/shell/common";
import { t } from "@/shared/utils/i18n";

/** Kişi: fotoğraf, ad, numara; sağda durum. */
export function Person({ m, right, sub }: { m: Member; right?: React.ReactNode; sub?: React.ReactNode }) {
  const name = m.displayName || m.username || "—";
  return (
    <div className="flex items-center gap-3">
      <Avatar url={m.avatarUrl} name={name} size={44} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[15px] font-semibold">{name}</p>
        <p dir="auto" className="truncate text-xs text-gray-500 rtl:text-right">{sub ?? `ID:${m.publicId ?? "—"}`}</p>
      </div>
      {right}
    </div>
  );
}

export const fieldCls = "w-full border-0 border-b border-[#3a3121] bg-transparent px-0 py-2.5 text-base text-white outline-none placeholder:text-gray-600 focus:border-[#f2b92a]";

// ---------------- Yayıncı Merkezi ----------------

export function BroadcasterMenu() {
  const nav = useNav();
  const { data } = useData<Home>(center("/home"));
  return (
    <Body>
      <Panel className="!p-0">
        <LinkRow label={t("Yayıncılarım")} value={data ? data.stats.broadcasters : "…"} onClick={() => nav.go("hosts")} />
        <LinkRow label={t("Yayıncı davet et")} onClick={() => nav.go("invite")} />
        <LinkRow label={t("Davet geçmişi")} value={data?.pendingInvites ? t("{n} bekliyor", { n: data.pendingInvites }) : undefined} onClick={() => nav.go("invites")} />
      </Panel>
    </Body>
  );
}

// ---------------- Yayıncılarım ----------------

type Filter = "all" | "live" | "new" | "risk" | "dropped";

export function HostList({ start = "all" }: { start?: string }) {
  const { ask, confirmNode } = useConfirm();
  const { data, error, reload } = useData<Hosts>(center("/hosts"));
  const [filter, setFilter] = useState<Filter>((["live", "new", "risk", "dropped"].includes(start) ? start : "all") as Filter);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    const keep = { all: () => true, live: (h: Host) => h.liveNow, new: (h: Host) => h.isNew, risk: (h: Host) => h.behindDays, dropped: (h: Host) => h.dropped }[filter];
    return (data?.hosts ?? []).filter((h) => keep(h) && (!s || `${h.displayName ?? ""} ${h.username ?? ""} ${h.publicId ?? ""}`.toLowerCase().includes(s)));
  }, [data, q, filter]);

  if (!data) return <Wait error={error} onRetry={reload} />;
  const owner = data.role === "owner";

  async function remove(h: Host) {
    if (!(await ask({ title: t("{n} ajanstan çıkarılsın mı?", { n: h.displayName || h.username || "" }), okLabel: t("Çıkar"), cancelLabel: t("Vazgeç"), danger: true }))) return;
    setBusy(true);
    setMsg(null);
    try {
      await api(`/api/agencies/${currentAgency().id}/broadcasters/${h.id}/remove`, { method: "POST" });
      setMsg({ tone: "ok", text: t("Yayıncı ajanstan çıkarıldı.") });
      setOpen(null);
      reload();
    } catch (e) {
      setMsg({ tone: "error", text: e instanceof Error ? e.message : t("İşlem başarısız.") });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Body>
      <div className="flex items-center gap-2">
        <label className="flex min-h-11 flex-1 items-center gap-2 rounded-full border border-[#2f2718] bg-[#15120c] px-4">
          <Search size={17} className="shrink-0 text-gray-500" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Ad veya ID ara")} className="w-full bg-transparent text-[15px] outline-none placeholder:text-gray-600" />
        </label>
        <PickPill<Filter>
          title={t("Göster")}
          value={filter}
          onChange={setFilter}
          options={[
            { key: "all", label: t("Tümü") },
            { key: "live", label: t("Canlı") },
            { key: "new", label: t("Yeni") },
            { key: "risk", label: t("Günü eksik kalan") },
            { key: "dropped", label: t("Elması düşen") },
          ]}
        />
      </div>
      <p className="px-1 text-xs text-gray-500">{periodText(data.period)}</p>
      <Msg msg={msg} />
      {error && <Msg msg={{ tone: "error", text: error }} />}
      {list.length === 0 && <EmptyBox text={data.hosts.length ? t("Yayıncı bulunamadı.") : t("Henüz yayıncınız yok. Davet göndererek başlayın.")} />}
      {list.map((h) => (
        <Panel key={h.id} className="!p-3.5">
          <button type="button" aria-expanded={open === h.id} className="w-full text-start" onClick={() => setOpen(open === h.id ? null : h.id)}>
            <Person
              m={h}
              right={
                <span className="shrink-0 text-end">
                  <span className="block text-[15px] font-bold tabular-nums text-[#f2b92a]">{fmtNumber(h.diamonds)} 💎</span>
                  <span className="block text-[11px] text-gray-500">{durationText(h.seconds)}</span>
                </span>
              }
            />
            {(h.liveNow || h.isNew || h.behindDays || h.dropped) && (
              <span className="mt-2 flex flex-wrap gap-1.5">
                {h.liveNow && <Tag tone="green">{t("Canlı")}</Tag>}
                {h.isNew && <Tag tone="blue">{t("Yeni")}</Tag>}
                {h.behindDays && <Tag tone="yellow">{t("Günü eksik kalan")}</Tag>}
                {h.dropped && <Tag tone="red">{t("Elması düşen")}</Tag>}
              </span>
            )}
          </button>
          {open === h.id && (
            <div className="mt-3 border-t border-[#231d13] pt-3">
              <dl className="grid grid-cols-2 gap-2 text-xs">
                <Cell k={t("Geçerli gün")} v={data.requirements.minDays ? `${h.validDays} / ${data.requirements.minDays}` : h.validDays} />
                <Cell k={t("Bugün yayın")} v={durationText(h.todaySeconds)} />
                <Cell k={t("Seviye")} v={h.level ?? "—"} />
                <Cell k={t("Sonraki seviye")} v={h.next ? t("{n} elmas kaldı", { n: fmtNumber(h.next.remaining) }) : "—"} />
                <Cell k={t("Tahmini maaş")} v={fmtMoney(h.salaryCents, data.currency)} />
                <Cell k={t("Ajans primi")} v={fmtMoney(h.agencyCents, data.currency)} />
                <Cell k={t("Geçen aya göre")} v={h.changePct == null ? "—" : `${h.changePct > 0 ? "+" : h.changePct < 0 ? "−" : ""}%${Math.abs(h.changePct)}`} />
                <Cell k={t("Katılma zamanı")} v={dateText(h.joinedAt, false)} />
                {h.invitedBy?.displayName && <Cell k={t("Davet eden")} v={h.invitedBy.displayName} />}
              </dl>
              <div className="mt-3 flex gap-2">
                <MiniPill tone="gray" onClick={() => appMessage({ type: "open", screen: "profile", userId: h.id })}>{t("Profili aç")}</MiniPill>
                {owner && <MiniPill tone="red" disabled={busy} onClick={() => void remove(h)}>{t("Ajanstan çıkar")}</MiniPill>}
              </div>
            </div>
          )}
        </Panel>
      ))}
      <p className="px-1 text-[11px] text-gray-500">{t("Geçerli gün: günde en az {m} dk yayın.", { m: data.requirements.validDayMinutes })}</p>
      {confirmNode}
    </Body>
  );
}

function Cell({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="rounded-lg bg-[#1d180f] px-3 py-2">
      <dt className="text-gray-500">{k}</dt>
      <dd className="mt-0.5 text-sm font-semibold">{v}</dd>
    </div>
  );
}

// ---------------- Yayıncı davet et ----------------

type Sent = { ok: boolean; sent: number; results: { id: string; ok: boolean; name: string | null; message: string }[] };
type Invites = {
  inviteDays: number; inviteOtherAgency: boolean; batchMax: number; counts: Record<string, number>;
  invites: { id: string; state: string; createdAt: string; expiresAt: string; respondedAt: string | null; user: Member; invitedBy: { id: string; displayName?: string } | null }[];
};

export function InviteHosts() {
  const nav = useNav();
  const info = useData<Invites>(center("/invites"));
  const [ids, setIds] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Sent | null>(null);
  const [error, setError] = useState("");
  const days = info.data?.inviteDays ?? 7;

  async function send() {
    setBusy(true);
    setError("");
    setDone(null);
    try {
      const r = await api<Sent>(center("/invites"), { method: "POST", body: { ids } });
      setDone(r);
      // Gidenler kutudan silinir; gitmeyenler düzeltilsin diye kalır.
      setIds(r.results.filter((x) => !x.ok).map((x) => x.id).join(", "));
      info.reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : t("İşlem başarısız."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Body>
      <p className="px-1 text-sm text-gray-300">{t("Yayıncıları ajansa katılmaya davet edin.")}</p>
      <Panel>
        <label className="block text-[15px] text-gray-300">
          {t("TR Live ID")}:
          {/* Birden çok ID sığsın diye yazdıkça büyüyen kutu. */}
          <textarea
            className={`${fieldCls} block resize-none leading-6`}
            rows={Math.min(6, Math.max(2, Math.ceil(ids.length / 32)))}
            value={ids}
            onChange={(e) => setIds(e.target.value)}
            dir={ids ? "ltr" : undefined}
            autoComplete="off"
            placeholder={t('Lütfen ID\'leri ayırmak için "," veya ";" kullanın.')}
          />
        </label>
        <Pill className="mt-5" disabled={!ids.trim()} busy={busy} onClick={() => void send()}>{t("Davet gönder")}</Pill>
        {error && <div className="mt-3"><Msg msg={{ tone: "error", text: error }} /></div>}
        {done && (
          <ul className="mt-4 space-y-2 text-sm" role="status">
            {done.results.map((r) => (
              <li key={r.id} className="flex items-start justify-between gap-3 rounded-xl bg-[#1d180f] px-3 py-2.5">
                <span className="min-w-0"><span dir="ltr">{r.id}</span>{r.name && <span className="text-gray-400"> · {r.name}</span>}</span>
                <span className={`text-end text-[13px] ${r.ok ? "text-emerald-400" : "text-red-300"}`}>{r.message}</span>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-6 space-y-1.5 text-sm leading-6 text-gray-400">
          <p className="font-semibold text-gray-200">{t("Davet talimatları")}</p>
          <p>1. {info.data?.inviteOtherAgency ? t("Başka bir ajanstaki yayıncı da davet edilebilir; kabul ederse ajans değiştirme isteği açılır.") : t("Herhangi bir ajansta bulunan yayıncılar davet edilemez.")}</p>
          <p>2. {t("Yayıncılar, daveti aldıktan sonra {n} gün içinde Ajans Mesajı'nı açıp kabul etmelidir, aksi takdirde bu bir red olarak değerlendirilir.", { n: days })}</p>
          <p>3. {t("Yayıncı telefon numarasını doğrulayıp daveti kabul edince yayıncı sözleşmesini kabul etmiş olur ve ajansınıza katılır.")}</p>
        </div>
      </Panel>
      <Panel className="!p-0"><LinkRow label={t("Davet geçmişi")} onClick={() => nav.go("invites")} /></Panel>
    </Body>
  );
}

// ---------------- Davet geçmişi ----------------

const STATE: Record<string, [string, TagTone]> = {
  pending: ["Yanıt bekliyor", "yellow"],
  joined: ["Yayıncı katıldı", "green"],
  transfer: ["Yayıncı onaylama", "yellow"],
  rejected: ["Reddedildi", "red"],
  expired: ["Süresi doldu", "gray"],
  cancelled: ["Geri alındı", "gray"],
};

export function InviteHistory() {
  const { ask, confirmNode } = useConfirm();
  const { data, error, reload } = useData<Invites>(center("/invites"));
  const [state, setState] = useState("all");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  if (!data) return <Wait error={error} onRetry={reload} />;
  const rows = data.invites.filter((x) => state === "all" || x.state === state);

  async function cancel(id: string, name: string) {
    if (!(await ask({ title: t("{n} için gönderilen davet geri alınsın mı?", { n: name }), okLabel: t("Geri al"), cancelLabel: t("Vazgeç"), danger: true }))) return;
    setBusy(true);
    setMsg(null);
    try {
      await api(center(`/invites/${id}/cancel`), { method: "POST" });
      setMsg({ tone: "ok", text: t("Davet geri alındı.") });
      reload();
    } catch (e) {
      setMsg({ tone: "error", text: e instanceof Error ? e.message : t("İşlem başarısız.") });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Body>
      <PickPill
        title={t("Durum")}
        value={state}
        onChange={setState}
        options={[{ key: "all", label: t("Durum") }, ...Object.entries(STATE).map(([key, [label]]) => ({ key, label: `${t(label)}${data.counts[key] ? ` (${data.counts[key]})` : ""}` }))]}
      />
      <Msg msg={msg} />
      {rows.length === 0 && <EmptyBox text={t("Kayıt yok.")} />}
      {rows.length > 0 && (
        <Panel className="!px-3.5 !py-0">
          {rows.map((x) => {
            const [label, tone] = STATE[x.state] ?? [x.state, "gray" as TagTone];
            return (
              <div key={x.id} className="border-b border-[#231d13] py-3.5 last:border-0">
                <Person
                  m={x.user}
                  right={
                    <span className="shrink-0 text-end">
                      <Tag tone={tone}>{t(label)}</Tag>
                      <span className="mt-1 block text-[11px] text-gray-500">{dateText(x.respondedAt ?? x.createdAt)}</span>
                    </span>
                  }
                />
                {x.state === "pending" && (
                  <div className="mt-2 flex items-center justify-between gap-3 ps-14 text-xs text-gray-500">
                    <span>{t("Son yanıt: {d}", { d: dateText(x.expiresAt) })}</span>
                    <MiniPill tone="red" disabled={busy} onClick={() => void cancel(x.id, x.user.displayName || x.user.username || "")}>{t("Geri al")}</MiniPill>
                  </div>
                )}
                {x.invitedBy?.displayName && isOwner() && <p className="mt-1 ps-14 text-[11px] text-gray-500">{t("Davet eden")}: {x.invitedBy.displayName}</p>}
              </div>
            );
          })}
        </Panel>
      )}
      {confirmNode}
    </Body>
  );
}

// ---------------- Hoş geldin paketi ----------------

type Packs = {
  total: number; sent: number; remaining: number; days: number; items: { name: string; category: string; imageUrl: string }[];
  recipients: (Member & { createdAt: string; days: number })[];
};

export function WelcomePacks() {
  const { data, error, reload } = useData<Packs>(center("/welcome-packs"));
  const [id, setId] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  if (!data) return <Wait error={error} onRetry={reload} />;

  async function send() {
    setBusy(true);
    setMsg(null);
    try {
      const r = await api<{ name: string }>(center("/welcome-packs"), { method: "POST", body: { id: id.trim() } });
      setMsg({ tone: "ok", text: t("{n} için hoş geldin paketi gönderildi.", { n: r.name }) });
      setId("");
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
        <div className="flex items-baseline justify-between">
          <p className="text-[15px] font-semibold">{t("Kalan paket")}</p>
          <p className="text-2xl font-extrabold tabular-nums text-[#f2b92a]">{data.remaining}<span className="text-base font-semibold text-gray-500"> / {data.total}</span></p>
        </div>
        <p className="mt-2 text-sm leading-6 text-gray-400">{t("Yayıncınıza ya da önemli müşterinize {n} günlük çerçeve, sohbet balonu ve giriş efekti gönderin. Ücretsizdir, Coin içermez.", { n: data.days })}</p>
      </Panel>
      <Panel>
        <label className="block text-[15px] text-gray-300">
          {t("TR Live ID")}:
          <input className={fieldCls} value={id} onChange={(e) => setId(e.target.value)} autoComplete="off" inputMode="text" placeholder="100234" />
        </label>
        <Pill className="mt-5" disabled={!id.trim() || data.remaining === 0} busy={busy} onClick={() => void send()}>{t("Paketi gönder")}</Pill>
        <div className="mt-3"><Msg msg={msg} /></div>
      </Panel>
      {data.recipients.length > 0 && (
        <Panel className="!px-3.5 !py-0">
          {data.recipients.map((r) => (
            <div key={r.id} className="border-b border-[#231d13] py-3 last:border-0"><Person m={r} right={<span className="text-[11px] text-gray-500">{dateText(r.createdAt)}</span>} /></div>
          ))}
        </Panel>
      )}
      <p className="px-1 text-[11px] text-gray-500">{t("Aynı kişiye ajansınızdan bir kez gönderilir.")}</p>
    </Body>
  );
}
