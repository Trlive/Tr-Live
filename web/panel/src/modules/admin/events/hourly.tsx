"use client";

import { useEffect, useState } from "react";
import { Trash2 } from "lucide-react";
import { api, fmtDate, fmtNumber } from "@/core/api/api";
import { useApi } from "@/core/api/use-api";
import { Card, Empty, ErrorBox, Loading, inputCls, tableCls, tableWrap, tdCls, thCls } from "@/shared/components/ui";
import { ActionMsg, Field, btnGhost, btnSmall, isFullAdmin, selectCls, useAction } from "@/shared/components/kit";

type TierItem = { category: string; itemKey: string; name: string; hours: number };
type Tier = { from: number; to: number; badgeHours: number; items: TierItem[] };
type Champion = { pinMinutes: number; hostHours: number; rewardHours: number; supporterRanks: number; coinAmount: number; coinMinTotal: number };
type Config = { enabled: boolean; minTotal: number | string; tiers: Tier[]; champion?: Champion };
type Grantable = { key: string; name: string; wip: boolean };
type Entry = { rank: number; total: string; badgeUntil: string | null; user: { id: string; displayName?: string; publicId?: string } | null };

/**
 * Saatlik sıralama. Varsayılan: YALNIZ GÖRÜNTÜ (liste + geri sayım + geçen saatin sonucu).
 * Ödül açıkken: kademe eşyaları + şampiyon seti (1. yayıncı ve ilk destekçiler) + eşik aşılırsa Coin ödülü.
 * Coin ayarlarını yalnız owner değiştirebilir (sunucu ve veritabanı tetikleyicisi korur).
 */
export default function HourlyRankAdmin() {
  const { data, error, loading, reload } = useApi<{ config: Config; itemKinds: Record<string, string>; hours: string[] }>("/api/admin/hourly-ranking");
  const [tiers, setTiers] = useState<Tier[]>([]);
  const [minTotal, setMinTotal] = useState("1");
  const { busy, msg, run } = useAction();
  const admin = isFullAdmin();
  useEffect(() => {
    if (data) {
      setTiers(data.config.tiers.map((t) => ({ ...t, items: t.items.map((i) => ({ category: i.category, itemKey: i.itemKey, name: i.name, hours: i.hours })) })));
      setMinTotal(String(data.config.minTotal));
    }
  }, [data]);
  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox message={error} onRetry={reload} />;
  if (!data) return null;
  const put = (label: string, body: Record<string, unknown>) =>
    run(label, async () => {
      await api("/api/admin/hourly-ranking", { method: "PUT", body });
      reload();
    });
  const setT = (i: number, p: Partial<Tier>) => setTiers((ts) => ts.map((t, k) => (k === i ? { ...t, ...p } : t)));
  const saveTiers = () =>
    put("Ödül kademeleri kaydedildi.", {
      minTotal: minTotal.replace(/\D/g, "") || "1",
      tiers: tiers.map((t) => ({ from: t.from, to: t.to, badgeHours: t.badgeHours, items: t.items.map((i) => ({ category: i.category, itemKey: i.itemKey, hours: i.hours })) })),
    });
  // Kademeler 1. sıradan boşluksuz gider: bir kademenin "bitiş"i değişince sonrakilerin başlangıcı kayar.
  const setTo = (i: number, to: number) =>
    setTiers((ts) => {
      const out = ts.map((t) => ({ ...t }));
      out[i].to = Math.max(out[i].from, Math.min(10, to));
      for (let k = i + 1; k < out.length; k++) {
        out[k].from = out[k - 1].to + 1;
        if (out[k].to < out[k].from) out[k].to = out[k].from;
      }
      return out.filter((t) => t.from <= 10).map((t) => ({ ...t, to: Math.min(10, t.to) }));
    });
  const last = tiers[tiers.length - 1];
  return (
    <div className="space-y-4">
      <Card
        title="Saatlik sıralama"
        subtitle="Uygulamadaki Sıralama ekranında 'Saatlik' sekmesi: o saatin en çok hediye alan yayıncıları ve gönderen destekçileri, geri sayım ve geçen saatin sonucu. Ödül açıkken her saat sonunda otomatik dağıtılır; kapalıyken yalnız görüntüdür."
        action={
          <label className="flex items-center gap-2 text-sm text-gray-300">
            <input
              type="checkbox"
              className="h-4 w-4 accent-[#d7b56d]"
              checked={data.config.enabled}
              disabled={busy || !admin}
              onChange={(x) => put(x.target.checked ? "Saatlik ödüller açıldı." : "Saatlik ödüller kapatıldı (yalnız görüntü).", { enabled: x.target.checked })}
            />
            Ödül ver
          </label>
        }
      >
        <p className="mb-3 text-sm text-gray-400">
          {data.config.enabled
            ? "Ödül AÇIK: her saat bitince ilk 10'a giren kullanıcılara aşağıdaki rozet ve eşyalar otomatik verilir (aynı saat iki kez ödüllendirilmez)."
            : "Ödül KAPALI: sıralama yalnız görüntülenir. Sonuçlar yine kaydedilir, kimseye bir şey verilmez."}{" "}
        </p>
        <div className="mb-4 max-w-xs">
          <Field label="Ödül için en düşük saatlik puan">
            <input className={inputCls} inputMode="numeric" value={minTotal} disabled={!admin} onChange={(e) => setMinTotal(e.target.value)} />
          </Field>
        </div>
        <div className="space-y-3">
          {tiers.map((t, i) => (
            <TierEditor
              key={i}
              tier={t}
              kinds={data.itemKinds}
              disabled={!admin}
              onTo={(to) => setTo(i, to)}
              onChange={(p) => setT(i, p)}
              onRemove={tiers.length > 1 && i === tiers.length - 1 ? () => setTiers((ts) => ts.slice(0, -1)) : undefined}
            />
          ))}
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {last && last.to < 10 && (
            <button className={btnGhost} disabled={!admin} onClick={() => setTiers((ts) => [...ts, { from: last.to + 1, to: 10, badgeHours: 6, items: [] }])}>
              Kademe ekle ({last.to + 1}–10)
            </button>
          )}
          <button className={btnSmall} disabled={busy || !admin} onClick={saveTiers}>
            Kaydet
          </button>
        </div>
        <ActionMsg msg={msg} />
      </Card>
      <ChampionCard value={data.config.champion} disabled={busy || !admin} onSave={(champion) => put("Şampiyon ödülleri kaydedildi.", { champion })} />
      <Results hours={data.hours} />
    </div>
  );
}

