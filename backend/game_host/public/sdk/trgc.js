// TR-Live Game Center oyun SDK'sı (HTML5 oyunlarının ortak istemcisi). Oyun başına uygulama kodu gerekmez.
//
// Akış:
//  1) Uygulama oyunu   <oyun adresi>#c=<60 sn'lik tek kullanımlık kod>&n=<köprü nonce'u>   ile açar.
//  2) SDK parçayı okur ve HEMEN adresten siler (geçmişte / ekran görüntüsünde kod kalmaz).
//  3) Kodu API'nin /play/exchange ucuna verir; karşılığında YALNIZ bu oyun ve bu oturum için geçerli, kişisel bilgi
//     içermeyen (takma kimlikli) 15 dakikalık bileti alır. Bilet yalnız bellekte tutulur (depolamaya yazılmaz).
//  4) Uygulamaya köprü üzerinden yalnız şunları bildirir: ready, progress, haptic, close, error (nonce ile).
//  5) Puan/ilerleme olayları bilgi amaçlıdır; Coin ve sıralamayı sunucu belirler. İstemci beyanı havuzlu oyunu
//     kesinleştiremez.
(function () {
  'use strict';
  var cfg = window.TRGC_CONFIG || {};
  var API = String(cfg.api || '').replace(/\/+$/, '');
  var token = null;
  var nonce = null;
  var view = null;
  var t0 = (window.performance && performance.now()) || 0;

  function parseHash() {
    var h = (location.hash || '').replace(/^#/, '');
    var out = {};
    h.split('&').forEach(function (kv) {
      var i = kv.indexOf('=');
      if (i > 0) out[decodeURIComponent(kv.slice(0, i))] = decodeURIComponent(kv.slice(i + 1));
    });
    return out;
  }

  function bridge(type, extra) {
    var ch = window.TRGameCenter;
    if (!ch || typeof ch.postMessage !== 'function' || !nonce) return;
    var msg = { type: type, nonce: nonce };
    if (extra) for (var k in extra) if (Object.prototype.hasOwnProperty.call(extra, k)) msg[k] = extra[k];
    try { ch.postMessage(JSON.stringify(msg)); } catch (e) { /* uygulama dışında açıldı */ }
  }

  function call(method, path, body) {
    var headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = 'Bearer ' + token;
    return fetch(API + '/api/game-center/play' + path, {
      method: method,
      headers: headers,
      body: body ? JSON.stringify(body) : undefined,
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) { var e = new Error(j.error || j.message || ('HTTP ' + r.status)); e.status = r.status; throw e; }
        return j;
      });
    });
  }

  function retry(fn, tries) {
    return fn().catch(function (e) {
      // Zayıf ağ: yalnız ağ hatası ve 5xx yeniden denenir; 4xx (geçersiz kod, yetki) denenmez.
      if (tries <= 1 || (e.status && e.status < 500)) throw e;
      return new Promise(function (res) { setTimeout(res, 800); }).then(function () { return retry(fn, tries - 1); });
    });
  }

  var TRGC = {
    /** Oturumu başlatır: { session, me:{pid,name,avatar,seat}, players:[...] } döner. */
    init: function () {
      var h = parseHash();
      nonce = h.n || null;
      try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* yok say */ }
      if (!API) return Promise.reject(new Error('API yapılandırılmamış'));
      if (!h.c) return Promise.reject(new Error('Açılış kodu yok'));
      bridge('progress', { value: 40 });
      // Kod tek kullanımlıktır: exchange yalnız ağ hatasında yeniden denenir (sunucu ikinci kullanımı reddeder).
      return retry(function () { return call('POST', '/exchange', { code: h.c }); }, 2).then(function (out) {
        token = out.token;
        view = { session: out.session, me: out.me, players: out.players || [] };
        bridge('progress', { value: 100 });
        return view;
      }).catch(function (e) {
        bridge('error', { code: String(e.status || 'net') });
        throw e;
      });
    },
    /** Oyun çizildi ve oynanabilir: uygulama yükleme göstergesini kapatır; açılış süresi ölçülür. */
    ready: function () {
      bridge('ready');
      var ms = Math.round(((window.performance && performance.now()) || 0) - t0);
      TRGC.event('ready', { loadMs: ms });
    },
    /** Bilgi amaçlı olay: ready, perf, error, score, progress, pause, resume. Hata yutulur. */
    event: function (type, data) {
      if (!token) return Promise.resolve();
      return call('POST', '/event', { type: type, data: data || {} }).catch(function () {});
    },
    /** Oyuncu görünümünü yeniler (oyuncu çıktı mı, oturum bitti mi). */
    refresh: function () {
      return call('GET', '/me').then(function (v) { view = v; return v; });
    },
    /** Sonuç kaynağı olmayan (ücretsiz/ücretli, havuzsuz) oyunda oturumu bitirir. Havuzlu oyunda sunucu reddeder. */
    end: function () {
      if (!token) return Promise.resolve();
      return retry(function () { return call('POST', '/end'); }, 3);
    },
    haptic: function () { bridge('haptic'); },
    close: function () { bridge('close'); },
    get view() { return view; },
    // Uygulama arka plana geçince / öne gelince çağırır; oyun bunları ezebilir.
    onPause: function () { TRGC.event('pause'); },
    onResume: function () { TRGC.event('resume'); },
  };

  // Basit kare hızı örneklemesi: 10 sn'de bir ortalama FPS (performans izleme).
  (function fps() {
    if (!window.requestAnimationFrame) return;
    var frames = 0;
    var start = performance.now();
    function tick(now) {
      frames++;
      if (now - start >= 10000) {
        TRGC.event('perf', { fps: Math.round((frames * 1000) / (now - start)) });
        frames = 0;
        start = now;
      }
      requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  })();

  window.addEventListener('error', function (e) {
    TRGC.event('error', { message: String((e && e.message) || 'error').slice(0, 200) });
  });

  window.TRGC = TRGC;
})();
