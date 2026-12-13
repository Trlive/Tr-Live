// Game Center kataloğu: yönetimin düzenlediği taslak (gc_games) → owner'ın yayınladığı değişmez sürüm (gc_game_versions).
// Kullanıcı her zaman yayınlanmış sürümün anlık görüntüsünü görür; "test" durumundaki oyunu yalnız test listesindekiler
// (taslağın o anki hâliyle) görür. Oyun bilgisi mobil uygulamada sabit kodlu DEĞİLDİR.
import crypto from 'node:crypto';
import { query, tx } from '../../infrastructure/database/database.js';
import { fail, text, oneOf, assetUrl, uuidArray } from '../../shared/errors/http.js';
import { publishErrors, visibleTo, originOf, PLAY_MODES, TAGS, MAX_ENTRY } from './rules.js';
import { capabilitiesOf } from './adapters.js';
import { normalizeOutcomeLimits, normalizeProviderLimits } from './wallet_gateway/limits.js';
import { ADAPTER_IDS } from './wallet_gateway/adapters/index.js';
import { decide, viewerOf } from './access.js';

const SNAP_FIELDS = ['id', 'slug', 'provider_id', 'engine', 'title', 'subtitle', 'description', 'icon_url', 'cover_url', 'category_id',
  'tags', 'entry_url', 'allowed_origins', 'open_mode', 'orientation', 'play_modes', 'min_players', 'max_players', 'mechanic',
  'economy', 'entry_options', 'house_fee_bps', 'payout_bps', 'result_source', 'max_minutes', 'min_app_version', 'countries',
  'langs', 'platforms', 'sort_order', 'featured', 'revision', 'provider_kind', 'outcome_limits'];

export function snapshotOf(row) {
  const s = {};
  for (const k of SNAP_FIELDS) s[k] = row[k];
  s.entry_options = (row.entry_options ?? []).map(String);
  s.outcome_limits = row.outcome_limits ?? {};
  return s;
}

const GAME_SQL = `SELECT g.*, p.kind AS provider_kind, p.secret_env AS provider_secret_env, p.enabled AS provider_enabled
                    FROM gc_games g JOIN gc_providers p ON p.id = g.provider_id`;

export async function gameRow(id, run = query) {
  return (await run(`${GAME_SQL} WHERE g.id = $1`, [id])).rows[0] ?? null;
}

/** Kullanıcıya görünen oyun kartı (açılış adresi ve köken listesi burada YOK; açılışta verilir). */
export function cardView(snap, version, extra = {}) {
  return {
    id: snap.id, slug: snap.slug, title: snap.title, subtitle: snap.subtitle, description: snap.description,
    icon: snap.icon_url, cover: snap.cover_url, category: snap.category_id, tags: snap.tags ?? [],
    engine: snap.engine, providerKind: snap.provider_kind, openMode: snap.open_mode, orientation: snap.orientation,
    playModes: snap.play_modes ?? [], minPlayers: snap.min_players, maxPlayers: snap.max_players,
    economy: snap.economy, mechanic: snap.mechanic, entryOptions: (snap.entry_options ?? []).map(String),
    houseFeeBps: snap.house_fee_bps, payoutBps: snap.payout_bps ?? [], resultSource: snap.result_source,
    featured: snap.featured === true, sortOrder: snap.sort_order ?? 0, version, capabilities: capabilitiesOf(snap),
    // Sağlayıcı sonuçlu oyunda oyuncuya gösterilen tek harcama aralığı (diğer sınırlar sunucudadır).
    ...(snap.economy === 'outcome' ? { spendRange: { min: String(snap.outcome_limits?.minSpend ?? ''), max: String(snap.outcome_limits?.maxSpend ?? '') } } : {}),
    ...extra,
  };
}

/**
 * Kullanıcının oynayabileceği oyunlar: { snap, version, maintenance } listesi. Yayınlanmış sürüm + (test listesindeyse)
 * test taslağı. Kapalı sağlayıcının oyunları görünmez. Bakımdaki oyun listede kalır (kartta "Bakımda" görünür) ama yeni
 * oturum açılmaz, masaya katılınmaz (sessions.service.js assertNotMaintenance); süren oyunlar sürer.
 * Kimin göreceğine merkezi erişim kararı (access.decide: yayın durumu + görünürlük + seviye + seçili kullanıcı) karar verir;
 * kullanıcı seviyesi ve seçili kullanıcı listesi veritabanından okunur, istemciden gelen hiçbir değer karara girmez.
 */