const CHAMPION_FIELDS: { key: keyof Champion; label: string }[] = [
  { key: "pinMinutes", label: "1. yayıncının odası listede üstte (dakika)" },
  { key: "hostHours", label: "Yayıncı ödülünün süresi (saat): set, kartlar, rozet, kademe eşyası" },
  { key: "rewardHours", label: "Destekçi seti süresi (saat)" },
  { key: "supporterRanks", label: "Set verilen destekçi sayısı (ilk N)" },
  { key: "coinAmount", label: "Coin ödülü (1. yayıncı ve 1. destekçi) — yalnız owner" },
  { key: "coinMinTotal", label: "Coin için en düşük saatlik puan — yalnız owner" },
];

/** 1. yayıncı: cinsiyete göre pembe/mavi çerçeve + sohbet balonu + rozet, özel profil ve oda kartı. İlk N destekçi: çerçeve + balon + rozet. */
function ChampionCard({ value, disabled, onSave }: { value?: Champion; disabled: boolean; onSave: (c: Champion) => void }) {
  const [form, setForm] = useState<Record<keyof Champion, string>>({ pinMinutes: "", hostHours: "", rewardHours: "", supporterRanks: "", coinAmount: "", coinMinTotal: "" });
  useEffect(() => {
    if (value) setForm(Object.fromEntries(CHAMPION_FIELDS.map((f) => [f.key, String(value[f.key])])) as Record<keyof Champion, string>);
  }, [value]);
  if (!value) return null;
  return (
    <Card
      title="Şampiyon ödülleri"
      subtitle="Saat bitince 1. yayıncıya cinsiyetine göre pembe/mavi çerçeve, sohbet balonu ve rozet ile özel profil kartı ve oda kartı; ilk destekçilere çerçeve, balon ve rozet verilir. Eşya yuvası boşsa otomatik takılır. Ödül kapalıyken hiçbiri verilmez."
    >
      <div className="grid gap-3 sm:grid-cols-2">
        {CHAMPION_FIELDS.map((f) => (
          <Field key={f.key} label={f.label}>
            <input className={inputCls} inputMode="numeric" value={form[f.key]} disabled={disabled} onChange={(e) => setForm((s) => ({ ...s, [f.key]: e.target.value.replace(/\D/g, "") }))} />
          </Field>
        ))}
      </div>
      <p className="mt-2 text-xs text-gray-400">Coin ödülü: saatlik puanı en düşük değeri geçen 1. yayıncıya ve 1. destekçiye bir kez yazılır, cüzdan geçmişinde görünür.</p>
      <button className={`${btnSmall} mt-3`} disabled={disabled} onClick={() => onSave(Object.fromEntries(CHAMPION_FIELDS.map((f) => [f.key, Number(form[f.key]) || 0])) as Champion)}>
        Kaydet
      </button>
    </Card>
  );
}

