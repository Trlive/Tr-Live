// Uygulama özgünlük denetimi — karar kuralları (ağsız, veritabanısız).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DIRECT_SIGNERS, PACKAGE, PLAY_STORE, isForeign, isResigned, judgeGoogle, requestHash, signer, signerList } from '../src/modules/system/app_check.rules.js';

const hex = (n) => crypto.createHash('sha256').update(n).digest('hex').toUpperCase();
const b64url = (h) => Buffer.from(h, 'hex').toString('base64url');
const PLAY = hex('gerçek play imzası'); const FAKE = hex('kopyacının imzası'); const ME = 'u-1'; const now = 1_800_000_000_000;
const paper = (over = {}, app = {}) => ({
  requestDetails: { requestPackageName: PACKAGE, requestHash: requestHash(ME), timestampMillis: String(now - 1000) },
  appIntegrity: { appRecognitionVerdict: 'PLAY_RECOGNIZED', packageName: PACKAGE, certificateSha256Digest: [b64url(PLAY)], ...app }, ...over,
});
const judge = (p, play = [PLAY]) => judgeGoogle(p, { userId: ME, play, now });
const copy = (cert = FAKE, pkg = PACKAGE) => paper({}, { appRecognitionVerdict: 'UNRECOGNIZED_VERSION', packageName: pkg, certificateSha256Digest: [b64url(cert)] });

test('imza özeti: telefonun, Play Console\'un ve Google\'ın yazılışı aynı değere gelir', () => {
  const colons = PLAY.match(/../g).join(':');
  for (const v of [PLAY, PLAY.toLowerCase(), colons, b64url(PLAY), Buffer.from(PLAY, 'hex').toString('base64')]) assert.equal(signer(v), PLAY, v);
  for (const v of ['', null, 5, {}, 'kısa', PLAY.slice(2), `${PLAY}00`, 'Z'.repeat(64)]) assert.equal(signer(v), null, String(v));
  assert.deepEqual(signerList([PLAY, colons, 'bozuk', FAKE]), [PLAY, FAKE]);
  assert.deepEqual(signerList('dizi değil'), []);
});

test('Google "Play\'deki uygulama" derse özgündür ve imzası öğrenilir', () => {
  assert.deepEqual(judge(paper(), []), { state: 'ok', note: 'google', signers: [PLAY], learned: true });
  // Play Console'daki deneme cevabı gerçek imza öğretmez.
  assert.equal(judge(paper({ testingDetails: { isTestingResponse: true } }), []).learned, false);
});

test('yeniden imzalanmış kopya yakalanır; paket adı değiştirilmiş kopya da', () => {
  assert.equal(judge(copy()).state, 'modified');
  assert.equal(judge(copy(FAKE, 'com.baska.ad')).state, 'modified');
});

test('gerçek uygulamalar kopya sayılmaz: GitHub APK\'sı ve Play\'in tanımadığı kendi sürümümüz', () => {
  assert.equal(judge(copy(DIRECT_SIGNERS[0])).state, 'ok');
  assert.equal(judge(copy(DIRECT_SIGNERS[0]), []).state, 'ok');
  assert.equal(judge(copy(PLAY)).state, 'ok');
});

test('kesin değilse kimse kilitlenmez', () => {
  const unknown = {
    'gerçek Play imzası henüz bilinmiyor': judge(copy(), []),
    'Google değerlendirmedi': judge(paper({}, { appRecognitionVerdict: 'UNEVALUATED', packageName: undefined, certificateSha256Digest: undefined })),
    'imza listesi boş': judge(paper({}, { appRecognitionVerdict: 'UNRECOGNIZED_VERSION', certificateSha256Digest: [] })),
    'belge başka kullanıcının': judgeGoogle(copy(), { userId: 'u-2', play: [PLAY], now }),
    'belge eski': judgeGoogle(copy(), { userId: ME, play: [PLAY], now: now + 3600e3 }),
    'belgede zaman yok': judge({ ...copy(), requestDetails: { requestHash: requestHash(ME) } }),
    'boş belge': judge(undefined),
    'Play tanıdı ama paket başka': judge(paper({}, { packageName: 'com.baska.ad' })),
  };
  for (const [k, v] of Object.entries(unknown)) { assert.equal(v.state, 'unknown', k); assert.equal(v.learned, false, k); assert.ok(v.note.length <= 60, k); }
});

test('telefonun bildirdiği imza: Play kurduysa ya da imza bilinmiyorsa kopya denmez', () => {
  const p = (o) => isResigned({ signers: [FAKE], pkg: PACKAGE, installer: null, play: [PLAY], ...o });
  assert.equal(p({}), true);
  assert.equal(p({ installer: 'com.android.chrome' }), true);
  assert.equal(p({ installer: PLAY_STORE }), false);
  assert.equal(p({ installer: PLAY_STORE, pkg: 'com.baska.ad' }), true); // adı değiştirilmiş kopya Play'de yayınlansa da
  assert.equal(p({ signers: [PLAY] }), false);
  assert.equal(p({ signers: [DIRECT_SIGNERS[0]] }), false);
  assert.equal(p({ signers: [FAKE, PLAY] }), false); // imza geçmişi: eski + yeni anahtar
  assert.equal(p({ signers: [] }), false);
  assert.equal(p({ play: [] }), false);
  assert.equal(isForeign([FAKE], []), false);
});
