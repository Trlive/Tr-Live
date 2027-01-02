"use client";

import { useState } from "react";
import { api, fmtMoney, fmtNumber } from "@/core/api/api";
import { useConfirm } from "@/shared/components/confirm";
import { Body, EmptyBox, Help, LinkRow, MiniPill, Msg, Panel, Pill, RadioDot, Tag, Wait, short, type TagTone } from "@/shared/mobile/parts";
import { useNav } from "@/shared/mobile/center";
import { useData } from "@/shared/mobile/use-data";
import { Person, PersonSearch, fieldCls, type Found } from "@/modules/agency/center/person";
import { center, pct, type Assistants, type Home, type Hosts } from "@/modules/agency/center/types";
import { dateText } from "@/modules/agency/shell/common";
import { t } from "@/shared/utils/i18n";

type Note = { tone: "ok" | "error"; text: string } | null;
type Active = Assistants["active"][number];

/** İşlem: meşgul durumu, sonuç mesajı, ardından listeyi tazeleme. */
function useRun(after: () => void) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Note>(null);
  async function run(fn: () => Promise<unknown>, ok: string): Promise<boolean> {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
      setMsg({ tone: "ok", text: ok });
      after();
      return true;
    } catch (e) {
      setMsg({ tone: "error", text: e instanceof Error ? e.message : t("İşlem başarısız.") });
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { busy, msg, run };
}

// ---------------- Ajans Asistan Merkezi ----------------

export function AssistantMenu() {
  const nav = useNav();
  const { data } = useData<Home>(center("/home"));
  return (
    <Body>
      <Panel className="!p-0">
        <LinkRow
          label={t("Ajans Asistanlarım")}
          value={data ? <>{data.assistantCount}<span className="text-gray-500">/{data.maxAssistants}</span></> : "…"}
          onClick={() => nav.go("myassistants")}
        />
        <LinkRow label={t("Ajans Asistanı Davet Et")} onClick={() => nav.go("inviteassistant")} />
        <LinkRow label={t("Asistanı Kaldır")} onClick={() => nav.go("removeassistant")} />
        <LinkRow label={t("Kılavuz")} onClick={() => nav.go("guide")} />
      </Panel>
    </Body>
  );
}

// ---------------- Ajans Asistanlarım ----------------

export function AssistantList({ remove = false }: { remove?: boolean }) {
  const nav = useNav();
  const { ask, confirmNode } = useConfirm();
  const { data, error, reload } = useData<Assistants>(center("/assistants"));
  const hosts = useData<Hosts>(center("/hosts"));
  const { busy, msg, run } = useRun(reload);
  const [typed, setTyped] = useState("");
  const [q, setQ] = useState("");
  if (!data) return <Wait error={error} onRetry={reload} />;
  const list = data.active.filter((a) => !q || String(a.user.publicId ?? "").includes(q) || (a.user.displayName ?? "").toLowerCase().includes(q.toLowerCase()));
  // Asistanın getirdiği yayıncıların bu ayki verisi, yayıncı listesindeki "davet eden" bilgisinden toplanır.
  const own = (id: string) => (hosts.data?.hosts ?? []).filter((h) => h.invitedBy?.id === id);

  async function end(a: Active) {
    const name = a.user.displayName || a.user.username || "";
    if (!(await ask({
      title: t("{n} asistanlıktan kaldırılsın mı?", { n: name }),
      body: t("Davet ettiği yayıncılar ajansınızda kalır. Bu ayın payı, dönem kapanışında asistan olmadığı için ödenmez."),
      okLabel: t("Kaldır"), cancelLabel: t("Vazgeç"), danger: true,
    }))) return;
    await run(() => api(center(`/assistants/${a.id}/remove`), { method: "POST" }), t("Asistanlık sonlandırıldı."));
  }

  return (
    <Body>
      {!remove && <p className="px-1 text-sm leading-6 text-red-400">{t("Ajans asistanı ajansınıza katılınca doğrudan yayıncı davet edebilir; onun davet ettiği yayıncılar daveti kabul edince ajansınıza katılır.")}</p>}
      <form
        className="flex items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setQ(typed.trim());
        }}
      >
        <input
          value={typed}
          onChange={(e) => {
            setTyped(e.target.value);
            if (!e.target.value.trim()) setQ("");
          }}
          placeholder="ID"
          className="min-h-11 flex-1 rounded-full border border-[#2f2718] bg-[#15120c] px-4 text-[15px] outline-none placeholder:text-gray-600"
        />
        <button type="submit" className="min-h-11 rounded-full bg-[#f2b92a] px-5 text-sm font-bold text-[#1a1204]">{t("Onayla")}</button>
      </form>
      <p className="px-1 text-sm text-gray-300">
        {t("Ajans asistanı sayısı")}: <b className="text-white">{data.active.length}/{data.maxAssistants}</b>{" "}
        <Help title={t("Ajans asistanı sayısı")}>
          <p>{t("Ajansınızda en fazla {n} asistan olabilir. Yanıt bekleyen davetler de bu sayıya dahildir.", { n: data.maxAssistants })}</p>
        </Help>
      </p>
      <Msg msg={msg} />
      {list.length === 0 && <EmptyBox text={t("Asistan yok.")} />}
      {list.map((a) => {
        const mine = own(a.user.id);
        const diamonds = mine.reduce((s, h) => s + BigInt(h.agencyDiamonds || "0"), BigInt(0));
        return (
          <Panel key={a.id}>
            <Person
              m={a.user}
              right={remove
                ? <MiniPill tone="red" disabled={busy} onClick={() => void end(a)}>{t("Kaldır")}</MiniPill>
                : <MiniPill onClick={() => nav.go(`assistant:${a.id}`)}>{t("Yönet")}</MiniPill>}
            />
            {!remove && (
              <dl className="mt-3 space-y-1.5 border-t border-[#231d13] pt-3 text-sm text-gray-400">
                <Line k={t("Katılma zamanı")} v={dateText(a.since)} />
                <Line k={t("Gelir paylaşımı")} v={pct(a.shareBps)} />
                <Line k={t("Davet edilen yayıncıların sayısı")} v={a.hosts} />
                <Line k={t("Yeni yayıncılar")} v={hosts.data ? mine.filter((h) => h.isNew).length : "…"} />
                <Line k={t("Alınan toplam aylık elmaslar")} v={hosts.data ? `${short(diamonds)} 💎` : "…"} />
                <Line k={t("Bu ayın payı")} v={fmtMoney(a.amountCents, data.currency)} />
              </dl>
            )}
          </Panel>
        );
      })}
      {confirmNode}
    </Body>
  );
}

