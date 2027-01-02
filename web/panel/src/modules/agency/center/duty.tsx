"use client";

import { useState } from "react";
import { Check } from "lucide-react";
import { api, fmtNumber } from "@/core/api/api";
import { Bar, Body, Help, MiniPill, Msg, Panel, Pill, short, StickyBar, Switch, Wait } from "@/shared/mobile/parts";
import { useData } from "@/shared/mobile/use-data";
import { asset } from "@/shared/mobile/contract";
import { center, type Home, type Reward } from "@/modules/agency/center/types";
import { dateText } from "@/modules/agency/shell/common";
import { t } from "@/shared/utils/i18n";

// ---------------- Ajans görevi ----------------

const TASK: Record<string, string> = {
  new_hosts: "Bu ay yeni yayıncı",
  active_today: "Bugün yayın yapan yayıncı",
  qualified: "Maaş seviyesine ulaşan yayıncı",
};

const REWARD_IMG: Record<string, string> = { frame: "odul_cerceve.webp", entrance_effect: "odul_giris.webp" };

/** Görev ödülünün küçük resimleri (çerçeve, giriş efekti). */
export function RewardIcons({ reward, dark = false }: { reward: Reward; dark?: boolean }) {
  return (
    <span className="flex gap-2">
      {reward.items.filter((i) => REWARD_IMG[i.category]).map((i) => (
        <span key={i.name} className={`grid h-11 w-11 place-items-center rounded-xl ${dark ? "bg-white/10" : "bg-[#b97a2c]/20"}`}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={asset(REWARD_IMG[i.category])} alt={i.name} width={38} height={38} />
        </span>
      ))}
    </span>
  );
}

