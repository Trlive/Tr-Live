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
  compliance: { approved?: boolean; legalRef?: string; storeNote?: string; at?: string }; revision: number; publishedVersion: number | null;
  unpublishedChanges: boolean; publishErrors: string[];
};
type Provider = { id: string; name: string; kind: string; secretEnv: string | null; secretSet: boolean; enabled: boolean; note: string };
type Category = { id: string; name: string; sort_order: number; enabled: boolean };
type Report = {
  gameId: string; title: string; slug: string; status: string; sessions: number; finished: number; cancelled: number; seats: number;
  abandonRate: number; coinsIn: string; refunds: string; payouts: string; platformFee: string; avgLoadMs: number | null; errors: number;
  launches: number; securityEvents: number;
};
type Session = {
  id: string; mode: string; roomId: string | null; status: string; game: { title: string } | null; economy: string; entryCoins: string;
  pool: string; players: { user: { displayName: string } | null; seat: number; rank: number | null }[]; cancelReason: string | null; createdAt: string;
};

const STATUS: Record<string, [string, "gray" | "gold" | "green" | "red" | "blue"]> = {
  draft: ["Taslak", "gray"], test: ["Test", "blue"], published: ["Yayında", "green"], disabled: ["Kapalı", "red"],
  waiting: ["Bekliyor", "gold"], playing: ["Oynanıyor", "blue"], settling: ["Sonuçlanıyor", "blue"], finished: ["Bitti", "green"], cancelled: ["İptal (iade)", "red"],
};
const ECONOMY: Record<string, string> = { free: "Ücretsiz", fee: "Ücretli (Coin harcaması, ödül yok)", pool: "Havuzlu (doğrulanmış sonuca göre dağıtım)" };
const MECHANIC: Record<string, string> = { skill: "Beceri", mixed: "Beceri + şans", chance: "Şans" };
const RESULT: Record<string, string> = { engine: "Oyun motoru (Ludo/TEK)", provider_signed: "İmzalı sağlayıcı bildirimi", none: "Sonuç yok" };
const KIND: Record<string, string> = { internal_room: "Oda oyunu (Ludo/TEK)", internal_html5: "Kendi HTML5 oyunumuz", external: "Harici sağlayıcı" };

const St = ({ s }: { s: string }) => { const [t, tone] = STATUS[s] ?? [s, "gray"]; return <Badge tone={tone}>{t}</Badge>; };
const csv = (v: string) => v.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean);

type Tab = "games" | "sessions" | "reports" | "ledger" | "events" | "providers" | "categories";

export default function AdminGameCenter() {
  const [tab, setTab] = useState<Tab>("games");
  const perms = useApi<{ owner?: boolean }>("/api/admin/me/permissions");
  const status = useApi<{ flag: { enabled: boolean; rolloutPercent: number; allowUserIds: string[] } | null; open: { status: string; n: number }[] }>("/api/admin/game-center/status");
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
        { key: "ledger", label: "Coin işlemleri" }, { key: "events", label: "Hata ve güvenlik" }, { key: "providers", label: "Sağlayıcılar" },
        { key: "categories", label: "Kategoriler" },
      ]} />
      {tab === "games" && <Games owner={owner} />}
      {tab === "sessions" && <Sessions owner={owner} />}
      {tab === "reports" && <Reports />}
      {tab === "ledger" && <Ledger />}
      {tab === "events" && <Events />}
      {tab === "providers" && <Providers />}
      {tab === "categories" && <Categories />}
    </div>
  );
}

// ------------------------------------------------------------------ oyunlar

