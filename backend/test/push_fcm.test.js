// Telefon bildirimi (FCM): ayar okuma, ileti biçimi, geçersiz jeton kararı ve sunucu panelinin dosya denetimi (ağsız).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildMessage, isDeadToken } from '../src/modules/notifications/fcm.service.js';
import { parseGoogleServices } from '../src/shared/utils/firebase_config.js';

const gs = (project = 'trlive-x', pkg = 'com.trlive.tr_live') => JSON.stringify({
  project_info: { project_number: '123456789', project_id: project },
  client: [
    { client_info: { mobilesdk_app_id: '1:1:android:aa', android_client_info: { package_name: 'baska.uygulama' } }, api_key: [{ current_key: 'yanlis' }] },
    { client_info: { mobilesdk_app_id: '1:123456789:android:abc', android_client_info: { package_name: pkg } }, api_key: [{ current_key: 'AIzaTest' }] },
  ],
});

test('google-services.json içinden bizim uygulamanın değerleri alınır; eksik ya da başka uygulama null', () => {
  assert.deepEqual(parseGoogleServices(gs()), { projectId: 'trlive-x', senderId: '123456789', appId: '1:123456789:android:abc', apiKey: 'AIzaTest' });
  assert.equal(parseGoogleServices(gs('p', 'com.baska')), null);
  assert.equal(parseGoogleServices('bozuk'), null);
  assert.equal(parseGoogleServices(undefined), null);
});

test('ileti: yüksek öncelik, kanal ve veri metin olarak', () => {
  const m = buildMessage({ token: 't' }, { title: 'a', body: 'b', kind: 'room_open', data: { roomId: 'r' }, tag: 'n-1', ttlSec: 1800 }).message;
  assert.equal(m.android.priority, 'HIGH');
  assert.equal(m.android.ttl, '1800s');
  assert.deepEqual(m.android.notification, { channel_id: 'trlive_social', tag: 'n-1' });
  assert.deepEqual(m.data, { kind: 'room_open', data: '{"roomId":"r"}' });
});

test('jeton yalnız UNREGISTERED yanıtında silinir (ayar / ağ hatası jeton sildirmez)', () => {
  assert.equal(isDeadToken(404, { error: { details: [{ errorCode: 'UNREGISTERED' }] } }), true);
  assert.equal(isDeadToken(404, { error: { status: 'NOT_FOUND' } }), false);
  assert.equal(isDeadToken(403, { error: { details: [{ errorCode: 'SENDER_ID_MISMATCH' }] } }), false);
  assert.equal(isDeadToken(500, {}), false);
});

test('sunucu paneli yanlış ya da farklı projeye ait Firebase dosyasını kaydetmez', () => {
  const src = fs.readFileSync(new URL('../../deploy/oracle/panel/server.mjs', import.meta.url), 'utf8');
  const body = src.slice(src.indexOf('function checkFirebase'), src.indexOf('function readText'));
  const check = (a, k, env = {}) => new Function(`${body}; return checkFirebase;`)()(new Map([['FIREBASE_GOOGLE_SERVICES', a], ['FIREBASE_SERVICE_ACCOUNT', k]]), env);
  const sa = (p) => JSON.stringify({ project_id: p, client_email: 'x@y', private_key: 'k' });
  assert.equal(check('', ''), '');
  assert.equal(check(gs(), sa('trlive-x')), '');
  assert.match(check(sa('trlive-x'), ''), /1\/2 alanına/);
  assert.match(check(gs('p', 'com.baska'), ''), /com\.trlive\.tr_live/);
  assert.match(check('', gs()), /2\/2 alanındaki/);
  assert.match(check('', sa('baska'), { FIREBASE_GOOGLE_SERVICES: gs() }), /farklı projelere/);
});