export async function playableGames(userId, ctx = {}, run = query) {
  const viewer = await viewerOf(run, userId);
  if (!viewer.active) return [];
  const r = await run(
    `SELECT g.*, p.kind AS provider_kind, p.enabled AS provider_enabled, v.snapshot,
            EXISTS (SELECT 1 FROM gc_game_access a WHERE a.game_id = g.id AND a.user_id = $1) AS allowlisted
       FROM gc_games g JOIN gc_providers p ON p.id = g.provider_id
       LEFT JOIN gc_game_versions v ON v.game_id = g.id AND v.version = g.published_version
      WHERE g.status IN ('published', 'test') AND p.enabled`, [userId],
  );
  const out = [];
  for (const row of r.rows) {
    const d = decide(row, viewer, row.allowlisted === true);
    if (!d.ok) continue;
    let snap = null;
    let version = null;
    if (d.tester) {
      snap = snapshotOf(row); version = 0; // test taslağı (test listesindeki kişi)
    } else if (row.snapshot) {
      // Yayındaki sürüm. Oyun yeniden teste alınmış olsa da test listesinde olmayanlar son yayınlanmış sürümü görür.
      snap = row.snapshot; version = row.published_version;
    }
    if (snap && visibleTo(snap, ctx)) out.push({ snap, version, maintenance: row.maintenance === true, maintenanceNote: row.maintenance_note ?? '' });
  }
  return out;
}

export async function playableGame(gameId, userId, ctx = {}, run = query) {
  return (await playableGames(userId, ctx, run)).find((x) => x.snap.id === gameId) ?? null;
}

/** Katalog yanıtı + ETag (aynı içerik → aynı ETag → 304). */
export async function catalogFor(userId, ctx = {}) {
  const games = await playableGames(userId, ctx);
  const cats = (await query(`SELECT id, name, sort_order FROM gc_categories WHERE enabled ORDER BY sort_order, id`)).rows;
  const fav = new Set(userId ? (await query(`SELECT game_id FROM gc_favorites WHERE user_id = $1`, [userId])).rows.map((x) => x.game_id) : []);
  const recent = userId ? (await query(
    `SELECT s.game_id, MAX(p.joined_at) AS at FROM gc_session_players p JOIN gc_sessions s ON s.id = p.session_id
      WHERE p.user_id = $1 GROUP BY s.game_id ORDER BY at DESC LIMIT 12`, [userId],
  )).rows : [];
  const last = new Map(recent.map((x) => [x.game_id, x.at]));
  const cards = games
    .map(({ snap, version, maintenance, maintenanceNote }) => cardView(snap, version, {
      favorite: fav.has(snap.id), lastPlayedAt: last.get(snap.id) ?? null, ...(maintenance ? { maintenance: true, maintenanceNote } : {}),
    }))
    .sort((a, b) => (b.featured - a.featured) || (a.sortOrder - b.sortOrder) || a.title.localeCompare(b.title, 'tr'));
  const usedCats = new Set(cards.map((c) => c.category));
  const body = {
    categories: cats.filter((c) => usedCats.has(c.id)).map((c) => ({ id: c.id, name: c.name })),
    games: cards,
    recent: recent.map((x) => x.game_id).filter((id) => cards.some((c) => c.id === id)),
  };
  const etag = `"gc-${crypto.createHash('sha256').update(JSON.stringify(body)).digest('base64url').slice(0, 27)}"`;
  return { body, etag };
}

// ------------------------------------------------------------------ yönetim

const ARR = (v, field, max = 50) => {
  if (v === undefined) return undefined;
  if (!Array.isArray(v) || v.length > max) throw fail(`${field} geçersiz.`);
  return v;
};

