import os from 'node:os';
import { query, tx } from '../../infrastructure/database/database.js';
import { log } from '../../infrastructure/observability/log.js';
import { nonOverlapping } from '../../infrastructure/queue/ticker.js';
import { fail } from '../../shared/errors/http.js';
import { getConfig } from '../system/app_config.service.js';
import { readMediaBytes } from './media_bytes.service.js';
import { r2Config } from '../../infrastructure/storage/storage.js';
import { freeBytes } from '../../infrastructure/storage/disk.js';
import { ensureVapc, giftFormat, MEDIA_MAX_BYTES } from './media.service.js';
import { analyze, videoLimits, limitsFrom, optimize } from './media_optimize.service.js';
import { careVap, prepareVideo, vapIcon } from './media_vap.service.js';
import { ffmpegAvailable } from './media_tools.service.js';
import { forgetMedia } from './images.service.js';
import { isProtectedRow } from './media_access.service.js';

// Medya bütçesi (veritabanı tarafı): hangi dosyalar nerede kullanılıyor, hangisi sınırı aşıyor, küçültüp adresleri yeni
// dosyaya çevirme, geri alma ve yedek temizliği. Orijinal dosya silinmez: yedek olarak kalır, "Yedekleri temizle" ile silinir.
//
// Küçültülen dosya YENİ bir kimlikle kaydedilir (adres değişir). Böylece telefonlarda önbelleğe alınmış ağır dosya yerine
// yeni, hafif dosya indirilir. Eski adres yedek olarak çalışmaya devam eder (güncellenmemiş uygulamalar bozulmaz).

const REFS_SQL = `
  SELECT 'gifts' AS tbl, 'animation_url' AS col, id, name, animation_url AS url,
         CASE WHEN play_mode = 'seat' THEN 'small' ELSE 'gift' END AS cls, budget_exempt AS exempt
    FROM gifts WHERE animation_url LIKE '/media/%'
  UNION ALL SELECT 'gifts', 'icon_url', id, name, icon_url, 'icon', budget_exempt FROM gifts WHERE icon_url LIKE '/media/%'
  UNION ALL SELECT 'frames', 'image_url', id, name, image_url, 'small', FALSE FROM frames WHERE image_url LIKE '/media/%'
  UNION ALL SELECT 'entrance_effects', 'animation_url', id, name, animation_url, 'gift', FALSE FROM entrance_effects WHERE animation_url LIKE '/media/%'
  UNION ALL SELECT 'store_items', 'image_url', id, name, image_url,
         CASE WHEN category IN ('entrance_effect', 'vehicle', 'room_cover') THEN 'gift' ELSE 'small' END, FALSE FROM store_items WHERE image_url LIKE '/media/%'`;
// Adresleri değiştirilen sütunlar (sabit liste; kullanıcı girdisi SQL'e karışmaz).
const COLS = [['gifts', 'animation_url'], ['gifts', 'icon_url'], ['frames', 'image_url'], ['entrance_effects', 'animation_url'], ['store_items', 'image_url']];
const URL_RE = /^\/media\/([0-9a-f-]{36})(?:\.s\d{3})?\.([a-z0-9]{2,5})$/i;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KINDS = new Set(['mp4', 'svga', 'json', 'png', 'jpg', 'webp', 'gif']);
const RANK = { icon: 0, small: 1, gift: 2 };
const fmt = (n) => `${(n / 1048576).toFixed(1).replace('.', ',')} MB`;

let busy = false; // panelden başlatılan iş sürüyor
let caring = null; // arka planda işlenen dosya (söz)