const Line = ({ k, v }: { k: string; v: React.ReactNode }) => (
  <div className="flex justify-between gap-3"><dt>{k}:</dt><dd className="text-end font-semibold text-gray-100">{v}</dd></div>
);

// ---------------- Gelir paylaşımı seçimi ----------------

const STEPS = [0, 25, 50, 75];

/** %0 / %25 / %50 / %75 daireleri (ajans üst sınırına kadar) ve elle yazılan oran. Değer: yüzde; geçersizse null. */
function ShareInput({ value, onChange, max }: { value: number | null; onChange: (v: number | null) => void; max: number }) {
  const steps = STEPS.filter((s) => s <= max);
  const [other, setOther] = useState(value !== null && !steps.includes(value));
  const [text, setText] = useState(other && value !== null ? String(value) : "");
  const type = (v: string) => {
    const clean = v.replace(/\D/g, "").slice(0, 3);
    setText(clean);
    const n = Number(clean);
    onChange(clean && n >= 1 && n <= max ? n : null);
  };
  return (
    <div role="radiogroup" aria-label={t("Gelir paylaşımı")}>
      <div className="flex flex-wrap gap-x-5">
        {steps.map((s) => (
          <RadioDot key={s} on={!other && value === s} onClick={() => { setOther(false); onChange(s); }}>{s}%</RadioDot>
        ))}
      </div>
      <div className="flex items-center gap-3">
        <RadioDot on={other} onClick={() => { setOther(true); type(text); }}>{t("Diğer")}</RadioDot>
        {other && (
          <span className="flex flex-1 items-center gap-2">
            <input
              aria-label={t("Gelir paylaşımı")}
              className={fieldCls}
              inputMode="numeric"
              value={text}
              autoFocus={!text}
              onChange={(e) => type(e.target.value)}
              placeholder={t("Lütfen 1-{n} arasında bir tamsayı girin", { n: max })}
            />
            <span className="text-gray-400">%</span>
          </span>
        )}
      </div>
    </div>
  );
}

// ---------------- Asistan davet et ----------------

const PAST: Record<string, [string, TagTone]> = {
  removed: ["Kaldırıldı", "red"],
  resigned: ["Ayrıldı", "gray"],
  rejected: ["Reddedildi", "red"],
  cancelled: ["Geri alındı", "gray"],
};