/** Panelden gelen alanları doğrular. partial=true ise yalnız gönderilen alanlar döner. */
export function normalizeGameInput(b = {}, partial = false) {
  const o = {};
  const has = (k) => Object.hasOwn(b, k);
  if (!partial || has('slug')) {
    const s = String(b.slug ?? '').trim().toLowerCase();
    if (!/^[a-z0-9-]{2,40}$/.test(s)) throw fail('Kısa ad (slug) 2–40 karakter, yalnız küçük harf, rakam ve tire olmalı.');
    o.slug = s;
  }
  if (!partial || has('providerId')) {
    const s = String(b.providerId ?? '');
    if (!/^[a-z0-9_-]{2,40}$/.test(s)) throw fail('Sağlayıcı geçersiz.');
    o.provider_id = s;
  }
  if (!partial || has('engine')) {
    const s = String(b.engine ?? '').trim().toLowerCase();
    if (!/^[a-z0-9_-]{2,30}$/.test(s)) throw fail('Oyun motoru geçersiz.');
    o.engine = s;
  }
  if (!partial || has('title')) o.title = text(b.title, 'Oyun adı', { min: 1, max: 60, required: true });
  if (has('subtitle')) o.subtitle = text(b.subtitle, 'Alt başlık', { max: 120 }) ?? '';
  if (has('description')) o.description = text(b.description, 'Açıklama', { max: 2000 }) ?? '';
  if (has('iconUrl')) o.icon_url = b.iconUrl ? assetUrl(b.iconUrl, 'İkon') : '';
  if (has('coverUrl')) o.cover_url = b.coverUrl ? assetUrl(b.coverUrl, 'Kapak') : '';
  if (!partial || has('categoryId')) {
    const s = String(b.categoryId ?? '');
    if (!/^[a-z0-9_-]{2,30}$/.test(s)) throw fail('Kategori geçersiz.');
    o.category_id = s;
  }
  if (has('tags')) o.tags = [...new Set(ARR(b.tags, 'Etiketler', 3).map((t) => oneOf(t, TAGS, 'Etiket')))];
  if (has('entryUrl')) {
    const u = String(b.entryUrl ?? '').trim();
    if (u && (!/^https:\/\//.test(u) || u.length > 500 || !originOf(u))) throw fail('Açılış adresi https ile başlamalı.');
    o.entry_url = u;
  }
  if (has('allowedOrigins')) {
    o.allowed_origins = [...new Set(ARR(b.allowedOrigins, 'İzinli kökenler', 10).map((x) => {
      const s = String(x).trim().toLowerCase().replace(/\/+$/, '');
      if (!/^https:\/\/[a-z0-9.-]+(:\d{1,5})?$/.test(s)) throw fail(`Köken geçersiz: ${String(x).slice(0, 60)}`);
      return s;
    }))];
  }
  if (has('openMode')) o.open_mode = oneOf(b.openMode, ['overlay', 'full'], 'Açılış biçimi');
  if (has('orientation')) o.orientation = oneOf(b.orientation, ['portrait', 'landscape', 'any'], 'Yön');
  if (has('playModes')) o.play_modes = [...new Set(ARR(b.playModes, 'Oynama biçimi', 3).map((m) => oneOf(m, PLAY_MODES, 'Oynama biçimi')))];
  for (const [k, col, lo, hi] of [['minPlayers', 'min_players', 1, 50], ['maxPlayers', 'max_players', 1, 50], ['maxMinutes', 'max_minutes', 1, 240],
    ['sortOrder', 'sort_order', -100000, 100000], ['houseFeeBps', 'house_fee_bps', 0, 3000]]) {
    if (has(k)) {
      const n = Number(b[k]);
      if (!Number.isInteger(n) || n < lo || n > hi) throw fail(`${k} ${lo}–${hi} arasında tam sayı olmalı.`);
      o[col] = n;
    }
  }
  if (has('mechanic')) o.mechanic = oneOf(b.mechanic, ['skill', 'mixed', 'chance'], 'Mekanik');
  if (has('economy')) o.economy = oneOf(b.economy, ['free', 'fee', 'pool', 'outcome'], 'Ekonomi modeli');
  if (has('outcomeLimits')) {
    try { o.outcome_limits = normalizeOutcomeLimits(b.outcomeLimits); } catch (e) { throw fail(e.message); }
  }
  if (has('entryOptions')) {
    o.entry_options = [...new Set(ARR(b.entryOptions, 'Giriş tutarları', 8).map((x) => {
      const n = Number(x);
      if (!Number.isSafeInteger(n) || n < 1 || n > MAX_ENTRY) throw fail('Giriş tutarı geçersiz.');
      return n;
    }))].sort((a, c) => a - c);
  }
  if (has('payoutBps')) {
    o.payout_bps = ARR(b.payoutBps, 'Havuz payları', 10).map((x) => {
      const n = Number(x);
      if (!Number.isInteger(n) || n < 1 || n > 10000) throw fail('Havuz payı geçersiz.');
      return n;
    });
  }
  if (has('resultSource')) o.result_source = oneOf(b.resultSource, ['engine', 'provider_signed', 'none'], 'Sonuç kaynağı');
  if (has('minAppVersion')) {
    const s = String(b.minAppVersion ?? '').trim();
    if (s && !/^\d{1,3}(\.\d{1,4}){0,3}$/.test(s)) throw fail('En düşük uygulama sürümü geçersiz.');
    o.min_app_version = s;
  }
  if (has('countries')) o.countries = [...new Set(ARR(b.countries, 'Ülkeler', 250).map((c) => { const s = String(c).toUpperCase(); if (!/^[A-Z]{2}$/.test(s)) throw fail('Ülke kodu geçersiz.'); return s; }))];
  if (has('langs')) o.langs = [...new Set(ARR(b.langs, 'Diller', 20).map((c) => { const s = String(c).toLowerCase(); if (!/^[a-z]{2}$/.test(s)) throw fail('Dil kodu geçersiz.'); return s; }))];
  if (has('platforms')) o.platforms = [...new Set(ARR(b.platforms, 'Platformlar', 2).map((p) => oneOf(p, ['android', 'ios'], 'Platform')))];
  if (has('featured')) o.featured = b.featured === true;
  if (has('testUserIds')) o.test_user_ids = uuidArray(b.testUserIds, 'Test kullanıcıları', 50);
  if (has('externalId')) {
    // Oyunun sağlayıcıdaki kimliği (sağlayıcı sözleşmesi: harici oyun kimliği eşlemesi). Boş = eşleme yok.
    const s = String(b.externalId ?? '').trim();
    if (s && !/^[A-Za-z0-9_.:-]{1,80}$/.test(s)) throw fail('Sağlayıcıdaki oyun kimliği geçersiz.');
    o.external_id = s || null;
  }
  return o;
}

/**
 * Oyunun türü ve çalışma modeli (panelde gösterilir; davranışı değiştirmez).
 *   gameType  trlive   — TR Live oyunu (Ludo/TEK oda motoru ya da TR Live HTML5): sonuç ve havuz TR Live sunucusunda.
 *             provider — dış sağlayıcı oyunu: sonucu sağlayıcı üretir; Coin TR Live finans çekirdeğinde işlenir.
 *   model     server_authoritative   sonuç ve dağıtım TR Live sunucusunda (istemci sonuç/kazanç belirleyemez)
 *             provider_ranked        sağlayıcı imzalı sıralama bildirir; havuzu ve dağıtımı TR Live hesaplar
 *             provider_authoritative tur sonucunu sağlayıcı belirler (model B); Coin geçidi yayınlanmış sınırlarla işler
 */
export function runtimeOf(row) {
  const kind = row.provider_kind;
  const gameType = kind === 'external' ? 'provider' : 'trlive';
  const model = row.economy === 'outcome' ? 'provider_authoritative'
    : row.result_source === 'provider_signed' ? 'provider_ranked' : 'server_authoritative';
  return {
    gameType, model, providerKind: kind,
    engine: kind === 'internal_room' ? row.engine : null,
    entryOrigin: kind === 'internal_room' ? null : (originOf(row.entry_url ?? '') ?? null),
    adapter: kind === 'external' ? (row.provider_adapter ?? 'native') : null,
    walletEnabled: kind === 'external' ? row.provider_wallet_enabled === true : null,
    secretSet: kind === 'external' ? Boolean(row.provider_secret_env && process.env[row.provider_secret_env]) : null,
    health: kind === 'external' ? (row.provider_health_status ?? 'unknown') : null,
    providerEnabled: row.provider_enabled !== false,
  };
}

export function adminView(row, stats = null) {
  return {
    id: row.id, slug: row.slug, providerId: row.provider_id, providerKind: row.provider_kind, engine: row.engine,
    title: row.title, subtitle: row.subtitle, description: row.description, iconUrl: row.icon_url, coverUrl: row.cover_url,
    categoryId: row.category_id, tags: row.tags, entryUrl: row.entry_url, allowedOrigins: row.allowed_origins,
    openMode: row.open_mode, orientation: row.orientation, playModes: row.play_modes, minPlayers: row.min_players,
    maxPlayers: row.max_players, mechanic: row.mechanic, economy: row.economy, entryOptions: (row.entry_options ?? []).map(String),
    houseFeeBps: row.house_fee_bps, payoutBps: row.payout_bps, resultSource: row.result_source, maxMinutes: row.max_minutes,
    outcomeLimits: row.outcome_limits ?? {},
    minAppVersion: row.min_app_version, countries: row.countries, langs: row.langs, platforms: row.platforms,
    sortOrder: row.sort_order, featured: row.featured, status: row.status, testUserIds: row.test_user_ids,
    compliance: row.compliance ?? {}, revision: row.revision, publishedVersion: row.published_version,
    publishedRevision: row.published_revision ?? null,
    unpublishedChanges: row.published_version != null && row.published_revision != null && row.published_revision !== row.revision,
    publishErrors: publishErrors(row),
    maintenance: row.maintenance === true, maintenanceNote: row.maintenance_note ?? '', externalId: row.external_id ?? null,
    // Merkezi erişim politikası (access.js). Yayın durumu = status (draft / test / published / disabled).
    visibilityMode: row.visibility_mode ?? 'all_users', minLevel: row.min_level ?? 0, accessVersion: row.access_version ?? 1,
    accessUpdatedAt: row.access_updated_at ?? null, selectedCount: row.selected_count ?? 0,
    runtime: runtimeOf(row),
    createdAt: row.created_at, updatedAt: row.updated_at,
    ...(stats ? { stats } : {}),
  };
}

async function audit(run, { gameId = null, userId, type, payload }) {
  await run(`INSERT INTO gc_events(game_id, user_id, source, type, payload) VALUES($1,$2,'server',$3,$4)`,
    [gameId, userId, type, JSON.stringify(payload ?? {})]);
}

const COLS = ['slug', 'provider_id', 'engine', 'title', 'subtitle', 'description', 'icon_url', 'cover_url', 'category_id', 'tags', 'entry_url',
  'allowed_origins', 'open_mode', 'orientation', 'play_modes', 'min_players', 'max_players', 'mechanic', 'economy', 'entry_options',
  'house_fee_bps', 'payout_bps', 'result_source', 'max_minutes', 'min_app_version', 'countries', 'langs', 'platforms', 'sort_order',
  'featured', 'test_user_ids', 'external_id', 'outcome_limits'];

/** Aynı sağlayıcıda aynı harici oyun kimliği iki oyuna verilemez (uq_gc_games_external). */
function uniqueExternal(e) {
  if (e?.code === '23505' && String(e.constraint ?? '').includes('external')) throw fail('Bu sağlayıcıda bu oyun kimliği başka bir oyuna bağlı.', 409);
  throw e;
}

async function assertRefs(run, o) {
  if (o.provider_id && !(await run(`SELECT 1 FROM gc_providers WHERE id = $1`, [o.provider_id])).rowCount) throw fail('Sağlayıcı bulunamadı.', 404);
  if (o.category_id && !(await run(`SELECT 1 FROM gc_categories WHERE id = $1`, [o.category_id])).rowCount) throw fail('Kategori bulunamadı.', 404);
}

export async function createGame(body, adminId) {
  const o = normalizeGameInput(body, false);
  return tx(async (c) => {
    const run = (t, p) => c.query(t, p);
    await assertRefs(run, o);
    if ((await run(`SELECT 1 FROM gc_games WHERE slug = $1`, [o.slug])).rowCount) throw fail('Bu kısa ad kullanılıyor.', 409);
    const keys = Object.keys(o).filter((k) => COLS.includes(k));
    const r = await run(
      `INSERT INTO gc_games(${keys.join(', ')}, created_by) VALUES(${keys.map((_, i) => `$${i + 1}`).join(', ')}, $${keys.length + 1}) RETURNING id`,
      [...keys.map((k) => o[k]), adminId],
    ).catch(uniqueExternal);
    await audit(run, { gameId: r.rows[0].id, userId: adminId, type: 'admin.create', payload: { slug: o.slug } });
    return r.rows[0].id;
  });
}

export async function updateGame(id, body, adminId) {
  const o = normalizeGameInput(body, true);
  const keys = Object.keys(o).filter((k) => COLS.includes(k));
  if (!keys.length) throw fail('Değişiklik yok.');
  return tx(async (c) => {
    const run = (t, p) => c.query(t, p);
    await assertRefs(run, o);
    const cur = (await run(`SELECT id FROM gc_games WHERE id = $1 FOR UPDATE`, [id])).rows[0];
    if (!cur) throw fail('Oyun bulunamadı.', 404);
    if (o.slug && (await run(`SELECT 1 FROM gc_games WHERE slug = $1 AND id <> $2`, [o.slug, id])).rowCount) throw fail('Bu kısa ad kullanılıyor.', 409);
    await run(
      `UPDATE gc_games SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, revision = revision + 1, updated_at = NOW() WHERE id = $1`,
      [id, ...keys.map((k) => o[k])],
    ).catch(uniqueExternal);
    await audit(run, { gameId: id, userId: adminId, type: 'admin.update', payload: { fields: keys } });
  });
}

/** draft / test / disabled — yönetici. 'published' yalnız publish() ile (owner). */
export async function setStatus(id, status, adminId) {
  oneOf(status, ['draft', 'test', 'disabled'], 'Durum');
  const r = await query(`UPDATE gc_games SET status = $2, updated_at = NOW() WHERE id = $1 RETURNING id`, [id, status]);
  if (!r.rowCount) throw fail('Oyun bulunamadı.', 404);
  await audit(query, { gameId: id, userId: adminId, type: 'admin.status', payload: { status } });
  return status;
}

/**
 * Bakım modu (yönetici): yayındaki oyun katalogda "Bakımda" görünür; yeni masa/eşleşme/açılış ve masaya katılma
 * reddedilir, süren oyunlar sürer. Yayın sürümü değişmez (yeniden yayın gerekmez).
 */
export async function setMaintenance(id, on, note, adminId) {
  const n = text(note, 'Bakım notu', { max: 160 }) ?? '';
  const r = await query(`UPDATE gc_games SET maintenance = $2, maintenance_note = $3, updated_at = NOW() WHERE id = $1 RETURNING id`, [id, on === true, on === true ? n : '']);
  if (!r.rowCount) throw fail('Oyun bulunamadı.', 404);
  await audit(query, { gameId: id, userId: adminId, type: 'admin.maintenance', payload: { on: on === true, note: n } });
  return on === true;
}

/** Owner yayını: denetimden geçen taslağın değişmez anlık görüntüsü yeni sürüm olur. */
export async function publish(id, ownerId) {
  return tx(async (c) => {
    const run = (t, p) => c.query(t, p);
    await run(`SELECT 1 FROM gc_games WHERE id = $1 FOR UPDATE`, [id]);
    const row = await gameRow(id, run);
    if (!row) throw fail('Oyun bulunamadı.', 404);
    const errors = publishErrors(row);
    if (errors.length) throw Object.assign(fail(`Yayınlanamaz: ${errors.join(' ')}`, 409), { errors });
    const version = Number((await run(`SELECT COALESCE(MAX(version), 0) + 1 AS v FROM gc_game_versions WHERE game_id = $1`, [id])).rows[0].v);
    await run(`INSERT INTO gc_game_versions(game_id, version, snapshot, published_by) VALUES($1,$2,$3,$4)`, [id, version, JSON.stringify(snapshotOf(row)), ownerId]);
    await run(`UPDATE gc_games SET status = 'published', published_version = $2, updated_at = NOW() WHERE id = $1`, [id, version]);
    await audit(run, { gameId: id, userId: ownerId, type: 'owner.publish', payload: { version, revision: row.revision } });
    return version;
  });
}

/** Owner: daha önce yayınlanmış bir sürüme dönüş. */
export async function rollback(id, version, ownerId) {
  return tx(async (c) => {
    const run = (t, p) => c.query(t, p);
    const ok = (await run(`SELECT 1 FROM gc_game_versions WHERE game_id = $1 AND version = $2`, [id, version])).rowCount;
    if (!ok) throw fail('Sürüm bulunamadı.', 404);
    await run(`UPDATE gc_games SET status = 'published', published_version = $2, updated_at = NOW() WHERE id = $1`, [id, version]);
    await audit(run, { gameId: id, userId: ownerId, type: 'owner.rollback', payload: { version } });
  });
}

/** Owner: hukuk ve mağaza uygunluk kaydı (havuzlu ya da şanslı ücretli oyun için yayın şartı). */
export async function setCompliance(id, b, ownerId) {
  const approved = b?.approved === true;
  const legalRef = text(b?.legalRef, 'Hukuki görüş kaynağı', { max: 300, required: approved });
  const storeNote = text(b?.storeNote, 'Mağaza politikası notu', { max: 600, required: approved });
  // Sağlayıcı sonuçlu (outcome) oyun için ayrı onay: owner, satın alınmış Coin'le sonucu sağlayıcının belirlediği tura girilmesinin
  // ve kazanılan Coin'in hediye → elmas → ödeme zinciriyle nakde yaklaşabilmesinin (gerçek parayla şans oyunu riski) hukuki ve
  // mağaza değerlendirmesini yaptığını kaydeder. Bu onay olmadan outcome oyunu yayınlanamaz (rules.publishErrors).
  const outcomeAck = approved && b?.outcomeAck === true;
  const outcomeNote = text(b?.outcomeNote, 'Sağlayıcı sonuçlu oyun değerlendirmesi', { max: 600, required: outcomeAck });
  const doc = { approved, legalRef: legalRef ?? '', storeNote: storeNote ?? '', ...(outcomeAck ? { outcomeAck: true, outcomeNote } : {}), by: ownerId, at: new Date().toISOString() };
  const r = await query(`UPDATE gc_games SET compliance = $2, revision = revision + 1, updated_at = NOW() WHERE id = $1 RETURNING id`, [id, JSON.stringify(doc)]);
  if (!r.rowCount) throw fail('Oyun bulunamadı.', 404);
  await audit(query, { gameId: id, userId: ownerId, type: 'owner.compliance', payload: { approved, outcomeAck } });
  return doc;
}

const ADMIN_SQL = `SELECT g.*, p.kind AS provider_kind, p.secret_env AS provider_secret_env, p.enabled AS provider_enabled,
            p.adapter AS provider_adapter, p.wallet_enabled AS provider_wallet_enabled, p.health_status AS provider_health_status,
            (SELECT COUNT(*)::int FROM gc_game_access a WHERE a.game_id = g.id) AS selected_count,
            (SELECT (v.snapshot->>'revision')::int FROM gc_game_versions v WHERE v.game_id = g.id AND v.version = g.published_version) AS published_revision
       FROM gc_games g JOIN gc_providers p ON p.id = g.provider_id`;

export async function listAdminGames() {
  return (await query(`${ADMIN_SQL} ORDER BY g.sort_order, g.created_at`)).rows.map((r) => adminView(r));
}

export async function adminGame(id) {
  const r = (await query(`${ADMIN_SQL} WHERE g.id = $1`, [id])).rows[0];
  if (!r) throw fail('Oyun bulunamadı.', 404);
  return adminView(r);
}

export async function versions(id) {
  return (await query(`SELECT version, published_by, published_at, snapshot->>'revision' AS revision FROM gc_game_versions WHERE game_id = $1 ORDER BY version DESC`, [id])).rows;
}

// Sağlayıcılar: gizli anahtar veritabanında DEĞİL, ortam değişkenindedir; burada yalnız değişkenin adı durur.
export function providerView(p) {
  return {
    id: p.id, name: p.name, kind: p.kind, secretEnv: p.secret_env, secretSet: Boolean(p.secret_env && process.env[p.secret_env]), enabled: p.enabled, note: p.note,
    healthUrl: p.health_url ?? null, apiVersion: p.api_version ?? '1', healthStatus: p.health_status ?? 'unknown',
    healthCheckedAt: p.health_checked_at ?? null, healthDetail: p.health_detail ?? '',
    adapter: p.adapter ?? 'native', secretEnvNext: p.secret_env_next ?? null,
    secretNextSet: Boolean(p.secret_env_next && process.env[p.secret_env_next]), limits: p.limits ?? {}, walletEnabled: p.wallet_enabled === true,
  };
}

export async function upsertProvider(b, adminId) {
  const id = String(b?.id ?? '');
  if (!/^[a-z0-9_-]{2,40}$/.test(id)) throw fail('Sağlayıcı kimliği geçersiz.');
  const name = text(b?.name, 'Ad', { min: 1, max: 80, required: true });
  const kind = oneOf(b?.kind, ['internal_html5', 'external'], 'Tür');
  const secretEnv = b?.secretEnv ? String(b.secretEnv) : null;
  if (secretEnv && !/^GC_[A-Z0-9_]{2,60}$/.test(secretEnv)) throw fail('Anahtar değişkeni GC_ ile başlayan büyük harfli bir ad olmalı (anahtarın kendisi buraya yazılmaz).');
  const note = text(b?.note, 'Not', { max: 500 }) ?? '';
  const enabled = b?.enabled !== false;
  // Sağlayıcı sözleşmesi (provider_contract.js): sağlık adresi yalnız https; sözleşme sürümü sayı.
  const healthUrl = b?.healthUrl ? String(b.healthUrl).trim() : null;
  if (healthUrl && (!/^https:\/\/\S{4,}$/.test(healthUrl) || healthUrl.length > 300)) throw fail('Sağlık adresi https ile başlamalı.');
  const apiVersion = b?.apiVersion === undefined || b?.apiVersion === null || b?.apiVersion === '' ? '1' : String(b.apiVersion);
  if (!/^[0-9]{1,3}$/.test(apiVersion)) throw fail('Sözleşme sürümü geçersiz.');
  // Ortak Coin geçidi ayarları (geçidin açılması ayrı owner işlemidir: POST /providers/:id/wallet).
  const adapter = b?.adapter ? oneOf(String(b.adapter), ADAPTER_IDS, 'Protokol adaptörü') : 'native';
  const secretEnvNext = b?.secretEnvNext ? String(b.secretEnvNext) : null;
  if (secretEnvNext && !/^GC_[A-Z0-9_]{2,60}$/.test(secretEnvNext)) throw fail('İkinci anahtar değişkeni GC_ ile başlayan büyük harfli bir ad olmalı.');
  if (secretEnvNext && secretEnvNext === secretEnv) throw fail('İkinci anahtar değişkeni birincisiyle aynı olamaz.');
  let limits;
  try { limits = normalizeProviderLimits(b?.limits ?? {}); } catch (e) { throw fail(e.message); }
  const builtIn = ['trlive_room', 'trlive_html5'].includes(id);
  if (builtIn) throw fail('Yerleşik sağlayıcı değiştirilemez.', 409);
  await query(
    `INSERT INTO gc_providers(id, name, kind, secret_env, enabled, note, health_url, api_version, adapter, secret_env_next, limits)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
     ON CONFLICT (id) DO UPDATE SET name = $2, kind = $3, secret_env = $4, enabled = $5, note = $6, health_url = $7, api_version = $8,
       adapter = $9, secret_env_next = $10, limits = $11,
       health_status = CASE WHEN gc_providers.health_url IS DISTINCT FROM $7 THEN 'unknown' ELSE gc_providers.health_status END,
       updated_at = NOW()`,
    [id, name, kind, secretEnv, enabled, note, healthUrl, apiVersion, adapter, secretEnvNext, JSON.stringify(limits)],
  );
  await audit(query, { userId: adminId, type: 'admin.provider', payload: { id, enabled, adapter, keyRotation: Boolean(secretEnvNext), limits } });
  return id;
}

export async function upsertCategory(b, adminId) {
  const id = String(b?.id ?? '');
  if (!/^[a-z0-9_-]{2,30}$/.test(id)) throw fail('Kategori kimliği geçersiz.');
  const name = text(b?.name, 'Ad', { min: 1, max: 40, required: true });
  const sort = Number.isInteger(Number(b?.sortOrder)) ? Number(b.sortOrder) : 0;
  await query(
    `INSERT INTO gc_categories(id, name, sort_order, enabled) VALUES($1,$2,$3,$4)
     ON CONFLICT (id) DO UPDATE SET name = $2, sort_order = $3, enabled = $4`, [id, name, sort, b?.enabled !== false],
  );
  await audit(query, { userId: adminId, type: 'admin.category', payload: { id } });
  return id;
}