async function collect(hash) {
  const refs = (await query(REFS_SQL)).rows;
  const byId = new Map();
  for (const r of refs) {
    const m = URL_RE.exec(r.url);
    if (!m) continue;
    const e = byId.get(m[1]) ?? { id: m[1], ext: m[2].toLowerCase(), refs: [], cls: 'icon', exempt: false };
    e.refs.push({ tbl: r.tbl, col: r.col, id: r.id, name: r.name });
    if (RANK[r.cls] > RANK[e.cls]) e.cls = r.cls; // aynı dosya birden çok yerde: en geniş kullanım sayılır
    e.exempt = e.exempt || r.exempt === true;
    byId.set(m[1], e);
  }
  const rows = byId.size
    ? (await query(`SELECT id, kind, ext, size_bytes, meta FROM media_files WHERE id = ANY($1::uuid[])`, [[...byId.keys()]])).rows
    : [];
  const items = [];
  for (const row of rows) {
    const e = byId.get(row.id);
    const kind = KINDS.has(row.ext) ? row.ext : KINDS.has(row.kind) ? row.kind : null;
    const b = row.meta?.budget ?? null;
    let state = 'unchecked';
    if (!kind) state = 'unsupported';
    else if (e.exempt) state = 'exempt';
    else if (b && b.hash === hash) state = b.over?.length ? 'over' : 'ok';
    const care = row.meta?.care ?? null;
    // İşlenirken sunucuyu durduran dosya sonsuza dek yeniden denenmez; depodan okunamayan dosya da panelde adıyla görünür.
    const failNote = state !== 'unchecked' ? null : care?.error ?? (givenUp(care, hash) && !caringNow(care) ? 'İşlem her denemede yarıda kaldı.' : null);
    items.push({
      id: row.id, kind, cls: e.cls, bytes: row.size_bytes, state,
      names: [...new Set(e.refs.map((x) => x.name))].slice(0, 3),
      uses: [...new Set(e.refs.map((x) => `${x.tbl}.${x.col}`))],
      over: b?.over ?? [], note: failNote ?? b?.note ?? null, manual: !!b?.manual, failed: !!(failNote || b?.failed),
      w: b?.w ?? null, h: b?.h ?? null, fps: b?.fps ?? null, decodedMb: b?.decoded ? Math.round(b.decoded / 1048576) : null,
      from: b?.from ?? null, beforeBytes: b?.beforeBytes ?? null, kept: !!b?.kept, action: b?.action ?? null,
      url: `/media/${row.id}.${row.ext}`, checked: b?.hash === hash, care,
    });
  }
  return items;
}

export async function status() {
  const cfg = await getConfig();
  const L = limitsFrom(cfg);
  const items = await collect(L.hash);
  const count = (s) => items.filter((x) => x.state === s).length;
  const saved = items.reduce((t, x) => t + (x.from && x.beforeBytes ? Math.max(0, x.beforeBytes - x.bytes) : 0), 0);
  const bk = (await query(`SELECT COUNT(*)::int AS n, COALESCE(SUM(size_bytes), 0)::bigint AS b FROM media_files WHERE meta ? 'supersededBy'`)).rows[0];
  const gifts = (await query(`SELECT id, name, budget_exempt AS exempt FROM gifts WHERE animation_url IS NOT NULL ORDER BY coin_price DESC, name`)).rows;
  return {
    hash: L.hash, ffmpeg: await ffmpegAvailable(), careLeft: items.filter((x) => needsCare(x, L.hash)).length,
    summary: {
      files: items.length, ok: count('ok'), over: count('over'), unchecked: count('unchecked'), exempt: count('exempt'),
      failed: items.filter((x) => x.failed).length,
      totalBytes: items.reduce((t, x) => t + x.bytes, 0), savedBytes: saved, backupFiles: bk.n, backupBytes: Number(bk.b),
    },
    items: items.sort((a, b) => b.failed - a.failed || b.bytes - a.bytes).slice(0, 400),
    gifts,
  };
}

function budgetMeta(r, L, extra = {}) {
  const a = r.after;
  return { hash: L.hash, over: a.over, note: r.note, manual: !!r.manual, failed: !!r.failed, w: a.w ?? null, h: a.h ?? null, fps: a.fps ?? null, decoded: a.decoded ?? null, checkedAt: new Date().toISOString(), ...extra };
}

/** Dosyanın kullanıldığı bütün adresleri yeni dosyaya çevirir (".s120" gösterim oranı korunur). Döner: katalogda değişen kayıt sayısı. */
async function swapRefs(c, oldId, { id, ext }) {
  const p = [`/media/${id}`, `.${ext}`, `/media/${oldId}.%`];
  const moved = (v) => `$1::text || COALESCE(substring(${v} from '\\.s[0-9]{3}'), '') || $2::text`;
  let n = 0;
  for (const [t, col] of COLS) n += (await c.query(`UPDATE ${t} SET ${col} = ${moved(col)} WHERE ${col} LIKE $3`, p)).rowCount;
  await c.query(`UPDATE gifts SET animation_format = $2 WHERE animation_url LIKE $1 AND animation_format IS DISTINCT FROM $2`, [`/media/${id}.%`, giftFormat(ext)]);
  // Mağazadan alınmış çerçeve / araç kendi adresini eşyada saklar: çevrilmezse sahibi eski dosyada kalır, yedekler silinince eşyası boş görünür.
  await c.query(`UPDATE inventory_items SET metadata = jsonb_set(metadata, '{assetUrl}', to_jsonb(${moved("(metadata->>'assetUrl')")})) WHERE metadata->>'assetUrl' LIKE $3`, p);
  return n;
}

