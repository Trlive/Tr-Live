"use client";

import { useState } from "react";
import { fmtDate, fmtNumber } from "@/core/api/api";
import { useApi } from "@/core/api/use-api";
import { Badge, Card, Empty, ErrorBox, Loading, StatCard, inputCls, tableCls, tableWrap, tdCls, thCls } from "@/shared/components/ui";
import { UserLink, btnSmall, selectCls, type Brief } from "@/shared/components/kit";

// ETKİNLİK İŞLEMLERİ — Mali Kayıtlar'dan AYRI bölüm. Etkinlik (oyun) turlarının harcama/kazanç/iade kayıtları ayrı
// `activity_ledger` defterindedir (tek Coin bakiyesini hareket ettirir ama wallet_transactions'a yazılmaz). Bu sayfa
// yalnızca okur: etkinlik bazında özet, günlük/aylık mutabakat, en etkin oyuncular ve filtreli tur geçmişi.

type SummaryRow = {
  activity: string; provider: string | null; players: number; spend_rounds: number; win_rounds: number;
  reversal_rounds: number; errored: number; spent: string; won: string; refunded: string; net: string; last_at: string | null;
};
type Totals = { rounds: number; players: number; spent: string; won: string; reversed: string; net: string };
type UserRow = { user: Brief; balance: string; rounds: number; spent: string; won: string; net: string };
type LedgerRow = {
  id: string; type: string; activity: string; provider: string | null; amount: string; balanceAfter: string;
  txId: string; roundId: string | null; status: string; metadata: unknown; createdAt: string; user: Brief | null;
};

const TYPE_LABEL: Record<string, string> = { spend: "Harcama", win: "Kazanç", refund: "İade", cancel: "İptal" };
const TYPE_TONE: Record<string, "red" | "green" | "gold" | "gray"> = { spend: "red", win: "green", refund: "gold", cancel: "gray" };

/** Net tutar: negatif (oyuncudan platforma) kırmızı, pozitif (oyuncuya) sarı. */
const net = (v: string) => {
  if (!v || v === "0") return <span className="text-gray-600">0</span>;
  const neg = v.startsWith("-");
  return <span className={neg ? "text-red-300" : "text-amber-300"}>{neg ? "" : "+"}{fmtNumber(v)}</span>;
};

function TotalsCard({ label, t, tone }: { label: string; t: Totals | undefined; tone?: "gold" }) {
  return (
    <StatCard
      label={label}
      value={t ? net(t.net) : "—"}
      tone={tone}
      note={t ? `${fmtNumber(t.rounds)} tur · ${fmtNumber(t.players)} oyuncu · −${fmtNumber(t.spent)} / +${fmtNumber(t.won)}` : ""}
    />
  );
}

