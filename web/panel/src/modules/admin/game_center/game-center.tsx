"use client";

import { useState } from "react";
import { Gamepad2, Plus } from "lucide-react";
import { api, fmtDate, fmtNumber } from "@/core/api/api";
import { useApi } from "@/core/api/use-api";
import { Badge, Card, Empty, ErrorBox, Loading, Notice, PageHeader, StatCard, inputCls, tableWrap } from "@/shared/components/ui";
import { ActionMsg, Field, Tabs, btnDangerOutline, btnOk, btnSmall, selectCls, shortId, useAction } from "@/shared/components/kit";

// Game Center yönetimi. Yönetici: taslak oluşturur/düzenler, teste alır, kapatır, kategori ve sağlayıcı tanımlar,
// raporları ve kayıtları görür. OWNER: yayınlar, önceki sürüme döner, hukuk/mağaza uygunluk kaydını girer, takılı
// oturumu iptal eder (herkese iade). Coin hareketi panelden yapılmaz; buradaki tüm Coin bilgisi mevcut defterden okunur.

type Game = {
  id: string; slug: string; providerId: string; providerKind: string; engine: string; title: string; subtitle: string; description: string;
  iconUrl: string; coverUrl: string; categoryId: string; tags: string[]; entryUrl: string; allowedOrigins: string[]; openMode: string;
  orientation: string; playModes: string[]; minPlayers: number; maxPlayers: number; mechanic: string; economy: string; entryOptions: string[];
  houseFeeBps: number; payoutBps: number[]; resultSource: string; maxMinutes: number; minAppVersion: string; countries: string[];
  langs: string[]; platforms: string[]; sortOrder: number; featured: boolean; status: string; testUserIds: string[];
  compliance: { approved?: boolean; legalRef?: string; storeNote?: string; outcomeAck?: boolean; outcomeNote?: string; at?: string }; revision: number; publishedVersion: number | null;
  unpublishedChanges: boolean; publishErrors: string[]; maintenance: boolean; maintenanceNote: string; externalId: string | null;
  outcomeLimits: Partial<Record<OutcomeKey, number>>;
  visibilityMode: Visibility; minLevel: number; accessVersion: number; accessUpdatedAt: string | null; selectedCount: number;
  runtime: Runtime;
};
type Visibility = "all_users" | "min_level" | "selected_users";
type Runtime = {
  gameType: "trlive" | "provider"; model: "server_authoritative" | "provider_ranked" | "provider_authoritative"; providerKind: string;
  engine: string | null; entryOrigin: string | null; adapter: string | null; walletEnabled: boolean | null; secretSet: boolean | null;
  health: string | null; providerEnabled: boolean;
};
type AccessUser = { id: string; publicId: string | null; displayName: string; level: number; active: boolean; addedAt?: string; addedByName?: string | null };
type Access = {
  visibilityMode: Visibility; minLevel: number; version: number; updatedAt: string | null; updatedByName: string | null;
  selectedCount: number; users: AccessUser[];
};
type AccessHistory = {
  id: string; at: string; byName: string | null; version: number; before: { mode: Visibility; minLevel: number }; after: { mode: Visibility; minLevel: number };
  addedCount: number; removedCount: number;
};
type OutcomeKey = "minSpend" | "maxSpend" | "maxWinPerRound" | "maxMultiplier" | "maxSessionDebit" | "maxDailyDebitPerUser";
type Provider = {
  id: string; name: string; kind: string; secretEnv: string | null; secretSet: boolean; enabled: boolean; note: string;
  healthUrl: string | null; apiVersion: string; healthStatus: string; healthCheckedAt: string | null; healthDetail: string;
  adapter: string; secretEnvNext: string | null; secretNextSet: boolean; limits: { maxInFlight?: number; maxDailyDebitPerUser?: number }; walletEnabled: boolean;
};
type Live = { game_id: string; waiting: number; playing: number; countdown: number };
type Category = { id: string; name: string; sort_order: number; enabled: boolean };
type Report = {
  gameId: string; title: string; slug: string; status: string; sessions: number; finished: number; cancelled: number; seats: number;
  abandonRate: number; coinsIn: string; refunds: string; payouts: string; platformFee: string; avgLoadMs: number | null; errors: number;
  launches: number; securityEvents: number;
};
type Session = {
  id: string; mode: string; roomId: string | null; status: string; game: { title: string } | null; economy: string; entryCoins: string;
  pool: string; players: { user: { displayName: string } | null; seat: number; rank: number | null; ready?: boolean; host?: boolean }[];
  cancelReason: string | null; createdAt: string; startsAt?: string | null; readyCount?: number; pendingInvites?: number; rev?: number;
};
type SessionDetail = {
  session: Session;
  players: { user_id: string; display_name: string; public_id: string; seat: number; paid: string; refunded: string; payout: string; rank: number | null;
    joined_at: string; left_at: string | null; ready_at: string | null; kicked_at: string | null }[];
  invites: { id: string; status: string; created_at: string; responded_at: string | null; expires_at: string; from_name: string | null; to_name: string | null }[];
  events: { id: string; source: string; type: string; user_id: string | null; payload: unknown; created_at: string }[];
};

const STATUS: Record<string, [string, "gray" | "gold" | "green" | "red" | "blue"]> = {
  draft: ["Taslak", "gray"], test: ["Test", "blue"], published: ["Yayında", "green"], disabled: ["Kapalı", "red"],
  waiting: ["Bekliyor", "gold"], playing: ["Oynanıyor", "blue"], settling: ["Sonuçlanıyor", "blue"], finished: ["Bitti", "green"], cancelled: ["İptal (iade)", "red"],
};
const ECONOMY: Record<string, string> = {
  free: "Ücretsiz", fee: "Ücretli (Coin harcaması, ödül yok)", pool: "Havuzlu (doğrulanmış sonuca göre dağıtım)",
  outcome: "Sağlayıcı sonuçlu (slot/fishing benzeri; harcama ve kazanç Coin geçidinden)",
};
const OUTCOME_FIELDS: [OutcomeKey, string, string][] = [
  ["minSpend", "En düşük harcama", "tek harcama işlemi (Coin)"], ["maxSpend", "En yüksek harcama", "tek harcama işlemi (Coin)"],
  ["maxWinPerRound", "Tur kazanç sınırı", "bir turda yazılabilecek toplam kazanç"], ["maxMultiplier", "En yüksek kat", "tur kazancı ≤ turun harcaması × kat (en çok 10000)"],
  ["maxSessionDebit", "Ziyaret harcama sınırı", "bir oyun açılışında toplam net harcama"], ["maxDailyDebitPerUser", "Günlük harcama sınırı", "oyuncu başına son 24 saat"],
];
const MECHANIC: Record<string, string> = { skill: "Beceri", mixed: "Beceri + şans", chance: "Şans" };
const RESULT: Record<string, string> = { engine: "Oyun motoru (Ludo/TEK)", provider_signed: "İmzalı sağlayıcı bildirimi", none: "Sonuç yok" };
const KIND: Record<string, string> = { internal_room: "Oda oyunu (Ludo/TEK)", internal_html5: "Kendi HTML5 oyunumuz", external: "Harici sağlayıcı" };
const HEALTH: Record<string, [string, "gray" | "gold" | "green" | "red" | "blue"]> = {
  ok: ["Sağlıklı", "green"], degraded: ["Sorunlu", "gold"], down: ["Yanıt yok", "red"], unknown: ["Yoklanmadı", "gray"],
};
const VISIBILITY: Record<Visibility, string> = { all_users: "Tüm kullanıcılar", min_level: "Seviye kuralı", selected_users: "Seçili kullanıcılar" };
const GAME_TYPE: Record<string, string> = { trlive: "TR Live oyunu", provider: "Sağlayıcı oyunu" };
const RUN_MODEL: Record<string, string> = {
  server_authoritative: "Sunucu yetkili (sonuç ve havuz TR Live sunucusunda)",
  provider_ranked: "Sağlayıcı sıralar, havuzu ve dağıtımı TR Live hesaplar",
  provider_authoritative: "Sağlayıcı yetkili (sonuç sağlayıcıda, Coin TR Live finans çekirdeğinde)",
};
const visibilityText = (g: Pick<Game, "visibilityMode" | "minLevel" | "selectedCount">) =>
  g.visibilityMode === "min_level" ? `Seviye ≥ ${g.minLevel}` : g.visibilityMode === "selected_users" ? `Seçili ${g.selectedCount} kişi` : "Tüm kullanıcılar";
const INVITE: Record<string, string> = { pending: "Bekliyor", accepted: "Kabul", declined: "Ret", expired: "Süresi doldu", cancelled: "Geçersiz" };

const St = ({ s }: { s: string }) => { const [t, tone] = STATUS[s] ?? [s, "gray"]; return <Badge tone={tone}>{t}</Badge>; };
const csv = (v: string) => v.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean);

type Tab = "games" | "sessions" | "reports" | "ledger" | "wallet" | "events" | "providers" | "categories";

export default function AdminGameCenter() {
  const [tab, setTab] = useState<Tab>("games");
  const perms = useApi<{ owner?: boolean }>("/api/admin/me/permissions");
  const status = useApi<{ flag: { enabled: boolean; rolloutPercent: number; allowUserIds: string[] } | null; open: { status: string; n: number }[]; byGame?: Live[] }>("/api/admin/game-center/status");
  const owner = perms.data?.owner === true;
  return (
    <div>
      <PageHeader icon={<Gamepad2 size={18} />} kicker="İşletme yönetimi" title="Game Center"
        description="Oyun kataloğu, sürümler, oturumlar ve Coin raporu. Yayın ve uygunluk kaydı yalnızca işletme sahibindedir." />
      {status.data && (
        <div className="mb-4 grid gap-3 md:grid-cols-3">
          <StatCard label="Uygulamada görünürlük (bayrak)" value={!status.data.flag ? "Bayrak yok" : status.data.flag.enabled ? `%${status.data.flag.rolloutPercent}` : status.data.flag.allowUserIds.length ? `${status.data.flag.allowUserIds.length} test kullanıcısı` : "Kapalı"}
            note="Özellik Bayrakları → game_center" />
          <StatCard label="Bekleyen masa" value={fmtNumber(status.data.open.find((x) => x.status === "waiting")?.n ?? 0)} />
          <StatCard label="Süren oyun" value={fmtNumber(status.data.open.find((x) => x.status === "playing")?.n ?? 0)} tone="blue" />
        </div>
      )}
      <Tabs<Tab> value={tab} onChange={setTab} tabs={[
        { key: "games", label: "Oyunlar" }, { key: "sessions", label: "Oturumlar" }, { key: "reports", label: "Raporlar" },
        { key: "ledger", label: "Coin işlemleri" }, { key: "wallet", label: "Coin geçidi" }, { key: "events", label: "Hata ve güvenlik" }, { key: "providers", label: "Sağlayıcılar" },
        { key: "categories", label: "Kategoriler" },
      ]} />
      {tab === "games" && <Games owner={owner} live={status.data?.byGame ?? []} />}
      {tab === "sessions" && <Sessions owner={owner} />}
      {tab === "reports" && <Reports />}
      {tab === "ledger" && <Ledger />}
      {tab === "wallet" && <Wallet owner={owner} />}
      {tab === "events" && <Events />}
      {tab === "providers" && <Providers owner={owner} />}
      {tab === "categories" && <Categories />}
    </div>
  );
}

// ------------------------------------------------------------------ oyunlar