const ROW = 'id, kind, mime, ext, size_bytes, data, storage_key, sha256, meta, created_by';
const rowOf = async (id) => (await query(`SELECT ${ROW} FROM media_files WHERE id = $1`, [id])).rows[0] ?? null;

/** Katalog dosyasının baytları (panel ön izlemesi). Kullanıcı yüklemeleri (fotoğraf, kayıt) bu yoldan verilmez. */
export async function fileBytes(id) {
  const row = await rowOf(id);
  if (!row || !isProtectedRow({ kind: row.kind, purpose: row.meta?.purpose })) throw fail('Dosya bulunamadı.', 404);
  return { mime: row.mime, data: await readMediaBytes(row, r2Config(await getConfig())) };
}

/** Dosyanın hâlâ duran en eski kopyası (daha önce küçültüldüyse yedekteki orijinali). Panelden değiştirilen dosyanın eskisine inilmez. */
async function oldestKept(row) {
  let cur = row;
  for (let i = 0; i < 5 && UUID_RE.test(cur.meta?.budget?.from ?? '') && cur.meta.budget.action !== 'replaced'; i++) {
    const up = await rowOf(cur.meta.budget.from);
    if (!up || up.kind !== row.kind) break;
    cur = up;
  }
  return cur;
}

const insertFile = async (c, f, buf, meta) => (await c.query(
  `INSERT INTO media_files(kind, mime, ext, size_bytes, data, meta, created_by) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
  [f.kind, f.mime, f.ext, buf.length, buf, JSON.stringify(meta), f.created_by])).rows[0].id;
const markBackup = (c, ids, by) => c.query(`UPDATE media_files SET meta = meta || jsonb_build_object('supersededBy', $2::text) WHERE id = ANY($1::uuid[])`, [ids, by]);

/**
 * İşlenmiş dosyayı yeni kayıt olarak yazar, adresleri ona çevirir, eskisini yedek olarak işaretler. from: geri alınınca dönülecek kayıt.
 * icon: videonun görünüşü değiştiyse yeni simgesi. Dosya bu sırada başka bir işlemle değiştiyse hiçbir şey yazmaz (null).
 */
async function replaceFile(row, from, buf, meta, icon = null) {
  return tx(async (c) => {
    const cur = (await c.query(`SELECT meta FROM media_files WHERE id = $1 FOR UPDATE`, [row.id])).rows[0];
    if (!cur || cur.meta?.supersededBy) return null;
    const nid = await insertFile(c, row, buf, meta);
    if (!(await swapRefs(c, row.id, { id: nid, ext: row.ext }))) { await c.query(`DELETE FROM media_files WHERE id = $1`, [nid]); return null; }
    await markBackup(c, [row.id, from.id], nid);
    if (icon) await renewIcons(c, nid, icon, row.created_by);
    return nid;
  });
}

/**
 * Hazır paketle gelen yeni video kayıtlı eskisinin yerine geçer (c: açık işlem): aynı dosyayı kullanan bütün hediye, efekt ve eşyalar
 * yenisine çevrilir, eskisi yedek olur ("Geri al" ile dönülür).
 */
export async function supersede(c, oldUrl, newUrl) {
  const [oldId, newId] = [oldUrl, newUrl].map((u) => URL_RE.exec(u ?? '')?.[1]);
  const old = oldId && (await c.query(`SELECT size_bytes FROM media_files WHERE id = $1 FOR UPDATE`, [oldId])).rows[0];
  if (!old || !newId || oldId === newId) return;
  await swapRefs(c, oldId, { id: newId, ext: URL_RE.exec(newUrl)[2] });
  await markBackup(c, [oldId], newId);
  await c.query(`UPDATE media_files SET meta = meta || jsonb_build_object('budget', $2::jsonb) WHERE id = $1`, [newId, JSON.stringify({ from: oldId, beforeBytes: old.size_bytes, action: 'replaced' })]);
}

/** Simgesi videosundan otomatik çıkarılmış hediyelerin simgesini yeniler; elle yüklenen ve paketle gelen simgeye dokunulmaz. */
async function renewIcons(c, videoId, png, by) {
  const idOf = (g) => URL_RE.exec(g.icon_url)?.[1];
  const gifts = (await c.query(`SELECT id, icon_url FROM gifts WHERE animation_url LIKE $1 AND icon_url LIKE '/media/%'`, [`/media/${videoId}.%`])).rows.filter(idOf);
  const auto = (await c.query(`SELECT id FROM media_files WHERE id = ANY($1::uuid[]) AND meta->>'purpose' = 'auto_icon'`, [gifts.map(idOf)])).rows.map((x) => x.id);
  const mine = gifts.filter((g) => auto.includes(idOf(g)));
  if (!mine.length) return;
  const nid = await insertFile(c, { kind: 'png', mime: 'image/png', ext: 'png', created_by: by }, png, { purpose: 'auto_icon' });
  await c.query(`UPDATE gifts SET icon_url = $2 WHERE id = ANY($1::uuid[])`, [mine.map((g) => g.id), `/media/${nid}.png`]);
  await markBackup(c, auto, nid);
}

const unreadable = (row, item, e) => ({ id: row.id, names: item.names, changed: false, unreadable: true, failed: true, note: `Dosya okunamadı: ${e.message}` });
const cleanMeta = ({ budget: _b, supersededBy: _s, care: _c, fx: _f, ...rest } = {}) => rest;
const CHANGED = 'Dosya bu sırada başka bir işlemle değişti; atlandı.';

/**
 * Şeffaf videonun bakımı (media_vap.service.js careVap). Daha önce küçültülmüş dosyanın orijinali yedekte duruyorsa iş onun üstünden
 * yapılır: eski, düşük kaliteli kopya yerine orijinalden yeni sınırlara uygun kopya çıkar.
 */
async function processVideo(row, item, L, adminId, { tagOnly = false, background = false } = {}) {
  const r2 = r2Config(await getConfig());
  const first = tagOnly ? row : await oldestKept(row);
  let src = null; let bytes; let r = null; let error = null;
  for (const cand of first.id === row.id ? [row] : [first, row]) {
    try {
      bytes = await readMediaBytes(cand, r2);
    } catch (e) { error = e; continue; } // okunamayan dosyaya dokunulmaz
    src = cand;
    try { r = await careVap(bytes, videoLimits(L, item.cls), { tagOnly, background }); error = null; break; } catch (e) { error = e; }
  }
  if (!src) return unreadable(row, item, error);
  const buf = r?.buf ?? bytes;
  const after = await analyze(buf, 'mp4', item.cls, L);
  const fx = r?.place ? { ...r.place, w: r.w, h: r.h, fps: Math.round(r.fps) } : null;
  const size = `${fmt(row.size_bytes)} → ${fmt(buf.length)}`;
  const note = error ? `İşlenemedi: ${error.message}` : {
    vap: `Uygulamanın biçimine çevrildi (${size}).`,
    mask: `Saydamlığı onarıldı: nesnenin gövdesi artık dolu (${size}).`,
    size: `${size}.`,
    tag: 'Görüntü aynı; ekrandaki yeri ölçüldü.',
  }[r?.action] ?? 'Sınırlar içinde.';
  const restored = !error && src.id !== row.id;
  const text = restored ? `Yedekteki orijinalinden yenilendi. ${note}` : note;
  const done = { after, note: text, manual: false, failed: !!error };
  const action = error ? null : restored ? 'restored' : r?.action ?? null;
  if (error || (!r?.buf && !restored)) {
    await query(`UPDATE media_files SET meta = (meta - 'care') || jsonb_build_object('budget', $2::jsonb) || $3::jsonb WHERE id = $1`,
      [row.id, JSON.stringify(budgetMeta(done, L, { action, ...keepFrom(row, item) })), JSON.stringify(fx ? { fx } : {})]);
    return { id: row.id, names: item.names, changed: false, note: text, over: after.over, failed: !!error };
  }
  const extra = { from: src.id, beforeBytes: src.size_bytes, by: adminId, action, ...(item.kept ? { kept: true } : {}) };
  const icon = r?.action === 'mask' || r?.swapped || restored ? await vapIcon(buf, { background }).catch(() => null) : null;
  const newId = await replaceFile(row, src, buf, { ...cleanMeta(src.meta), budget: budgetMeta(done, L, extra), ...(fx ? { fx } : {}) }, icon);
  if (!newId) return { id: row.id, changed: false, note: CHANGED };
  forgetMedia(row.id);
  return { id: row.id, newId, names: item.names, changed: true, action: r?.action ?? 'none', restored, note: text, beforeBytes: row.size_bytes, afterBytes: buf.length, over: after.over };
}
/** Yeniden denetlenen dosyanın "orijinali şurada" ve "elle geri alındı" bilgisi korunur (geri alma çalışmaya devam etsin). */
const keepFrom = ({ meta: { budget: b } = {} }, { kept }) => ({ ...(kept ? { kept } : {}), ...(b?.from ? { from: b.from, beforeBytes: b.beforeBytes, action: b.action ?? null } : {}) });

/** Tek dosyayı denetler; sınırı aşıyorsa küçültüp adresleri yeni dosyaya çevirir. background: video dışındaki dosya yalnız ölçülür. */
async function process(item, L, adminId, opt = {}) {
  const row = await rowOf(item.id);
  if (!row) return { id: item.id, note: 'Dosya bulunamadı.', changed: false };
  if (item.kind === 'mp4' && await ffmpegAvailable()) return processVideo(row, item, L, adminId, opt);
  // Veritabanı kopyası silinmişse (R2'ye taşınmışsa) baytlar depodan okunur. Okunamazsa dosyaya DOKUNULMAZ: boş bayt üzerinde
  // "optimize" etmek, bütçe raporuna yanlışlıkla "sınır içinde" yazardı.
  let bytes;
  try { bytes = await readMediaBytes(row, r2Config(await getConfig())); } catch (e) { return unreadable(row, item, e); }
  const r = opt.background ? { changed: false, note: null, after: await analyze(bytes, item.kind, item.cls, L) } : await optimize(bytes, item.kind, item.cls, L);
  if (!r.changed) {
    await query(`UPDATE media_files SET meta = (meta - 'care') || jsonb_build_object('budget', $2::jsonb) WHERE id = $1`,
      [row.id, JSON.stringify(budgetMeta(r, L, keepFrom(row, item)))]);
    return { id: row.id, names: item.names, changed: false, note: r.note, over: r.after.over };
  }
  const newId = await replaceFile(row, row, r.buf, { ...cleanMeta(row.meta), budget: budgetMeta(r, L, { from: row.id, beforeBytes: row.size_bytes, by: adminId }) });
  if (!newId) return { id: row.id, changed: false, note: CHANGED };
  forgetMedia(row.id);
  return { id: row.id, newId, names: item.names, changed: true, note: r.note, beforeBytes: row.size_bytes, afterBytes: r.buf.length, over: r.after.over };
}

/** Panelden başlatılan iş: aynı anda bir tane. Arka planda işlenen dosya varsa önce onun bitmesi beklenir. */
async function exclusive(fn) {
  if (busy) throw fail('Medya bütçesi zaten çalışıyor, biraz bekleyin.', 409);
  busy = true;
  try {
    await caring;
    return await fn(limitsFrom(await getConfig()));
  } finally {
    busy = false;
  }
}

/** Sıradaki denetlenmemiş dosyayı işler (büyükten küçüğe). Uygulama "left" 0 olana kadar tekrar çağırır. */
export function runNext(adminId) {
  return exclusive(async (L) => {
    const items = (await collect(L.hash)).filter((x) => x.state === 'unchecked').sort((a, b) => b.bytes - a.bytes);
    if (!items.length) return { done: true, left: 0, result: null };
    const result = await process(items[0], L, adminId, { tagOnly: items[0].kept });
    return { done: false, left: items.length - 1, result };
  });
}

/** Tek dosyayı (denetlenmiş olsa bile) yeniden işler. */
export async function runOne(mediaId, adminId) {
  if (!UUID_RE.test(mediaId)) throw fail('Dosya kimliği geçersiz.');
  return exclusive(async (L) => {
    const item = (await collect(L.hash)).find((x) => x.id === mediaId);
    if (!item) throw fail('Bu dosya hiçbir hediye / çerçeve / efektte kullanılmıyor.', 404);
    if (!item.kind) throw fail('Bu dosya türü desteklenmiyor.');
    return process({ ...item, kept: false }, L, adminId);
  });
}

// ---------------------------------------------------------------- arka plan bakımı
// Kayıtlı şeffaf videolar (hediye, giriş efekti, araç) kimse düğmeye basmadan teker teker gözden geçirilir: cam gibi görünen eski
// maskeler onarılır, daha önce fazla küçültülmüş dosya yedekteki orijinalinden yenilenir, ekrandaki yer bilgisi yazılır. Her değişiklik
// yeni bir dosyadır; eskisi yedekte durur ve panelden geri alınabilir. İş en düşük işlemci önceliğiyle, makine boşken yürür.
// Video olmayan dosyalar (svga, resim) yalnız ölçülür: sınırı aşan varsa panelde görünür, değiştirilmez.

const CARE_TRIES = 3; // dosya sunucuyu çökertiyorsa sonsuz döngüye girilmez
const CARE_CLAIM_SEC = 900;
const CARE_MIN_FREE = 5 * 1024 ** 3; // onarılan videonun eskisi yedekte kalır: yer azken yeni dosya yazılmaz, yer açılınca sürer
export const careDeps = { freeBytes }; // testte değiştirilir

const givenUp = (c, hash) => c?.hash === hash && c.tries >= CARE_TRIES;
/** Dosya şu an (bu ya da öteki sunucuda) işleniyor mu? */
const caringNow = (c) => c.at > Date.now() / 1000 - CARE_CLAIM_SEC;
/** Arka plan bakımının sırasındaki dosya mı? */
function needsCare(x, hash) {
  if (!x.kind || x.checked || (x.kind !== 'mp4' && x.state === 'exempt')) return false;
  return !(givenUp(x.care, hash) || (x.care?.hash === hash && caringNow(x.care)));
}

/** Sıradaki dosyayı gözden geçirir (önce videolar). Döner: { left, light, result } ya da null (iş yok). Panelden iş sürüyorsa beklemez. */
export async function careNext() {
  if (busy || caring || careDeps.freeBytes() < CARE_MIN_FREE) return null;
  const work = (async () => {
    const cfg = await getConfig();
    const L = limitsFrom(cfg);
    const items = (await collect(L.hash)).filter((x) => needsCare(x, L.hash))
      .sort((a, b) => (b.kind === 'mp4') - (a.kind === 'mp4') || RANK[b.cls] - RANK[a.cls] || b.bytes - a.bytes);
    for (const item of items) {
      // İki sunucu aynı dosyayı almasın; yarıda kalan (yeniden başlatılan) iş süre dolunca yeniden denensin.
      const claim = await query(
        `UPDATE media_files SET meta = meta || jsonb_build_object('care', jsonb_build_object('hash', $2::text, 'at', extract(epoch FROM NOW())::bigint,
             'tries', CASE WHEN meta #>> '{care,hash}' = $2 THEN (meta #>> '{care,tries}')::int ELSE 0 END + 1))
          WHERE id = $1 AND NOT meta ? 'supersededBy'
            AND (meta #>> '{care,hash}' IS DISTINCT FROM $2 OR (meta #>> '{care,at}')::bigint < extract(epoch FROM NOW()) - $3)`,
        [item.id, L.hash, CARE_CLAIM_SEC],
      );
      if (!claim.rowCount) continue;
      // Sınır dışı tutulan, elle geri alınan ve (otomatik küçültme kapalıysa) hiçbir dosyanın görüntüsüne dokunulmaz: yalnız yer bilgisi yazılır.
      const tagOnly = item.state === 'exempt' || item.kept || !cfg.mediaBudgetAuto;
      const result = await process(item, L, null, { tagOnly, background: true });
      // Depoya ulaşılamaması dosyanın suçu değildir: deneme hakkından düşülmez, süre dolunca yeniden bakılır.
      if (result.unreadable) await query(`UPDATE media_files SET meta = jsonb_set(meta, '{care}', (meta->'care') || jsonb_build_object('tries', 0, 'error', $2::text)) WHERE id = $1`, [item.id, result.note]);
      return { left: items.length - 1, light: item.kind !== 'mp4', result };
    }
    return null;
  })();
  caring = work.catch(() => {});
  try { return await work; } finally { caring = null; }
}