export function InviteAssistant() {
  const { ask, confirmNode } = useConfirm();
  const { data, error, reload } = useData<Assistants>(center("/assistants"));
  const { busy, msg, run } = useRun(reload);
  const [picked, setPicked] = useState<Found[]>([]);
  const [share, setShare] = useState<number | null>(0);
  if (!data) return <Wait error={error} onRetry={reload} />;
  const max = Math.floor(data.maxShareBps / 100);
  const rows = [
    ...data.pending.map((x) => ({ ...x, label: "Yanıt bekliyor", tone: "yellow" as TagTone, at: x.createdAt, open: true })),
    ...data.active.map((x) => ({ ...x, label: "Katıldı", tone: "green" as TagTone, at: x.since, open: false })),
    ...data.history.map((x) => {
      const [label, tone] = PAST[x.status] ?? [x.status, "gray" as TagTone];
      return { ...x, label, tone, at: x.endedAt ?? x.respondedAt ?? x.createdAt, open: false };
    }),
  ];
  const blocked = (p: Found) => {
    if (p.self) return t("Bu sizsiniz");
    if (data.active.some((x) => x.user.id === p.id)) return t("Asistanınız");
    return data.pending.some((x) => x.user.id === p.id) ? t("Davet bekliyor") : null;
  };
  return (
    <Body>
      <p className="px-1 text-sm text-gray-300">{t("Ajans asistanı davet et")}</p>
      <Panel>
        <PersonSearch picked={picked} onChange={setPicked} blocked={blocked} disabled={busy} />
        <p className="mb-1 mt-5 text-[15px] text-gray-300">{t("Gelir paylaşımı")}</p>
        <ShareInput value={share} onChange={setShare} max={max} />
        <Pill
          className="mt-4"
          disabled={!picked.length || share === null}
          busy={busy}
          onClick={async () => {
            if (await run(() => api(center("/assistants/invite"), { method: "POST", body: { id: picked[0]?.publicId, shareBps: (share ?? 0) * 100 } }), t("Asistan daveti gönderildi."))) setPicked([]);
          }}
        >
          {t("Bir davet gönderin")}
        </Pill>
        <div className="mt-3"><Msg msg={msg} /></div>
        <div className="mt-4 space-y-1.5 text-sm leading-6 text-gray-400">
          <p className="font-semibold text-gray-200">{t("Davet talimatları")}</p>
          <p>1. {t("Davet gönderilince ajans asistanı davet mesajı alır; davetinizi kabul etmek için onay vermesi gerekir.")}</p>
          <p>2. {t("Davet edilen kişi {n} gün içinde kabul etmezse davet reddedilmiş sayılır.", { n: data.inviteDays })}</p>
          <p>3. {t("Ajans asistanı, davet ettiği yayıncıların kazandırdığı komisyondan, üzerinde anlaşılan gelir paylaşımına göre payını otomatik olarak alır.")}</p>
        </div>
      </Panel>
      <h2 className="px-1 pt-2 text-base font-bold">{t("Davet geçmişi")}</h2>
      {rows.length === 0 && <EmptyBox text={t("Kayıt yok.")} />}
      {rows.length > 0 && (
        <Panel className="!px-3.5 !py-0">
          {rows.map((x) => (
            <div key={x.id} className="border-b border-[#231d13] py-3.5 last:border-0">
              <Person
                m={x.user}
                right={
                  <span className="shrink-0 text-end">
                    <Tag tone={x.tone}>{t(x.label)}</Tag>
                    <span className="mt-1 block text-[11px] text-gray-500">{dateText(x.at)}</span>
                  </span>
                }
              />
              <div className="mt-1 flex items-center justify-between gap-3 ps-14 text-xs text-gray-500">
                <span>{t("Gelir paylaşımı")}: {pct(x.shareBps)}</span>
                {x.open && (
                  <MiniPill
                    tone="red"
                    disabled={busy}
                    onClick={async () => {
                      if (!(await ask({ title: t("{n} için gönderilen davet geri alınsın mı?", { n: x.user.displayName || x.user.username || "" }), okLabel: t("Geri al"), cancelLabel: t("Vazgeç"), danger: true }))) return;
                      await run(() => api(center(`/assistants/${x.id}/remove`), { method: "POST" }), t("Davet geri alındı."));
                    }}
                  >
                    {t("Geri al")}
                  </MiniPill>
                )}
              </div>
            </div>
          ))}
        </Panel>
      )}
      {confirmNode}
    </Body>
  );
}

// ---------------- Yönet ----------------

