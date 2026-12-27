// Görüntülü odada şifre, gizleme ve tema yoktur — gerçek PostgreSQL + gerçek HTTP (izole test veritabanında).
//  V1 açık görüntülü odaya şifre / gizleme / tema konamaz; kaldırma isteği ve değişmeyen değer kabul edilir
//  V2 eskiden şifreli, gizli ve temalı bırakılmış görüntülü oda: ilk açışta uyarı (oda açılmaz), ikincide herkese açık ve temasız açılır
//  V3 güncelleme anında açık olan gizli görüntülü oda kendiliğinden görünür olmaz; eski uygulama diğer ayarları kaydedebilir
//  V4 sesli odada şifre, gizleme ve tema eskisi gibi çalışır, oda kapanıp açılınca kalır
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

const skip = !process.env.DATABASE_URL && 'DATABASE_URL yok';
process.env.JWT_SECRET ||= 'room-video-public-pg-test-secret-0123456789';
process.env.FIREWALL_ENABLED = 'false';
process.env.NODE_ENV ||= 'test';
const rnd = () => Math.random().toString(36).slice(2, 10);

describe('Görüntülü oda herkese açıktır (PostgreSQL + HTTP)', { skip, timeout: 30000 }, () => {
  let db; let server; let base; let signToken; let freeTheme;
  const users = [];

  const call = async (method, path, token, body) => {
    const r = await fetch(`${base}${path}`, { method, headers: { 'X-App-Version': '9.9.9', Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const host = async () => {
    const u = (await db.query(`INSERT INTO users(username, display_name) VALUES($1,$1) RETURNING *`, ['vp_' + rnd()])).rows[0];
    users.push(u.id);
    return { id: u.id, token: signToken(u) };
  };
  const open = (h, roomType, extra = {}) => call('POST', '/api/rooms', h.token, { roomType, name: 'Deneme odası', setup: true, ...(roomType === 'video' ? { layout: 'live' } : {}), ...extra });
  const roomRow = async (id) => (await db.query(`SELECT * FROM rooms WHERE id = $1`, [id])).rows[0];
  const profile = async (h, type) => (await db.query(`SELECT * FROM room_profiles WHERE owner_id = $1 AND room_type = $2`, [h.id, type])).rows[0];
  const close = (h, id) => call('POST', `/api/rooms/${id}/close`, h.token);

  before(async () => {
    db = await import('../src/infrastructure/database/database.js');
    ({ signToken } = await import('../src/middleware/authentication/auth.js'));
    const { app } = await import('../src/app.js');
    await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
    base = `http://127.0.0.1:${server.address().port}`;
    freeTheme = (await db.query(`SELECT key FROM room_themes WHERE is_active = TRUE AND price_coins = 0 AND key NOT IN ('default','custom') ORDER BY key LIMIT 1`)).rows[0]?.key;
  });

  after(async () => {
    if (server) await new Promise((r) => server.close(r));
    if (!db) return;
    await db.query(`DELETE FROM rooms WHERE owner_id = ANY($1::uuid[])`, [users]);
    await db.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [users]);
    await db.closeDb?.();
  });

  test('V1 açık görüntülü odaya şifre, gizleme ve tema konamaz; kaldırma ve değişmeyen değer kabul edilir', async () => {
    const h = await host();
    assert.equal((await open(h, 'video', { hidden: true })).status, 400, 'gizli açma isteği sessizce herkese açık açılmaz');
    const r = await open(h, 'video', { theme: 'boyle-bir-tema-yok' });
    assert.equal(r.status, 201, 'eski uygulamanın gönderdiği tema görüntülü odayı açmaya engel olmaz');
    const id = r.body.room.id;
    for (const [body, message] of [
      [{ password: '1234' }, /herkese açıktır/], [{ hidden: true }, /herkese açıktır/],
      [{ theme: freeTheme ?? 'gold' }, /oda teması kullanılmaz/], [{ themeImageUrl: '/uploads/a.jpg' }, /oda teması kullanılmaz/],
    ]) {
      const x = await call('PATCH', `/api/rooms/${id}`, h.token, body);
      assert.equal(x.status, 400, JSON.stringify(body));
      assert.match(x.body.message, message);
    }
    const ok = await call('PATCH', `/api/rooms/${id}`, h.token, { chatEnabled: false, theme: 'default', themeImageUrl: null, hidden: false, password: null });
    assert.equal(ok.status, 200, 'eski uygulamanın ayar penceresi bütün değerleri geri yollar');
    const row = await roomRow(id);
    assert.deepEqual([row.password_hash, row.is_hidden, row.join_code, row.theme, row.theme_image_url, row.chat_enabled], [null, false, null, 'default', null, false]);
  });

  test('V2 eskiden şifreli ve gizli bırakılmış görüntülü oda: önce uyarı, sonra herkese açık', async () => {
    const h = await host();
    const first = await open(h, 'video');
    assert.equal(first.status, 201);
    assert.equal((await close(h, first.body.room.id)).status, 200);
    await db.query(`UPDATE room_profiles SET is_hidden = TRUE, password_hash = 'x', theme = 'gold', theme_image_url = '/uploads/tema.jpg' WHERE owner_id = $1 AND room_type = 'video'`, [h.id]);
    const warn = await open(h, 'video');
    assert.equal(warn.status, 409);
    assert.match(warn.body.message, /artık herkese açık açılır/);
    assert.equal((await db.query(`SELECT 1 FROM rooms WHERE owner_id = $1 AND is_active`, [h.id])).rowCount, 0, 'uyarıda oda açılmaz');
    const again = await open(h, 'video');
    assert.equal(again.status, 201, 'ikinci dokunuşta açılır');
    const row = await roomRow(again.body.room.id);
    assert.deepEqual([row.password_hash, row.is_hidden, row.join_code, row.theme, row.theme_image_url], [null, false, null, 'default', null]);
    const p = await profile(h, 'video');
    assert.deepEqual([p.is_hidden, p.password_hash], [false, null]);
  });

  test('V3 güncelleme anında açık olan gizli görüntülü oda kendiliğinden görünür olmaz', async () => {
    const h = await host();
    const id = (await open(h, 'video')).body.room.id;
    await db.query(`UPDATE rooms SET is_hidden = TRUE, join_code = 'KOD123', password_hash = 'x', theme = 'gold' WHERE id = $1`, [id]);
    await db.query(`UPDATE room_profiles SET is_hidden = TRUE, password_hash = 'x', theme = 'gold' WHERE owner_id = $1 AND room_type = 'video'`, [h.id]);
    const back = await open(h, 'video');
    assert.equal(back.status, 200, 'açık odasına dönüyor: uyarı çıkmaz');
    assert.equal(back.body.room.id, id);
    const save = await call('PATCH', `/api/rooms/${id}`, h.token, { chatEnabled: false, theme: 'gold', hidden: true });
    assert.equal(save.status, 200, 'eski uygulamanın ayar penceresi değişmeyen değerlerle kaydeder');
    let row = await roomRow(id);
    assert.deepEqual([row.is_hidden, row.password_hash, row.theme, row.chat_enabled], [true, 'x', 'gold', false]);
    assert.equal((await call('PATCH', `/api/rooms/${id}`, h.token, { hidden: false, password: null, theme: 'default' })).status, 200, 'sahibi kaldırabilir');
    row = await roomRow(id);
    assert.deepEqual([row.is_hidden, row.join_code, row.password_hash, row.theme], [false, null, null, 'default']);
  });

  test('V4 sesli odada şifre, gizleme ve tema eskisi gibi çalışır ve kalıcıdır', async () => {
    const h = await host();
    const id = (await open(h, 'audio')).body.room.id;
    const set = await call('PATCH', `/api/rooms/${id}`, h.token, { password: '1234', hidden: true, ...(freeTheme ? { theme: freeTheme } : {}) });
    assert.equal(set.status, 200, JSON.stringify(set.body));
    const row = await roomRow(id);
    assert.ok(row.password_hash && row.is_hidden && row.join_code);
    if (freeTheme) assert.equal(row.theme, freeTheme);
    await close(h, id);
    const again = await open(h, 'audio');
    assert.equal(again.status, 201, 'sesli odada uyarı çıkmaz');
    const r2 = await roomRow(again.body.room.id);
    assert.ok(r2.password_hash && r2.is_hidden && r2.join_code, 'şifre ve gizlilik kalır');
    if (freeTheme) assert.equal(r2.theme, freeTheme);
  });
});