const CARE_FIRST_MS = 3 * 60 * 1000; // açılıştan sonra: güncellemenin sağlık denetimi bitsin
const CARE_IDLE_MS = 10 * 60 * 1000;
const CARE_MAX_LOAD = 0.6;
const CARE_LIGHT = 20; // bir dakikada en çok bu kadar resim / svga ölçülür

export function startMediaCareTicker() {
  let next = Date.now() + CARE_FIRST_MS;
  return setInterval(nonOverlapping(async () => {
    if (Date.now() < next) return;
    try {
      if (!(await ffmpegAvailable())) { next = Date.now() + CARE_IDLE_MS; return; }
      if (os.loadavg()[0] / os.cpus().length > CARE_MAX_LOAD) return; // makine meşgul: sonraki dakikada yeniden bakılır
      for (let i = 0; i < CARE_LIGHT; i++) {
        const r = await careNext();
        if (!r) { next = Date.now() + CARE_IDLE_MS; return; }
        const { result: x, left } = r;
        if (x.failed || !r.light) log[x.failed ? 'warn' : 'info']('media_care', { id: x.id, newId: x.newId, name: x.names?.[0], action: x.action, restored: x.restored, note: x.note, left });
        if (!r.light) return;
      }
    } catch (e) {
      next = Date.now() + CARE_IDLE_MS;
      log.warn('media_care_failed', { error: e.message });
    }
  }), 60 * 1000);
}