function Games({ owner, live }: { owner: boolean; live: Live[] }) {
  const { data, error, loading, reload } = useApi<{ games: Game[] }>("/api/admin/game-center/games");
  const { busy, msg } = useAction();
  const [creating, setCreating] = useState(false);
  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox message={error} onRetry={reload} />;
  return (
    <div className="space-y-4">
      <Card title="Kurallar">
        <ul className="list-disc space-y-1 pl-5 text-sm text-gray-400">
          <li>Kullanıcılar yalnız <b>yayınlanmış sürümü</b> görür. Taslakta yapılan değişiklik owner yeniden yayınlayana kadar kullanıcıya gitmez.</li>
          <li><b>Test</b> durumundaki oyunu yalnız test kullanıcıları listesindekiler görür.</li>
          <li><b>Havuzlu</b> oyun ve <b>şanslı ücretli</b> oyun, owner&apos;ın hukuk ve mağaza uygunluk kaydı olmadan yayınlanamaz. <b>Şans + havuz</b> kapalıdır.</li>
          <li>Havuzlu oyunda sonuç yalnız oyun motorundan ya da imzalı sağlayıcı bildiriminden gelir; oyun sayfasının beyanı Coin dağıtmaz.</li>
          <li>Oyunu <b>Kapat</b>: yeni oyuncu giremez, süren oturumlar kurala göre biter (sonuç gelmezse iade).</li>
          <li><b>Bakım modu</b>: oyun katalogda &quot;Bakımda&quot; görünür; yeni masa açılmaz, bekleyen masaya katılınamaz ve masa başlatılamaz. Bekleyen masa süresi dolunca (ya da geri sayım bitince) girişler iade edilerek kapanır; süren oyunlar sürer. Yayın ve sürüm değişmez.</li>
        </ul>
      </Card>
      {data?.games.length === 0 && <Empty title="Henüz oyun yok." note="Aşağıdan ilk oyunu ekleyin (ör. odada Ludo)." />}
      {data?.games.map((g) => (
        <GameRow key={`${g.id}:${g.revision}:${g.status}:${g.publishedVersion}:${g.maintenance}`} g={g} owner={owner} onDone={reload} live={live.find((x) => x.game_id === g.id)} />
      ))}
      {creating ? <NewGame onDone={() => { setCreating(false); reload(); }} onCancel={() => setCreating(false)} /> : (
        <button type="button" disabled={busy} className={`${btnSmall} inline-flex items-center gap-2`} onClick={() => setCreating(true)}><Plus size={14} /> Oyun ekle</button>
      )}
      <ActionMsg msg={msg} />
    </div>
  );
}

const TEMPLATES: Record<string, Record<string, unknown>> = {
  ludo: { providerId: "trlive_room", engine: "ludo", categoryId: "board", playModes: ["room"], minPlayers: 2, maxPlayers: 4, mechanic: "mixed", economy: "free", resultSource: "engine" },
  tek: { providerId: "trlive_room", engine: "tek", categoryId: "card", playModes: ["room"], minPlayers: 2, maxPlayers: 9, mechanic: "mixed", economy: "free", resultSource: "engine" },
  html5: { providerId: "trlive_html5", engine: "html5", categoryId: "casual", playModes: ["solo"], minPlayers: 1, maxPlayers: 1, mechanic: "skill", economy: "free", resultSource: "none" },
};