export function ManageAssistant({ id }: { id: string }) {
  const nav = useNav();
  const { ask, confirmNode } = useConfirm();
  const { data, error, reload } = useData<Assistants>(center("/assistants"));
  const hosts = useData<Hosts>(center("/hosts"));
  const { busy, msg, run } = useRun(reload);
  const a = data?.active.find((x) => x.id === id);
  const [share, setShare] = useState<number | null | undefined>(undefined);
  if (!data) return <Wait error={error} onRetry={reload} />;
  if (!a) return <Body>{msg ? <Msg msg={msg} /> : <EmptyBox text={t("Asistan bulunamadı.")} />}</Body>;
  const now = a.shareBps / 100;
  const value = share === undefined ? now : share;
  const mine = (hosts.data?.hosts ?? []).filter((h) => h.invitedBy?.id === a.user.id);
  return (
    <Body>
      <Panel>
        <Person m={a.user} />
        <dl className="mt-3 space-y-1.5 border-t border-[#231d13] pt-3 text-sm text-gray-400">
          <Line k={t("Katılma zamanı")} v={dateText(a.since)} />
          <Line k={t("Getirdiği komisyon (bu ay)")} v={fmtMoney(a.baseCents, data.currency)} />
          <Line k={t("Bu ayın payı")} v={fmtMoney(a.amountCents, data.currency)} />
        </dl>
      </Panel>
      <Panel>
        <p className="mb-1 text-[15px] font-semibold">{t("Gelir paylaşımı")}</p>
        <ShareInput value={value} onChange={setShare} max={Math.floor(data.maxShareBps / 100)} />
        <p className="mt-2 text-xs leading-5 text-gray-500">{t("Yeni oran bu ayın tamamına uygulanır; dönem kapanırken geçerli olan oran ödenir.")}</p>
        <Pill
          className="mt-4"
          disabled={value === null || value === now}
          busy={busy}
          onClick={async () => {
            if (await run(() => api(center(`/assistants/${a.id}/share`), { method: "POST", body: { shareBps: Math.round((value ?? 0) * 100) } }), t("Pay güncellendi."))) setShare(undefined);
          }}
        >
          {t("Kaydet")}
        </Pill>
        <div className="mt-3"><Msg msg={msg} /></div>
      </Panel>
      <Panel>
        <p className="mb-2 text-[15px] font-semibold">{t("Davet ettiği yayıncılar")}</p>
        {mine.length === 0 && <p className="text-sm text-gray-500">{hosts.data ? t("Henüz yok.") : "…"}</p>}
        {mine.map((h) => (
          <div key={h.id} className="border-b border-[#1e1910] py-2.5 last:border-0">
            <Person m={h} right={<span className="shrink-0 text-sm font-semibold tabular-nums text-[#f2b92a]">{fmtNumber(h.agencyDiamonds)} 💎</span>} />
          </div>
        ))}
      </Panel>
      <Pill
        kind="danger"
        disabled={busy}
        onClick={async () => {
          if (!(await ask({
            title: t("{n} asistanlıktan kaldırılsın mı?", { n: a.user.displayName || a.user.username || "" }),
            body: t("Davet ettiği yayıncılar ajansınızda kalır. Bu ayın payı, dönem kapanışında asistan olmadığı için ödenmez."),
            okLabel: t("Kaldır"), cancelLabel: t("Vazgeç"), danger: true,
          }))) return;
          if (await run(() => api(center(`/assistants/${a.id}/remove`), { method: "POST" }), t("Asistanlık sonlandırıldı."))) nav.back();
        }}
      >
        {t("Asistanı Kaldır")}
      </Pill>
      {confirmNode}
    </Body>
  );
}

// ---------------- Kılavuz ----------------

export function AssistantGuide() {
  const { data } = useData<Assistants>(center("/assistants"));
  const max = Math.floor((data?.maxShareBps ?? 7500) / 100);
  const rows: [string, string][] = [
    ["Asistan ne yapar?", t("Ajansınız adına yayıncı davet eder ve yalnız kendi davet ettiği yayıncıların verilerini görür. Yayıncı çıkaramaz, transfer onaylayamaz. İzin verirseniz ajans duyurusu da yazabilir.")],
    ["Payı nasıl hesaplanır?", t("Davet ettiği yayıncıların o ay ajansa kazandırdığı komisyonun belirlediğiniz yüzdesi kadardır (%0–%{n}). Pay sizin ajans payınızdan karşılanır; yayıncının maaşı değişmez.", { n: max })],
    ["Ne zaman ödenir?", t("Ay kapanıp hesap özeti onaylanınca Fasulye cüzdanına geçer. Dönem kapanırken asistan olan kişiye, o anda geçerli oran üzerinden ödenir.")],
    ["Kaç asistan olabilir?", t("En fazla {n}. Yanıt bekleyen davetler de sayılır. Bir kişi aynı anda tek bir ajansın asistanı olabilir; ajans sahipleri asistan olamaz.", { n: data?.maxAssistants ?? 7 })],
    ["Asistan ayrılırsa ne olur?", t("Davet ettiği yayıncılar ajansınızda kalır, komisyonun tamamı size yazılır.")],
  ];
  return (
    <Body>
      {rows.map(([q, a]) => (
        <Panel key={q}>
          <p className="text-[15px] font-semibold text-[#f2b92a]">{t(q)}</p>
          <p className="mt-1.5 text-sm leading-6 text-gray-300">{a}</p>
        </Panel>
      ))}
    </Body>
  );
}