/** Küçültülmüş dosyayı geri alır: adresler orijinal dosyaya döner (orijinal yedek olarak durduğu sürece). */
export async function revert(newId) {
  if (!UUID_RE.test(newId)) throw fail('Dosya kimliği geçersiz.');
  return tx(async (c) => {
    const cur = (await c.query(`SELECT meta FROM media_files WHERE id = $1 FOR UPDATE`, [newId])).rows[0];
    const from = cur?.meta?.budget?.from;
    if (!from) throw fail('Bu dosya küçültülmüş bir dosya değil.');
    const old = (await c.query(`SELECT id, ext FROM media_files WHERE id = $1 FOR UPDATE`, [from])).rows[0];
    if (!old) throw fail('Orijinal yedek silinmiş; geri alınamaz.', 410);
    await swapRefs(c, newId, old);
    // Kendisi de bir başka dosyanın yerine geçmişse o bilgi durur: bir adım daha geri alınabilir.
    await c.query(`UPDATE media_files SET meta = (meta - 'supersededBy') || jsonb_build_object('budget', jsonb_strip_nulls(jsonb_build_object('hash', $2::text, 'over', '[]'::jsonb, 'kept', true, 'note', 'Elle geri alındı.',
        'from', meta #> '{budget,from}', 'beforeBytes', meta #> '{budget,beforeBytes}', 'action', meta #> '{budget,action}'))) WHERE id = $1`,
      [from, limitsFrom(await getConfig()).hash]);
    await c.query(`UPDATE media_files SET meta = jsonb_set(meta, '{budget,reverted}', 'true'::jsonb) WHERE id = $1`, [newId]);
    return { restored: from };
  });
}

