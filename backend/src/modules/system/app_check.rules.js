// Uygulama özgün mü, yoksa değiştirilip yeniden imzalanmış bir kopya mı? Karar kuralları (saf: ağ ve veritabanı yok).
//
// Android'de içi değiştirilen uygulama yeniden imzalanmak ZORUNDADIR ve imzalayan anahtar değişir. İki kanıt vardır:
//  * Google'ın cevabı (Play Integrity): telefondaki Google Play, uygulamanın imzasını kendisi okur ve bize Google'ın
//    imzaladığı bir belge verir. Kopyanın kodu değiştirilse de bu belge taklit edilemez.
//  * Telefonun kendi bildirdiği imza: belge alınamayan telefonlar için. Kodu da değiştirilmiş kopya bunu taklit edebilir.
//
// Gerçek kullanıcı kilitlenmesin diye "değiştirilmiş" yalnız kesinse denir: gerçek Play imzası biliniyor olmalı ve telefondaki
// imza bilinenlerden hiçbiri olmamalı. Geri kalan her durum "belirsiz"dir ve hiçbir şeyi engellemez.
import crypto from 'node:crypto';

export const PACKAGE = 'com.trlive.tr_live';
export const PLAY_STORE = 'com.android.vending';

/** GitHub'dan dağıtılan APK'nın imza sertifikası (SHA-256). Gizli değildir, imzalı her APK'da açıkça yazar. İmza anahtarı
 *  yenilenirse yenisi buraya EKLENİR: apk_build.yml bu listede olmayan anahtarla imzalanmış APK'yı yayınlamaz. */
export const DIRECT_SIGNERS = Object.freeze(['A40D2677D311E6F98015629AC1652FDA95295C72797F7B4DA455BE09C8C6EB49']);

/** Google'ın belgesi bu süreden eskiyse sayılmaz. */
const MAX_AGE_MS = 15 * 60e3;

/** İmza özeti: iki noktalı ya da düz onaltılık (telefon, Play Console) veya base64 (Google) → 64 haneli büyük harf; değilse null. */
export function signer(v) {
  const s = typeof v === 'string' ? v.trim() : '';
  const hex = s.replaceAll(':', '').toUpperCase();
  if (/^[0-9A-F]{64}$/.test(hex)) return hex;
  const raw = /^[\w+/-]{43}=?$/.test(s) ? Buffer.from(s, 'base64') : null;
  return raw?.length === 32 ? raw.toString('hex').toUpperCase() : null;
}
export const signerList = (v) => [...new Set((Array.isArray(v) ? v.slice(0, 10) : []).map(signer).filter(Boolean))];

/** Belgeyi kişiye bağlar: başkasının telefonundan alınmış belge bu hesapta geçmez. Uygulama aynı özeti üretir (app_integrity.dart). */
export const requestHash = (userId) => crypto.createHash('sha256').update(`trlive-app-check:${userId}`).digest('hex');

/** İmzalardan hiçbiri bize ait değil mi? [play] (gerçek Play imzası) henüz bilinmiyorsa karar verilmez. */
export const isForeign = (signers, play) => play.length > 0 && signers.length > 0
  && !signers.some((s) => DIRECT_SIGNERS.includes(s) || play.includes(s));

/** Google'ın çözülmüş belgesinden karar: { state, note, signers }. hash: belgenin bağlı olması gereken istek özeti. learned: belgedeki imza gerçek Play imzası olarak saklanır. */
export function judgeGoogle(payload, { userId, play, now = Date.now(), hash = requestHash(userId) }) {
  const req = payload?.requestDetails ?? {};
  const app = payload?.appIntegrity ?? {};
  const signers = signerList(app.certificateSha256Digest);
  const verdict = String(app.appRecognitionVerdict ?? 'boş').slice(0, 40);
  const out = (state, note, learned = false) => ({ state, note, signers, learned });
  if (req.requestHash !== hash) return out('unknown', 'belge başka istek için');
  if (!(Math.abs(now - Number(req.timestampMillis)) < MAX_AGE_MS)) return out('unknown', 'belge eski');
  // Play Console'da tanımlanan deneme cevabı gerçek imzayı öğretmez.
  if (verdict === 'PLAY_RECOGNIZED' && app.packageName === PACKAGE) return out('ok', 'google', payload.testingDetails?.isTestingResponse !== true);
  if (verdict !== 'UNRECOGNIZED_VERSION' || !signers.length) return out('unknown', verdict);
  if (isForeign(signers, play)) return out('modified', 'google');
  return play.length || signers.some((s) => DIRECT_SIGNERS.includes(s)) ? out('ok', 'google') : out('unknown', 'Play imzası henüz bilinmiyor');
}

/** Uygulamayı Google Play mi kurdu? Play bu adla başka imzalı bir uygulama kurmaz; adı değiştirilmiş kopya sayılmaz. */
export const fromPlay = ({ pkg, installer }) => installer === PLAY_STORE && pkg === PACKAGE;

/** Telefonun kendi bildirdiği imzadan karar (Google belgesi yokken). Aynı kural uygulamada da var: app_integrity.dart. */
export const isResigned = ({ signers, pkg, installer, play }) => !fromPlay({ pkg, installer }) && isForeign(signers, play);