function TierEditor({ tier, kinds, disabled, onTo, onChange, onRemove }: { tier: Tier; kinds: Record<string, string>; disabled: boolean; onTo: (to: number) => void; onChange: (p: Partial<Tier>) => void; onRemove?: () => void }) {
  const [cat, setCat] = useState(Object.keys(kinds)[0] ?? "frame");
  const [key, setKey] = useState("");
  const [hours, setHours] = useState("24");
  const list = useApi<{ items: Grantable[] }>(`/api/admin/grantables?category=${encodeURIComponent(cat)}`);
  const options = (list.data?.items ?? []).filter((x) => !x.wip);
  const add = () => {
    const it = options.find((o) => o.key === key);
    const h = Number(hours.replace(/\D/g, ""));
    if (!it || !h) return;
    onChange({ items: [...tier.items, { category: cat, itemKey: it.key, name: it.name, hours: Math.min(720, h) }] });
    setKey("");
  };
  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.02] p-3">
      <div className="flex flex-wrap items-end gap-3">
        <div className="text-sm font-semibold text-[#d7b56d]">{tier.from === tier.to ? `${tier.from}. sıra` : `${tier.from}–${tier.to}. sıra`}</div>
        <Field label="Bitiş sırası">
          <select className={selectCls} value={tier.to} disabled={disabled} onChange={(e) => onTo(Number(e.target.value))}>
            {Array.from({ length: 10 - tier.from + 1 }, (_, k) => tier.from + k).map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Rozet süresi (saat, 0 = rozet yok; yayıncıda en çok yayıncı ödülü süresi)">
          <input className={inputCls} inputMode="numeric" value={tier.badgeHours} disabled={disabled} onChange={(e) => onChange({ badgeHours: Math.min(168, Number(e.target.value.replace(/\D/g, "")) || 0) })} />
        </Field>
        {onRemove && (
          <button className={btnGhost} disabled={disabled} onClick={onRemove} title="Kademeyi sil">
            <Trash2 size={14} />
          </button>
        )}
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        {tier.items.length === 0 && <span className="text-xs text-gray-500">Eşya ödülü yok.</span>}
        {tier.items.map((it, k) => (
          <span key={k} className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2 py-1 text-xs text-gray-200">
            {kinds[it.category] ?? it.category}: {it.name} · {it.hours} sa
            {!disabled && (
              <button onClick={() => onChange({ items: tier.items.filter((_, j) => j !== k) })} title="Kaldır">
                <Trash2 size={12} />
              </button>
            )}
          </span>
        ))}
      </div>
      {tier.items.length < 3 && !disabled && (
        <div className="mt-2 flex flex-wrap items-end gap-2">
          <select className={selectCls} value={cat} onChange={(e) => { setCat(e.target.value); setKey(""); }}>
            {Object.entries(kinds).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
          <select className={selectCls} value={key} onChange={(e) => setKey(e.target.value)}>
            <option value="">{options.length ? "Eşya seç" : "Bu türde eşya yok"}</option>
            {options.map((o) => (
              <option key={o.key} value={o.key}>
                {o.name}
              </option>
            ))}
          </select>
          <input className={`${inputCls} w-24`} inputMode="numeric" value={hours} onChange={(e) => setHours(e.target.value)} placeholder="saat" />
          <button className={btnGhost} disabled={!key} onClick={add}>
            Ekle
          </button>
        </div>
      )}
    </div>
  );
}

function Results({ hours }: { hours: string[] }) {
  const [kind, setKind] = useState<"receivers" | "senders">("receivers");
  const [hour, setHour] = useState(hours[0] ?? "");
  const r = useApi<{ hour: string | null; entries: Entry[] }>(`/api/admin/hourly-ranking/results?kind=${kind}${hour ? `&hour=${encodeURIComponent(hour)}` : ""}`);
  return (
    <Card title="Saat sonuçları" subtitle="Biten her saatin ilk 10'u (sunucu kaydı). Puan = o saatte alınan/gönderilen hediye değeri.">
      <div className="mb-3 flex flex-wrap gap-2">
        <select className={selectCls} value={kind} onChange={(e) => setKind(e.target.value as "receivers" | "senders")}>
          <option value="receivers">Yayıncılar (alan)</option>
          <option value="senders">Destekçiler (gönderen)</option>
        </select>
        <select className={selectCls} value={hour} onChange={(e) => setHour(e.target.value)}>
          {hours.length === 0 && <option value="">Henüz biten saat yok</option>}
          {hours.map((h) => (
            <option key={h} value={h}>
              {fmtDate(h)}
            </option>
          ))}
        </select>
      </div>
      {r.loading && !r.data ? (
        <Loading />
      ) : r.error ? (
        <ErrorBox message={r.error} onRetry={r.reload} />
      ) : !r.data?.entries.length ? (
        <Empty title="Bu saatte sıralama oluşmadı." />
      ) : (
        <div className={tableWrap}>
          <table className={tableCls}>
            <thead>
              <tr>
                <th className={thCls}>Sıra</th>
                <th className={thCls}>Kullanıcı</th>
                <th className={thCls}>Puan</th>
                <th className={thCls}>Rozet bitişi</th>
              </tr>
            </thead>
            <tbody>
              {r.data.entries.map((e) => (
                <tr key={e.rank}>
                  <td className={tdCls}>{e.rank}</td>
                  <td className={tdCls}>{e.user ? `${e.user.displayName ?? ""} ${e.user.publicId ? `(${e.user.publicId})` : ""}` : "—"}</td>
                  <td className={tdCls}>{fmtNumber(e.total)}</td>
                  <td className={tdCls}>{e.badgeUntil ? fmtDate(e.badgeUntil) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