function Games({ owner }: { owner: boolean }) {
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
        </ul>
      </Card>
      {data?.games.length === 0 && <Empty title="Henüz oyun yok." note="Aşağıdan ilk oyunu ekleyin (ör. odada Ludo)." />}
      {data?.games.map((g) => <GameRow key={`${g.id}:${g.revision}:${g.status}:${g.publishedVersion}`} g={g} owner={owner} onDone={reload} />)}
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

function GameRow({ g, owner, onDone }: { g: Game; owner: boolean; onDone: () => void }) {
  const [open, setOpen] = useState(false);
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
        <Badge tone="gray">{KIND[g.providerKind] ?? g.providerKind}</Badge>
        <Badge tone={g.economy === "pool" ? "gold" : "gray"}>{ECONOMY[g.economy]?.split(" (")[0]}</Badge>
        {g.compliance?.approved && <Badge tone="green">Uygunluk kaydı var</Badge>}
      </div>
      {g.publishErrors.length > 0 && (
        <div className="mt-2"><Notice tone="error">Yayın engeli: {g.publishErrors.join(" ")}</Notice></div>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className={btnSmall} onClick={() => setOpen((x) => !x)}>{open ? "Kapat" : "Düzenle"}</button>
        {g.status !== "test" && <button type="button" disabled={busy} className={btnSmall} onClick={() => setStatus("test")}>Teste al</button>}
        {g.status !== "disabled" && <button type="button" disabled={busy} className={btnDangerOutline} onClick={() => setStatus("disabled")}>Kapat (yeni oyuncu girmez)</button>}
        {owner && (
          <button type="button" disabled={busy || g.publishErrors.length > 0} className={btnOk}
            onClick={() => run("Yayınlandı.", async () => { await api(`/api/admin/game-center/games/${g.id}/publish`, { method: "POST" }); onDone(); })}>
            Owner: yayınla
          </button>
        )}
      </div>
      <ActionMsg msg={msg} />
      {open && <GameEditor g={g} owner={owner} onDone={onDone} />}
    </Card>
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
  const { busy, msg, run } = useAction();
  const save = () => run("Taslak kaydedildi (yayın için owner onayı gerekir).", async () => {
    await api(`/api/admin/game-center/games/${g.id}`, { method: "PATCH", body: {
      title: f.title, subtitle: f.subtitle, description: f.description, iconUrl: f.iconUrl, coverUrl: f.coverUrl, categoryId: f.categoryId,
      entryUrl: f.entryUrl, allowedOrigins: csv(f.allowedOrigins), openMode: f.openMode, orientation: f.orientation, playModes: csv(f.playModes),
      minPlayers: Number(f.minPlayers), maxPlayers: Number(f.maxPlayers), mechanic: f.mechanic, economy: f.economy,
      entryOptions: csv(f.entryOptions).map(Number), houseFeeBps: Number(f.houseFeeBps), payoutBps: csv(f.payoutBps).map(Number),
      resultSource: f.resultSource, maxMinutes: Number(f.maxMinutes), minAppVersion: f.minAppVersion, countries: csv(f.countries),
      langs: csv(f.langs), platforms: csv(f.platforms), sortOrder: Number(f.sortOrder), featured: f.featured, testUserIds: csv(f.testUserIds),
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
  const [c, setC] = useState({ approved: g.compliance?.approved === true, legalRef: g.compliance?.legalRef ?? "", storeNote: g.compliance?.storeNote ?? "" });
  const { busy, msg, run } = useAction();
  return (
    <Card title="Owner işlemleri" subtitle="Hukuk/mağaza uygunluk kaydı ve sürüm geri alma">
      <div className="grid gap-3 md:grid-cols-2">
        <Field label="Hukuki görüş kaynağı" hint="ör. avukat görüşü tarihi / dosya no"><input className={inputCls} value={c.legalRef} onChange={(e) => setC({ ...c, legalRef: e.target.value })} /></Field>
        <Field label="Mağaza politikası notu" hint="Google Play / App Store değerlendirmesi"><input className={inputCls} value={c.storeNote} onChange={(e) => setC({ ...c, storeNote: e.target.value })} /></Field>
      </div>
      <label className="mt-2 flex items-center gap-2 text-sm text-gray-300"><input type="checkbox" checked={c.approved} onChange={(e) => setC({ ...c, approved: e.target.checked })} /> Bu oyun modeli hukuken ve mağaza politikasına göre uygundur</label>
      <button type="button" disabled={busy} className={`${btnSmall} mt-2`} onClick={() => run("Uygunluk kaydı yazıldı.", async () => {
        await api(`/api/admin/game-center/games/${g.id}/compliance`, { method: "PUT", body: c }); onDone();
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
                <td className="text-xs">{s.players.map((p) => `${p.user?.displayName ?? "?"}${p.rank ? ` (#${p.rank})` : ""}`).join(", ")}</td>
                <td className="text-xs">{fmtDate(s.createdAt)}</td>
                <td>{owner && ["waiting", "playing"].includes(s.status) && (
                  <button type="button" disabled={busy} className={btnDangerOutline} onClick={() => run("İptal edildi, girişler iade edildi.", async () => {
                    await api(`/api/admin/game-center/sessions/${s.id}/cancel`, { method: "POST" }); reload();
                  })}>İptal + iade</button>
                )}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ActionMsg msg={msg} />
    </Card>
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
  const { data, error, loading, reload } = useApi<{ items: { id: string; title: string | null; session_id: string | null; source: string; type: string; payload: unknown; created_at: string }[] }>(`/api/admin/game-center/events${source ? `?source=${source}` : ""}`);
  return (
    <Card title="Hata, güvenlik ve yönetim kayıtları" action={
      <select className={selectCls} value={source} onChange={(e) => setSource(e.target.value)}>
        <option value="security">Güvenlik</option><option value="client">Oyun sayfası (hata/performans)</option><option value="provider">Sağlayıcı</option><option value="server">Sunucu / yönetim</option><option value="">Hepsi</option>
      </select>
    }>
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

function Providers() {
  const { data, error, loading, reload } = useApi<{ providers: Provider[] }>("/api/admin/game-center/providers");
  const [f, setF] = useState({ id: "", name: "", kind: "external", secretEnv: "", note: "", enabled: true });
  const { busy, msg, run } = useAction();
  return (
    <div className="space-y-4">
      <Card title="Sağlayıcılar" subtitle="İmza anahtarı veritabanında tutulmaz: sunucuda GC_ ile başlayan ortam değişkenine yazılır, burada yalnız adı girilir.">
        {loading && !data && <Loading />}
        {error && <ErrorBox message={error} onRetry={reload} />}
        <div className={tableWrap}>
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-gray-500"><tr><th>Kimlik</th><th>Ad</th><th>Tür</th><th>Anahtar değişkeni</th><th>Anahtar</th><th>Durum</th></tr></thead>
            <tbody>
              {data?.providers.map((p) => (
                <tr key={p.id} className="border-t border-[#2a241a]">
                  <td className="py-2 font-mono text-xs">{p.id}</td><td>{p.name}</td><td>{KIND[p.kind] ?? p.kind}</td><td className="font-mono text-xs">{p.secretEnv ?? "—"}</td>
                  <td>{p.secretEnv ? (p.secretSet ? <Badge tone="green">Sunucuda tanımlı</Badge> : <Badge tone="red">Tanımlı değil</Badge>) : "—"}</td>
                  <td>{p.enabled ? <Badge tone="green">Açık</Badge> : <Badge tone="red">Kapalı</Badge>}</td>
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
        </div>
        <button type="button" disabled={busy} className={`${btnSmall} mt-3`} onClick={() => run("Kaydedildi.", async () => {
          await api("/api/admin/game-center/providers", { method: "PUT", body: { ...f, secretEnv: f.secretEnv || null } }); reload();
        })}>Kaydet</button>
        <ActionMsg msg={msg} />
      </Card>
    </div>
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
