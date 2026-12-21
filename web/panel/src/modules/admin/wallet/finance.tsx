"use client";

import { useState } from "react";
import Link from "next/link";
import { Coins, Plus } from "lucide-react";
import { api, fmtDate, fmtNumber, fmtMoney } from "@/core/api/api";
import { useApi } from "@/core/api/use-api";
import { Badge, Card, Empty, ErrorBox, Loading, PageHeader, inputCls, tableCls, tableWrap, tdCls, thCls } from "@/shared/components/ui";
import { ActionMsg, Pager, Tabs, UserLink, btnGhost, btnSmall, roomHref, selectCls, useAction, type Brief } from "@/shared/components/kit";
import { AuditTable, GiftIcon, txTypeText } from "@/modules/admin/users/user-history";
import Reconcile from "./reconcile";
import Budgets from "./budgets";
import FinOps from "./fin-ops";
import { ConfigForm } from "@/modules/admin/settings/config-form";

type TabKey = "actions" | "wallet" | "reconcile" | "budgets" | "gifts" | "packages" | "finops";

export default function AdminFinance() {
  const [tab, setTab] = useState<TabKey>("actions");
  return (
    <div>
      <PageHeader icon={<Coins size={18} />} kicker="Para" title="Mali kayıtlar" description="Yetkili işlemleri, Coin / Elmas hareketleri, mutabakat, basım bütçeleri, hediye akışı ve Coin paketleri." />
      <Tabs
        tabs={[
          { key: "actions", label: "İşlem kaydı" },
          { key: "wallet", label: "Cüzdan hareketleri" },
          { key: "reconcile", label: "Mutabakat" },
          { key: "budgets", label: "Basım bütçesi" },
          { key: "gifts", label: "Hediye akışı" },
          { key: "packages", label: "Coin paketleri" },
          { key: "finops", label: "Kur ve finans güvenliği" },
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === "actions" && <Actions />}
      {tab === "wallet" && <Wallet />}
      {tab === "reconcile" && <Reconcile />}
      {tab === "budgets" && <Budgets />}
      {tab === "gifts" && <Gifts />}
      {tab === "packages" && <Packages />}
      {tab === "finops" && <FinOps />}
    </div>
  );
}

function Actions() {
  const [scope, setScope] = useState("");
  const { data, error, loading, reload } = useApi<{ actions: Parameters<typeof AuditTable>[0]["rows"] }>(`/api/admin/actions?limit=300${scope ? `&scope=${scope}` : ""}`);
  return (
    <Card
      title="İşlem kaydı"
      subtitle="Kim, ne zaman, kime, ne yaptı — son 300 kayıt"
      action={
        <select value={scope} onChange={(e) => setScope(e.target.value)} className={selectCls} aria-label="Kapsam">
          <option value="">Tümü</option>
          <option value="staff">Yetkili işlemleri</option>
          <option value="user">Sistem / kullanıcı işlemleri</option>
        </select>
      }
    >
      {loading && !data && <Loading />}
      {error && <ErrorBox message={error} onRetry={reload} />}
      {data && data.actions.length === 0 && <Empty title="Kayıt yok" />}
      {data && data.actions.length > 0 && <AuditTable rows={data.actions} />}
    </Card>
  );
}

type WalletRow = { id: string; type: string; coins: string | null; diamonds: string | null; description: string | null; createdAt: string; user: Brief | null };

const signed = (v: string | null) => {
  if (v === null || v === "0") return <span className="text-gray-600">—</span>;
  const neg = v.startsWith("-");
  return <span className={neg ? "text-red-300" : "text-emerald-300"}>{neg ? "" : "+"}{fmtNumber(v)}</span>;
};

function Wallet() {
  const [type, setType] = useState("");
  const [page, setPage] = useState(1);
  const { data, error, loading, reload } = useApi<{ page: number; hasMore: boolean; types: string[]; items: WalletRow[] }>(
    `/api/admin/wallet-transactions?page=${page}${type ? `&type=${type}` : ""}`
  );
  return (
    <Card
      title="Cüzdan hareketleri"
      subtitle="Platformdaki tüm Coin / Elmas hareketleri, en yeni üstte"
      action={
        <select
          value={type}
          onChange={(e) => {
            setType(e.target.value);
            setPage(1);
          }}
          className={selectCls}
          aria-label="Tür"
        >
          <option value="">Tüm türler</option>
          {Object.entries(txTypeText).map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </select>
      }
    >
      {loading && !data && <Loading />}
      {error && <ErrorBox message={error} onRetry={reload} />}
      {data && data.items.length === 0 && <Empty title="Hareket yok" />}
      {data && data.items.length > 0 && (
        <div className={tableWrap}>
          <table className={`${tableCls} min-w-[820px]`}>
            <thead>
              <tr>
                <th className={thCls}>Tarih</th>
                <th className={thCls}>Kullanıcı</th>
                <th className={thCls}>İşlem</th>
                <th className={`${thCls} text-right`}>Coin</th>
                <th className={`${thCls} text-right`}>Elmas</th>
                <th className={thCls}>Açıklama</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((x) => (
                <tr key={x.id}>
                  <td className={`${tdCls} whitespace-nowrap text-xs text-gray-400`}>{fmtDate(x.createdAt)}</td>
                  <td className={tdCls}>
                    <UserLink user={x.user} size={24} />
                  </td>
                  <td className={tdCls}>{txTypeText[x.type] ?? x.type}</td>
                  <td className={`${tdCls} text-right`}>{signed(x.coins)}</td>
                  <td className={`${tdCls} text-right`}>{signed(x.diamonds)}</td>
                  <td className={`${tdCls} max-w-[260px] truncate text-xs text-gray-400`} title={x.description ?? ""}>
                    {x.description ?? "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && <Pager page={data.page} hasMore={data.hasMore} onPage={setPage} />}
    </Card>
  );
}

type GiftRow = {
  id: string;
  giftName: string;
  iconUrl: string | null;
  quantity: string;
  coins: string;
  createdAt: string;
  room: { id: string; name: string } | null;
  sender: Brief | null;
  receiver: Brief | null;
};

function Gifts() {
  const [min, setMin] = useState("0");
  const [page, setPage] = useState(1);
  const { data, error, loading, reload } = useApi<{ page: number; hasMore: boolean; items: GiftRow[] }>(`/api/admin/gift-transactions?page=${page}&minCoins=${min}`);
  return (
    <Card
      title="Hediye akışı"
      subtitle="Tüm odalarda gönderilen hediyeler"
      action={
        <select
          value={min}
          onChange={(e) => {
            setMin(e.target.value);
            setPage(1);
          }}
          className={selectCls}
          aria-label="En az Coin"
        >
          <option value="0">Tüm hediyeler</option>
          <option value="1000">1.000+ Coin</option>
          <option value="10000">10.000+ Coin</option>
          <option value="100000">100.000+ Coin</option>
          <option value="1000000">1.000.000+ Coin</option>
        </select>
      }
    >
      {loading && !data && <Loading />}
      {error && <ErrorBox message={error} onRetry={reload} />}
      {data && data.items.length === 0 && <Empty title="Hediye yok" />}
      {data && data.items.length > 0 && (
        <div className={tableWrap}>
          <table className={`${tableCls} min-w-[880px]`}>
            <thead>
              <tr>
                <th className={thCls}>Hediye</th>
                <th className={thCls}>Gönderen</th>
                <th className={thCls}>Alan</th>
                <th className={`${thCls} text-right`}>Coin</th>
                <th className={thCls}>Oda</th>
                <th className={thCls}>Tarih</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((g) => (
                <tr key={g.id}>
                  <td className={tdCls}>
                    <span className="inline-flex items-center gap-2">
                      <GiftIcon url={g.iconUrl} />
                      {g.giftName}
                      {g.quantity !== "1" ? ` ×${g.quantity}` : ""}
                    </span>
                  </td>
                  <td className={tdCls}>
                    <UserLink user={g.sender} size={24} />
                  </td>
                  <td className={tdCls}>
                    <UserLink user={g.receiver} size={24} />
                  </td>
                  <td className={`${tdCls} text-right font-medium`}>{fmtNumber(g.coins)}</td>
                  <td className={`${tdCls} text-xs`}>
                    {g.room ? (
                      <Link href={roomHref(g.room.id)} className="text-[#e5c77e] hover:underline">
                        {g.room.name}
                      </Link>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className={`${tdCls} whitespace-nowrap text-xs text-gray-400`}>{fmtDate(g.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && <Pager page={data.page} hasMore={data.hasMore} onPage={setPage} />}
    </Card>
  );
}

type Pkg = { id: string; coins: string; priceCents: string; currency: string; isActive: boolean; playProductId: string | null; bonusCoins: string; playPriceCents: string; applePriceCents: string; usdCents: string | null };
type StoreInfo = { playMarkupBps: number; appleMarkupBps: number; usdRate: string | null; usdRateSource: string | null; usdRateValidUntil: string | null };

/** Google Play ürün kimliği ve ek Coin (paket başına). Boş kimlik: paket uygulamada satılmaz. */
function PlayIdEditor({ p, onDone }: { p: Pkg; onDone: () => void }) {
  const [id, setId] = useState(p.playProductId ?? "");
  const [bonus, setBonus] = useState(p.bonusCoins === "0" ? "" : p.bonusCoins);
  const { busy, msg, run } = useAction();
  const changed = id !== (p.playProductId ?? "") || (bonus || "0") !== p.bonusCoins;
  return (
    <span className="mt-2 block space-y-1">
      <input value={id} onChange={(e) => setId(e.target.value.toLowerCase().replace(/[^a-z0-9._]/g, ""))} placeholder="Play ürün kimliği (ör. coins_7000)" className={`${inputCls} py-1.5 text-xs`} aria-label="Google Play ürün kimliği" />
      <input value={bonus} onChange={(e) => setBonus(e.target.value.replace(/\D/g, ""))} inputMode="numeric" placeholder="Ek Coin (isteğe bağlı)" className={`${inputCls} py-1.5 text-xs`} aria-label="Ek Coin" />
      {changed && (
        <button type="button" disabled={busy} className={btnSmall} onClick={() => run("Kaydedildi.", async () => {
          await api(`/api/admin/coin-packages/${p.id}/play`, { method: "POST", body: { playProductId: id, bonusCoins: bonus || "0" } });
          onDone();
        })}>Kaydet</button>
      )}
      <ActionMsg msg={msg} />
    </span>
  );
}

function Packages() {
  const { data, error, loading, reload } = useApi<{ packages: Pkg[]; store?: StoreInfo }>("/api/admin/coin-packages");
  const { busy, msg, run } = useAction();
  const [coins, setCoins] = useState("");
  const [price, setPrice] = useState("");
  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
      <Card title="Coin paketleri" subtitle="Fiyat = web / havale fiyatı. Google Play ve App Store için önerilen fiyat aşağıdaki farkla hesaplanır; aynı fiyatı Play Console / App Store Connect'te girin (mağazada kullanıcıya gösterilen fiyatı mağaza belirler). Bir paketin uygulamada görünmesi için Google Play ürün kimliği girilmeli.">
        {data?.store && (
          <p className="mb-2 text-xs text-gray-400">
            Kur: {data.store.usdRate ? `1 $ = ${(Number(data.store.usdRate) / 1e6).toLocaleString("tr-TR")} TL` : "geçerli kur yok"}
            {data.store.usdRateSource === "fixed" && data.store.usdRateValidUntil ? ` (sabit, ${fmtDate(data.store.usdRateValidUntil)} tarihine kadar)` : ""}
            {" · "}Google Play farkı %{data.store.playMarkupBps / 100} · App Store farkı %{data.store.appleMarkupBps / 100}
          </p>
        )}
        <ActionMsg msg={msg} />
        {loading && !data && <Loading />}
        {error && <ErrorBox message={error} onRetry={reload} />}
        {data && data.packages.length === 0 && <Empty title="Paket yok" />}
        {data && data.packages.length > 0 && (
          <ul className="mt-2 grid gap-2 sm:grid-cols-2">
            {data.packages.map((p) => (
              <li key={p.id} className="flex items-start justify-between gap-3 rounded-xl border border-[#262117] bg-[#141210] px-4 py-3">
                <span>
                  <span className="block font-semibold text-white">{fmtNumber(p.coins)} Coin</span>
                  <span className="text-xs text-gray-400">
                    Web {fmtMoney(p.priceCents, p.currency)}
                    {p.usdCents ? ` (≈ $${(Number(p.usdCents) / 100).toLocaleString("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })})` : ""}
                  </span>
                  <span className="block text-xs text-gray-400">
                    Google Play {fmtMoney(p.playPriceCents, p.currency)} · App Store {fmtMoney(p.applePriceCents, p.currency)}
                  </span>
                  <PlayIdEditor p={p} onDone={reload} />
                </span>
                <span className="flex items-center gap-2">
                  <Badge tone={p.isActive ? "green" : "gray"}>{p.isActive ? "Satışta" : "Kapalı"}</Badge>
                  <button
                    type="button"
                    disabled={busy}
                    className={btnSmall}
                    onClick={() =>
                      run(p.isActive ? "Paket kapatıldı." : "Paket satışa açıldı.", async () => {
                        await api(`/api/admin/coin-packages/${p.id}/active`, { method: "POST", body: { isActive: !p.isActive } });
                        reload();
                      })
                    }
                  >
                    {p.isActive ? "Kapat" : "Aç"}
                  </button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <div className="space-y-6">
      <ConfigForm
        title="Mağaza fiyat farkı"
        fields={[
          { key: "storePlayMarkupBps", label: "Google Play fiyatı web fiyatından yüksek", type: "int", scale: 100, suffix: "%" },
          { key: "storeAppleMarkupBps", label: "App Store fiyatı web fiyatından yüksek", type: "int", scale: 100, suffix: "%" },
        ]}
        onSaved={reload}
      />
      <Card title="Yeni paket">
        <div className="space-y-3">
          <input value={coins} onChange={(e) => setCoins(e.target.value.replace(/\D/g, ""))} inputMode="numeric" placeholder="Coin (ör. 10000)" className={inputCls} aria-label="Coin" />
          <input value={price} onChange={(e) => setPrice(e.target.value.replace(/\D/g, ""))} inputMode="numeric" placeholder="Fiyat, kuruş (ör. 9999 = 99,99)" className={inputCls} aria-label="Fiyat" />
          <button
            type="button"
            disabled={busy}
            className={`${btnGhost} w-full`}
            onClick={() =>
              run("Paket eklendi.", async () => {
                if (!coins || !price) throw new Error("Coin ve fiyat girin.");
                await api("/api/admin/coin-packages", { method: "POST", body: { coins, priceCents: price } });
                setCoins("");
                setPrice("");
                reload();
              })
            }
          >
            <Plus size={15} /> Ekle
          </button>
          <p className="text-xs text-gray-500">Paketi ekledikten sonra listede Google Play ürün kimliğini girin. Play Console → Para kazanma → Uygulama içi ürünler&apos;de aynı kimlikle tüketilebilir (consumable) ürün oluşturun.</p>
        </div>
      </Card>
      </div>
    </div>
  );
}
