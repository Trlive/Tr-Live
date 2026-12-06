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
  };
}