/**
 * Kayıtlı dosyanın yerine panelden yüklenen yenisini koyar. Hediyenin adı, fiyatı ve sırası, satın alınmış eşyalar aynı kalır;
 * eski dosya yedek olur ("Geri al" ile dönülür).
 */
export async function replaceWith(oldId, url, by) {
  const newId = URL_RE.exec(url ?? '')?.[1];
  if (!UUID_RE.test(oldId) || !newId || newId === oldId) throw fail('Dosya adresi geçersiz.');
  const next = await rowOf(newId);
  if (!next || next.meta?.supersededBy || !isProtectedRow({ kind: next.kind, purpose: next.meta?.purpose })) throw fail('Yeni dosya bulunamadı; yeniden yükleyin.', 404);
  const icon = next.ext === 'mp4' ? await readMediaBytes(next, r2Config(await getConfig())).then(vapIcon).catch(() => null) : null;
  await exclusive(() => tx(async (c) => {
    const old = (await c.query(`SELECT size_bytes, meta FROM media_files WHERE id = $1 FOR UPDATE`, [oldId])).rows[0];
    if (!old || old.meta?.supersededBy) throw fail('Bu dosya artık kullanılmıyor; sayfayı yenileyin.', 409);
    if (!(await swapRefs(c, oldId, next))) throw fail('Bu dosya hiçbir hediye / çerçeve / efektte kullanılmıyor.', 404);
    await markBackup(c, [oldId], newId);
    await c.query(`UPDATE media_files SET meta = jsonb_set(meta, '{budget}', COALESCE(meta->'budget', '{}'::jsonb) || $2::jsonb) WHERE id = $1`,
      [newId, JSON.stringify({ from: oldId, beforeBytes: old.size_bytes, action: 'replaced', by })]);
    if (icon) await renewIcons(c, newId, icon, by);
  }));
  forgetMedia(oldId);
  return { newId };
}

