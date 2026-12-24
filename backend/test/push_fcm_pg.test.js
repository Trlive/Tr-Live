// Telefon bildirimi (FCM) — gerçek PostgreSQL, sahte Google. Yalnız izole test veritabanında.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

const skip = !process.env.DATABASE_URL && 'DATABASE_URL yok';
process.env.NODE_ENV ||= 'test';
const rnd = () => Math.random().toString(36).slice(2, 10);

describe('Telefon bildirimi (PostgreSQL)', { skip, timeout: 60000 }, () => {
  let db; let fcm; let notify; let ids = []; const sent = []; const realFetch = globalThis.fetch; let reply;
  const hex = () => crypto.randomBytes(32).toString('hex');
  const session = async (u) => (await db.query(
    `INSERT INTO user_sessions(user_id, refresh_hash, expires_at) VALUES($1, $2, NOW() + INTERVAL '1 day') RETURNING id`, [u, hex()])).rows[0].id;
  const tok = (n) => `jeton_${n}_${'x'.repeat(20)}`;
  const until = async (ok) => { for (let i = 0; i < 100 && !ok(); i += 1) await new Promise((r) => { setTimeout(r, 20); }); };

  before(async () => {
    const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
    process.env.FIREBASE_SERVICE_ACCOUNT = JSON.stringify({ project_id: 'p1', client_email: 'a@b', private_key: privateKey });
    process.env.FIREBASE_GOOGLE_SERVICES = JSON.stringify({ project_info: { project_number: '1', project_id: 'p1' },
      client: [{ client_info: { mobilesdk_app_id: '1:1:android:a', android_client_info: { package_name: 'com.trlive.tr_live' } }, api_key: [{ current_key: 'k' }] }] });
    globalThis.fetch = async (url, o) => {
      if (String(url).includes('oauth2')) return Response.json({ access_token: 'erisim', expires_in: 3600 });
      const m = JSON.parse(o.body).message; sent.push(m);
      return reply?.(m) ?? Response.json({ name: 'x' });
    };
    db = await import('../src/infrastructure/database/database.js');
    fcm = await import('../src/modules/notifications/fcm.service.js');
    notify = await import('../src/modules/notifications/notify.service.js');
    for (const n of ['a', 'b']) {
      ids.push((await db.query(`INSERT INTO users(username, display_name) VALUES($1, $2) RETURNING id`, [`push_${n}_${rnd()}`, n])).rows[0].id);
    }
  });
  after(async () => {
    globalThis.fetch = realFetch;
    await db.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [ids]);
    await db.pool?.end?.();
  });

  test('açık oturuma gider, kapatılmış oturuma gitmez', async () => {
    const [a] = ids; const s1 = await session(a); const s2 = await session(a);
    await fcm.savePushToken(a, s1, tok('a1')); await fcm.savePushToken(a, s2, tok('a2'));
    await db.query(`UPDATE user_sessions SET revoked_at = NOW() WHERE id = $1`, [s2]);
    sent.length = 0;
    await notify.notifyUser(a, 'follow', '➕ Yeni takipçi', 'b seni takip etmeye başladı.', { userId: ids[1] });
    await until(() => sent.length);
    assert.deepEqual(sent.map((m) => m.token), [tok('a1')]);
    assert.equal(JSON.parse(sent[0].data.data).userId, ids[1]);
    await fcm.purgePushTokens();
    assert.equal((await db.query(`SELECT 1 FROM push_tokens WHERE token = $1`, [tok('a2')])).rowCount, 0);
  });

  test('kapatılan tür gönderilmez', async () => {
    await db.query(`UPDATE users SET notify_prefs = '{"follow": false}' WHERE id = $1`, [ids[0]]);
    sent.length = 0;
    await notify.notifyUser(ids[0], 'follow', 'x', 'y');
    await new Promise((r) => { setTimeout(r, 150); });
    assert.equal(sent.length, 0);
  });

  test('aynı telefonda hesap değişince jeton yeni hesaba geçer', async () => {
    const [a, b] = ids; await fcm.savePushToken(b, await session(b), tok('a1'));
    sent.length = 0;
    await fcm.pushToUsers([{ userId: a, title: 'x', body: 'y', kind: 'k' }]);
    assert.equal(sent.length, 0);
    await fcm.pushToUsers([{ userId: b, title: 'x', body: 'y', kind: 'k' }]);
    assert.equal(sent.length, 1);
  });

  test('özel mesaj: gizli kullanıcının adı yazılmaz, aynı kişinin mesajları tek etikette', async () => {
    sent.length = 0;
    notify.pushDm({ id: ids[0], display_name: 'Gerçek Ad', is_hidden: true }, ids[1], { body: 'selam' });
    await until(() => sent.length);
    assert.equal(sent[0].notification.title, 'Gizli Kullanıcı');
    assert.ok(!JSON.stringify(sent[0]).includes('Gerçek Ad'));
    assert.equal(sent[0].android.notification.tag, `dm-${ids[0]}`);
  });

  test('Google hatası istisna fırlatmaz ve jetonu silmez; UNREGISTERED siler', async () => {
    const [, b] = ids; const n = [{ userId: b, title: 'x', body: 'y', kind: 'k' }];
    reply = () => Response.json({ error: { status: 'PERMISSION_DENIED' } }, { status: 403 });
    await fcm.pushToUsers(n);
    assert.match((await fcm.pushStatus()).lastError.message, /403/);
    assert.equal((await db.query(`SELECT 1 FROM push_tokens WHERE user_id = $1`, [b])).rowCount, 1);
    reply = () => Response.json({ error: { details: [{ errorCode: 'UNREGISTERED' }] } }, { status: 404 });
    await fcm.pushToUsers(n);
    assert.equal((await db.query(`SELECT 1 FROM push_tokens WHERE user_id = $1`, [b])).rowCount, 0);
    reply = null;
  });

  test('duyuru tek istekle konuya gider; ayar yoksa hiçbir şey gönderilmez', async () => {
    sent.length = 0;
    await fcm.pushToAll({ id: '7', title: 't', body: 'b', channel: 'event' });
    assert.deepEqual([sent.length, sent[0].topic, sent[0].data.data], [1, 'duyuru', '{"channel":"event"}']);
    const keep = process.env.FIREBASE_SERVICE_ACCOUNT; process.env.FIREBASE_SERVICE_ACCOUNT = '';
    assert.equal((await fcm.pushStatus()).configured, false);
    await fcm.pushToAll({ id: '8', title: 't', body: 'b' });
    assert.equal(sent.length, 1);
    process.env.FIREBASE_SERVICE_ACCOUNT = keep;
  });
});
