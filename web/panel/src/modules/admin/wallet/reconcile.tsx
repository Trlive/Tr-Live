"use client";

import { useState } from "react";
import { api, fmtDate, fmtMoney, fmtNumber } from "@/core/api/api";
import { useApi } from "@/core/api/use-api";
import { Badge, Card, Empty, ErrorBox, Loading, StatCard, inputCls, tableCls, tableWrap, tdCls, thCls } from "@/shared/components/ui";
import { ActionMsg, UserLink, btnSmall, useAction, type Brief } from "@/shared/components/kit";

type Run = {
  id: string; startedAt: string; finishedAt: string | null; usersChecked: number; usersNew: number;
  mismatches: number; coinDiff: string; diamondDiff: string; totalCoins: string; totalDiamonds: string;
  usdDiff: string; totalUsd: string; dealersChecked: number; dealerMismatches: number; dealerDiff: string;
  totalDealerCoins: string; dealerUnknownRows: number;
  manual: boolean; failed: boolean; note: string | null;
};
type Item = {
  id: string; runId: string; coinDiff: string; diamondDiff: string; coins: string; diamonds: string;
  usdDiff: string; usd: string | null;
  resolved: boolean; resolveNote: string | null; resolvedAt: string | null; createdAt: string; user: Brief;
};
type DealerItem = {
  id: string; runId: string; coinDiff: string; balance: string; unknownRows: number;
  resolved: boolean; resolveNote: string | null; resolvedAt: string | null; createdAt: string; dealer: { id: string; name: string };
};

const diff = (v: string) => {
  if (v === "0") return <span className="text-gray-600">0</span>;
  const neg = v.startsWith("-");
  return <span className={neg ? "text-red-300" : "text-amber-300"}>{neg ? "" : "+"}{fmtNumber(v)}</span>;
};
/** Fasulye kuruş cinsinden tutulur (users.usd_cents); 100 = 1 Fasulye. */
const bean = (cents: unknown) => fmtMoney(cents, "USD").replace("$", "");
const beanDiff = (v: string) => {
  if (v === "0") return <span className="text-gray-600">0</span>;
  const neg = v.startsWith("-");
  return <span className={neg ? "text-red-300" : "text-amber-300"}>{neg ? "-" : "+"}{bean(neg ? v.slice(1) : v)}</span>;
};

/**
 * Mutabakat: her kullanıcı için "bakiyedeki değişim = işlem defterindeki toplam" eşitliği denetlenir (Coin, Elmas,
 * Fasulye); her bayi için de stok değişimi bayi işlem kayıtlarıyla karşılaştırılır.
 * Fark çıkması, bir yerde bakiyenin defter yazılmadan değiştiği (ya da tersi) anlamına gelir.
 */
