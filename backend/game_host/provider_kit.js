// Game Center sağlayıcı kiti: King, Kedi gibi oyunları çalıştıran OYUN SUNUCUSUNUN, TR Live API'sine bağlanmak için
// kullandığı küçük istemci. Ana API sürecine yüklenmez; oyun sunucusunun kendi sürecinde çalışır.
//
// Sorumluluk dağılımı (değişmez):
//   * Oyun motoru, kurallar ve HTML5 arayüz → oyun sunucusu (ayrı süreç, ayrı köken).
//   * Uygulama (Flutter) → yalnız Game Center listesi + güvenli WebView başlatıcısı (GcLauncherScreen).
//   * Coin (giriş ücreti, iade, havuz dağıtımı), oyuncu doğrulaması, sonucun kesinleşmesi → TR Live API.
//     Coin yalnız mevcut finans yolundan (`activity_coins.applyOn`) geçer; bu kitte Coin çağrısı YOKTUR.
//
// Akış:
//   1) Uygulama oturumu açar (giriş ücreti burada, sunucuda düşer) ve başlatıcı oyun sayfasını
//      `https://oyun-sunucusu/…#c=<tek kullanımlık kod>` ile açar. Kod parçadadır, adres satırında kişisel bilgi yoktur.
//   2) Oyun sayfası kodu KENDİ sunucusuna iletir; sunucu `exchange(code)` ile kodu bir kez kullanır ve oyun bileti +
//      oturum görünümünü alır. Oyuncu kimliği yalnız oturuma özel takma kimliktir (pid).
//   3) Oyun sunucusu her istekte `player(token)` ile bileti TR Live'a doğrulatır (istemci beyanına güvenilmez).
//   4) Oyun bitince oyun sunucusu, motorun sıralamasını `reportResult` ile HMAC imzalı bildirir. Coin dağıtımını
//      (havuz) API yapar; aynı olay kimliği ikinci kez işlenmez.
//
// Masasız oyun (play_modes ['direct']; King, Kedi): masa ve oturumda giriş ücreti yoktur. Oyun dokununca açılır; turu oyun
// sunucusu kurar. Coin hareketinin TAMAMINI TR Live yapar; oyun sunucusu yalnız doğrulanmış tur işlemi TALEBİNİ imzalı iletir:
//   roundEntry  (oyuncu tura katıldı → TR Live girişi düşer; bakiye yetmezse 402)
//   roundRefund (tek oyuncunun girişi iade; pid verilmezse tur iptal → herkese iade)
//   roundSettle (tur bitti → yalnız sıralama gönderilir; havuzu ve payları TR Live hesaplar ve dağıtır)
// Ödül tutarı gönderilmez; dağıtılan toplam, turda toplanan girişi aşamaz. Sonuçlanmayan tur süre aşımında iade edilir.
import crypto from 'node:crypto';

const PID_RE = /^[A-Za-z0-9_-]{1,40}$/;

/** API kökeni: yalnız https (yerel geliştirmede http://localhost / 127.0.0.1). */
export function apiBase(raw) {
  try {
    const u = new URL(String(raw ?? ''));
    const local = u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1');
    if (u.protocol !== 'https:' && !local) return null;
    if ((u.pathname !== '/' && u.pathname !== '') || u.search || u.hash || u.username || u.password) return null;
    return u.origin;
  } catch {
    return null;
  }
}

/** TR Live'ın beklediği imza: HMAC-SHA256(anahtar, sessionId|eventId|ts|pid1,pid2,…), onaltılık. */
export function resultSignature(secret, { sessionId, eventId, ts, ranking }) {
  return crypto.createHmac('sha256', String(secret)).update(`${sessionId}|${eventId}|${ts}|${(ranking ?? []).join(',')}`).digest('hex');
}

/** Masasız oyun tur işlemi imzası: HMAC-SHA256(anahtar, op|işlem|eventId|ts|tur|oturum|pid|tutar|pid1,pid2,…). */
export function opSignature(secret, { op, eventId, ts, round, sessionId, pid, amount, ranking }) {
  const msg = ['op', op, eventId, ts, round, sessionId ?? '', pid ?? '', amount ?? '', (ranking ?? []).join(',')].join('|');
  return crypto.createHmac('sha256', String(secret)).update(msg).digest('hex');
}

/** TR Live sağlık yoklaması imzası: HMAC-SHA256(anahtar, "health|<ts>"), onaltılık (sözleşme sürüm 1). */
export function healthSignature(secret, ts) {
  return crypto.createHmac('sha256', String(secret)).update(`health|${ts}`).digest('hex');
}

/**
 * Oyun sunucusunun sağlık ucunda (GET) TR Live yoklamasını doğrular: x-trlive-ts ±300 sn ve x-trlive-sign imzası.
 * Doğruysa sunucu { ok: true, apiVersion: '1' } dönmelidir. headers: küçük harfli başlık nesnesi.
 */
export function verifyHealthRequest(secret, headers, nowMs = Date.now()) {
  const ts = Number(headers?.['x-trlive-ts']);
  const sign = String(headers?.['x-trlive-sign'] ?? '');
  if (!Number.isFinite(ts) || Math.abs(nowMs / 1000 - ts) > 300) return false;
  const want = Buffer.from(healthSignature(secret, ts));
  const got = Buffer.from(sign);
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}