export async function setExempt(giftId, exempt) {
  if (!UUID_RE.test(giftId)) throw fail('Hediye kimliği geçersiz.');
  const r = await query(`UPDATE gifts SET budget_exempt = $2 WHERE id = $1 RETURNING id`, [giftId, exempt === true]);
  if (!r.rowCount) throw fail('Hediye bulunamadı.', 404);
}

async function referencedIds(ids) {
  // Adres içeren tüm metin VE json sütunlarına bakar: hediye dışında afiş, tema, satın alınmış eşya, etkinlik ödülü de aynı dosyayı
  // kullanıyor olabilir. Bir değerde birden çok adres bulunabilir.
  const cols = (await query(
    `SELECT table_name AS t, column_name AS c FROM information_schema.columns JOIN information_schema.tables USING (table_schema, table_name)
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND data_type IN ('text', 'character varying', 'json', 'jsonb') AND table_name <> 'media_files'`,
  )).rows.filter((x) => /^[a-z0-9_]+$/.test(x.t) && /^[a-z0-9_]+$/.test(x.c));
  const used = new Set();
  for (const { t, c } of cols) {
    const r = await query(`SELECT DISTINCT m[1] AS id FROM "${t}", LATERAL regexp_matches("${c}"::text, '/media/([0-9a-f-]{36})', 'g') AS m WHERE "${c}"::text LIKE '%/media/%' AND m[1] = ANY($1::text[])`, [ids]);
    for (const x of r.rows) used.add(x.id);
  }
  return used;
}

