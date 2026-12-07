"use client";

import { useEffect, useState } from "react";
import { Trash2 } from "lucide-react";
import { api, fmtDate, fmtNumber } from "@/core/api/api";
import { useApi } from "@/core/api/use-api";
import { Card, ErrorBox, Loading, inputCls } from "@/shared/components/ui";
import { ActionMsg, Field, btnGhost, btnSmall, isFullAdmin, selectCls, useAction } from "@/shared/components/kit";

type Item = { id: string; kind?: "item" | "coin" | "wip"; name: string; imageUrl: string | null; category: string; days: number | null; storeItemId: string | null; coins?: string; wipLevel?: number };
type Level = { level: number; target: string; defaultTarget: string; rewards: { mvp: Item[]; pool: Item[] } };
type Config = { enabled: boolean; selfFuel?: boolean; levels: Level[]; rules: string[] };
type StoreItem = { id: string; category: string; name: string; isActive: boolean };
type Reward = { kind: "item" | "coin" | "wip"; storeItemId?: string; name: string; days?: number; coins?: number; wipLevel?: number };
type Draft = { target: string; mvp: Reward[]; pool: Reward[] };
type Explosion = { id: string; roomName: string | null; level: number; totalFuel: string; createdAt: string; mvpName: string | null; exploderName: string | null; grantCount: number; grants: { userId: string; rank: number; name: string; days: number | null; coins?: string }[] };

const toReward = (x: Item): Reward =>
  x.kind === "coin" ? { kind: "coin", name: "Coin", coins: Number(x.coins) }
  : x.kind === "wip" ? { kind: "wip", name: `WIP ${x.wipLevel}`, wipLevel: x.wipLevel, days: x.days ?? 1 }
  : { kind: "item", storeItemId: x.storeItemId ?? undefined, name: x.name, days: x.days ?? 1 };
const toBody = (r: Reward) =>
  r.kind === "coin" ? { kind: "coin", coins: r.coins } : r.kind === "wip" ? { kind: "wip", wipLevel: r.wipLevel, days: r.days } : { storeItemId: r.storeItemId, days: r.days };
const label = (r: Reward) => (r.kind === "coin" ? `${fmtNumber(String(r.coins))} Coin` : `${r.name} · ${r.days} gün`);

const toDraft = (l: Level): Draft => ({
  target: l.target,
  mvp: l.rewards.mvp.map(toReward),
  pool: l.rewards.pool.map(toReward),
});