const ROUND_RE = /^[A-Za-z0-9_-]{1,64}$/;
const SID_RE = /^[0-9a-f-]{36}$/i;

export function createProviderClient({ api, providerId, secret, fetchImpl = globalThis.fetch, now = () => Date.now() } = {}) {
  const base = apiBase(api);
  if (!base) throw new Error('api geçerli bir https kökeni olmalı (ör. https://api.ornek.com).');
  if (!/^[a-z0-9_-]{2,40}$/.test(String(providerId ?? ''))) throw new Error('providerId geçersiz.');
  if (typeof secret !== 'string' || secret.length < 32) throw new Error('İmza anahtarı en az 32 karakter olmalı.');

  async function call(method, path, { token, body } = {}) {
    const headers = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = `Bearer ${token}`;
    const r = await fetchImpl(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'error' });
    let data = null;
    try { data = await r.json(); } catch { /* gövde JSON değil */ }
    if (!r.ok) {
      const e = new Error(data?.error || `TR Live ${r.status}`);
      e.status = r.status;
      throw e;
    }
    return data;
  }

  function op(kind, { sessionId, pid = null, round, amount = null, ranking = null, eventId }) {
    if (typeof sessionId !== 'string' || !SID_RE.test(sessionId)) throw new Error('sessionId geçersiz.');
    if (!ROUND_RE.test(String(round ?? ''))) throw new Error('round geçersiz.');
    if (typeof eventId !== 'string' || !eventId || eventId.length > 80) throw new Error('eventId geçersiz.');
    if (pid !== null && !PID_RE.test(String(pid))) throw new Error('pid geçersiz.');
    const ts = Math.floor(now() / 1000);
    const sign = opSignature(secret, { op: kind, eventId, ts, round, sessionId, pid, amount, ranking });
    const body = { op: kind, sessionId, eventId, round, ts, sign };
    if (pid !== null) body.pid = pid;
    if (amount !== null) body.amount = amount;
    if (ranking !== null) body.ranking = ranking;
    return call('POST', `/api/game-center/providers/${providerId}/ops`, { body });
  }

  return {
    /** Tek kullanımlık açılış kodunu oyun biletine çevirir. Kod ikinci kez kullanılamaz (401). */
    async exchange(code) {
      if (typeof code !== 'string' || code.length < 20 || code.length > 100) throw Object.assign(new Error('Açılış kodu geçersiz.'), { status: 400 });
      return call('POST', '/api/game-center/play/exchange', { body: { code } });
    },
    /** Oyun biletini TR Live'a doğrulatır; oturum, oyuncular (pid, koltuk, görünen ad) ve "me" döner. */
    async player(token) {
      if (typeof token !== 'string' || !token || token.length > 1000) throw Object.assign(new Error('Oyun bileti geçersiz.'), { status: 401 });
      return call('GET', '/api/game-center/play/me', { token });
    },
    /**
     * Motorun kesin sıralamasını imzalı bildirir. ranking: pid dizisi (1. önce). eventId: oyun sunucusunun bu sonuç
     * için ürettiği kalıcı kimlik; yeniden denemede AYNI eventId gönderilir (API ikinci kez işlemez).
     */
    async reportResult({ sessionId, eventId, ranking }) {
      if (typeof sessionId !== 'string' || !/^[0-9a-f-]{36}$/i.test(sessionId)) throw new Error('sessionId geçersiz.');
      if (typeof eventId !== 'string' || !eventId || eventId.length > 80) throw new Error('eventId geçersiz.');
      if (!Array.isArray(ranking) || ranking.length > 20 || ranking.some((p) => !PID_RE.test(String(p)))) throw new Error('Sıralama geçersiz.');
      const ts = Math.floor(now() / 1000);
      const sign = resultSignature(secret, { sessionId, eventId, ts, ranking });
      return call('POST', `/api/game-center/providers/${providerId}/result`, { body: { sessionId, eventId, ts, ranking, sign } });
    },
    /** Masasız oyun: oyuncu tura katıldı. amount: oyunun giriş seçeneklerinden biri. Coin'i TR Live düşer. */
    roundEntry({ sessionId, pid, round, amount, eventId }) {
      if (!/^\d{1,12}$/.test(String(amount ?? ''))) throw new Error('amount geçersiz.');
      return op('entry', { sessionId, pid, round, amount: String(amount), eventId });
    },
    /** Masasız oyun: pid verilirse o oyuncunun girişi iade; verilmezse tur iptal edilir (herkese iade). */
    roundRefund({ sessionId, pid = null, round, eventId }) {
      return op('refund', { sessionId, pid, round, eventId });
    },
    /** Masasız oyun: tur bitti. ranking: katılımcı pid'leri (1. önce). Havuzu ve payları TR Live hesaplar. */
    roundSettle({ sessionId, round, ranking, eventId }) {
      if (!Array.isArray(ranking) || ranking.length > 50 || ranking.some((p) => !PID_RE.test(String(p)))) throw new Error('Sıralama geçersiz.');
      return op('settle', { sessionId, round, ranking: ranking.map(String), eventId });
    },
  };
}
