"use client";

import { useState } from "react";
import { api, fmtDate, fmtNumber } from "@/core/api/api";
import { useApi } from "@/core/api/use-api";
import { Badge, Card, Empty, ErrorBox, Loading, StatCard, inputCls, tableCls, tableWrap, tdCls, thCls } from "@/shared/components/ui";
import { ActionMsg, Tabs, btnGhost, btnSmall, selectCls, useAction } from "@/shared/components/kit";

/**
 * Kur ve finans güvenliği (owner işlemleri). Bütün kararlar sunucuda owner + MFA ile korunur; bu ekran yalnız arayüzdür.
 * USD yalnız referanstır, gerçek tahsilat TRY'dir; ekranda ikisi ayrı sütunlarda gösterilir, toplanmaz.
 */
type Sub = "lock" | "status" | "fx" | "kyc" | "payout" | "disputes" | "debts" | "restrictions" | "devices" | "checks";

export default function FinOps() {
  const [tab, setTab] = useState<Sub>("lock");
  return (
    <div>
      <Tabs
        tabs={[
          { key: "lock", label: "Beta finans kilidi" },
          { key: "status", label: "Durum ve anahtarlar" },
          { key: "fx", label: "Kur" },
          { key: "kyc", label: "Kimlik (KYC)" },
          { key: "payout", label: "Ödeme hesapları" },
          { key: "disputes", label: "İade / ters ibraz" },
          { key: "debts", label: "Coin borçları" },
          { key: "restrictions", label: "Kısıtlamalar" },
          { key: "devices", label: "Cihaz incelemesi" },
          { key: "checks", label: "Kontrol ve rapor" },
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === "lock" && <BetaLock />}
      {tab === "status" && <Status />}
      {tab === "fx" && <Fx />}
      {tab === "kyc" && <Kyc />}
      {tab === "payout" && <Payout />}
      {tab === "disputes" && <Disputes />}
      {tab === "debts" && <Debts />}
      {tab === "restrictions" && <Restrictions />}
      {tab === "devices" && <Devices />}
      {tab === "checks" && <Checks />}
    </div>
  );
}

const post = (url: string, body?: unknown) => api(url, { method: "POST", body });
const ask = (q: string) => {
  const v = typeof window === "undefined" ? null : window.prompt(q);
  if (v === null) throw new Error("Vazgeçildi.");
  return v.trim();
};

type Rate = {
  id: string; base: string; quote: string; rate: string; source: string; sourceRef: Record<string, unknown> | null; version: number; status: string;
  fetchedAt: string; validFrom: string; approvedAt: string | null; note: string | null; createdAt: string;
};

/** Kurun dayanağı: bülten tarihi, yönetim kararı, sabit kurun son günü. */
const refText = (r: Rate["sourceRef"]) =>
  [r?.bulletinDate, r?.decision, r?.validUntil && `${fmtDate(String(r.validUntil))} tarihine kadar`].filter(Boolean).map(String).join(" · ");

const statusTone = (s: string) => (s === "active" || s === "approved" || s === "verified" || s === "won" || s === "settled" ? "green" : s === "pending" || s === "review" || s === "open" ? "gold" : "gray");

const SWITCH_TEXT: Record<string, string> = {
  fx_required_for_orders: "Geçerli kur yoksa yeni siparişi durdur",
  fx_max_age_hours: "Kurun en fazla yaşı (saat)",
  fx_band_bps: "Otomatik kurun izin verilen sapması (baz puan)",
  fx_auto_fetch: "TCMB kurunu otomatik çek",
  withdraw_kyc_required: "Para çekiminde kimlik + IBAN sahipliği zorunlu",
  dealer_transfer_kyc_required: "Fasulye→bayi aktarımında kimlik zorunlu",
};

// Bu anahtarlar "Beta finans kilidi" sekmesinde yönetilir (sunucu genel PUT ile değiştirmeye izin vermez).
const LOCK_PANEL_KEYS = new Set(["financial_lock", "beta_test_mode", "finance_live_since"]);

type LockPreview = {
  state: { locked: boolean; beta: boolean; liveSince: string | null; ops: Record<string, boolean> };
  switches: Record<string, { key: string; label: string; enabled: boolean; effective: boolean }>;
  obligations: {
    heldOrders: { count: number; amountMinor: string; coins: string };
    pendingWithdrawals: { count: number; cents: string };
    usdBalances: { users: number; cents: string };
    pendingHostSalaries: { count: number; cents: string };
    pendingAgencyPayouts: { count: number; cents: string };
    scheduledDealerDeliveries: { count: number; coins: string };
  };
  checks: { key: string; title: string; ok: boolean; detail: string; blocker: boolean }[];
  ready: boolean;
  confirmToken: string;
};

const usd = (cents: string) => `${(Number(cents) / 100).toLocaleString("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} $`;
const tl = (minor: string) => `${(Number(minor) / 100).toLocaleString("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} TL`;

/**
 * Beta finans kilidi (yalnız owner + MFA; sunucu her uçta ayrıca zorlar). Kilitlemek anında olur.
 * Açmak: önizleme (bekleyen yükümlülükler + hazırlık kontrolleri) → gerekçe → onay kodu ile açılış.
 */
function BetaLock() {
  const { data, error, loading, reload } = useApi<LockPreview>("/api/admin/fin/lock");
  const { busy, msg, run } = useAction();
  const [reason, setReason] = useState("");
  const [endBeta, setEndBeta] = useState(true);
  const [seen, setSeen] = useState(false);

  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox message={error} onRetry={reload} />;
  if (!data) return null;
  const { state, obligations: o } = data;
  const closed = state.locked || state.beta;
  const r = reason.trim();
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatCard label="Acil kilit" value={state.locked ? "KİLİTLİ" : "Açık"} note="Açıkken bütün alt ayarları ezer" />
        <StatCard label="Beta test modu" value={state.beta ? "AÇIK" : "Kapalı"} note="Gerçek para işlemleri kapalı, kazanç hak doğurmaz" />
        <StatCard label="Gerçek kazanç başlangıcı" value={state.liveSince ? fmtDate(state.liveSince) : "Henüz yok"} note="Maaş/prim bu tarihten sonraki hediyelerle hesaplanır" />
      </div>

      <Card title="Gerçek para işlemleri" subtitle={closed ? "Kilit veya beta modu açık: aşağıdaki ayarlar ne olursa olsun hepsi KAPALI uygulanır." : "Her işlem ayrı kapatılabilir; gerekçe kayda yazılır."}>
        <ActionMsg msg={msg} />
        <div className={tableWrap}>
          <table className={tableCls}>
            <thead><tr><th className={thCls}>İşlem</th><th className={thCls}>Ayar</th><th className={thCls}>Uygulanan</th><th className={thCls}></th></tr></thead>
            <tbody>
              {Object.entries(data.switches).map(([op, sw]) => (
                <tr key={op}>
                  <td className={tdCls}>{sw.label}<div className="text-xs text-gray-500">{sw.key}</div></td>
                  <td className={tdCls}><Badge tone={sw.enabled ? "green" : "gray"}>{sw.enabled ? "Açık" : "Kapalı"}</Badge></td>
                  <td className={tdCls}><Badge tone={sw.effective ? "green" : "red"}>{sw.effective ? "Çalışıyor" : "Durdu"}</Badge></td>
                  <td className={tdCls}>
                    <button className={btnSmall} disabled={busy} onClick={() => run("Ayar kaydedildi.", async () => {
                      const why = ask(`${sw.label} — ${sw.enabled ? "kapatma" : "açma"} gerekçesi`);
                      await api(`/api/admin/fin/switches/${sw.key}`, { method: "PUT", body: { value: !sw.enabled, reason: why } }); reload();
                    })}>{sw.enabled ? "Kapat" : "Aç"}</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card title="Bekleyen gerçek yükümlülükler" subtitle="Kilit bunları iptal etmez; açılışta tek tek karar verilir.">
        <div className={tableWrap}>
          <table className={tableCls}>
            <tbody>
              <tr><td className={tdCls}>Kilitte bekletilen ödemeler (para alındı, Coin yüklenmedi)</td><td className={tdCls}>{o.heldOrders.count} adet · {tl(o.heldOrders.amountMinor)} · {fmtNumber(Number(o.heldOrders.coins))} Coin</td></tr>
              <tr><td className={tdCls}>Bekleyen para çekme talepleri</td><td className={tdCls}>{o.pendingWithdrawals.count} adet · {usd(o.pendingWithdrawals.cents)}</td></tr>
              <tr><td className={tdCls}>Kullanıcılardaki USD bakiyesi</td><td className={tdCls}>{o.usdBalances.users} kişi · {usd(o.usdBalances.cents)}</td></tr>
              <tr><td className={tdCls}>Ödenmemiş yayıncı maaşları</td><td className={tdCls}>{o.pendingHostSalaries.count} adet · {usd(o.pendingHostSalaries.cents)}</td></tr>
              <tr><td className={tdCls}>Ödenmemiş ajans hakedişleri</td><td className={tdCls}>{o.pendingAgencyPayouts.count} adet · {usd(o.pendingAgencyPayouts.cents)}</td></tr>
              <tr><td className={tdCls}>Zamanlanmış bayi teslimleri</td><td className={tdCls}>{o.scheduledDealerDeliveries.count} adet · {fmtNumber(Number(o.scheduledDealerDeliveries.coins))} Coin</td></tr>
            </tbody>
          </table>
        </div>
      </Card>

      <Card title="Hazırlık kontrolleri" subtitle={data.ready ? "Engelleyici sorun yok." : "Kırmızı (engelleyici) kontrol varken kilit açılamaz."}>
        <div className={tableWrap}>
          <table className={tableCls}>
            <tbody>
              {data.checks.map((c) => (
                <tr key={c.key}>
                  <td className={tdCls}>{c.title}{c.blocker ? "" : <span className="text-xs text-gray-500"> (uyarı)</span>}</td>
                  <td className={tdCls}><Badge tone={c.ok ? "green" : c.blocker ? "red" : "gold"}>{c.ok ? "Tamam" : "Sorun"}</Badge></td>
                  <td className={tdCls}>{c.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card title="Kilit işlemi" subtitle="Kilitlemek anında olur. Açmak için önizlemeyi gördüğünü onaylaman gerekir; arada bir şey değişirse sunucu reddeder.">
        <div className="space-y-3">
          <input className={inputCls} placeholder="Gerekçe (zorunlu)" value={reason} onChange={(e) => setReason(e.target.value)} />
          <div className="flex flex-wrap gap-2">
            <button className={btnSmall} disabled={busy || r.length < 3} onClick={() => run("Acil kilit devrede.", async () => {
              await post("/api/admin/fin/lock/engage", { reason: r }); setReason(""); reload();
            })}>Acil kilidi aç (her şeyi durdur)</button>
            <button className={btnGhost} disabled={busy || r.length < 3 || state.beta} onClick={() => run("Beta modu açıldı.", async () => {
              await post("/api/admin/fin/lock/engage", { reason: r, beta: true }); setReason(""); reload();
            })}>Beta moduna geri al</button>
          </div>
          {closed && (
            <div className="space-y-2 border-t pt-3">
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={seen} onChange={(e) => setSeen(e.target.checked)} /> Bekleyen yükümlülükleri ve kontrolleri gördüm.</label>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={endBeta} onChange={(e) => setEndBeta(e.target.checked)} /> Beta modunu da bitir (gerçek kazanç bugünden başlar)</label>
              <button className={btnSmall} disabled={busy || !seen || !data.ready || r.length < 3} onClick={() => run("Finansal işlemler açıldı.", async () => {
                await post("/api/admin/fin/lock/open", { reason: r, confirmToken: data.confirmToken, endBeta }); setReason(""); setSeen(false); reload();
              })}>Finansal işlemleri aç</button>
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}

function Status() {
  const { data, error, loading, reload } = useApi<{
    switches: Record<string, boolean | number>; defaults: Record<string, boolean | number>;
    crypto: { ready: boolean; activeKeyId: string | null; keyIds: string[]; hashKey: boolean; error: string | null };
    fx: { TRY: Rate | null; AZN: Rate | null };
  }>("/api/admin/fin/status");
  const { busy, msg, run } = useAction();
  const set = (key: string, value: boolean | number) =>
    run("Ayar kaydedildi.", async () => { await api(`/api/admin/fin/switches/${key}`, { method: "PUT", body: { value } }); reload(); });

  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox message={error} onRetry={reload} />;
  if (!data) return null;
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatCard label="USD/TRY (yürürlükte)" value={data.fx.TRY ? data.fx.TRY.rate : "Yok"} note={data.fx.TRY ? `${data.fx.TRY.source} · s${data.fx.TRY.version} · ${fmtDate(data.fx.TRY.validFrom)}` : "Kur girilmedi"} />
        <StatCard label="USD/AZN (yalnız altyapı)" value={data.fx.AZN ? data.fx.AZN.rate : "Yok"} note="Satışta kullanılmaz" />
        <StatCard label="Veri şifreleme" value={data.crypto.ready ? "Hazır" : "Kapalı"} note={data.crypto.ready ? `Etkin anahtar: ${data.crypto.activeKeyId}` : (data.crypto.error ?? "Anahtar tanımlı değil")} />
      </div>
      <Card title="Anahtarlar" subtitle="Hepsi varsayılan olarak kapalı. Açmadan önce hukuki ve ticari onay gerekir.">
        <ActionMsg msg={msg} />
        <div className={tableWrap}>
          <table className={tableCls}>
            <thead><tr><th className={thCls}>Ayar</th><th className={thCls}>Değer</th><th className={thCls}>Varsayılan</th><th className={thCls}></th></tr></thead>
            <tbody>
              {Object.entries(data.switches).filter(([k]) => !LOCK_PANEL_KEYS.has(k) && !k.startsWith("fin_")).map(([k, v]) => (
                <tr key={k}>
                  <td className={tdCls}>{SWITCH_TEXT[k] ?? k}<div className="text-xs text-gray-500">{k}</div></td>
                  <td className={tdCls}>{typeof v === "boolean" ? <Badge tone={v ? "green" : "gray"}>{v ? "Açık" : "Kapalı"}</Badge> : fmtNumber(v)}</td>
                  <td className={tdCls}>{String(data.defaults[k])}</td>
                  <td className={tdCls}>
                    {typeof v === "boolean" ? (
                      <button className={btnSmall} disabled={busy} onClick={() => set(k, !v)}>{v ? "Kapat" : "Aç"}</button>
                    ) : (
                      <button className={btnGhost} disabled={busy} onClick={() => run("Ayar kaydedildi.", async () => {
                        const n = Number(ask(`${SWITCH_TEXT[k] ?? k} — yeni değer`));
                        if (!Number.isFinite(n)) throw new Error("Sayı girin.");
                        await api(`/api/admin/fin/switches/${k}`, { method: "PUT", body: { value: n } }); reload();
                      })}>Değiştir</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

function Fx() {
  const [quote, setQuote] = useState("TRY");
  const { data, error, loading, reload } = useApi<{ rates: Rate[] }>(`/api/admin/fin/fx?quote=${quote}&limit=200`);
  const { busy, msg, run } = useAction();
  const [rate, setRate] = useState("");
  const [note, setNote] = useState("");
  return (
    <div className="space-y-6">
      <Card title="Elle kur girişi" subtitle="Fiyatlarda kullanılan kuru buradan değiştirirsin: elle girilen kur 6 aylık sabit kurun (52 TL) yerine geçer. Büyük değişiklik onay bekler. Eski kayıtlar ve geçmiş siparişler değişmez.">
        <ActionMsg msg={msg} />
        <div className="flex flex-wrap gap-2">
          <select className={selectCls} value={quote} onChange={(e) => setQuote(e.target.value)} aria-label="Para birimi">
            <option value="TRY">USD/TRY</option>
            <option value="AZN">USD/AZN</option>
          </select>
          <input className={inputCls} placeholder="Kur (ör. 51.0000)" value={rate} onChange={(e) => setRate(e.target.value)} />
          <input className={inputCls} placeholder="Gerekçe / kaynak" value={note} onChange={(e) => setNote(e.target.value)} />
          <button className={btnSmall} disabled={busy || !rate || note.trim().length < 3} onClick={() => run("Kur kaydedildi.", async () => {
            await post("/api/admin/fin/fx/manual", { quote, rate: rate.trim(), note: note.trim() }); setRate(""); setNote(""); reload();
          })}>Kaydet</button>
        </div>
      </Card>
      <Card title="Kur geçmişi" subtitle="Kaynak, sürüm ve geçerlilik zamanı. Bekleyen kayıtlar onaylanmadan kullanılmaz.">
        {loading && !data && <Loading />}
        {error && <ErrorBox message={error} onRetry={reload} />}
        {data && data.rates.length === 0 && <Empty title="Kur kaydı yok" />}
        {data && data.rates.length > 0 && (
          <div className={tableWrap}>
            <table className={tableCls}>
              <thead><tr><th className={thCls}>Sürüm</th><th className={thCls}>Kur</th><th className={thCls}>Kaynak</th><th className={thCls}>Geçerlilik</th><th className={thCls}>Durum</th><th className={thCls}>Not</th><th className={thCls}></th></tr></thead>
              <tbody>
                {data.rates.map((r) => (
                  <tr key={r.id}>
                    <td className={tdCls}>{r.version}</td>
                    <td className={tdCls}>{r.base}/{r.quote} {r.rate}</td>
                    <td className={tdCls}>{r.source}{refText(r.sourceRef) ? <div className="text-xs text-gray-500">{refText(r.sourceRef)}</div> : null}</td>
                    <td className={tdCls}>{fmtDate(r.validFrom)}</td>
                    <td className={tdCls}><Badge tone={statusTone(r.status)}>{r.status}</Badge></td>
                    <td className={tdCls}>{r.note ?? "—"}</td>
                    <td className={tdCls}>
                      {r.status === "pending" && (
                        <div className="flex gap-1">
                          <button className={btnSmall} disabled={busy} onClick={() => run("Kur onaylandı.", async () => { await post(`/api/admin/fin/fx/${r.id}/approve`, {}); reload(); })}>Onayla</button>
                          <button className={btnGhost} disabled={busy} onClick={() => run("Kur reddedildi.", async () => { await post(`/api/admin/fin/fx/${r.id}/reject`, { note: ask("Ret gerekçesi") }); reload(); })}>Reddet</button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

type KycProfile = { userId: string; status: string; idCountry: string | null; documentType: string | null; documentRef: string | null; verifiedAt: string | null; nameMasked: string | null; legalName?: string | null };

function Kyc() {
  const [userId, setUserId] = useState("");
  const [profile, setProfile] = useState<KycProfile | null | undefined>(undefined);
  const { busy, msg, run } = useAction();
  const [f, setF] = useState({ legalName: "", idCountry: "TR", documentType: "id_card", documentRef: "", note: "" });
  const id = userId.trim();
  const load = (reveal = false) => run(reveal ? "Tam ad gösterildi (kayda geçti)." : "Yüklendi.", async () => {
    const r = await api<{ profile: KycProfile | null }>(`/api/admin/fin/kyc/${id}${reveal ? "/reveal" : ""}`); setProfile(r.profile);
  });
  return (
    <Card title="Kimlik doğrulama (para çekimi için)" subtitle="Çekim kapısı bu kaydı kullanır; yalnız 'Kullanıcılar → KYC' durumu yetmez. Yasal ad şifreli saklanır, tam ad yalnız owner'a ve kayıtla gösterilir.">
      <ActionMsg msg={msg} />
      <div className="mb-4 flex flex-wrap gap-2">
        <input className={inputCls} placeholder="Kullanıcı kimliği (UUID)" value={userId} onChange={(e) => { setUserId(e.target.value); setProfile(undefined); }} />
        <button className={btnSmall} disabled={busy || !id} onClick={() => load(false)}>Getir</button>
        {profile && <button className={btnGhost} disabled={busy} onClick={() => load(true)}>Tam adı göster</button>}
      </div>
      {profile === null && <Empty title="Kimlik kaydı yok" />}
      {profile && (
        <div className="mb-4 space-y-1 text-sm text-gray-300">
          <div>Durum: <Badge tone={statusTone(profile.status)}>{profile.status}</Badge></div>
          <div>Ad: {profile.legalName ?? profile.nameMasked ?? "—"}</div>
          <div>Ülke / belge: {profile.idCountry ?? "—"} · {profile.documentType ?? "—"} · {profile.documentRef ?? "—"}</div>
          <div>Doğrulama: {profile.verifiedAt ? fmtDate(profile.verifiedAt) : "—"}</div>
        </div>
      )}
      {id && profile !== undefined && (
        <div className="flex flex-wrap gap-2">
          <input className={inputCls} placeholder="Belgedeki yasal ad" value={f.legalName} onChange={(e) => setF({ ...f, legalName: e.target.value })} />
          <select className={selectCls} value={f.idCountry} onChange={(e) => setF({ ...f, idCountry: e.target.value })} aria-label="Ülke">
            <option value="TR">TR</option><option value="AZ">AZ</option>
          </select>
          <select className={selectCls} value={f.documentType} onChange={(e) => setF({ ...f, documentType: e.target.value })} aria-label="Belge">
            <option value="id_card">Kimlik kartı</option><option value="passport">Pasaport</option>
          </select>
          <input className={inputCls} placeholder="Doğrulama referansı (belge no değil)" value={f.documentRef} onChange={(e) => setF({ ...f, documentRef: e.target.value })} />
          <button className={btnSmall} disabled={busy || f.legalName.trim().length < 3} onClick={() => run("Kimlik onaylandı.", async () => {
            await post(`/api/admin/fin/kyc/${id}/approve`, { ...f, legalName: f.legalName.trim() }); setF({ ...f, legalName: "" }); await load(false);
          })}>Onayla</button>
          {profile?.status === "approved" && (
            <button className={btnGhost} disabled={busy} onClick={() => run("Kimlik onayı geri alındı.", async () => { await post(`/api/admin/fin/kyc/${id}/revoke`, { note: ask("Gerekçe") }); await load(false); })}>Onayı geri al</button>
          )}
        </div>
      )}
    </Card>
  );
}

type PayoutAccount = { id: string; userId: string; username?: string; method: string; methodLabel: string | null; accountMasked: string; ibanCountry: string | null; ownership: string; status: string; evidenceRef: string | null; decidedAt: string | null; decisionNote: string | null; createdAt: string };

function Payout() {
  const [status, setStatus] = useState("review");
  const { data, error, loading, reload } = useApi<{ accounts: PayoutAccount[] }>(`/api/admin/fin/payout-accounts?status=${status}`);
  const { busy, msg, run } = useAction();
  return (
    <Card title="Ödeme hesapları" subtitle="IBAN maskeli gösterilir. Onay, hesap sahibinin doğrulanmış kimlikle eşleştiğini gösteren belgeye bağlıdır; üçüncü kişi hesabı onaylanmaz."
      action={<select className={selectCls} value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Durum">
        <option value="review">İncelemede</option><option value="verified">Onaylı</option><option value="rejected">Reddedildi</option><option value="revoked">Geri alındı</option><option value="all">Tümü</option>
      </select>}>
      <ActionMsg msg={msg} />
      {loading && !data && <Loading />}
      {error && <ErrorBox message={error} onRetry={reload} />}
      {data && data.accounts.length === 0 && <Empty title="Kayıt yok" />}
      {data && data.accounts.length > 0 && (
        <div className={tableWrap}>
          <table className={tableCls}>
            <thead><tr><th className={thCls}>Kullanıcı</th><th className={thCls}>Hesap</th><th className={thCls}>Sahiplik</th><th className={thCls}>Durum</th><th className={thCls}>Tarih</th><th className={thCls}></th></tr></thead>
            <tbody>
              {data.accounts.map((a) => (
                <tr key={a.id}>
                  <td className={tdCls}>{a.username ? `@${a.username}` : a.userId}</td>
                  <td className={tdCls}>{a.methodLabel ?? a.method} · {a.accountMasked}{a.ibanCountry ? ` (${a.ibanCountry})` : ""}</td>
                  <td className={tdCls}>{a.ownership}</td>
                  <td className={tdCls}><Badge tone={statusTone(a.status)}>{a.status}</Badge>{a.decisionNote ? <div className="text-xs text-gray-500">{a.decisionNote}</div> : null}</td>
                  <td className={tdCls}>{fmtDate(a.createdAt)}</td>
                  <td className={tdCls}>
                    <div className="flex gap-1">
                      {a.status === "review" && <>
                        <button className={btnSmall} disabled={busy} onClick={() => run("Hesap onaylandı.", async () => { await post(`/api/admin/fin/payout-accounts/${a.id}/approve`, { evidenceRef: ask("Sahiplik belgesi referansı") }); reload(); })}>Onayla</button>
                        <button className={btnGhost} disabled={busy} onClick={() => run("Hesap reddedildi.", async () => { await post(`/api/admin/fin/payout-accounts/${a.id}/reject`, { note: ask("Ret gerekçesi") }); reload(); })}>Reddet</button>
                      </>}
                      {a.status === "verified" && <button className={btnGhost} disabled={busy} onClick={() => run("Onay geri alındı.", async () => { await post(`/api/admin/fin/payout-accounts/${a.id}/revoke`, { note: ask("Gerekçe") }); reload(); })}>Geri al</button>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

type Dispute = {
  id: string; source: string; orderId: string | null; playToken: string | null; userId: string | null; kind: string; status: string;
  amountMinor: string; currency: string; coinsTarget: string; coinsReversed: string; coinsDebt: string; providerRef: string | null;
  restrictUser: boolean; decidedAt: string | null; note: string | null; createdAt: string;
};

function Disputes() {
  const [status, setStatus] = useState("");
  const { data, error, loading, reload } = useApi<{ disputes: Dispute[] }>(`/api/admin/fin/disputes${status ? `?status=${status}` : ""}`);
  const { busy, msg, run } = useAction();
  const [f, setF] = useState({ ref: "", isPlay: false, kind: "refund", amountMinor: "", providerRef: "", note: "", restrict: false });
  const decide = (d: Dispute, outcome: "won" | "lost") => run(outcome === "won" ? "İtiraz kazanıldı; borç ve kısıtlamalar geri alındı." : "Ters ibraz kaybedildi; hesap politikası uygulandı.", async () => {
    if (outcome === "lost" && typeof window !== "undefined" && !window.confirm("Kaybedildi: hesap askıya alınır ve ilişkili cihazlar incelemeye düşer. Emin misiniz?")) throw new Error("Vazgeçildi.");
    await post(`/api/admin/fin/disputes/${d.id}/decide`, { outcome, note: ask("Not / sağlayıcı kararı"), evidenceRef: ask("Belge referansı") }); reload();
  });
  return (
    <div className="space-y-6">
      <Card title="İade veya ters ibraz kaydı aç" subtitle="Orijinal sipariş silinmez; ters kayıt eklenir. Harcanmış Coin borç olarak tutulur, bakiye eksiye düşmez. Tutar kuruş/en küçük birim cinsindendir; boş bırakılırsa tam tutar.">
        <ActionMsg msg={msg} />
        <div className="flex flex-wrap gap-2">
          <select className={selectCls} value={f.isPlay ? "play" : "order"} onChange={(e) => setF({ ...f, isPlay: e.target.value === "play" })} aria-label="Kaynak">
            <option value="order">Sipariş no</option><option value="play">Google Play satın alma</option>
          </select>
          <input className={inputCls} placeholder={f.isPlay ? "Play satın alma jetonu" : "Sipariş no"} value={f.ref} onChange={(e) => setF({ ...f, ref: e.target.value })} />
          <select className={selectCls} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })} aria-label="Tür">
            <option value="refund">Tam iade</option><option value="partial_refund">Kısmi iade</option><option value="chargeback">Ters ibraz</option>
          </select>
          <input className={inputCls} placeholder="Tutar (en küçük birim)" value={f.amountMinor} onChange={(e) => setF({ ...f, amountMinor: e.target.value })} />
          <input className={inputCls} placeholder="Sağlayıcı referansı" value={f.providerRef} onChange={(e) => setF({ ...f, providerRef: e.target.value })} />
          <input className={inputCls} placeholder="Not" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
          {f.kind === "chargeback" && (
            <label className="flex items-center gap-2 text-sm text-gray-300"><input type="checkbox" checked={f.restrict} onChange={(e) => setF({ ...f, restrict: e.target.checked })} /> İnceleme süresince yükleme/hediye/çekimi kısıtla</label>
          )}
          <button className={btnSmall} disabled={busy || !f.ref.trim()} onClick={() => run("Kayıt açıldı.", async () => {
            await post("/api/admin/fin/disputes", {
              ...(f.isPlay ? { playToken: f.ref.trim() } : { orderNo: f.ref.trim() }), kind: f.kind,
              amountMinor: f.amountMinor.trim() || null, providerRef: f.providerRef.trim() || null, note: f.note.trim() || null, restrict: f.restrict,
            });
            setF({ ...f, ref: "", amountMinor: "", providerRef: "", note: "" }); reload();
          })}>Aç</button>
        </div>
      </Card>
      <Card title="Kayıtlar" action={<select className={selectCls} value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Durum">
        <option value="">Tümü</option><option value="open">Açık</option><option value="won">Kazanıldı</option><option value="lost">Kaybedildi</option><option value="completed">Tamamlandı</option>
      </select>}>
        {loading && !data && <Loading />}
        {error && <ErrorBox message={error} onRetry={reload} />}
        {data && data.disputes.length === 0 && <Empty title="Kayıt yok" />}
        {data && data.disputes.length > 0 && (
          <div className={tableWrap}>
            <table className={tableCls}>
              <thead><tr><th className={thCls}>Tarih</th><th className={thCls}>Tür</th><th className={thCls}>Kaynak</th><th className={thCls}>Tutar</th><th className={thCls}>Coin (hedef / geri / borç)</th><th className={thCls}>Durum</th><th className={thCls}></th></tr></thead>
              <tbody>
                {data.disputes.map((d) => (
                  <tr key={d.id}>
                    <td className={tdCls}>{fmtDate(d.createdAt)}</td>
                    <td className={tdCls}>{d.kind}{d.restrictUser ? <div className="text-xs text-amber-300">kısıtlamalı</div> : null}</td>
                    <td className={tdCls}>{d.source}{d.playToken ? ` ${d.playToken}` : ""}</td>
                    <td className={tdCls}>{fmtNumber(d.amountMinor)} {d.currency}</td>
                    <td className={tdCls}>{fmtNumber(d.coinsTarget)} / {fmtNumber(d.coinsReversed)} / <span className={d.coinsDebt !== "0" ? "text-red-300" : ""}>{fmtNumber(d.coinsDebt)}</span></td>
                    <td className={tdCls}><Badge tone={statusTone(d.status)}>{d.status}</Badge></td>
                    <td className={tdCls}>
                      {d.kind === "chargeback" && d.status === "open" && (
                        <div className="flex gap-1">
                          <button className={btnSmall} disabled={busy} onClick={() => decide(d, "won")}>Kazanıldı</button>
                          <button className={btnGhost} disabled={busy} onClick={() => decide(d, "lost")}>Kaybedildi</button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

type Debt = { id: string; disputeId: string; userId: string | null; username: string | null; dealerId: string | null; dealerName: string | null; coinsOwed: string; coinsRecovered: string; status: string; note: string | null; createdAt: string; closedAt: string | null };

function Debts() {
  const [status, setStatus] = useState("open");
  const { data, error, loading, reload } = useApi<{ debts: Debt[] }>(`/api/admin/fin/debts?status=${status}`);
  const { busy, msg, run } = useAction();
  return (
    <Card title="Coin borçları" subtitle="Harcanmış Coin iadesinden doğan borç. Sonraki yüklemelerden otomatik mahsup edilir; bakiye eksiye düşmez."
      action={<select className={selectCls} value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Durum">
        <option value="open">Açık</option><option value="settled">Kapandı</option><option value="waived">Silindi</option><option value="all">Tümü</option>
      </select>}>
      <ActionMsg msg={msg} />
      {loading && !data && <Loading />}
      {error && <ErrorBox message={error} onRetry={reload} />}
      {data && data.debts.length === 0 && <Empty title="Borç yok" />}
      {data && data.debts.length > 0 && (
        <div className={tableWrap}>
          <table className={tableCls}>
            <thead><tr><th className={thCls}>Borçlu</th><th className={thCls}>Borç</th><th className={thCls}>Mahsup edilen</th><th className={thCls}>Durum</th><th className={thCls}>Tarih</th><th className={thCls}></th></tr></thead>
            <tbody>
              {data.debts.map((d) => (
                <tr key={d.id}>
                  <td className={tdCls}>{d.username ? `@${d.username}` : d.dealerName ? `Bayi: ${d.dealerName}` : (d.userId ?? d.dealerId ?? "—")}</td>
                  <td className={tdCls}>{fmtNumber(d.coinsOwed)}</td>
                  <td className={tdCls}>{fmtNumber(d.coinsRecovered)}</td>
                  <td className={tdCls}><Badge tone={statusTone(d.status)}>{d.status}</Badge>{d.note ? <div className="text-xs text-gray-500">{d.note}</div> : null}</td>
                  <td className={tdCls}>{fmtDate(d.createdAt)}</td>
                  <td className={tdCls}>{d.status === "open" && <button className={btnGhost} disabled={busy} onClick={() => run("Borç silindi (kayda geçti).", async () => { await post(`/api/admin/fin/debts/${d.id}/waive`, { note: ask("Silme gerekçesi") }); reload(); })}>Borcu sil</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

type Restriction = { id: string; userId: string; username: string | null; kind: string; disputeId: string | null; reason: string; createdAt: string; liftedAt: string | null };
const KIND_TEXT: Record<string, string> = { purchase: "Yükleme", gift_send: "Hediye gönderme", payout: "Para çekme / hakediş" };

function Restrictions() {
  const [all, setAll] = useState(false);
  const { data, error, loading, reload } = useApi<{ restrictions: Restriction[] }>(`/api/admin/fin/restrictions${all ? "?all=1" : ""}`);
  const { busy, msg, run } = useAction();
  const [f, setF] = useState({ userId: "", kind: "purchase", reason: "" });
  return (
    <Card title="Finansal kısıtlamalar" subtitle="Geçici; Elmas ve hakediş silinmez, yalnız işlem durdurulur."
      action={<label className="flex items-center gap-2 text-sm text-gray-300"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Kaldırılanlar da</label>}>
      <ActionMsg msg={msg} />
      <div className="mb-4 flex flex-wrap gap-2">
        <input className={inputCls} placeholder="Kullanıcı kimliği (UUID)" value={f.userId} onChange={(e) => setF({ ...f, userId: e.target.value })} />
        <select className={selectCls} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })} aria-label="Tür">
          {Object.entries(KIND_TEXT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <input className={inputCls} placeholder="Gerekçe" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} />
        <button className={btnSmall} disabled={busy || !f.userId.trim() || f.reason.trim().length < 3} onClick={() => run("Kısıtlama eklendi.", async () => {
          await post("/api/admin/fin/restrictions", { userId: f.userId.trim(), kind: f.kind, reason: f.reason.trim() }); setF({ ...f, reason: "" }); reload();
        })}>Ekle</button>
      </div>
      {loading && !data && <Loading />}
      {error && <ErrorBox message={error} onRetry={reload} />}
      {data && data.restrictions.length === 0 && <Empty title="Kısıtlama yok" />}
      {data && data.restrictions.length > 0 && (
        <div className={tableWrap}>
          <table className={tableCls}>
            <thead><tr><th className={thCls}>Kullanıcı</th><th className={thCls}>Tür</th><th className={thCls}>Gerekçe</th><th className={thCls}>Başlangıç</th><th className={thCls}></th></tr></thead>
            <tbody>
              {data.restrictions.map((r) => (
                <tr key={r.id}>
                  <td className={tdCls}>{r.username ? `@${r.username}` : r.userId}</td>
                  <td className={tdCls}>{KIND_TEXT[r.kind] ?? r.kind}</td>
                  <td className={tdCls}>{r.reason}</td>
                  <td className={tdCls}>{fmtDate(r.createdAt)}{r.liftedAt ? <div className="text-xs text-gray-500">Kaldırıldı: {fmtDate(r.liftedAt)}</div> : null}</td>
                  <td className={tdCls}>{!r.liftedAt && <button className={btnGhost} disabled={busy} onClick={() => run("Kısıtlama kaldırıldı.", async () => { await post(`/api/admin/fin/restrictions/${r.id}/lift`, { note: ask("Not (isteğe bağlı)") || undefined }); reload(); })}>Kaldır</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

type DeviceRow = { id: string; disputeId: string; sourceUserId: string; sourceUsername: string | null; relatedUserId: string; relatedUsername: string | null; device: string; sessions: number; firstSeen: string; lastSeen: string; status: string; note: string | null };

function Devices() {
  const [status, setStatus] = useState("open");
  const { data, error, loading, reload } = useApi<{ items: DeviceRow[] }>(`/api/admin/fin/device-review?status=${status}`);
  const { busy, msg, run } = useAction();
  return (
    <Card title="Cihaz incelemesi (son 365 gün)" subtitle="Yalnız aynı cihaz kimliğiyle giriş yapmış hesaplar listelenir; IP veya ortak Wi-Fi tek başına listeye almaz. Otomatik yasak yok — karar elle verilir."
      action={<select className={selectCls} value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Durum">
        <option value="open">Açık</option><option value="dismissed">İlgisiz</option><option value="actioned">İşlem yapıldı</option><option value="all">Tümü</option>
      </select>}>
      <ActionMsg msg={msg} />
      {loading && !data && <Loading />}
      {error && <ErrorBox message={error} onRetry={reload} />}
      {data && data.items.length === 0 && <Empty title="İnceleme bekleyen yok" />}
      {data && data.items.length > 0 && (
        <div className={tableWrap}>
          <table className={tableCls}>
            <thead><tr><th className={thCls}>Ters ibraz hesabı</th><th className={thCls}>İlişkili hesap</th><th className={thCls}>Cihaz</th><th className={thCls}>Oturum</th><th className={thCls}>İlk / son</th><th className={thCls}>Durum</th><th className={thCls}></th></tr></thead>
            <tbody>
              {data.items.map((r) => (
                <tr key={r.id}>
                  <td className={tdCls}>{r.sourceUsername ? `@${r.sourceUsername}` : r.sourceUserId}</td>
                  <td className={tdCls}>{r.relatedUsername ? `@${r.relatedUsername}` : r.relatedUserId}</td>
                  <td className={tdCls}>{r.device}</td>
                  <td className={tdCls}>{r.sessions}</td>
                  <td className={tdCls}>{fmtDate(r.firstSeen)}<div className="text-xs text-gray-500">{fmtDate(r.lastSeen)}</div></td>
                  <td className={tdCls}><Badge tone={statusTone(r.status)}>{r.status}</Badge>{r.note ? <div className="text-xs text-gray-500">{r.note}</div> : null}</td>
                  <td className={tdCls}>{r.status === "open" && (
                    <div className="flex gap-1">
                      <button className={btnGhost} disabled={busy} onClick={() => run("İlgisiz olarak işaretlendi.", async () => { await post(`/api/admin/fin/device-review/${r.id}`, { status: "dismissed", note: ask("Gerekçe") }); reload(); })}>İlgisiz</button>
                      <button className={btnSmall} disabled={busy} onClick={() => run("İşlem yapıldı olarak işaretlendi.", async () => { await post(`/api/admin/fin/device-review/${r.id}`, { status: "actioned", note: ask("Yapılan işlem ve kanıt") }); reload(); })}>İşlem yapıldı</button>
                    </div>
                  )}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

type CheckRow = { key: string; title: string; ok: boolean; mismatches: number | null; sample: Record<string, unknown>[]; error: string | null };

/** Rapor satırları farklı şekillerde döner; sütunları satırın kendisinden çıkararak gösterir (TRY ve USD ayrı sütundur). */
function RowsTable({ rows }: { rows: Record<string, unknown>[] }) {
  if (!rows.length) return <div className="text-sm text-gray-500">Kayıt yok.</div>;
  const cols = Object.keys(rows[0]);
  return (
    <div className={tableWrap}>
      <table className={tableCls}>
        <thead><tr>{cols.map((c) => <th key={c} className={thCls}>{c}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i}>{cols.map((c) => <td key={c} className={tdCls}>{r[c] === null || r[c] === undefined ? "—" : String(r[c])}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

function Checks() {
  const checks = useApi<{ ok: boolean; checkedAt: string; checks: CheckRow[] }>("/api/admin/fin/checks");
  const journal = useApi<{ units: Record<string, { account: string; lines: number; amount: string }[]> }>("/api/admin/fin/journal");
  const report = useApi<{ note: string; channels: Record<string, unknown>[]; googlePlay: Record<string, unknown> | null; byCountry: Record<string, unknown>[]; payoutsUsd: Record<string, unknown>[]; disputes: Record<string, unknown>[]; debts: Record<string, unknown>[]; currentFx: Record<string, unknown>[] }>("/api/admin/fin/report");
  return (
    <div className="space-y-6">
      <Card title="Finans kontrolleri" subtitle="Çift ödeme, eksik kayıt, eksi bakiye, borç ve kısıtlama tutarlılığı. Her satır 0 fark bekler.">
        {checks.loading && !checks.data && <Loading />}
        {checks.error && <ErrorBox message={checks.error} onRetry={checks.reload} />}
        {checks.data && (
          <div className={tableWrap}>
            <table className={tableCls}>
              <thead><tr><th className={thCls}>Kontrol</th><th className={thCls}>Sonuç</th><th className={thCls}>Fark</th></tr></thead>
              <tbody>
                {checks.data.checks.map((c) => (
                  <tr key={c.key}>
                    <td className={tdCls}>{c.title}<div className="text-xs text-gray-500">{c.key}</div></td>
                    <td className={tdCls}><Badge tone={c.ok ? "green" : "red"}>{c.ok ? "Temiz" : c.error ? "Hata" : "Fark var"}</Badge>{c.error ? <div className="text-xs text-red-300">{c.error}</div> : null}</td>
                    <td className={tdCls}>{c.mismatches ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <Card title="Muhasebe özeti (son 30 gün)" subtitle="Mevcut işlem kayıtlarından türetilir; yeni cüzdan değildir. Birimler (Coin, Elmas, Fasulye, bayi stoğu) ayrı denkleştirilir.">
        {journal.loading && !journal.data && <Loading />}
        {journal.error && <ErrorBox message={journal.error} onRetry={journal.reload} />}
        {journal.data && Object.entries(journal.data.units).map(([unit, rows]) => (
          <div key={unit} className="mb-4">
            <div className="mb-1 text-sm font-medium text-white">{unit}</div>
            <RowsTable rows={rows} />
          </div>
        ))}
      </Card>
      <Card title="Finans raporu (son 30 gün)" subtitle={report.data?.note}>
        {report.loading && !report.data && <Loading />}
        {report.error && <ErrorBox message={report.error} onRetry={report.reload} />}
        {report.data && (
          <div className="space-y-4">
            <div><div className="mb-1 text-sm font-medium text-white">Kanallar</div><RowsTable rows={report.data.channels} /></div>
            <div><div className="mb-1 text-sm font-medium text-white">Google Play</div><RowsTable rows={report.data.googlePlay ? [report.data.googlePlay] : []} /></div>
            <div><div className="mb-1 text-sm font-medium text-white">Pazar / ülke</div><RowsTable rows={report.data.byCountry} /></div>
            <div><div className="mb-1 text-sm font-medium text-white">Fasulye hareketleri (USD sent)</div><RowsTable rows={report.data.payoutsUsd} /></div>
            <div><div className="mb-1 text-sm font-medium text-white">İade / ters ibraz</div><RowsTable rows={report.data.disputes} /></div>
            <div><div className="mb-1 text-sm font-medium text-white">Coin borçları</div><RowsTable rows={report.data.debts} /></div>
            <div><div className="mb-1 text-sm font-medium text-white">Yürürlükteki kur</div><RowsTable rows={report.data.currentFx} /></div>
          </div>
        )}
      </Card>
    </div>
  );
}