export default function ActivityLedger() {
  const [tab, setTab] = useState<"ozet" | "hareketler">("ozet");
  const [period, setPeriod] = useState("");

  const recon = useApi<{ day: Totals; month: Totals; all: Totals }>("/api/admin/activity/reconcile");
  const sumPath = `/api/admin/activity/summary${/^\d{4}-\d{2}$/.test(period) ? `?period=${period}` : ""}`;
  const summary = useApi<{ period: string | null; items: SummaryRow[] }>(tab === "ozet" ? sumPath : null);
  const users = useApi<{ page: number; hasMore: boolean; items: UserRow[] }>(tab === "ozet" ? "/api/admin/activity/users?page=1" : null);

  // Hareketler sekmesi filtreleri.
  const [fActivity, setFActivity] = useState("");
  const [fType, setFType] = useState("");
  const [fErrored, setFErrored] = useState(false);
  const [page, setPage] = useState(1);
  const ledgerPath = (() => {
    const q = new URLSearchParams();
    if (fActivity.trim()) q.set("activity", fActivity.trim());
    if (fType) q.set("type", fType);
    if (fErrored) q.set("errored", "1");
    q.set("page", String(page));
    return `/api/admin/activity/ledger?${q.toString()}`;
  })();
  const ledger = useApi<{ page: number; hasMore: boolean; items: LedgerRow[] }>(tab === "hareketler" ? ledgerPath : null);

  return (
    <div className="space-y-4">
      <Card
        title="Etkinlik İşlemleri"
        subtitle="Oyun/etkinlik turlarının AYRI defteri. Tek Coin bakiyesini hareket ettirir; Mali Kayıtlar ekranında görünmez."
        action={
          <div className="flex gap-1 rounded-lg border border-[#2c261b] bg-[#151515] p-1">
            <button type="button" onClick={() => setTab("ozet")} className={`rounded-md px-3 py-1 text-xs ${tab === "ozet" ? "bg-[#292114] text-[#e5c77e]" : "text-gray-400"}`}>Özet</button>
            <button type="button" onClick={() => setTab("hareketler")} className={`rounded-md px-3 py-1 text-xs ${tab === "hareketler" ? "bg-[#292114] text-[#e5c77e]" : "text-gray-400"}`}>Hareketler</button>
          </div>
        }
      >
        {recon.loading && !recon.data && <Loading />}
        {recon.error && <ErrorBox message={recon.error} onRetry={recon.reload} />}
        {recon.data && (
          <>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <TotalsCard label="Bugün (net)" t={recon.data.day} />
              <TotalsCard label="Bu ay (net)" t={recon.data.month} />
              <TotalsCard label="Tüm zamanlar (net)" t={recon.data.all} tone="gold" />
            </div>
            <p className="mt-3 text-xs leading-relaxed text-gray-500">
              Net = kazanç − harcama. Negatif tutar oyunculardan platforma geçen net Coin&apos;dir. Bu defterin toplamı,
              genel mutabakatta (Mali Kayıtlar → Mutabakat) <code>wallet_transactions</code> ile birlikte bakiyeye karşı doğrulanır.
            </p>
          </>
        )}
      </Card>

      {tab === "ozet" && (
        <>
          <Card
            title="Etkinlik bazında özet"
            subtitle="Her etkinlik: katılım, harcanan/kazandırılan Coin, iade ve net"
            action={
              <input
                type="month"
                value={period}
                onChange={(e) => setPeriod(e.target.value)}
                className={`${inputCls} h-8 w-40 text-xs`}
                title="Dönem (boş = tüm zamanlar)"
              />
            }
          >
            {summary.loading && !summary.data && <Loading />}
            {summary.error && <ErrorBox message={summary.error} onRetry={summary.reload} />}
            {summary.data && summary.data.items.length === 0 && <Empty title="Kayıt yok" note="Seçili dönemde etkinlik turu yok." />}
            {summary.data && summary.data.items.length > 0 && (
              <div className={tableWrap}>
                <table className={tableCls}>
                  <thead>
                    <tr>
                      <th className={thCls}>Etkinlik</th>
                      <th className={`${thCls} text-right`}>Oyuncu</th>
                      <th className={`${thCls} text-right`}>Harcama turu</th>
                      <th className={`${thCls} text-right`}>Kazanç turu</th>
                      <th className={`${thCls} text-right`}>İade/İptal</th>
                      <th className={`${thCls} text-right`}>Harcanan</th>
                      <th className={`${thCls} text-right`}>Kazandırılan</th>
                      <th className={`${thCls} text-right`}>Net</th>
                      <th className={thCls}>Son</th>
                    </tr>
                  </thead>
                  <tbody>
                    {summary.data.items.map((r) => (
                      <tr key={r.activity}>
                        <td className={tdCls}>
                          <div className="font-medium text-gray-200">{r.provider || r.activity}</div>
                          <div className="text-xs text-gray-500">{r.activity}{r.errored > 0 ? ` · ${r.errored} hatalı` : ""}</div>
                        </td>
                        <td className={`${tdCls} text-right`}>{fmtNumber(r.players)}</td>
                        <td className={`${tdCls} text-right`}>{fmtNumber(r.spend_rounds)}</td>
                        <td className={`${tdCls} text-right`}>{fmtNumber(r.win_rounds)}</td>
                        <td className={`${tdCls} text-right text-gray-400`}>{fmtNumber(r.reversal_rounds)}</td>
                        <td className={`${tdCls} text-right text-red-300`}>−{fmtNumber(r.spent)}</td>
                        <td className={`${tdCls} text-right text-green-300`}>+{fmtNumber(r.won)}</td>
                        <td className={`${tdCls} text-right`}>{net(r.net)}</td>
                        <td className={`${tdCls} text-xs text-gray-500`}>{r.last_at ? fmtDate(r.last_at) : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <Card title="En etkin oyuncular" subtitle="Tur sayısına göre; güncel (tek) Coin bakiyesi ve net etkinlik etkisi">
            {users.loading && !users.data && <Loading />}
            {users.error && <ErrorBox message={users.error} onRetry={users.reload} />}
            {users.data && users.data.items.length === 0 && <Empty title="Kayıt yok" />}
            {users.data && users.data.items.length > 0 && (
              <div className={tableWrap}>
                <table className={tableCls}>
                  <thead>
                    <tr>
                      <th className={thCls}>Kullanıcı</th>
                      <th className={`${thCls} text-right`}>Tur</th>
                      <th className={`${thCls} text-right`}>Harcanan</th>
                      <th className={`${thCls} text-right`}>Kazandırılan</th>
                      <th className={`${thCls} text-right`}>Net</th>
                      <th className={`${thCls} text-right`}>Coin bakiyesi</th>
                    </tr>
                  </thead>
                  <tbody>
                    {users.data.items.map((r) => (
                      <tr key={r.user.id}>
                        <td className={tdCls}><UserLink user={r.user} /></td>
                        <td className={`${tdCls} text-right`}>{fmtNumber(r.rounds)}</td>
                        <td className={`${tdCls} text-right text-red-300`}>−{fmtNumber(r.spent)}</td>
                        <td className={`${tdCls} text-right text-green-300`}>+{fmtNumber(r.won)}</td>
                        <td className={`${tdCls} text-right`}>{net(r.net)}</td>
                        <td className={`${tdCls} text-right text-gray-300`}>{fmtNumber(r.balance)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      )}

      {tab === "hareketler" && (
        <Card
          title="Tur geçmişi"
          subtitle="Değiştirilemez defter — yalnızca okunur"
          action={
            <div className="flex flex-wrap items-center gap-2">
              <input
                value={fActivity}
                onChange={(e) => { setFActivity(e.target.value); setPage(1); }}
                placeholder="Etkinlik (ör. ludo)"
                className={`${inputCls} h-8 w-36 text-xs`}
              />
              <select value={fType} onChange={(e) => { setFType(e.target.value); setPage(1); }} className={`${selectCls} h-8 text-xs`}>
                <option value="">Tüm türler</option>
                <option value="spend">Harcama</option>
                <option value="win">Kazanç</option>
                <option value="refund">İade</option>
                <option value="cancel">İptal</option>
              </select>
              <label className="flex items-center gap-1 text-xs text-gray-400">
                <input type="checkbox" checked={fErrored} onChange={(e) => { setFErrored(e.target.checked); setPage(1); }} />
                Yalnızca hatalı
              </label>
            </div>
          }
        >
          {ledger.loading && !ledger.data && <Loading />}
          {ledger.error && <ErrorBox message={ledger.error} onRetry={ledger.reload} />}
          {ledger.data && ledger.data.items.length === 0 && <Empty title="Kayıt yok" />}
          {ledger.data && ledger.data.items.length > 0 && (
            <>
              <div className={tableWrap}>
                <table className={tableCls}>
                  <thead>
                    <tr>
                      <th className={thCls}>Zaman</th>
                      <th className={thCls}>Kullanıcı</th>
                      <th className={thCls}>Etkinlik</th>
                      <th className={thCls}>Tür</th>
                      <th className={`${thCls} text-right`}>Tutar</th>
                      <th className={`${thCls} text-right`}>Sonraki bakiye</th>
                      <th className={thCls}>Durum</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ledger.data.items.map((r) => (
                      <tr key={r.id}>
                        <td className={`${tdCls} text-xs text-gray-500`}>{fmtDate(r.createdAt)}</td>
                        <td className={tdCls}>{r.user ? <UserLink user={r.user} /> : <span className="text-gray-600">—</span>}</td>
                        <td className={tdCls}>
                          <div className="text-gray-200">{r.provider || r.activity}</div>
                          <div className="text-xs text-gray-500">{r.roundId ? `tur ${r.roundId}` : r.txId.slice(0, 16)}</div>
                        </td>
                        <td className={tdCls}><Badge tone={TYPE_TONE[r.type] ?? "gray"}>{TYPE_LABEL[r.type] ?? r.type}</Badge></td>
                        <td className={`${tdCls} text-right`}>{net(r.amount)}</td>
                        <td className={`${tdCls} text-right text-gray-400`}>{fmtNumber(r.balanceAfter)}</td>
                        <td className={tdCls}>{r.status === "ok" ? <span className="text-xs text-gray-500">Tamam</span> : <Badge tone="red">{r.status}</Badge>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="mt-3 flex items-center justify-between">
                <button type="button" disabled={page <= 1} className={btnSmall} onClick={() => setPage((p) => Math.max(1, p - 1))}>← Önceki</button>
                <span className="text-xs text-gray-500">Sayfa {ledger.data.page}</span>
                <button type="button" disabled={!ledger.data.hasMore} className={btnSmall} onClick={() => setPage((p) => p + 1)}>Sonraki →</button>
              </div>
            </>
          )}
        </Card>
      )}
    </div>
  );
}