function NewGame({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const [tpl, setTpl] = useState("ludo");
  const [slug, setSlug] = useState("");
  const [title, setTitle] = useState("");
  const { busy, msg, run } = useAction();
  return (
    <Card title="Yeni oyun (taslak)">
      <div className="grid gap-3 md:grid-cols-3">
        <Field label="Şablon">
          <select className={selectCls} value={tpl} onChange={(e) => setTpl(e.target.value)}>
            <option value="ludo">Ludo (odada)</option><option value="tek">TEK kart oyunu (odada)</option><option value="html5">HTML5 oyun</option>
          </select>
        </Field>
        <Field label="Kısa ad" hint="küçük harf, rakam, tire"><input className={inputCls} value={slug} onChange={(e) => setSlug(e.target.value.toLowerCase())} /></Field>
        <Field label="Oyun adı"><input className={inputCls} value={title} maxLength={60} onChange={(e) => setTitle(e.target.value)} /></Field>
      </div>
      <div className="mt-3 flex gap-2">
        <button type="button" disabled={busy} className={btnSmall} onClick={() => run("Taslak oluşturuldu.", async () => {
          await api("/api/admin/game-center/games", { method: "POST", body: { ...TEMPLATES[tpl], slug, title } }); onDone();
        })}>Oluştur</button>
        <button type="button" className={btnSmall} onClick={onCancel}>Vazgeç</button>
      </div>
      <ActionMsg msg={msg} />
    </Card>
  );
}

function GameRow({ g, owner, onDone, live }: { g: Game; owner: boolean; onDone: () => void; live?: Live }) {
  const [open, setOpen] = useState(false);
  const [accessOpen, setAccessOpen] = useState(false);
  const [note, setNote] = useState(g.maintenanceNote);
  const { busy, msg, run } = useAction();
  const setStatus = (status: string) => run("Durum değişti.", async () => { await api(`/api/admin/game-center/games/${g.id}/status`, { method: "POST", body: { status } }); onDone(); });
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-2">
        <b className="text-white">{g.title}</b>
        <span className="text-xs text-gray-500">{g.slug}</span>
        <St s={g.status} />
        {g.publishedVersion != null && <Badge tone="gray">Sürüm {g.publishedVersion}</Badge>}
        {g.unpublishedChanges && <Badge tone="gold">Yayınlanmamış değişiklik</Badge>}
        <Badge tone={g.runtime?.gameType === "provider" ? "blue" : "gray"}>{GAME_TYPE[g.runtime?.gameType] ?? KIND[g.providerKind] ?? g.providerKind}</Badge>
        <Badge tone={g.visibilityMode === "all_users" ? "gray" : "gold"}>Görünürlük: {visibilityText(g)}</Badge>
        <Badge tone={g.economy === "outcome" ? "red" : g.economy === "pool" ? "gold" : "gray"}>{ECONOMY[g.economy]?.split(" (")[0]}</Badge>
        {g.compliance?.approved && <Badge tone="green">Uygunluk kaydı var</Badge>}
        {g.maintenance && <Badge tone="gold">Bakımda</Badge>}
        {g.externalId && <Badge tone="gray">Sağlayıcı kimliği: {g.externalId}</Badge>}
        {live && (live.waiting > 0 || live.playing > 0) && (
          <span className="text-xs text-gray-400">Şu an: {live.waiting} bekleyen{live.countdown > 0 ? ` (${live.countdown} geri sayımda)` : ""}, {live.playing} süren</span>
        )}
      </div>
      {g.maintenance && g.maintenanceNote && <div className="mt-1 text-xs text-gray-400">Bakım notu: {g.maintenanceNote}</div>}
      {["published", "test"].includes(g.status) && g.visibilityMode === "selected_users" && g.selectedCount === 0 && (
        <div className="mt-2"><Notice tone="error">Oyun yayında ama görünürlük &quot;Seçili kullanıcılar&quot; ve liste boş: hiçbir kullanıcı göremez (test listesindekiler hariç). Erişim bölümünden kişi ekleyin ya da görünürlüğü değiştirin.</Notice></div>
      )}
      {g.publishErrors.length > 0 && (
        <div className="mt-2"><Notice tone="error">Yayın engeli: {g.publishErrors.join(" ")}</Notice></div>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className={btnSmall} onClick={() => setOpen((x) => !x)}>{open ? "Kapat" : "Düzenle"}</button>
        <button type="button" className={btnSmall} onClick={() => setAccessOpen((x) => !x)}>{accessOpen ? "Erişimi kapat" : "Erişim ve çalışma modeli"}</button>
        {g.status !== "test" && <button type="button" disabled={busy} className={btnSmall} onClick={() => setStatus("test")}>Teste al</button>}
        {g.status !== "disabled" && <button type="button" disabled={busy} className={btnDangerOutline} onClick={() => setStatus("disabled")}>Kapat (yeni oyuncu girmez)</button>}
        {g.maintenance ? (
          <button type="button" disabled={busy} className={btnOk} onClick={() => run("Bakım bitti; yeni masa açılabilir.", async () => {
            await api(`/api/admin/game-center/games/${g.id}/maintenance`, { method: "POST", body: { on: false } }); onDone();
          })}>Bakımı bitir</button>
        ) : (
          <span className="inline-flex flex-wrap items-center gap-2">
            <input className={`${inputCls} w-56`} value={note} maxLength={160} placeholder="Bakım notu (kullanıcı görür, isteğe bağlı)" onChange={(e) => setNote(e.target.value)} />
            <button type="button" disabled={busy} className={btnDangerOutline} onClick={() => run("Bakıma alındı; yeni masa açılmaz.", async () => {
              await api(`/api/admin/game-center/games/${g.id}/maintenance`, { method: "POST", body: { on: true, note } }); onDone();
            })}>Bakıma al</button>
          </span>
        )}
        {owner && (
          <button type="button" disabled={busy || g.publishErrors.length > 0} className={btnOk}
            onClick={() => run("Yayınlandı.", async () => { await api(`/api/admin/game-center/games/${g.id}/publish`, { method: "POST" }); onDone(); })}>
            Owner: yayınla
          </button>
        )}
      </div>
      <ActionMsg msg={msg} />
      {accessOpen && <AccessPanel g={g} owner={owner} onDone={onDone} />}
      {open && <GameEditor g={g} owner={owner} onDone={onDone} />}
    </Card>
  );
}

/**
 * Oyunun çalışma modeli + merkezi erişim politikası. Karar sunucudadır (liste, ayrıntı, açılış, oturum, yeniden bağlanma,
 * harcama); bu ekran yalnız politikayı gösterir ve owner'ın değiştirmesini sağlar. Seçili kullanıcılar gerçek hesap kimliğiyle
 * eklenir: ID numarası / kullanıcı adı yalnız kişiyi BULMAK için kullanılır, liste kimlikle saklanır.
 */
function AccessPanel({ g, owner, onDone }: { g: Game; owner: boolean; onDone: () => void }) {
  const acc = useApi<{ access: Access }>(`/api/admin/game-center/games/${g.id}/access`);
  const hist = useApi<{ history: AccessHistory[] }>(`/api/admin/game-center/games/${g.id}/access/history`);
  const [mode, setMode] = useState<Visibility>(g.visibilityMode);
  const [minLevel, setMinLevel] = useState(String(g.minLevel || ""));
  const [q, setQ] = useState("");
  const [found, setFound] = useState<AccessUser[]>([]);
  const [add, setAdd] = useState<AccessUser[]>([]);
  const [remove, setRemove] = useState<string[]>([]);
  const { busy, msg, run } = useAction();
  const rt = g.runtime;
  const a = acc.data?.access;
  const reloadAll = () => { acc.reload(); hist.reload(); onDone(); };
  return (
    <div className="mt-3 space-y-3 rounded border border-gray-800 p-3">
      <div className="text-sm text-white">Çalışma modeli</div>
      <div className="grid gap-1 text-xs text-gray-300 md:grid-cols-2">
        <div>Tür: <b>{GAME_TYPE[rt?.gameType] ?? "-"}</b> · {KIND[g.providerKind] ?? g.providerKind}</div>
        <div>Model: <b>{RUN_MODEL[rt?.model] ?? "-"}</b></div>
        {rt?.engine && <div>Oyun motoru: <b>{rt.engine}</b> (sunucuda)</div>}
        {rt?.entryOrigin && <div>Oyun adresi kökeni: <b>{rt.entryOrigin}</b></div>}
        {rt?.gameType === "provider" && (
          <>
            <div>Adaptör: <b>{rt.adapter}</b> · Coin geçidi: <b>{rt.walletEnabled ? "açık" : "kapalı"}</b></div>
            <div>İmza anahtarı: <b>{rt.secretSet ? "tanımlı" : "tanımlı değil"}</b> · Sağlık: <b>{HEALTH[rt.health ?? "unknown"]?.[0] ?? rt.health}</b></div>
          </>
        )}
        {!rt?.providerEnabled && <div className="text-red-300">Sağlayıcı kapalı: oyun kimseye görünmez.</div>}
        <div>Yayın durumu: <St s={g.status} /></div>
      </div>

      <div className="text-sm text-white">Görünürlük (yayındaki sürümü kim görür)</div>
      {acc.error && <ErrorBox message={acc.error} onRetry={acc.reload} />}
      {!a ? <Loading /> : (
        <>
          <div className="text-xs text-gray-400">
            Şu an: <b className="text-gray-200">{visibilityText({ visibilityMode: a.visibilityMode, minLevel: a.minLevel, selectedCount: a.selectedCount })}</b>
            {" "}· politika sürümü {a.version}{a.updatedAt ? ` · son değişiklik ${fmtDate(a.updatedAt)}${a.updatedByName ? ` (${a.updatedByName})` : ""}` : ""}
          </div>
          <div className="text-xs text-gray-500">Taslak ve kapalı oyun kimseye görünmez. Test durumunda test listesindekiler taslağı görür. Kural her istekte sunucuda uygulanır (liste, açılış, oturum, yeniden bağlanma, harcama).</div>
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Görünürlük">
              <select className={selectCls} value={mode} disabled={!owner} onChange={(e) => setMode(e.target.value as Visibility)}>
                {(Object.keys(VISIBILITY) as Visibility[]).map((k) => <option key={k} value={k}>{VISIBILITY[k]}</option>)}
              </select>
            </Field>
            {mode === "min_level" && (
              <Field label="En düşük kullanıcı seviyesi (1–300)">
                <input className={`${inputCls} w-28`} inputMode="numeric" value={minLevel} disabled={!owner} onChange={(e) => setMinLevel(e.target.value)} />
              </Field>
            )}
          </div>

          <div className="text-xs text-gray-300">Seçili kullanıcılar ({a.selectedCount}){mode !== "selected_users" && a.selectedCount > 0 ? " — liste saklanır, şu anki görünürlükte kullanılmaz" : ""}</div>
          {a.users.length > 0 && (
            <div className={tableWrap}>
              <table className="w-full text-xs">
                <thead><tr className="text-left text-gray-500"><th className="p-1">Kullanıcı</th><th className="p-1">ID</th><th className="p-1">Seviye</th><th className="p-1">Ekleyen</th><th className="p-1" /></tr></thead>
                <tbody>
                  {a.users.map((u) => (
                    <tr key={u.id} className={remove.includes(u.id) ? "opacity-40 line-through" : ""}>
                      <td className="p-1">{u.displayName}{!u.active && <span className="ml-1 text-red-300">(etkin değil)</span>}</td>
                      <td className="p-1">{u.publicId ?? shortId(u.id)}</td>
                      <td className="p-1">{u.level}</td>
                      <td className="p-1">{u.addedByName ?? "-"}{u.addedAt ? ` · ${fmtDate(u.addedAt)}` : ""}</td>
                      <td className="p-1">{owner && (
                        <button type="button" className={btnSmall} onClick={() => setRemove((r) => r.includes(u.id) ? r.filter((x) => x !== u.id) : [...r, u.id])}>
                          {remove.includes(u.id) ? "Geri al" : "Çıkar"}
                        </button>
                      )}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {owner && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-end gap-2">
                <Field label="Kişi bul (ID numarası, kullanıcı adı ya da hesap kimliği)">
                  <input className={`${inputCls} w-64`} value={q} onChange={(e) => setQ(e.target.value)} />
                </Field>
                <button type="button" className={btnSmall} disabled={busy || !q.trim()} onClick={() => run("", async () => {
                  const r = (await api<{ users: AccessUser[] }>(`/api/admin/game-center/users/lookup?q=${encodeURIComponent(q.trim())}`)).users;
                  setFound(r);
                  if (!r.length) throw new Error("Bu bilgiyle hesap bulunamadı.");
                  return false;
                })}>Bul</button>
              </div>
              {found.map((u) => (
                <div key={u.id} className="flex flex-wrap items-center gap-2 text-xs text-gray-300">
                  <span>{u.displayName} · ID {u.publicId ?? "-"} · seviye {u.level}{!u.active && <span className="ml-1 text-red-300">(etkin değil — eklenemez)</span>}</span>
                  {u.active && !add.some((x) => x.id === u.id) && !a.users.some((x) => x.id === u.id) && (
                    <button type="button" className={btnSmall} onClick={() => setAdd((x) => [...x, u])}>Listeye ekle</button>
                  )}
                </div>
              ))}
              {add.length > 0 && (
                <div className="text-xs text-gray-300">Eklenecek: {add.map((u) => (
                  <button key={u.id} type="button" className="mr-2 underline" onClick={() => setAdd((x) => x.filter((y) => y.id !== u.id))}>{u.displayName} ✕</button>
                ))}</div>
              )}
              <button type="button" className={btnOk} disabled={busy} onClick={() => run("Görünürlük kaydedildi; bir sonraki istekte uygulanır.", async () => {
                await api(`/api/admin/game-center/games/${g.id}/access`, { method: "PUT", body: {
                  visibilityMode: mode, minLevel: mode === "min_level" ? Number(minLevel) : 0,
                  addUserIds: add.map((u) => u.id), removeUserIds: remove, expectedVersion: a.version,
                } });
                setAdd([]); setRemove([]); setFound([]); reloadAll();
              })}>Owner: görünürlüğü kaydet</button>
            </div>
          )}
          {!owner && <div className="text-xs text-gray-500">Görünürlüğü yalnız owner değiştirir (yayınla aynı sınıf). Acil durumda oyunu &quot;Kapat&quot; ile gizleyebilirsiniz.</div>}
        </>
      )}
      <ActionMsg msg={msg} />

      <div className="text-sm text-white">Erişim değişiklik geçmişi</div>
      {hist.error && <ErrorBox message={hist.error} onRetry={hist.reload} />}
      {(hist.data?.history ?? []).length === 0 ? <div className="text-xs text-gray-500">Kayıt yok.</div> : (
        <ul className="space-y-1 text-xs text-gray-300">
          {hist.data!.history.map((h) => (
            <li key={h.id}>
              {fmtDate(h.at)} · {h.byName ?? "-"} · sürüm {h.version}: {VISIBILITY[h.before?.mode] ?? h.before?.mode}{h.before?.mode === "min_level" ? ` ≥${h.before.minLevel}` : ""}
              {" → "}{VISIBILITY[h.after?.mode] ?? h.after?.mode}{h.after?.mode === "min_level" ? ` ≥${h.after.minLevel}` : ""}
              {h.addedCount ? ` · +${h.addedCount} kişi` : ""}{h.removedCount ? ` · −${h.removedCount} kişi` : ""}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function GameEditor({ g, owner, onDone }: { g: Game; owner: boolean; onDone: () => void }) {
  const [f, setF] = useState({
    title: g.title, subtitle: g.subtitle, description: g.description, iconUrl: g.iconUrl, coverUrl: g.coverUrl, categoryId: g.categoryId,
    entryUrl: g.entryUrl, allowedOrigins: g.allowedOrigins.join(", "), openMode: g.openMode, orientation: g.orientation,
    playModes: g.playModes.join(", "), minPlayers: String(g.minPlayers), maxPlayers: String(g.maxPlayers), mechanic: g.mechanic,
    economy: g.economy, entryOptions: g.entryOptions.join(", "), houseFeeBps: String(g.houseFeeBps), payoutBps: g.payoutBps.join(", "),
    resultSource: g.resultSource, maxMinutes: String(g.maxMinutes), minAppVersion: g.minAppVersion, countries: g.countries.join(", "),
    langs: g.langs.join(", "), platforms: g.platforms.join(", "), sortOrder: String(g.sortOrder), featured: g.featured,
    testUserIds: g.testUserIds.join(", "),
  });
  const set = (k: keyof typeof f, v: string | boolean) => setF((p) => ({ ...p, [k]: v }));
  const [wl, setWl] = useState<Record<OutcomeKey, string>>(() => Object.fromEntries(OUTCOME_FIELDS.map(([k]) => [k, g.outcomeLimits?.[k] !== undefined ? String(g.outcomeLimits[k]) : ""])) as Record<OutcomeKey, string>);
  const { busy, msg, run } = useAction();
  const save = () => run("Taslak kaydedildi (yayın için owner onayı gerekir).", async () => {
    await api(`/api/admin/game-center/games/${g.id}`, { method: "PATCH", body: {
      title: f.title, subtitle: f.subtitle, description: f.description, iconUrl: f.iconUrl, coverUrl: f.coverUrl, categoryId: f.categoryId,
      entryUrl: f.entryUrl, allowedOrigins: csv(f.allowedOrigins), openMode: f.openMode, orientation: f.orientation, playModes: csv(f.playModes),
      minPlayers: Number(f.minPlayers), maxPlayers: Number(f.maxPlayers), mechanic: f.mechanic, economy: f.economy,
      entryOptions: csv(f.entryOptions).map(Number), houseFeeBps: Number(f.houseFeeBps), payoutBps: csv(f.payoutBps).map(Number),
      resultSource: f.resultSource, maxMinutes: Number(f.maxMinutes), minAppVersion: f.minAppVersion, countries: csv(f.countries),
      langs: csv(f.langs), platforms: csv(f.platforms), sortOrder: Number(f.sortOrder), featured: f.featured, testUserIds: csv(f.testUserIds),
      ...(f.economy === "outcome" || Object.keys(g.outcomeLimits ?? {}).length ? { outcomeLimits: Object.fromEntries(Object.entries(wl).filter(([, v]) => v.trim() !== "").map(([k, v]) => [k, v.trim()])) } : {}),
    } });
    onDone();
  });
  const room = g.providerKind === "internal_room";
  return (
    <div className="mt-4 space-y-4 border-t border-[#2a241a] pt-4">
      <div className="grid gap-3 md:grid-cols-3">
        <Field label="Oyun adı"><input className={inputCls} value={f.title} maxLength={60} onChange={(e) => set("title", e.target.value)} /></Field>
        <Field label="Alt başlık"><input className={inputCls} value={f.subtitle} maxLength={120} onChange={(e) => set("subtitle", e.target.value)} /></Field>
        <Field label="Kategori"><input className={inputCls} value={f.categoryId} onChange={(e) => set("categoryId", e.target.value)} /></Field>
        <Field label="İkon adresi (https)"><input className={inputCls} value={f.iconUrl} onChange={(e) => set("iconUrl", e.target.value)} /></Field>
        <Field label="Kapak adresi (https)"><input className={inputCls} value={f.coverUrl} onChange={(e) => set("coverUrl", e.target.value)} /></Field>
        <Field label="Sıra"><input className={inputCls} value={f.sortOrder} onChange={(e) => set("sortOrder", e.target.value)} /></Field>
        {!room && <>
          <Field label="Açılış adresi" hint="https; açılış kodu # parçasıyla eklenir"><input className={inputCls} value={f.entryUrl} onChange={(e) => set("entryUrl", e.target.value)} /></Field>
          <Field label="İzinli kökenler" hint="virgülle; WebView yalnız bunlara gider"><input className={inputCls} value={f.allowedOrigins} onChange={(e) => set("allowedOrigins", e.target.value)} /></Field>
          <Field label="Açılış biçimi">
            <select className={selectCls} value={f.openMode} onChange={(e) => set("openMode", e.target.value)}><option value="overlay">Oda üstünde (ses sürer)</option><option value="full">Tam ekran</option></select>
          </Field>
        </>}
        <Field label="Oynama biçimi" hint="room, lobby, solo ya da direct (masasız: King/Kedi; tek başına)"><input className={inputCls} value={f.playModes} onChange={(e) => set("playModes", e.target.value)} /></Field>
        <Field label="En az oyuncu"><input className={inputCls} value={f.minPlayers} onChange={(e) => set("minPlayers", e.target.value)} /></Field>
        <Field label="En çok oyuncu"><input className={inputCls} value={f.maxPlayers} onChange={(e) => set("maxPlayers", e.target.value)} /></Field>
        <Field label="Mekanik">
          <select className={selectCls} value={f.mechanic} onChange={(e) => set("mechanic", e.target.value)}>{Object.entries(MECHANIC).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        </Field>
        <Field label="Ekonomi">
          <select className={selectCls} value={f.economy} onChange={(e) => set("economy", e.target.value)}>{Object.entries(ECONOMY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        </Field>
        <Field label="Giriş Coin tutarları" hint="virgülle (ör. 100, 500)"><input className={inputCls} value={f.entryOptions} onChange={(e) => set("entryOptions", e.target.value)} /></Field>
        <Field label="Platform payı (baz puan)" hint="1000 = %10, en çok 3000"><input className={inputCls} value={f.houseFeeBps} onChange={(e) => set("houseFeeBps", e.target.value)} /></Field>
        <Field label="Havuz payları (baz puan)" hint="1., 2., … sıra; toplam 10000"><input className={inputCls} value={f.payoutBps} onChange={(e) => set("payoutBps", e.target.value)} /></Field>
        <Field label="Sonuç kaynağı">
          <select className={selectCls} value={f.resultSource} onChange={(e) => set("resultSource", e.target.value)}>{Object.entries(RESULT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        </Field>
        <Field label="En uzun süre (dk)"><input className={inputCls} value={f.maxMinutes} onChange={(e) => set("maxMinutes", e.target.value)} /></Field>
        <Field label="En düşük uygulama sürümü"><input className={inputCls} value={f.minAppVersion} onChange={(e) => set("minAppVersion", e.target.value)} /></Field>
        <Field label="Ülkeler" hint="boş = hepsi; TR, DE"><input className={inputCls} value={f.countries} onChange={(e) => set("countries", e.target.value)} /></Field>
        <Field label="Diller" hint="boş = hepsi; tr, en"><input className={inputCls} value={f.langs} onChange={(e) => set("langs", e.target.value)} /></Field>
        <Field label="Platformlar" hint="boş = hepsi; android, ios"><input className={inputCls} value={f.platforms} onChange={(e) => set("platforms", e.target.value)} /></Field>
        <Field label="Test kullanıcıları (kimlik)" hint="virgülle; Test durumunda yalnız bunlar görür"><input className={inputCls} value={f.testUserIds} onChange={(e) => set("testUserIds", e.target.value)} /></Field>
      </div>
      {f.economy === "outcome" && (
        <Card title="Tur sınırları (sağlayıcı sonuçlu oyun)" subtitle="Hepsi zorunlu, tam sayı. Coin geçidi her harcama ve kazancı yayınlanmış sınırlarla sunucuda denetler; sağlayıcı bunları aşamaz. Değişiklik yeni yayın ister.">
          <div className="grid gap-3 md:grid-cols-3">
            {OUTCOME_FIELDS.map(([k, label, hint]) => (
              <Field key={k} label={label} hint={hint}><input className={inputCls} inputMode="numeric" value={wl[k]} onChange={(e) => setWl({ ...wl, [k]: e.target.value.replace(/\D/g, "") })} /></Field>
            ))}
          </div>
          <Notice tone="error">Bu model satın alınmış Coin&apos;le sonucu sağlayıcının belirlediği tura girilmesidir. Yayın için owner&apos;ın ayrı hukuk/mağaza değerlendirme onayı gerekir.</Notice>
        </Card>
      )}
      <Field label="Açıklama"><textarea className={inputCls} rows={3} value={f.description} maxLength={2000} onChange={(e) => set("description", e.target.value)} /></Field>
      <label className="flex items-center gap-2 text-sm text-gray-300"><input type="checkbox" checked={f.featured} onChange={(e) => set("featured", e.target.checked)} /> Öne çıkar</label>
      <button type="button" disabled={busy} className={btnSmall} onClick={save}>Taslağı kaydet</button>
      <ActionMsg msg={msg} />
      {owner && <OwnerTools g={g} onDone={onDone} />}
    </div>
  );
}

function OwnerTools({ g, onDone }: { g: Game; onDone: () => void }) {
  const versions = useApi<{ versions: { version: number; published_at: string; revision: string }[] }>(`/api/admin/game-center/games/${g.id}/versions`);
  const [c, setC] = useState({
    approved: g.compliance?.approved === true, legalRef: g.compliance?.legalRef ?? "", storeNote: g.compliance?.storeNote ?? "",
    outcomeAck: g.compliance?.outcomeAck === true, outcomeNote: g.compliance?.outcomeNote ?? "",
  });
  const outcome = g.economy === "outcome";
  const { busy, msg, run } = useAction();
  return (
    <Card title="Owner işlemleri" subtitle="Hukuk/mağaza uygunluk kaydı ve sürüm geri alma">
      <div className="grid gap-3 md:grid-cols-2">
        <Field label="Hukuki görüş kaynağı" hint="ör. avukat görüşü tarihi / dosya no"><input className={inputCls} value={c.legalRef} onChange={(e) => setC({ ...c, legalRef: e.target.value })} /></Field>
        <Field label="Mağaza politikası notu" hint="Google Play / App Store değerlendirmesi"><input className={inputCls} value={c.storeNote} onChange={(e) => setC({ ...c, storeNote: e.target.value })} /></Field>
      </div>
      <label className="mt-2 flex items-center gap-2 text-sm text-gray-300"><input type="checkbox" checked={c.approved} onChange={(e) => setC({ ...c, approved: e.target.checked })} /> Bu oyun modeli hukuken ve mağaza politikasına göre uygundur</label>
      {outcome && (
        <div className="mt-3 space-y-2 rounded border border-red-900/60 p-3">
          <div className="text-sm text-red-300">Sağlayıcı sonuçlu oyun: oyuncu satın alınmış Coin&apos;le sonucu sağlayıcının belirlediği tura girer; kazandığı Coin hediye → elmas → ödeme zinciriyle nakde yaklaşabilir. Bu, birçok ülkede gerçek parayla şans oyunu sayılabilir ve mağaza politikalarına takılabilir.</div>
          <Field label="Değerlendirme notu" hint="hangi ülke, hangi mağaza kuralı, hangi hukuki görüş"><input className={inputCls} value={c.outcomeNote} maxLength={600} onChange={(e) => setC({ ...c, outcomeNote: e.target.value })} /></Field>
          <label className="flex items-center gap-2 text-sm text-gray-300"><input type="checkbox" checked={c.outcomeAck} disabled={!c.approved} onChange={(e) => setC({ ...c, outcomeAck: e.target.checked })} /> Bu riski ayrıca değerlendirdim; bu oyunun yayınına onay veriyorum</label>
        </div>
      )}
      <button type="button" disabled={busy} className={`${btnSmall} mt-2`} onClick={() => run("Uygunluk kaydı yazıldı.", async () => {
        await api(`/api/admin/game-center/games/${g.id}/compliance`, { method: "PUT", body: outcome ? c : { approved: c.approved, legalRef: c.legalRef, storeNote: c.storeNote } }); onDone();
      })}>Uygunluk kaydını kaydet</button>
      <div className="mt-4 text-sm text-gray-400">Yayınlanmış sürümler</div>
      <div className="mt-2 flex flex-wrap gap-2">
        {(versions.data?.versions ?? []).map((v) => (
          <button key={v.version} type="button" disabled={busy || v.version === g.publishedVersion} className={btnSmall}
            onClick={() => run(`Sürüm ${v.version} yayında.`, async () => { await api(`/api/admin/game-center/games/${g.id}/rollback`, { method: "POST", body: { version: v.version } }); onDone(); })}>
            Sürüm {v.version} · {fmtDate(v.published_at)}{v.version === g.publishedVersion ? " (yayında)" : " → geri dön"}
          </button>
        ))}
        {versions.data?.versions.length === 0 && <span className="text-xs text-gray-500">Henüz yayın yok.</span>}
      </div>
      <ActionMsg msg={msg} />
    </Card>
  );
}

// ------------------------------------------------------------------ oturumlar, raporlar, kayıtlar

function Sessions({ owner }: { owner: boolean }) {
  const [status, setStatus] = useState("");
  const { data, error, loading, reload } = useApi<{ sessions: Session[] }>(`/api/admin/game-center/sessions${status ? `?status=${status}` : ""}`);
  const { busy, msg, run } = useAction();
  const [detail, setDetail] = useState<string | null>(null);
  return (
    <Card title="Oturumlar" action={
      <select className={selectCls} value={status} onChange={(e) => setStatus(e.target.value)}>
        <option value="">Hepsi</option>{["waiting", "playing", "finished", "cancelled"].map((s) => <option key={s} value={s}>{STATUS[s][0]}</option>)}
      </select>
    }>
      {loading && !data && <Loading />}
      {error && <ErrorBox message={error} onRetry={reload} />}
      {data?.sessions.length === 0 && <Empty title="Oturum yok." />}
      <div className={tableWrap}>
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-gray-500"><tr><th>Oturum</th><th>Oyun</th><th>Biçim</th><th>Durum</th><th>Giriş</th><th>Havuz</th><th>Oyuncular</th><th>Zaman</th><th /></tr></thead>
          <tbody>
            {data?.sessions.map((s) => (
              <tr key={s.id} className="border-t border-[#2a241a]">
                <td className="py-2 font-mono text-xs">{shortId(s.id)}</td><td>{s.game?.title}</td><td>{s.mode}</td>
                <td><St s={s.status} />{s.cancelReason ? <span className="ml-1 text-xs text-gray-500">{s.cancelReason}</span> : null}</td>
                <td>{fmtNumber(s.entryCoins)}</td><td>{fmtNumber(s.pool)}</td>
                <td className="text-xs">
                  {s.players.map((p) => `${p.user?.displayName ?? "?"}${p.host ? " ★" : ""}${p.rank ? ` (#${p.rank})` : ""}`).join(", ")}
                  {s.status === "waiting" && s.readyCount != null && <span className="ml-1 text-gray-500">· hazır {s.readyCount}/{s.players.length}</span>}
                  {s.startsAt && s.status === "waiting" && <span className="ml-1 text-yellow-400">· geri sayımda</span>}
                </td>
                <td className="text-xs">{fmtDate(s.createdAt)}</td>
                <td className="whitespace-nowrap">
                  <button type="button" className={btnSmall} onClick={() => setDetail(detail === s.id ? null : s.id)}>{detail === s.id ? "Gizle" : "Ayrıntı"}</button>
                  {owner && ["waiting", "playing"].includes(s.status) && (
                  <button type="button" disabled={busy} className={btnDangerOutline} onClick={() => run("İptal edildi, girişler iade edildi.", async () => {
                    await api(`/api/admin/game-center/sessions/${s.id}/cancel`, { method: "POST" }); reload();
                  })}>İptal + iade</button>
                )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ActionMsg msg={msg} />
      {detail && <SessionDetailView id={detail} />}
    </Card>
  );
}

/** Oturum ayrıntısı: oyuncular (çıkan ve çıkarılanlar dahil), davetler ve olay zaman çizelgesi. Salt okunur. */
function SessionDetailView({ id }: { id: string }) {
  const { data, error, loading, reload } = useApi<SessionDetail>(`/api/admin/game-center/sessions/${id}`);
  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox message={error} onRetry={reload} />;
  if (!data) return null;
  const t = (v: string | null) => (v ? fmtDate(v) : "—");
  return (
    <div className="mt-4 space-y-4 border-t border-[#2a241a] pt-4">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <b className="text-white">{data.session.game?.title}</b> <St s={data.session.status} />
        <span className="font-mono text-xs text-gray-500">{id}</span>
        {data.session.rev != null && <Badge tone="gray">Durum sürümü {data.session.rev}</Badge>}
        <button type="button" className={btnSmall} onClick={reload}>Yenile</button>
      </div>
      <div className={tableWrap}>
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-gray-500"><tr><th>Koltuk</th><th>Oyuncu</th><th>Giriş</th><th>İade</th><th>Ödül</th><th>Sıra</th><th>Katıldı</th><th>Hazır</th><th>Ayrıldı</th><th>Çıkarıldı</th></tr></thead>
          <tbody>
            {data.players.map((p) => (
              <tr key={`${p.user_id}:${p.joined_at}`} className="border-t border-[#2a241a]">
                <td className="py-2">{p.seat + 1}</td><td>{p.display_name} <span className="text-xs text-gray-500">{p.public_id}</span></td>
                <td>{fmtNumber(p.paid)}</td><td>{fmtNumber(p.refunded)}</td><td>{fmtNumber(p.payout)}</td><td>{p.rank ?? "—"}</td>
                <td className="text-xs">{t(p.joined_at)}</td><td className="text-xs">{t(p.ready_at)}</td><td className="text-xs">{t(p.left_at)}</td>
                <td className="text-xs">{p.kicked_at ? <span className="text-red-400">{t(p.kicked_at)}</span> : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {data.invites.length > 0 && (
        <div className={tableWrap}>
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-gray-500"><tr><th>Davet eden</th><th>Davet edilen</th><th>Durum</th><th>Gönderildi</th><th>Yanıt</th><th>Son geçerlilik</th></tr></thead>
            <tbody>
              {data.invites.map((i) => (
                <tr key={i.id} className="border-t border-[#2a241a]">
                  <td className="py-2">{i.from_name ?? "—"}</td><td>{i.to_name ?? "—"}</td><td>{INVITE[i.status] ?? i.status}</td>
                  <td className="text-xs">{t(i.created_at)}</td><td className="text-xs">{t(i.responded_at)}</td><td className="text-xs">{t(i.expires_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className={tableWrap}>
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-gray-500"><tr><th>Zaman</th><th>Kaynak</th><th>Tür</th><th>Ayrıntı</th></tr></thead>
          <tbody>
            {data.events.map((e) => (
              <tr key={e.id} className="border-t border-[#2a241a]">
                <td className="py-2 text-xs">{fmtDate(e.created_at)}</td><td>{e.source}</td><td>{e.type}</td>
                <td className="max-w-md truncate font-mono text-[11px] text-gray-500">{e.payload ? JSON.stringify(e.payload) : ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {data.events.length === 0 && <Empty title="Bu oturum için olay kaydı yok." />}
    </div>
  );
}

function Reports() {
  const [days, setDays] = useState("30");
  const rep = useApi<{ games: Report[] }>(`/api/admin/game-center/reports?days=${days}`);
  const rec = useApi<{ mismatches: { id: string; expected: string; actual: string }[]; openSessions: number }>(`/api/admin/game-center/reconcile?days=${days}`);
  return (
    <div className="space-y-4">
      <Card title="Mutabakat" subtitle="Her oturumun defter (activity_ledger) toplamı oturum kayıtlarıyla birebir mi?" action={
        <select className={selectCls} value={days} onChange={(e) => setDays(e.target.value)}>{["1", "7", "30", "90"].map((d) => <option key={d} value={d}>Son {d} gün</option>)}</select>
      }>
        {rec.data && (rec.data.mismatches.length === 0
          ? <Notice>Uyuşmazlık yok. Açık oturum: {rec.data.openSessions}</Notice>
          : <Notice tone="error">{rec.data.mismatches.length} oturumda uyuşmazlık: {rec.data.mismatches.map((m) => `${shortId(m.id)} (beklenen ${m.expected}, defter ${m.actual})`).join("; ")}</Notice>)}
      </Card>
      <Card title="Oyun performansı ve Coin">
        {rep.loading && !rep.data && <Loading />}
        {rep.error && <ErrorBox message={rep.error} onRetry={rep.reload} />}
        <div className={tableWrap}>
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-gray-500"><tr>
              <th>Oyun</th><th>Oturum</th><th>Biten</th><th>İptal</th><th>Terk</th><th>Coin giriş</th><th>İade</th><th>Ödül</th><th>Platform payı</th><th>Açılış</th><th>Ort. yükleme</th><th>Hata</th><th>Güvenlik</th>
            </tr></thead>
            <tbody>
              {rep.data?.games.map((r) => (
                <tr key={r.gameId} className="border-t border-[#2a241a]">
                  <td className="py-2">{r.title} <St s={r.status} /></td><td>{r.sessions}</td><td>{r.finished}</td><td>{r.cancelled}</td>
                  <td>%{Math.round(r.abandonRate * 100)}</td><td>{fmtNumber(r.coinsIn)}</td><td>{fmtNumber(r.refunds)}</td><td>{fmtNumber(r.payouts)}</td>
                  <td>{fmtNumber(r.platformFee)}</td><td>{r.launches}</td><td>{r.avgLoadMs != null ? `${r.avgLoadMs} ms` : "—"}</td><td>{r.errors}</td><td>{r.securityEvents}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

function Ledger() {
  const [sessionId, setSessionId] = useState("");
  const q = /^[0-9a-f-]{36}$/i.test(sessionId.trim()) ? `?sessionId=${sessionId.trim()}` : "";
  const { data, error, loading, reload } = useApi<{ items: { id: string; display_name: string; public_id: string; game: string; type: string; amount: string; balance_after: string; tx_id: string; session_id: string; created_at: string }[] }>(`/api/admin/game-center/ledger${q}`);
  const TYPE: Record<string, string> = { spend: "Giriş", refund: "İade", win: "Ödül" };
  return (
    <Card title="Coin işlemleri" subtitle="Yalnız mevcut defterden okunur (activity_ledger, etkinlik = game_center). Panelden Coin hareketi yapılmaz.">
      <Field label="Oturum kimliği ile süz"><input className={inputCls} value={sessionId} onChange={(e) => setSessionId(e.target.value)} placeholder="tam oturum kimliği" /></Field>
      {loading && !data && <Loading />}
      {error && <ErrorBox message={error} onRetry={reload} />}
      <div className={`${tableWrap} mt-3`}>
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-gray-500"><tr><th>Zaman</th><th>Kullanıcı</th><th>Oyun</th><th>Tür</th><th>Tutar</th><th>Sonraki bakiye</th><th>Oturum</th><th>İşlem kimliği</th></tr></thead>
          <tbody>
            {data?.items.map((x) => (
              <tr key={x.id} className="border-t border-[#2a241a]">
                <td className="py-2 text-xs">{fmtDate(x.created_at)}</td><td>{x.display_name} <span className="text-xs text-gray-500">{x.public_id}</span></td>
                <td>{x.game}</td><td>{TYPE[x.type] ?? x.type}</td><td className={x.amount.startsWith("-") ? "text-red-400" : "text-green-400"}>{fmtNumber(x.amount)}</td>
                <td>{fmtNumber(x.balance_after)}</td><td className="font-mono text-xs">{shortId(x.session_id ?? "")}</td><td className="font-mono text-[10px] text-gray-500">{x.tx_id.split(":").slice(1, 2).join("")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function Events() {
  const [source, setSource] = useState("security");
  const [type, setType] = useState("");
  const [sessionId, setSessionId] = useState("");
  // Geçersiz süzgeç sunucuya gönderilmez (sunucu da ayrıca denetler).
  const qs = new URLSearchParams();
  if (source) qs.set("source", source);
  if (/^[a-z0-9_.-]{2,40}$/.test(type.trim())) qs.set("type", type.trim());
  if (/^[0-9a-f-]{36}$/i.test(sessionId.trim())) qs.set("sessionId", sessionId.trim());
  const q = qs.toString();
  const { data, error, loading, reload } = useApi<{ items: { id: string; title: string | null; session_id: string | null; source: string; type: string; payload: unknown; created_at: string }[] }>(`/api/admin/game-center/events${q ? `?${q}` : ""}`);
  return (
    <Card title="Hata, güvenlik ve yönetim kayıtları" action={
      <select className={selectCls} value={source} onChange={(e) => setSource(e.target.value)}>
        <option value="security">Güvenlik</option><option value="client">Oyun sayfası (hata/performans)</option><option value="provider">Sağlayıcı</option><option value="server">Sunucu / yönetim</option><option value="">Hepsi</option>
      </select>
    }>
      <div className="mb-3 grid gap-3 md:grid-cols-2">
        <Field label="Olay türü (başı)" hint="ör. lobby, admin., bridge"><input className={inputCls} value={type} onChange={(e) => setType(e.target.value.toLowerCase())} /></Field>
        <Field label="Oturum kimliği"><input className={inputCls} value={sessionId} onChange={(e) => setSessionId(e.target.value)} placeholder="tam oturum kimliği" /></Field>
      </div>
      {loading && !data && <Loading />}
      {error && <ErrorBox message={error} onRetry={reload} />}
      {data?.items.length === 0 && <Empty title="Kayıt yok." />}
      <div className={tableWrap}>
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-gray-500"><tr><th>Zaman</th><th>Kaynak</th><th>Tür</th><th>Oyun</th><th>Oturum</th><th>Ayrıntı</th></tr></thead>
          <tbody>
            {data?.items.map((x) => (
              <tr key={x.id} className="border-t border-[#2a241a]">
                <td className="py-2 text-xs">{fmtDate(x.created_at)}</td><td>{x.source}</td><td>{x.type}</td><td>{x.title ?? "—"}</td>
                <td className="font-mono text-xs">{x.session_id ? shortId(x.session_id) : "—"}</td>
                <td className="max-w-md truncate font-mono text-[11px] text-gray-500">{x.payload ? JSON.stringify(x.payload) : ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function Providers({ owner }: { owner: boolean }) {
  const { data, error, loading, reload } = useApi<{ providers: Provider[] }>("/api/admin/game-center/providers");
  const contract = useApi<{ version: string; supported: string[]; errors: Record<string, string> }>("/api/admin/game-center/providers/contract");
  const wallet = useApi<WalletContract>("/api/admin/game-center/wallet/contract");
  const blank = { id: "", name: "", kind: "external", secretEnv: "", note: "", enabled: true, healthUrl: "", apiVersion: "1", adapter: "native", secretEnvNext: "", maxInFlight: "", maxDailyDebitPerUser: "" };
  const [f, setF] = useState(blank);
  const { busy, msg, run } = useAction();
  const external = (data?.providers ?? []).filter((p) => p.kind === "external");
  return (
    <div className="space-y-4">
      <Card title="Sağlayıcılar" subtitle="İmza anahtarı veritabanında tutulmaz: sunucuda GC_ ile başlayan ortam değişkenine yazılır, burada yalnız adı girilir.">
        {loading && !data && <Loading />}
        {error && <ErrorBox message={error} onRetry={reload} />}
        <div className={tableWrap}>
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-gray-500"><tr><th>Kimlik</th><th>Ad</th><th>Tür</th><th>Anahtar değişkeni</th><th>Anahtar</th><th>Durum</th><th>Sözleşme</th><th>Sağlık</th><th>Coin geçidi</th><th /></tr></thead>
            <tbody>
              {data?.providers.map((p) => (
                <tr key={p.id} className="border-t border-[#2a241a]">
                  <td className="py-2 font-mono text-xs">{p.id}</td><td>{p.name}</td><td>{KIND[p.kind] ?? p.kind}</td><td className="font-mono text-xs">{p.secretEnv ?? "—"}</td>
                  <td>{p.secretEnv ? (p.secretSet ? <Badge tone="green">Sunucuda tanımlı</Badge> : <Badge tone="red">Tanımlı değil</Badge>) : "—"}</td>
                  <td>{p.enabled ? <Badge tone="green">Açık</Badge> : <Badge tone="red">Kapalı</Badge>}</td>
                  <td className="text-xs">{p.kind === "external" ? `v${p.apiVersion}` : "—"}</td>
                  <td className="text-xs">
                    {p.kind !== "external" ? "—" : (() => { const [t, tone] = HEALTH[p.healthStatus] ?? [p.healthStatus, "gray" as const]; return <Badge tone={tone}>{t}</Badge>; })()}
                    {p.kind === "external" && p.healthCheckedAt && <div className="text-gray-500">{fmtDate(p.healthCheckedAt)}{p.healthDetail ? ` · ${p.healthDetail}` : ""}</div>}
                  </td>
                  <td className="text-xs">
                    {p.kind !== "external" ? "—" : <>
                      {p.walletEnabled ? <Badge tone="green">Açık</Badge> : <Badge tone="gray">Kapalı</Badge>}
                      <div className="text-gray-500">{p.adapter}{p.secretEnvNext ? ` · ikinci anahtar ${p.secretNextSet ? "tanımlı" : "TANIMSIZ"}` : ""}</div>
                      {(p.limits?.maxInFlight || p.limits?.maxDailyDebitPerUser) && <div className="text-gray-500">{p.limits.maxInFlight ? `eşzamanlı ${p.limits.maxInFlight}` : ""}{p.limits.maxDailyDebitPerUser ? ` · günlük ${fmtNumber(p.limits.maxDailyDebitPerUser)}` : ""}</div>}
                    </>}
                  </td>
                  <td className="whitespace-nowrap">
                    <button type="button" className={btnSmall} onClick={() => setF({
                      id: p.id, name: p.name, kind: p.kind === "external" ? "external" : "internal_html5", secretEnv: p.secretEnv ?? "", note: p.note, enabled: p.enabled,
                      healthUrl: p.healthUrl ?? "", apiVersion: p.apiVersion, adapter: p.adapter ?? "native", secretEnvNext: p.secretEnvNext ?? "",
                      maxInFlight: p.limits?.maxInFlight ? String(p.limits.maxInFlight) : "", maxDailyDebitPerUser: p.limits?.maxDailyDebitPerUser ? String(p.limits.maxDailyDebitPerUser) : "",
                    })}>Düzenle</button>
                    {owner && p.kind === "external" && (
                      <button type="button" disabled={busy || (!p.walletEnabled && !p.secretSet)} className={p.walletEnabled ? btnDangerOutline : btnOk}
                        onClick={() => run(p.walletEnabled ? "Coin geçidi kapatıldı (açık turlar kapanabilir, yeni harcama yok)." : "Coin geçidi açıldı.", async () => {
                          if (!window.confirm(p.walletEnabled ? `${p.name}: Coin geçidi kapatılsın mı? Yeni harcama alınmaz; açık turların kazancı/iadesi sürer.` : `${p.name}: Coin geçidi açılsın mı? Sağlayıcı imzalı istekle oyuncu Coin'i harcatabilir (yayınlı sınırlar içinde).`)) return false;
                          await api(`/api/admin/game-center/providers/${p.id}/wallet`, { method: "POST", body: { enabled: !p.walletEnabled } }); reload();
                        })}>{p.walletEnabled ? "Geçidi kapat" : "Geçidi aç"}</button>
                    )}
                    {p.kind === "external" && (
                      <button type="button" disabled={busy || !p.healthUrl} className={btnSmall} onClick={() => run("Yoklandı.", async () => {
                        await api(`/api/admin/game-center/providers/${p.id}/health`, { method: "POST" }); reload();
                      })}>Şimdi yokla</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <Card title="Sağlayıcı ekle / düzenle">
        <div className="grid gap-3 md:grid-cols-3">
          <Field label="Kimlik"><input className={inputCls} value={f.id} onChange={(e) => setF({ ...f, id: e.target.value.toLowerCase() })} /></Field>
          <Field label="Ad"><input className={inputCls} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field label="Tür">
            <select className={selectCls} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}><option value="external">Harici sağlayıcı</option><option value="internal_html5">Kendi HTML5 sunucumuz</option></select>
          </Field>
          <Field label="Anahtar değişkeninin adı" hint="ör. GC_ACME_KEY (anahtarın kendisi DEĞİL)"><input className={inputCls} value={f.secretEnv} onChange={(e) => setF({ ...f, secretEnv: e.target.value.toUpperCase() })} /></Field>
          <Field label="Not"><input className={inputCls} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
          <Field label="Durum"><label className="flex items-center gap-2 text-sm text-gray-300"><input type="checkbox" checked={f.enabled} onChange={(e) => setF({ ...f, enabled: e.target.checked })} /> Açık</label></Field>
          {f.kind === "external" && <>
            <Field label="Sağlık adresi" hint="https; imzalı GET ile 5 dakikada bir yoklanır (boş = yoklanmaz)"><input className={inputCls} value={f.healthUrl} maxLength={300} onChange={(e) => setF({ ...f, healthUrl: e.target.value.trim() })} /></Field>
            <Field label="Sözleşme sürümü" hint={`bu sunucu: ${contract.data?.supported.join(", ") ?? "…"}`}><input className={inputCls} value={f.apiVersion} maxLength={3} onChange={(e) => setF({ ...f, apiVersion: e.target.value.replace(/\D/g, "") })} /></Field>
            <Field label="Coin geçidi protokolü" hint="sağlayıcıya özel adaptör yalnız resmî API belgesi gelince eklenir">
              <select className={selectCls} value={f.adapter} onChange={(e) => setF({ ...f, adapter: e.target.value })}>{(wallet.data?.adapters ?? ["native"]).map((a) => <option key={a} value={a}>{a === "native" ? "TR Live yerel (v2)" : a}</option>)}</select>
            </Field>
            <Field label="İkinci anahtar değişkeni" hint="anahtar değişimi süresince (ör. GC_ACME_KEY_NEXT); boş = yok"><input className={inputCls} value={f.secretEnvNext} onChange={(e) => setF({ ...f, secretEnvNext: e.target.value.toUpperCase() })} /></Field>
            <Field label="Eşzamanlı istek sınırı" hint="boş = 8; aşılırsa sağlayıcıya 'yeniden dene' döner"><input className={inputCls} inputMode="numeric" value={f.maxInFlight} onChange={(e) => setF({ ...f, maxInFlight: e.target.value.replace(/\D/g, "") })} /></Field>
            <Field label="Oyuncu başına günlük harcama (tüm oyunları)" hint="boş = yalnız oyun sınırları"><input className={inputCls} inputMode="numeric" value={f.maxDailyDebitPerUser} onChange={(e) => setF({ ...f, maxDailyDebitPerUser: e.target.value.replace(/\D/g, "") })} /></Field>
          </>}
        </div>
        <button type="button" disabled={busy} className={`${btnSmall} mt-3`} onClick={() => run("Kaydedildi.", async () => {
          const ext = f.kind === "external";
          await api("/api/admin/game-center/providers", { method: "PUT", body: {
            id: f.id, name: f.name, kind: f.kind, note: f.note, enabled: f.enabled,
            secretEnv: f.secretEnv || null, healthUrl: ext && f.healthUrl ? f.healthUrl : null, apiVersion: ext ? f.apiVersion || "1" : "1",
            adapter: ext ? f.adapter : "native", secretEnvNext: ext && f.secretEnvNext ? f.secretEnvNext : null,
            limits: ext ? { maxInFlight: f.maxInFlight, maxDailyDebitPerUser: f.maxDailyDebitPerUser } : {},
          } }); reload();
        })}>Kaydet</button>
        <ActionMsg msg={msg} />
      </Card>
      {external.length > 0 && <CatalogValidate providers={external} />}
      <Card title="Sağlayıcı sözleşmesi" subtitle="Lisanslı bir sağlayıcıyla anlaşma yapıldığında entegrasyon bu kurallara göre yapılır. Bugün tanımlı harici sağlayıcı yoksa bu yalnız bilgidir.">
        {contract.data ? (
          <div className="space-y-2 text-sm text-gray-400">
            <div>Sözleşme sürümü: <b className="text-white">v{contract.data.version}</b> · Desteklenen: {contract.data.supported.map((v) => `v${v}`).join(", ")}</div>
            <ul className="list-disc space-y-1 pl-5">
              {Object.entries(contract.data.errors).map(([code, text]) => <li key={code}><span className="font-mono text-white">{code}</span> — {text}</li>)}
            </ul>
          </div>
        ) : contract.error ? <ErrorBox message={contract.error} onRetry={contract.reload} /> : <Loading />}
      </Card>
    </div>
  );
}

// ------------------------------------------------------------------ ortak Coin geçidi

type WalletContract = { protocol: string; adapters: string[]; ops: string[]; path: string; headers: string[]; signature: string; outcomeLimits: string[]; providerLimits: string[] };
type WalletTx = {
  id: string; provider_id: string; provider_tx_id: string; op: string; model: string | null; game_id: string | null; title: string | null; session_id: string | null;
  user_id: string | null; display_name: string | null; public_id: string | null; round_id: string | null; ref_tx_id: string | null; amount: string;
  http_status: number; error: string | null; ledger_tx_id: string | null; key_slot: string; created_at: string;
};
type Recon = {
  ok: boolean; days: number; checked: number; mismatches: { providerId: string; txId: string; op: string; kind: string; gateway?: string; ledger?: string }[];
  orphans: { tx_id: string; amount: string; kind: string; created_at: string }[]; totals: { provider_id: string; model: string; op: string; n: number; sum: string }[];
};
type ProviderRecon = {
  ok: boolean; providerCount: number; trliveCount: number; missingAtTrlive: string[]; rejectedAtTrlive: { txId: string; httpStatus: number }[];
  missingAtProvider: string[]; mismatched: { txId: string; provider: { op: string; amount: string }; trlive: { op: string; amount: string } }[];
};
const OP: Record<string, string> = { debit: "Harcama", credit: "Kazanç", rollback: "Geri alma", refund: "Tur iadesi", settle: "Tur kapanışı" };
const MODEL: Record<string, string> = { pool: "Havuzlu", fee: "Ücretli", outcome: "Sağlayıcı sonuçlu" };

/**
 * Ortak Coin geçidi: sağlayıcı işlemleri (gc_wallet_tx), uyarılar, iç mutabakat (geçit ↔ Coin defteri), sağlayıcı raporu karşılaştırması
 * ve owner'ın denetimli telafi işlemi. Bakiye burada değişmez; tek istisna owner telafisidir (gerekçe zorunlu, kayıtlı, tek seferlik).
 */
function Wallet({ owner }: { owner: boolean }) {
  const [days, setDays] = useState("7");
  const providers = useApi<{ providers: Provider[] }>("/api/admin/game-center/providers");
  const external = (providers.data?.providers ?? []).filter((p) => p.kind === "external");
  const summary = useApi<{ items: { provider_id: string; model: string | null; op: string; applied: boolean; n: number; sum: string; last_at: string }[] }>(`/api/admin/game-center/wallet/summary?days=${days}`);
  const alerts = useApi<{ events: { id: string; type: string; source: string; payload: unknown; created_at: string }[];
    staleRounds: { provider_id: string; game_id: string; round_id: string; first_at: string; spent: string; credited: string }[];
    rejections: { provider_id: string; code: string; n: number }[] }>(`/api/admin/game-center/wallet/alerts?days=${days}`);
  return (
    <div className="space-y-4">
      <Notice>Sağlayıcı oyunlarında Coin yalnız TR Live finans çekirdeğinde hareket eder (Coin defteri). Bu ekran işlemleri gösterir; bakiye değiştirmez. Geçit sağlayıcı başına varsayılan KAPALI&apos;dır (Sağlayıcılar sekmesi → owner).</Notice>
      <div className="flex items-center gap-2 text-sm text-gray-400">Dönem
        <select className={selectCls} value={days} onChange={(e) => setDays(e.target.value)}><option value="1">Son 1 gün</option><option value="7">Son 7 gün</option><option value="30">Son 30 gün</option><option value="90">Son 90 gün</option></select>
      </div>
      <Card title="Sağlayıcı bazında özet" subtitle="Uygulanan ve reddedilen işlemler; tutar oyuncunun Coin'ine etkisidir (harcama eksi).">
        {summary.loading && !summary.data && <Loading />}
        {summary.error && <ErrorBox message={summary.error} onRetry={summary.reload} />}
        {summary.data?.items.length === 0 && <Empty title="Bu dönemde geçit işlemi yok." note="Bugün anlaşmalı harici sağlayıcı yoksa bu normaldir." />}
        {!!summary.data?.items.length && (
          <div className={tableWrap}>
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-gray-500"><tr><th>Sağlayıcı</th><th>Model</th><th>İşlem</th><th>Sonuç</th><th>Adet</th><th>Toplam</th><th>Son</th></tr></thead>
              <tbody>
                {summary.data.items.map((x, i) => (
                  <tr key={i} className="border-t border-[#2a241a]">
                    <td className="py-2 font-mono text-xs">{x.provider_id}</td><td>{x.model ? MODEL[x.model] ?? x.model : "—"}</td><td>{OP[x.op] ?? x.op}</td>
                    <td>{x.applied ? <Badge tone="green">Uygulandı</Badge> : <Badge tone="red">Ret</Badge>}</td><td>{fmtNumber(x.n)}</td>
                    <td className={x.sum.startsWith("-") ? "text-red-400" : "text-green-400"}>{fmtNumber(x.sum)}</td><td className="text-xs">{fmtDate(x.last_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <Card title="Uyarılar" subtitle="Çakışan tekrar (aynı işlem kimliği farklı içerik), imza/zaman retleri, zamanlayıcı hataları, açık kalmış sağlayıcı turları, ret dağılımı.">
        {alerts.loading && !alerts.data && <Loading />}
        {alerts.error && <ErrorBox message={alerts.error} onRetry={alerts.reload} />}
        {alerts.data && (
          <div className="space-y-3 text-sm">
            {alerts.data.staleRounds.length > 0 && (
              <div>
                <div className="mb-1 text-amber-300 text-xs">30 dakikadan uzun açık kalan sağlayıcı turları (sağlayıcıya sorun; gerekirse owner telafisi)</div>
                {alerts.data.staleRounds.map((r) => (
                  <div key={`${r.provider_id}:${r.game_id}:${r.round_id}`} className="font-mono text-xs text-gray-300">{r.provider_id} · tur {r.round_id} · harcama {fmtNumber(r.spent ?? "0")} · kazanç {fmtNumber(r.credited)} · {fmtDate(r.first_at)}</div>
                ))}
              </div>
            )}
            {alerts.data.rejections.length > 0 && (
              <div className="flex flex-wrap gap-2">{alerts.data.rejections.map((r) => <Badge key={`${r.provider_id}:${r.code}`} tone="gray">{r.provider_id} · {r.code ?? "?"} × {r.n}</Badge>)}</div>
            )}
            {alerts.data.events.length === 0 && alerts.data.staleRounds.length === 0 && <Empty title="Uyarı yok." />}
            {alerts.data.events.map((e) => (
              <div key={e.id} className="border-t border-[#2a241a] pt-1">
                <span className="text-xs text-gray-500">{fmtDate(e.created_at)}</span> <Badge tone={e.source === "security" ? "red" : "gray"}>{e.type}</Badge>
                <div className="truncate font-mono text-[11px] text-gray-500">{e.payload ? JSON.stringify(e.payload) : ""}</div>
              </div>
            ))}
          </div>
        )}
      </Card>
      <WalletReconcile days={days} providers={external} />
      <WalletTxList providers={external} />
      {owner && external.length > 0 && <ProviderReportDiff providers={external} />}
      {owner && <WalletAdjust providers={external} />}
    </div>
  );
}

function WalletReconcile({ days, providers }: { days: string; providers: Provider[] }) {
  const [pid, setPid] = useState("");
  const [out, setOut] = useState<Recon | null>(null);
  const { busy, msg, run } = useAction();
  return (
    <Card title="İç mutabakat" subtitle="Her uygulanmış geçit işlemi Coin defterinde aynı tutarla bulunmalı; sağlayıcı turunun her defter satırı da bir geçit işlemine bağlı olmalı. Salt okumadır.">
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Sağlayıcı"><select className={selectCls} value={pid} onChange={(e) => setPid(e.target.value)}><option value="">Hepsi</option>{providers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
        <button type="button" disabled={busy} className={btnSmall} onClick={() => run("Mutabakat tamamlandı.", async () => {
          setOut(await api(`/api/admin/game-center/wallet/reconcile?days=${days}${pid ? `&providerId=${encodeURIComponent(pid)}` : ""}`));
        })}>Mutabakatı çalıştır</button>
      </div>
      <ActionMsg msg={msg} />
      {out && (
        <div className="mt-3 space-y-2 text-sm">
          {out.ok ? <Notice>Tutarlı: {fmtNumber(out.checked)} işlem defterle birebir.</Notice> : <Notice tone="error">Tutarsızlık var: {out.mismatches.length} işlem, {out.orphans.length} bağsız defter satırı.</Notice>}
          {out.mismatches.map((m) => <div key={`${m.providerId}:${m.txId}`} className="font-mono text-xs text-red-300">{m.providerId} · {m.txId} · {OP[m.op] ?? m.op} · {m.kind}{m.gateway ? ` (geçit ${m.gateway} / defter ${m.ledger})` : ""}</div>)}
          {out.orphans.map((o) => <div key={o.tx_id} className="font-mono text-xs text-red-300">bağsız defter: {o.tx_id} · {o.kind} · {fmtNumber(o.amount)}</div>)}
          {out.totals.length > 0 && <div className="text-xs text-gray-500">{out.totals.map((t) => `${t.provider_id}/${t.model ?? "-"}/${OP[t.op] ?? t.op}: ${t.n} işlem, ${t.sum}`).join(" · ")}</div>}
        </div>
      )}
    </Card>
  );
}

function WalletTxList({ providers }: { providers: Provider[] }) {
  const [f, setF] = useState({ providerId: "", op: "", applied: "", txId: "", round: "", sessionId: "", userId: "" });
  const qs = new URLSearchParams();
  if (f.providerId) qs.set("providerId", f.providerId);
  if (f.op) qs.set("op", f.op);
  if (f.applied) qs.set("applied", f.applied);
  if (/^[A-Za-z0-9_.:-]{1,100}$/.test(f.txId.trim())) qs.set("txId", f.txId.trim());
  if (/^[A-Za-z0-9_-]{1,64}$/.test(f.round.trim())) qs.set("round", f.round.trim());
  if (/^[0-9a-f-]{36}$/i.test(f.sessionId.trim())) qs.set("sessionId", f.sessionId.trim());
  if (/^[0-9a-f-]{36}$/i.test(f.userId.trim())) qs.set("userId", f.userId.trim());
  const q = qs.toString();
  const { data, error, loading, reload } = useApi<{ items: WalletTx[] }>(`/api/admin/game-center/wallet/tx${q ? `?${q}` : ""}`);
  return (
    <Card title="Geçit işlemleri" subtitle="Sağlayıcının işlem kimliği ↔ TR Live Coin defteri kaydı. Ret kayıtları da saklanır (aynı kimlik aynı yanıtı alır).">
      <div className="mb-3 grid gap-3 md:grid-cols-4">
        <Field label="Sağlayıcı"><select className={selectCls} value={f.providerId} onChange={(e) => setF({ ...f, providerId: e.target.value })}><option value="">Hepsi</option>{providers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
        <Field label="İşlem"><select className={selectCls} value={f.op} onChange={(e) => setF({ ...f, op: e.target.value })}><option value="">Hepsi</option>{Object.entries(OP).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <Field label="Sonuç"><select className={selectCls} value={f.applied} onChange={(e) => setF({ ...f, applied: e.target.value })}><option value="">Hepsi</option><option value="true">Uygulandı</option><option value="false">Ret</option></select></Field>
        <Field label="İşlem kimliği"><input className={inputCls} value={f.txId} onChange={(e) => setF({ ...f, txId: e.target.value })} /></Field>
        <Field label="Tur"><input className={inputCls} value={f.round} onChange={(e) => setF({ ...f, round: e.target.value })} /></Field>
        <Field label="Oturum kimliği"><input className={inputCls} value={f.sessionId} onChange={(e) => setF({ ...f, sessionId: e.target.value })} /></Field>
        <Field label="Kullanıcı kimliği"><input className={inputCls} value={f.userId} onChange={(e) => setF({ ...f, userId: e.target.value })} /></Field>
      </div>
      {loading && !data && <Loading />}
      {error && <ErrorBox message={error} onRetry={reload} />}
      {data?.items.length === 0 && <Empty title="Kayıt yok." />}
      {!!data?.items.length && (
        <div className={tableWrap}>
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-gray-500"><tr><th>Zaman</th><th>Sağlayıcı</th><th>İşlem kimliği</th><th>İşlem</th><th>Oyun</th><th>Oyuncu</th><th>Tur</th><th>Tutar</th><th>Sonuç</th><th>Defter</th></tr></thead>
            <tbody>
              {data.items.map((x) => (
                <tr key={x.id} className="border-t border-[#2a241a]">
                  <td className="py-2 text-xs">{fmtDate(x.created_at)}</td><td className="font-mono text-xs">{x.provider_id}</td>
                  <td className="font-mono text-[11px]">{x.provider_tx_id}{x.ref_tx_id ? <div className="text-gray-500">→ {x.ref_tx_id}</div> : null}{x.key_slot === "next" ? <div className="text-gray-500">ikinci anahtar</div> : null}</td>
                  <td>{OP[x.op] ?? x.op}{x.model ? <div className="text-xs text-gray-500">{MODEL[x.model] ?? x.model}</div> : null}</td>
                  <td>{x.title ?? "—"}</td><td>{x.display_name ?? "—"} <span className="text-xs text-gray-500">{x.public_id ?? ""}</span></td>
                  <td className="font-mono text-xs">{x.round_id ?? "—"}</td>
                  <td className={x.amount.startsWith("-") ? "text-red-400" : x.amount === "0" ? "text-gray-500" : "text-green-400"}>{fmtNumber(x.amount)}</td>
                  <td>{x.http_status === 200 ? <Badge tone="green">Uygulandı</Badge> : <Badge tone="red">{x.error ?? x.http_status}</Badge>}</td>
                  <td className="font-mono text-[10px] text-gray-500">{x.ledger_tx_id ? "var" : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

/** Sağlayıcının gönderdiği işlem raporunu geçit kayıtlarıyla karşılaştırır (salt okuma; yalnız özet olayı yazılır). */
function ProviderReportDiff({ providers }: { providers: Provider[] }) {
  const today = new Date();
  const iso = (d: Date) => d.toISOString().slice(0, 16);
  const [pid, setPid] = useState(providers[0]?.id ?? "");
  const [from, setFrom] = useState(iso(new Date(today.getTime() - 864e5)));
  const [to, setTo] = useState(iso(today));
  const [raw, setRaw] = useState('[\n  { "txId": "", "op": "debit", "amount": "0" }\n]');
  const [out, setOut] = useState<ProviderRecon | null>(null);
  const { busy, msg, run } = useAction();
  return (
    <Card title="Sağlayıcı raporu mutabakatı (owner)" subtitle="Sağlayıcının 'uygulandı' dediği işlemler (en çok 5000, en çok 31 gün) ↔ TR Live geçit kayıtları. Hiçbir Coin hareketi yapmaz.">
      <div className="grid gap-3 md:grid-cols-3">
        <Field label="Sağlayıcı"><select className={selectCls} value={pid} onChange={(e) => setPid(e.target.value)}>{providers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
        <Field label="Başlangıç (UTC)"><input type="datetime-local" className={inputCls} value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label="Bitiş (UTC)"><input type="datetime-local" className={inputCls} value={to} onChange={(e) => setTo(e.target.value)} /></Field>
      </div>
      <Field label="Rapor (JSON dizi: txId, op, amount — tutar pozitif)"><textarea className={`${inputCls} font-mono`} rows={5} value={raw} onChange={(e) => setRaw(e.target.value)} /></Field>
      <button type="button" disabled={busy || !pid} className={`${btnSmall} mt-2`} onClick={() => run("Karşılaştırıldı.", async () => {
        let items: unknown;
        try { items = JSON.parse(raw); } catch { throw new Error("JSON okunamadı."); }
        setOut(await api("/api/admin/game-center/wallet/reconcile/provider", { method: "POST", body: { providerId: pid, from: `${from}:00Z`, to: `${to}:00Z`, items } }));
      })}>Karşılaştır</button>
      <ActionMsg msg={msg} />
      {out && (
        <div className="mt-3 space-y-1 text-sm">
          {out.ok ? <Notice>Uyuşuyor: sağlayıcı {out.providerCount}, TR Live {out.trliveCount} işlem.</Notice> : <Notice tone="error">Fark var (sağlayıcı {out.providerCount}, TR Live {out.trliveCount}).</Notice>}
          {out.missingAtTrlive.length > 0 && <div className="text-red-300">TR Live&apos;da yok: <span className="font-mono text-xs">{out.missingAtTrlive.join(", ")}</span></div>}
          {out.rejectedAtTrlive.length > 0 && <div className="text-red-300">TR Live&apos;da reddedilmiş: <span className="font-mono text-xs">{out.rejectedAtTrlive.map((r) => `${r.txId} (${r.httpStatus})`).join(", ")}</span></div>}
          {out.missingAtProvider.length > 0 && <div className="text-amber-300">Sağlayıcı raporunda yok: <span className="font-mono text-xs">{out.missingAtProvider.join(", ")}</span></div>}
          {out.mismatched.map((m) => <div key={m.txId} className="font-mono text-xs text-red-300">{m.txId}: sağlayıcı {m.provider.op} {m.provider.amount} / TR Live {m.trlive.op} {m.trlive.amount}</div>)}
        </div>
      )}
    </Card>
  );
}

/** Owner'ın denetimli telafi işlemi: kayıtlı bir sağlayıcı sonuçlu işleme bağlı, tutarı o işlemle sınırlı, tek seferlik, gerekçeli. */
function WalletAdjust({ providers }: { providers: Provider[] }) {
  const [f, setF] = useState({ providerId: providers[0]?.id ?? "", txId: "", action: "refund", reason: "" });
  const { busy, msg, run } = useAction();
  return (
    <Card title="Denetimli telafi (owner)" subtitle="Yalnız sağlayıcı sonuçlu turdaki uygulanmış bir işleme yapılır: harcamanın iadesi ya da hatalı kazancın geri alınması. Tur kapanır; aynı işlem ikinci kez düzeltilemez; gerekçe ve iki adımlı doğrulama zorunludur. Havuzlu turlar bu yolla düzeltilmez.">
      <div className="grid gap-3 md:grid-cols-4">
        <Field label="Sağlayıcı"><select className={selectCls} value={f.providerId} onChange={(e) => setF({ ...f, providerId: e.target.value })}>{providers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
        <Field label="Sağlayıcı işlem kimliği"><input className={inputCls} value={f.txId} onChange={(e) => setF({ ...f, txId: e.target.value.trim() })} /></Field>
        <Field label="İşlem"><select className={selectCls} value={f.action} onChange={(e) => setF({ ...f, action: e.target.value })}><option value="refund">Harcamayı iade et</option><option value="cancel">Kazancı geri al</option></select></Field>
        <Field label="Gerekçe" hint="5–300 karakter; kayda geçer"><input className={inputCls} value={f.reason} maxLength={300} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>
      </div>
      <button type="button" disabled={busy || !f.providerId || !f.txId || f.reason.trim().length < 5} className={`${btnDangerOutline} mt-3`} onClick={() => run("Telafi yazıldı.", async () => {
        if (!window.confirm(`${f.txId}: ${f.action === "refund" ? "harcama iade edilecek" : "kazanç geri alınacak"}. Bu işlem kayda geçer ve geri alınamaz. Devam edilsin mi?`)) return false;
        await api("/api/admin/game-center/wallet/adjust", { method: "POST", body: f });
        setF({ ...f, txId: "", reason: "" });
      })}>Telafiyi uygula</button>
      <ActionMsg msg={msg} />
    </Card>
  );
}

/** Sağlayıcı kataloğunu doğrular; hiçbir şey kaydetmez. Geçen oyunlar için taslak "Oyunlar" sekmesinden ayrıca oluşturulur. */
function CatalogValidate({ providers }: { providers: Provider[] }) {
  const [pid, setPid] = useState(providers[0]?.id ?? "");
  const [raw, setRaw] = useState('{\n  "apiVersion": "1",\n  "games": []\n}');
  const [out, setOut] = useState<{ ok: boolean; error?: string; items: { index: number; externalId: string; error?: string; draft?: { title: string; slug: string } }[] } | null>(null);
  const { busy, msg, run } = useAction();
  return (
    <Card title="Sağlayıcı kataloğunu doğrula" subtitle="Yalnız denetler, hiçbir şey kaydetmez. Taslak oluşturma ve yayın her zamanki gibi ayrı adımdır.">
      <div className="grid gap-3 md:grid-cols-3">
        <Field label="Sağlayıcı">
          <select className={selectCls} value={pid} onChange={(e) => setPid(e.target.value)}>{providers.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.id})</option>)}</select>
        </Field>
      </div>
      <Field label="Katalog (JSON)"><textarea className={`${inputCls} font-mono`} rows={6} value={raw} onChange={(e) => setRaw(e.target.value)} /></Field>
      <button type="button" disabled={busy || !pid} className={`${btnSmall} mt-2`} onClick={() => run("Doğrulandı.", async () => {
        let body: unknown;
        try { body = JSON.parse(raw); } catch { throw new Error("JSON okunamadı."); }
        setOut(await api(`/api/admin/game-center/providers/${pid}/catalog/validate`, { method: "POST", body }));
      })}>Doğrula</button>
      <ActionMsg msg={msg} />
      {out && (
        <div className="mt-3 space-y-1 text-sm">
          {out.error ? <Notice tone="error">{out.error}</Notice> : out.ok ? <Notice>Bütün kayıtlar geçerli ({out.items.length}).</Notice> : <Notice tone="error">Bazı kayıtlar geçersiz.</Notice>}
          {out.items.map((x) => (
            <div key={x.index} className={x.error ? "text-red-400" : "text-gray-300"}>#{x.index + 1} {x.externalId || "(kimlik yok)"}: {x.error ?? `geçerli → ${x.draft?.title} (${x.draft?.slug})`}</div>
          ))}
        </div>
      )}
    </Card>
  );
}

function Categories() {
  const { data, error, loading, reload } = useApi<{ categories: Category[] }>("/api/admin/game-center/categories");
  const [f, setF] = useState({ id: "", name: "", sortOrder: "0", enabled: true });
  const { busy, msg, run } = useAction();
  return (
    <Card title="Kategoriler">
      {loading && !data && <Loading />}
      {error && <ErrorBox message={error} onRetry={reload} />}
      <div className="mb-4 flex flex-wrap gap-2">
        {data?.categories.map((c) => (
          <button key={c.id} type="button" className={btnSmall} onClick={() => setF({ id: c.id, name: c.name, sortOrder: String(c.sort_order), enabled: c.enabled })}>
            {c.name} <span className="text-xs text-gray-500">({c.id}{c.enabled ? "" : ", kapalı"})</span>
          </button>
        ))}
      </div>
      <div className="grid gap-3 md:grid-cols-4">
        <Field label="Kimlik"><input className={inputCls} value={f.id} onChange={(e) => setF({ ...f, id: e.target.value.toLowerCase() })} /></Field>
        <Field label="Ad"><input className={inputCls} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Sıra"><input className={inputCls} value={f.sortOrder} onChange={(e) => setF({ ...f, sortOrder: e.target.value })} /></Field>
        <Field label="Durum"><label className="flex items-center gap-2 text-sm text-gray-300"><input type="checkbox" checked={f.enabled} onChange={(e) => setF({ ...f, enabled: e.target.checked })} /> Açık</label></Field>
      </div>
      <button type="button" disabled={busy} className={`${btnSmall} mt-3`} onClick={() => run("Kaydedildi.", async () => {
        await api("/api/admin/game-center/categories", { method: "PUT", body: { ...f, sortOrder: Number(f.sortOrder) || 0 } }); reload();
      })}>Kaydet</button>
      <ActionMsg msg={msg} />
    </Card>
  );
}