/** Ajans görevi: bu ayın hedefleri; ajans seviyeleri panelden açıksa üstte seviye görevleri. */
export function AgencyTasks() {
  const { data, error, reload } = useData<Home>(center("/home"));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  if (!data) return <Wait error={error} onRetry={reload} />;

  async function claim() {
    setBusy(true);
    setMsg(null);
    try {
      const r = await api<{ days: number }>(center("/tasks/new-hosts/claim"), { method: "POST" });
      setMsg({ tone: "ok", text: t("Ödül {n} günlüğüne hesabınıza eklendi. Görünüm'den kullanabilirsiniz.", { n: r.days }) });
      reload();
    } catch (e) {
      setMsg({ tone: "error", text: e instanceof Error ? e.message : t("İşlem başarısız.") });
    } finally {
      setBusy(false);
    }
  }

  const { grade, stats, tasks } = data;
  const now = BigInt(stats.monthDiamonds || "0");
  const from = BigInt(grade.min || "0");
  const to = grade.next ? BigInt(grade.next.min) : from;
  return (
    <div className="min-h-screen bg-[linear-gradient(180deg,#4a2c12_0%,#24150a_38%,#0b0906_75%)]">
      <Body>
        {grade.enabled && <section className="rounded-2xl border border-[#8a5a22]/60 bg-[#2a1a0c] p-4">
          <h2 className="flex items-center gap-1 text-base font-bold text-[#ffdc80]">
            {t("Seviye görevleri")}{" "}
            <Help title={t("Seviye görevleri")} tone="text-[#c99a52]">
              <p>{t("Ajans seviyesi, yayıncılarınızın bu ay ajansınızdayken topladığı toplam elmasa göre belirlenir ve her ay yeniden hesaplanır.")}</p>
            </Help>
          </h2>
          <div className="mt-3 flex items-end justify-between">
            <div>
              <p className="text-xs text-[#c9a877]">{t("Şu anki seviye")}</p>
              <p className="text-4xl font-black text-white">{grade.name ?? "—"}</p>
            </div>
            <div className="text-end">
              <p className="text-xs text-[#c9a877]">{t("Bu ayın toplam elmas sayısı")}</p>
              <p className="text-lg font-bold tabular-nums">{fmtNumber(stats.monthDiamonds)}</p>
            </div>
          </div>
          {grade.next && (
            <>
              <div className="mt-3 flex items-center gap-2 text-xs font-semibold text-[#c9a877]">
                {grade.name} <Bar value={Number(now - from)} max={Number(to - from)} label={short(stats.monthDiamonds)} /> {grade.next.name}
              </div>
              <p className="mt-2 text-xs text-[#c9a877]">{t("{s} seviyesi için {n} elmas kaldı", { s: grade.next.name, n: fmtNumber(grade.next.remaining) })}</p>
            </>
          )}
          <ul className="mt-4 border-t border-[#8a5a22]/40 pt-2">
            {grade.grades.map((g) => {
              const done = now >= BigInt(g.min);
              return (
                <li key={g.name} className="flex items-center justify-between border-b border-[#8a5a22]/25 py-2.5 text-sm last:border-0">
                  <span className="flex items-center gap-3">
                    <span className={`grid h-8 w-8 place-items-center rounded-lg font-black ${done ? "bg-gradient-to-b from-[#ffe28a] to-[#dd9d17] text-[#3a2404]" : "bg-white/10 text-gray-400"}`}>{g.name}</span>
                    <span className="text-gray-200">{t("{n} elmas", { n: short(g.min) })}</span>
                  </span>
                  {done ? <Check size={18} className="text-emerald-400" /> : <span className="text-xs text-gray-500">{t("{n} kaldı", { n: short(BigInt(g.min) - now) })}</span>}
                </li>
              );
            })}
          </ul>
        </section>}
        <section className="rounded-2xl border border-[#8a5a22]/60 bg-[#2a1a0c] p-4">
          <h2 className="mb-3 text-base font-bold text-[#ffdc80]">{t("Bu ayın hedefleri")}</h2>
          <div className="space-y-4">
            {tasks.map((x) => (
              <div key={x.key}>
                <p className="mb-1.5 flex items-center justify-between text-sm">
                  <span>{t(TASK[x.key] ?? x.title)}</span>
                  {x.value >= x.target && <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-400"><Check size={14} /> {t("Tamamlandı")}</span>}
                </p>
                <div className="flex items-center gap-2 text-xs font-semibold text-[#c9a877]">0 <Bar value={x.value} max={x.target} /> {x.target}</div>
                {x.reward && (
                  <div className="mt-2.5">
                    <div className="flex items-center gap-3">
                      <RewardIcons reward={x.reward} dark />
                      <p className="min-w-0 flex-1 text-xs leading-5 text-[#c9a877]">{t("Ödül: {n} günlük çerçeve ve giriş efekti", { n: x.reward.days })}</p>
                      {x.reward.claimed
                        ? <span className="shrink-0 text-xs font-semibold text-emerald-400">{t("Ödül alındı")}</span>
                        : data.role === "owner" && <MiniPill disabled={!x.reward.ready || busy} onClick={() => void claim()}>{t("Ödülü al")}</MiniPill>}
                    </div>
                    <p className="mt-2 text-[11px] leading-4 text-[#9a7f58]">{t("Geçerli yayıncı: telefonu doğrulanmış ve ajansınıza bu ay ilk kez katılmış kişi. Ödül ayda bir kez alınır.")}</p>
                    <div className="mt-2"><Msg msg={msg} /></div>
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      </Body>
    </div>
  );
}

// ---------------- Ajans Duyurusu ----------------

export function AgencyAnnouncement() {
  const { data, error, reload } = useData<Home>(center("/home"));
  const [text, setText] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  if (!data) return <Wait error={error} onRetry={reload} />;
  const { agency, role } = data;
  const owner = role === "owner";
  const can = (owner || (role === "assistant" && agency.assistantsCanAnnounce)) && agency.status === "active";
  const now = agency.announcement ?? "";
  const value = text ?? now;

  async function call(path: string, body: unknown, ok: string) {
    setBusy(true);
    setMsg(null);
    try {
      await api(center(path), { method: "POST", body });
      setMsg({ tone: "ok", text: ok });
      reload();
      return true;
    } catch (e) {
      setMsg({ tone: "error", text: e instanceof Error ? e.message : t("İşlem başarısız.") });
      return false;
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Body sticky={can}>
        <div className="flex items-center justify-between px-1 text-[15px]">
          <label htmlFor="duyuru" className="font-semibold">{t("Ajans Duyurusu")}</label>
          <span className="tabular-nums text-gray-500">{value.length}/200</span>
        </div>
        <textarea
          id="duyuru"
          rows={7}
          maxLength={200}
          disabled={!can}
          dir={value ? "auto" : undefined}
          value={value}
          onChange={(e) => setText(e.target.value)}
          placeholder={t("Ajans Duyurusuna Gir")}
          className="w-full resize-none rounded-2xl border border-[#2a2317] bg-[#15120c] p-4 text-[15px] leading-6 outline-none placeholder:text-gray-600 focus:border-[#f2b92a] disabled:opacity-70"
        />
        {agency.announcementAt && now && <p className="px-1 text-xs text-gray-500">{t("Son değişiklik: {d}", { d: dateText(agency.announcementAt) })}</p>}
        <p className="px-1 text-xs leading-5 text-gray-500">{can ? t("Duyuru, ajansınızdaki bütün yayıncılara bildirim olarak gider.") : t("Duyuruyu ajans sahibi düzenler.")}</p>
        <Msg msg={msg} />
        {can && now && (
          <Pill kind="outline" disabled={busy} onClick={async () => { if (await call("/announcement", { text: "" }, t("Duyuru kaldırıldı."))) setText(""); }}>
            {t("Duyuruyu kaldır")}
          </Pill>
        )}
        {owner && (
          <Panel>
            <div className="flex items-center justify-between gap-4 text-[15px]">
              {t("Asistanlar da duyuru yazabilsin")}
              <Switch
                label={t("Asistanlar da duyuru yazabilsin")}
                on={agency.assistantsCanAnnounce ?? false}
                disabled={busy}
                onChange={(v) => void call("/settings", { assistantsCanAnnounce: v }, t("Kaydedildi."))}
              />
            </div>
          </Panel>
        )}
      </Body>
      {can && (
        <StickyBar>
          <Pill busy={busy} disabled={!value.trim() || value.trim() === now} onClick={async () => { if (await call("/announcement", { text: value.trim() }, t("Duyuru yayınlandı."))) setText(null); }}>
            {t("Onayla")}
          </Pill>
        </StickyBar>
      )}
    </>
  );
}