export default function Reconcile() {
  const { data, error, loading, reload } = useApi<{
    last: Run | null; openItems: number; openDealerItems: number; runs: Run[]; items: Item[]; dealerItems: DealerItem[];
  }>("/api/admin/finance/reconcile");
  const { busy, msg, run } = useAction();
  const [note, setNote] = useState<Record<string, string>>({});

  const start = () =>
    run("Mutabakat çalıştı.", async () => {
      const r = await api<{ mismatches: number; usersChecked: number; dealerMismatches: number; dealersChecked: number }>(
        "/api/admin/finance/reconcile/run", { method: "POST" });
      reload();
      if (r.mismatches > 0 || r.dealerMismatches > 0) {
        throw new Error(`${r.usersChecked} kullanıcı ve ${r.dealersChecked} bayi denetlendi: ${r.mismatches} kullanıcıda, ${r.dealerMismatches} bayide fark bulundu.`);
      }
    });

  const last = data?.last ?? null;
  const openAll = (data?.openItems ?? 0) + (data?.openDealerItems ?? 0);
  const healthy = last && !last.failed && last.mismatches === 0 && last.dealerMismatches === 0 && openAll === 0;
  const resolveBtn = (path: string, id: string) => (
    <div className="flex items-center gap-2">
      <input
        className={`${inputCls} h-8 w-40 text-xs`}
        placeholder="Sebep / bulgu"
        value={note[path + id] ?? ""}
        onChange={(e) => setNote({ ...note, [path + id]: e.target.value })}
      />
      <button
        type="button"
        disabled={busy}
        className={btnSmall}
        onClick={() => run("Kayıt kapatıldı.", async () => {
          await api(`/api/admin/finance/reconcile/${path}/${id}/resolve`, { method: "POST", body: { note: note[path + id] || null } });
          reload();
        })}
      >
        Kapat
      </button>
    </div>
  );

  return (
    <div className="space-y-4">
      {data && (openAll > 0 || last?.failed) && (
        <div className="rounded-lg border border-[#7a2b2b] bg-[#2a1212] p-3 text-sm text-[#ffb4b4]">
          <b>Dikkat:</b>{" "}
          {last?.failed
            ? `Son mutabakat çalışması hata verdi${last.note ? `: ${last.note}` : "."}`
            : `${[data.openItems ? `${data.openItems} kullanıcıda` : "", data.openDealerItems ? `${data.openDealerItems} bayide` : ""].filter(Boolean).join(" ve ")} kapatılmamış bakiye farkı var. Her fark, bakiyenin işlem defteri yazılmadan değiştiği anlamına gelir; incelenmeden kapatılmamalı.`}
        </div>
      )}

      <Card
        title="Mutabakat"
        subtitle="Bakiye ile işlem defteri her gün karşılaştırılır. Fark = bir yerde kayıtsız para hareketi."
        action={
          <button type="button" disabled={busy} className={btnSmall} onClick={start}>
            Şimdi çalıştır
          </button>
        }
      >
        {loading && !data && <Loading />}
        {error && <ErrorBox message={error} onRetry={reload} />}
        {data && (
          <>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <StatCard
                label="Son durum"
                value={healthy ? "Temiz" : last ? "Fark var" : "Henüz çalışmadı"}
                tone={healthy ? "green" : last ? "red" : undefined}
                note={last ? fmtDate(last.startedAt) : "Günde bir kez otomatik çalışır"}
              />
              <StatCard label="Açık fark" value={fmtNumber(openAll)} tone={openAll ? "red" : "green"} note={data.openDealerItems ? `${fmtNumber(data.openDealerItems)} bayi kaydı dahil` : "çözülmemiş kayıt"} />
              <StatCard label="Denetlenen" value={last ? fmtNumber(last.usersChecked) : "—"} note={last ? `${fmtNumber(last.dealersChecked)} bayi · ${fmtNumber(last.usersNew)} yeni taban` : ""} />
              <StatCard label="Toplam Coin" value={last ? fmtNumber(last.totalCoins) : "—"} tone="gold" note={last ? `${fmtNumber(last.totalDiamonds)} Elmas · ${bean(last.totalUsd)} Fasulye · ${fmtNumber(last.totalDealerCoins)} bayi stoğu` : ""} />
            </div>
            {last && last.dealerUnknownRows > 0 && (
              <p className="mt-3 text-xs text-amber-300">
                Bayi işlem kayıtlarında tanınmayan {fmtNumber(last.dealerUnknownRows)} satır var. Bu satırların stoğa etkisi bilinmediği için ilgili bayi fark listesine alındı.
              </p>
            )}
            <p className="mt-3 text-xs leading-relaxed text-gray-500">
              Denetlenen eşitlik, kullanıcı başına (Coin, Elmas, Fasulye) ve bayi başına (stok):{" "}
              <code>bakiye farkı = defterdeki toplam</code>. İki taraf da tek
              sorguda okunur, bu yüzden sorgu sürerken yapılan hediye yanlış alarm üretmez. Fark bulunursa mali
              denetim günlüğüne de yazılır ve siz kapatana kadar her çalışmada görünmeye devam eder.
            </p>
          </>
        )}
        <ActionMsg msg={msg} />
      </Card>

      {data && data.items.length > 0 && (
        <Card title="Farklar" subtitle="İncelenip kapatılmayı bekleyen ve geçmişte kapatılmış kayıtlar">
          <div className={tableWrap}>
            <table className={tableCls}>
              <thead>
                <tr>
                  <th className={thCls}>Kullanıcı</th>
                  <th className={`${thCls} text-right`}>Coin farkı</th>
                  <th className={`${thCls} text-right`}>Elmas farkı</th>
                  <th className={`${thCls} text-right`}>Fasulye farkı</th>
                  <th className={`${thCls} text-right`}>Güncel bakiye</th>
                  <th className={thCls}>Bulundu</th>
                  <th className={thCls}>Durum</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((i) => (
                  <tr key={i.id} className={i.resolved ? "opacity-50" : ""}>
                    <td className={tdCls}><UserLink user={i.user} /></td>
                    <td className={`${tdCls} text-right`}>{diff(i.coinDiff)}</td>
                    <td className={`${tdCls} text-right`}>{diff(i.diamondDiff)}</td>
                    <td className={`${tdCls} text-right`}>{beanDiff(i.usdDiff ?? "0")}</td>
                    <td className={`${tdCls} text-right text-gray-400`}>{fmtNumber(i.coins)}</td>
                    <td className={`${tdCls} text-xs text-gray-500`}>{fmtDate(i.createdAt)}</td>
                    <td className={tdCls}>
                      {i.resolved ? (
                        <span className="text-xs text-gray-500" title={i.resolveNote ?? ""}>Kapatıldı{i.resolveNote ? ` · ${i.resolveNote}` : ""}</span>
                      ) : resolveBtn("items", i.id)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {data && data.dealerItems.length > 0 && (
        <Card title="Bayi stok farkları" subtitle="Bayi stoğundaki değişim ile bayi işlem kayıtları tutmuyor">
          <div className={tableWrap}>
            <table className={tableCls}>
              <thead>
                <tr>
                  <th className={thCls}>Bayi</th>
                  <th className={`${thCls} text-right`}>Coin farkı</th>
                  <th className={`${thCls} text-right`}>Tanınmayan kayıt</th>
                  <th className={`${thCls} text-right`}>Güncel stok</th>
                  <th className={thCls}>Bulundu</th>
                  <th className={thCls}>Durum</th>
                </tr>
              </thead>
              <tbody>
                {data.dealerItems.map((i) => (
                  <tr key={i.id} className={i.resolved ? "opacity-50" : ""}>
                    <td className={tdCls}>{i.dealer.name}</td>
                    <td className={`${tdCls} text-right`}>{diff(i.coinDiff)}</td>
                    <td className={`${tdCls} text-right`}>{i.unknownRows ? <Badge tone="red">{i.unknownRows}</Badge> : <span className="text-gray-600">0</span>}</td>
                    <td className={`${tdCls} text-right text-gray-400`}>{fmtNumber(i.balance)}</td>
                    <td className={`${tdCls} text-xs text-gray-500`}>{fmtDate(i.createdAt)}</td>
                    <td className={tdCls}>
                      {i.resolved ? (
                        <span className="text-xs text-gray-500" title={i.resolveNote ?? ""}>Kapatıldı{i.resolveNote ? ` · ${i.resolveNote}` : ""}</span>
                      ) : resolveBtn("dealer-items", i.id)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {data && (
        <Card title="Çalışma geçmişi" subtitle="Son 30 mutabakat">
          {data.runs.length === 0 && <Empty title="Henüz çalışmadı" />}
          {data.runs.length > 0 && (
            <div className={tableWrap}>
              <table className={tableCls}>
                <thead>
                  <tr>
                    <th className={thCls}>Zaman</th>
                    <th className={`${thCls} text-right`}>Denetlenen</th>
                    <th className={`${thCls} text-right`}>Fark</th>
                    <th className={`${thCls} text-right`}>Coin farkı</th>
                    <th className={`${thCls} text-right`}>Bayi farkı</th>
                    <th className={thCls}>Tür</th>
                  </tr>
                </thead>
                <tbody>
                  {data.runs.map((r) => (
                    <tr key={r.id}>
                      <td className={`${tdCls} text-xs`}>{fmtDate(r.startedAt)}</td>
                      <td className={`${tdCls} text-right`}>{fmtNumber(r.usersChecked)}</td>
                      <td className={`${tdCls} text-right`}>
                        {r.failed ? <Badge tone="red">Hata</Badge> : r.mismatches ? <Badge tone="red">{r.mismatches}</Badge> : <Badge tone="green">0</Badge>}
                      </td>
                      <td className={`${tdCls} text-right`}>{diff(r.coinDiff)}</td>
                      <td className={`${tdCls} text-right`}>
                        {r.failed ? "—" : r.dealerMismatches ? <Badge tone="red">{r.dealerMismatches}</Badge> : <Badge tone="green">0</Badge>}
                      </td>
                      <td className={`${tdCls} text-xs text-gray-500`}>{r.manual ? "Elle" : "Otomatik"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