/** Hiçbir yerde kullanılmayan yedekleri (ve geri alınan küçültmeleri) siler. */
export async function cleanup() {
  const rows = (await query(`SELECT id, size_bytes FROM media_files WHERE meta ? 'supersededBy' OR meta #>> '{budget,reverted}' = 'true'`)).rows;
  if (!rows.length) return { deleted: 0, freedBytes: 0 };
  const used = await referencedIds(rows.map((x) => x.id));
  const del = rows.filter((x) => !used.has(x.id));
  if (del.length) await query(`DELETE FROM media_files WHERE id = ANY($1::uuid[])`, [del.map((x) => x.id)]);
  for (const x of del) forgetMedia(x.id);
  return { deleted: del.length, freedBytes: del.reduce((t, x) => t + x.size_bytes, 0), kept: rows.length - del.length };
}


/**
 * Yüklenen videoyu (mp4 / webm / hareketli png) uygulamanın şeffaf video biçimine getirir.
 * Döner: { buf, note (yükleyene açıklama), icon (PNG | null), fx (ekrandaki yer bilgisi | null) }.
 */
export async function videoOnUpload(buf, d, cls, alpha) {
  const cfg = await getConfig();
  // Otomatik küçültme kapalıysa yalnız telefonun çözebileceği en büyük boy geçerlidir.
  const limits = cfg.mediaBudgetAuto ? videoLimits(limitsFrom(cfg), cls) : { w: 1080, h: 1920, fps: 60, bytes: MEDIA_MAX_BYTES };
  let v = null;
  try {
    v = await prepareVideo(buf, d.ext, { alpha, limits });
  } catch (e) {
    console.error('Video hazırlanamadı:', e.message);
    if (d.kind !== 'mp4') throw fail('Bu dosya şeffaf videoya çevrilemedi. Aynı efektin MP4 (VAP) ya da SVGA sürümünü yükleyin.', 422);
  }
  if (!v) {
    if (d.kind !== 'mp4') throw fail('Sunucuda video dönüştürücü yok. Aynı efektin MP4 (VAP) ya da SVGA sürümünü yükleyin.', 422);
    const r = ensureVapc(buf, alpha === 'right' ? 'right' : 'left');
    return { buf: r.buf, icon: null, fx: null, note: r.injected ? 'Şeffaflık ayarı eklendi.' : 'Dosyada şeffaflık ayarı zaten vardı.' };
  }
  const size = `${v.w}x${v.h}, ${fmt(buf.length)} → ${fmt(v.buf.length)}`;
  const note = {
    vap: v.changed ? `Şeffaf video hafifletildi (${size}).` : 'Şeffaf video uygun; görüntüsüne dokunulmadı.',
    pair: v.changed ? `Şeffaf video uygulamanın biçimine getirildi (${size}).` : 'Şeffaf video uygun; görüntüsüne dokunulmadı.',
    alpha: `Şeffaf videoya çevrildi (${size}).`,
    matte: `Siyah zemin şeffaf yapıldı (${size}). Elinizde şeffaf (maskeli) sürümü varsa onu yükleyin: kenarlar daha temiz olur.`,
    scene: `Kendi arka planı olan video, kenarları yumuşatılarak kaydedildi (${size}).`,
  }[v.kind];
  return { buf: v.buf, icon: v.icon, fx: { ...v.place, w: v.w, h: v.h, fps: Math.round(v.fps), kind: v.kind }, note };
}

/** Yükleme sırasında: ayar açıksa dosyayı sınıra indirir. Döner: { buf, note, meta } (değişmediyse buf aynı). */
export async function fitOnUpload(buf, kind, cls) {
  const cfg = await getConfig();
  if (!cfg.mediaBudgetAuto) return { buf, note: null, meta: null };
  const L = limitsFrom(cfg);
  const r = await optimize(buf, kind, cls, L);
  const meta = { hash: L.hash, over: r.after.over, note: r.note, manual: !!r.manual, failed: !!r.failed, w: r.after.w ?? null, h: r.after.h ?? null, fps: r.after.fps ?? null, decoded: r.after.decoded ?? null, checkedAt: new Date().toISOString() };
  if (r.changed) return { buf: r.buf, note: `Boyut sınıra indirildi: ${r.note}`, meta };
  return { buf, note: r.manual || r.failed ? r.note : null, meta };
}
