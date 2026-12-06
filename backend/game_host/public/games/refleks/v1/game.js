// Refleks: örnek beceri oyunu (ücretsiz / katılım ücretli; havuz YOK, sonuç kaynağı YOK).
// Ekran yeşile dönünce dokun; 5 turun ortalama tepki süresi puandır. Puan bilgi amaçlıdır: Coin ve sıralamayı
// sunucu belirler, bu sayfa Coin'e dokunamaz. Kişisel bilgi olarak yalnız takma kimlik ve görünen ad görür.
(function () {
  'use strict';
  var ROUNDS = 5;
  var pad = document.getElementById('pad');
  var msg = document.getElementById('msg');
  var sub = document.getElementById('sub');
  var who = document.getElementById('who');
  var roundEl = document.getElementById('round');
  var result = document.getElementById('result');
  var times = [];
  var state = 'idle';
  var goAt = 0;
  var timer = null;
  var paused = false;

  function set(s, m, small) {
    state = s;
    pad.dataset.state = s;
    msg.textContent = m;
    sub.textContent = small || '';
  }

  function nextRound() {
    roundEl.textContent = 'Tur ' + (times.length + 1) + '/' + ROUNDS;
    set('wait', 'Bekle…', 'Yeşil olunca dokun');
    clearTimeout(timer);
    timer = setTimeout(function () {
      if (paused) return nextRound();
      goAt = performance.now();
      set('go', 'DOKUN!');
    }, 1200 + Math.random() * 2300);
  }

  function finish() {
    var avg = Math.round(times.reduce(function (a, b) { return a + b; }, 0) / times.length);
    var best = Math.min.apply(null, times);
    pad.hidden = true;
    result.hidden = false;
    document.getElementById('score').textContent = avg + ' ms';
    document.getElementById('detail').textContent = 'En iyi: ' + Math.round(best) + ' ms · ' + ROUNDS + ' tur';
    roundEl.textContent = '';
    TRGC.event('score', { avgMs: avg, bestMs: Math.round(best), rounds: ROUNDS });
    TRGC.end().catch(function () { /* sunucu süre sonunda kurala göre kapatır */ });
  }

  pad.addEventListener('pointerdown', function () {
    if (state === 'go') {
      times.push(performance.now() - goAt);
      TRGC.haptic();
      if (times.length >= ROUNDS) return finish();
      set('idle', Math.round(times[times.length - 1]) + ' ms', 'Sonraki tur…');
      setTimeout(nextRound, 900);
    } else if (state === 'wait') {
      clearTimeout(timer);
      set('early', 'Erken!', 'Bu tur yeniden');
      setTimeout(nextRound, 900);
    } else if (state === 'ready') {
      nextRound();
    }
  });

  document.getElementById('close').addEventListener('click', function () { TRGC.close(); });

  // Uygulama arka plana geçince tur dondurulur (haksız tepki süresi olmasın).
  TRGC.onPause = function () { paused = true; TRGC.event('pause'); if (state === 'go' || state === 'wait') { clearTimeout(timer); set('ready', 'Duraklatıldı', 'Devam etmek için dokun'); } };
  TRGC.onResume = function () { paused = false; TRGC.event('resume'); };

  TRGC.init().then(function (v) {
    who.textContent = (v.me && v.me.name) || 'Oyuncu';
    pad.disabled = false;
    set('ready', 'Başla', 'Dokunarak başla');
    TRGC.ready();
  }).catch(function (e) {
    set('early', 'Oyun açılamadı', e.status === 401 ? 'Açılış kodunun süresi dolmuş. Uygulamadan yeniden dene.' : 'Bağlantını kontrol et.');
  });
})();