/** Roket Patlaması: seviye hedefleri ve otomatik dağıtılan ödüller. Ödül: mağaza eşyası (gün), WIP 5-10 (gün) veya küçük Coin. */
export default function RocketAdmin() {
  const { data, error, loading, reload } = useApi<Config>("/api/admin/rocket/config");
  const store = useApi<{ items: StoreItem[] }>("/api/admin/store/items");
  const hist = useApi<{ items: Explosion[] }>("/api/admin/rocket/explosions");
  const [drafts, setDrafts] = useState<Record<number, Draft>>({});
  const { busy, msg, run } = useAction();
  const admin = isFullAdmin();
  useEffect(() => {
    if (data) setDrafts(Object.fromEntries(data.levels.map((l) => [l.level, toDraft(l)])));
  }, [data]);
  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox message={error} onRetry={reload} />;
  if (!data) return null;
  const items = (store.data?.items ?? []).filter((i) => i.isActive);
  const setD = (lv: number, p: Partial<Draft>) => setDrafts((d) => ({ ...d, [lv]: { ...d[lv], ...p } }));
  const save = (lv: number) =>
    run(`Seviye ${lv} kaydedildi.`, async () => {
      const d = drafts[lv];
      await api("/api/admin/rocket/config", {
        method: "PUT",
        body: { levels: [{ level: lv, target: d.target.replace(/\D/g, ""), mvp: d.mvp.map(toBody), pool: d.pool.map(toBody) }] },
      });
      reload();
    });
  const toggle = (enabled: boolean) =>
    run(enabled ? "Roket açıldı." : "Roket kapatıldı.", async () => {
      await api("/api/admin/rocket/enabled", { method: "PUT", body: { enabled } });
      reload();
    });
  const toggleSelf = (selfFuel: boolean) =>
    run(selfFuel ? "Kendine hediye artık yakıt sayılıyor." : "Kendine hediye artık yakıt sayılmıyor.", async () => {
      await api("/api/admin/rocket/self-fuel", { method: "PUT", body: { selfFuel } });
      reload();
    });
  return (
    <div className="space-y-4">
      <Card
        title="Oda Roketi"
        subtitle="Odaya gönderilen hediyeler yakıt olur; roket patlayınca ödüller kullanıcılara OTOMATİK verilir. Ödül: mağaza eşyası (gün sayısı ayarlanır), WIP 5-10 (gün) ve küçük Coin. Coin ödülünü yalnızca işletme sahibi değiştirir."
        action={
          <label className="flex items-center gap-2 text-sm text-gray-300">
            <input type="checkbox" className="h-4 w-4 accent-[#d7b56d]" checked={data.enabled} disabled={busy || !admin} onChange={(x) => toggle(x.target.checked)} />
            Açık (acil kapatma)
          </label>
        }
      >
        <label className="mb-3 flex items-center gap-2 text-sm text-gray-300">
          <input type="checkbox" className="h-4 w-4 accent-[#d7b56d]" checked={data.selfFuel !== false} disabled={busy || !admin} onChange={(x) => toggleSelf(x.target.checked)} />
          Kendine gönderilen hediye de yakıt sayılsın
        </label>
        {!admin && <p className="mb-3 text-xs text-amber-300">Bu bölümü yalnızca yönetici değiştirebilir.</p>}
        <ul className="list-disc space-y-1 pl-5 text-xs text-gray-400">
          {data.rules.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
        <ActionMsg msg={msg} />
      </Card>
      {data.levels.map((l) => {
        const d = drafts[l.level];
        if (!d) return null;
        return (
          <Card key={l.level} title={`Seviye ${l.level}`} subtitle={`Varsayılan hedef: ${fmtNumber(l.defaultTarget)}`}>
            <div className="space-y-4">
              <Field label="Hedef yakıt (hediye değeri)">
                <input className={inputCls} inputMode="numeric" disabled={!admin} value={d.target} onChange={(x) => setD(l.level, { target: x.target.value.replace(/\D/g, "") })} />
              </Field>
              <div className="grid gap-3 lg:grid-cols-2">
                <RewardList title="MVP ödülü (en çok yakıt veren)" list={d.mvp} items={items} disabled={!admin} onChange={(mvp) => setD(l.level, { mvp })} />
                <RewardList title="Havuz (ilk 3 kesin, diğerleri rastgele)" list={d.pool} items={items} disabled={!admin} onChange={(pool) => setD(l.level, { pool })} />
              </div>
              {admin && (
                <button type="button" className={btnGhost} disabled={busy || !d.target || d.target === "0"} onClick={() => save(l.level)}>
                  Kaydet
                </button>
              )}
            </div>
          </Card>
        );
      })}
      <Card title="Son patlamalar" subtitle="Otomatik verilen ödüller burada izlenir.">
        {(hist.data?.items ?? []).length === 0 && <p className="text-sm text-gray-500">Henüz patlama yok.</p>}
        <ul className="space-y-2 text-sm text-gray-200">
          {(hist.data?.items ?? []).map((e) => (
            <li key={e.id} className="rounded-xl border border-[#30291e] p-3">
              <div>
                LV{e.level} · {e.roomName ?? "Oda"} · patlatan: {e.exploderName ?? "-"} · MVP: {e.mvpName ?? "-"} · {fmtNumber(e.totalFuel)} yakıt
              </div>
              <div className="text-xs text-gray-500">
                {fmtDate(e.createdAt)} · {e.grantCount} ödül verildi{e.grants.length ? `: ${e.grants.map((g) => `${g.rank}. ${g.coins ? `${g.coins} Coin` : `${g.name} (${g.days} gün)`}`).join(", ")}` : ""}
              </div>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

function RewardList({ title, list, items, disabled, onChange }: { title: string; list: Reward[]; items: StoreItem[]; disabled: boolean; onChange: (l: Reward[]) => void }) {
  const [sel, setSel] = useState("");
  const [days, setDays] = useState("3");
  const [kind, setKind] = useState<"item" | "coin" | "wip">("item");
  const [coins, setCoins] = useState("100");
  const [wip, setWip] = useState("5");
  const picked = items.find((i) => i.id === sel);
  return (
    <div className="rounded-xl border border-[#30291e] p-3">
      <div className="mb-2 text-sm font-semibold text-[#d7b56d]">{title}</div>
      {list.length === 0 && <p className="text-xs text-gray-500">Ödül yok.</p>}
      <ul className="space-y-1">
        {list.map((r, i) => (
          <li key={`${r.kind}-${r.storeItemId ?? r.wipLevel ?? r.coins}-${i}`} className="flex items-center justify-between gap-2 text-sm text-gray-200">
            {label(r)}
            {!disabled && (
              <button type="button" aria-label="Kaldır" className={btnSmall} onClick={() => onChange(list.filter((_, j) => j !== i))}>
                <Trash2 size={12} />
              </button>
            )}
          </li>
        ))}
      </ul>
      {!disabled && list.length < 12 && (
        <div className="mt-3 space-y-2">
          <select className={`${selectCls} w-full`} value={kind} onChange={(x) => setKind(x.target.value as "item" | "coin" | "wip")}>
            <option value="item">Mağaza eşyası (çerçeve, baloncuk, arka plan…)</option>
            <option value="wip">WIP (5-10)</option>
            <option value="coin">Coin (yalnız işletme sahibi)</option>
          </select>
          {kind === "item" && (
            <select className={`${selectCls} w-full`} value={sel} onChange={(x) => setSel(x.target.value)}>
              <option value="">Mağaza eşyası seçin</option>
              {items.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name} ({i.category})
                </option>
              ))}
            </select>
          )}
          {kind === "wip" && (
            <select className={`${selectCls} w-full`} value={wip} onChange={(x) => setWip(x.target.value)}>
              {[5, 6, 7, 8, 9, 10].map((n) => (
                <option key={n} value={n}>
                  WIP {n}
                </option>
              ))}
            </select>
          )}
          {kind === "coin" ? (
            <input className={inputCls} inputMode="numeric" value={coins} onChange={(x) => setCoins(x.target.value.replace(/\D/g, ""))} placeholder="Coin (1-100000)" />
          ) : (
            <input className={inputCls} inputMode="numeric" value={days} onChange={(x) => setDays(x.target.value.replace(/\D/g, ""))} placeholder="Gün (1-365)" />
          )}
          <button
            type="button"
            className={btnSmall}
            disabled={kind === "coin" ? !(Number(coins) >= 1 && Number(coins) <= 100000) : !(Number(days) >= 1 && Number(days) <= 365) || (kind === "item" && !picked)}
            onClick={() => {
              if (kind === "coin") onChange([...list, { kind: "coin", name: "Coin", coins: Number(coins) }]);
              else if (kind === "wip") onChange([...list, { kind: "wip", name: `WIP ${wip}`, wipLevel: Number(wip), days: Number(days) }]);
              else if (picked) onChange([...list, { kind: "item", storeItemId: picked.id, name: picked.name, days: Number(days) }]);
              setSel("");
            }}
          >
            Ödül ekle
          </button>
        </div>
      )}
    </div>
  );
}
