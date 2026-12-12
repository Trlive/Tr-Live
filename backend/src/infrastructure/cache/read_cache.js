// Kısa ömürlü okuma önbelleği (cache-aside), süreç içi. Yalnızca herkese açık, kalıcı olmayan görüntüleme verisi içindir.
//
// NE İÇİN DEĞİL (bilerek): bakiye, cüzdan, ödeme, hediye finansı, kazanç, maaş, yetki, oturum ve güvenlik kararları.
// Bu veriler her istekte PostgreSQL'den, mevcut işlem/kilit kurallarıyla okunur; önbellek onların yerine geçmez.
//
// Tasarım (docs/VERITABANI_PERFORMANS_2_173.md):
//  - Cache-aside: önce bellek; yoksa `load()` (veritabanı) çalışır, sonuç TTL kadar tutulur.
//  - Tek uçuş (single-flight): aynı anahtar için aynı anda gelen istekler TEK `load()` bekler; süre dolduğunda yüzlerce isteğin
//    birden veritabanına gitmesi (stampede) önlenir.
//  - TTL'e ±%sapma eklenir: aynı anda yazılan anahtarlar aynı anda düşmez.
//  - Sürüm (generation): `invalidate()` sürümü artırır. Eski sürümle başlamış bir `load()` bittiğinde sonucu ÖNBELLEĞE YAZMAZ
//    (yalnızca onu bekleyen isteklere döner). Böylece "eski veriyi okuyan istek, yeni kayıttan ve temizlikten sonra eski veriyi
//    geri yazar" yarışı oluşmaz. Temizlikten sonra gelen istek eski uçuşa katılmaz, yeni okuma başlatır.
//  - Hata: `load()` hata verirse önbelleğe hiçbir şey yazılmaz, hata çağırana döner (eski veri sunulmaz, sessiz yutma yok).
//  - Boyut tavanı: en çok `max` anahtar; dolunca en eski eklenen atılır (kullanıcı girdisinden türeyen anahtarlar belleği şişirmesin).
//
// Çok sunucu: bu önbellek süreç içidir. Uygulama sunucusu (A) bugün tek süreçtir (deploy/oracle/compose.yml). İkinci bir A süreci
// açılırsa her süreç kendi kopyasını tutar; tutarsızlık en çok TTL (+sapma) kadar sürer. Bu yüzden yalnızca birkaç saniyelik
// gecikmenin sorun olmadığı veriler için kullanılır. (Gerçek zamanlı yayın merkezi de bugün süreç içidir; ikinci süreçte ikisi
// birlikte ortak bir yayın katmanına taşınmalıdır — bkz. rapor §7.)

const registry = new Map(); // ad -> önbellek (yönetim paneli istatistiği için)

export function createReadCache({ name, ttlMs, jitter = 0.15, max = 64, now = Date.now, random = Math.random }) {
  if (!name || !(ttlMs > 0)) throw new Error('createReadCache: name ve ttlMs gerekli');
  const entries = new Map(); // anahtar -> { value, exp, gen }
  const flights = new Map(); // anahtar -> { promise, gen }
  let gen = 0;
  const stats = { hits: 0, misses: 0, coalesced: 0, staleDiscarded: 0, errors: 0, invalidations: 0, evictions: 0, loadMsTotal: 0 };

  const ttl = () => Math.max(1, Math.round(ttlMs * (1 + (random() * 2 - 1) * jitter)));

  function store(key, value, g) {
    if (g !== gen) { stats.staleDiscarded += 1; return; }
    entries.delete(key);
    while (entries.size >= max) {
      entries.delete(entries.keys().next().value);
      stats.evictions += 1;
    }
    entries.set(key, { value, exp: now() + ttl(), gen: g });
  }

  async function get(key, load) {
    const e = entries.get(key);
    if (e && e.gen === gen && e.exp > now()) { stats.hits += 1; return e.value; }
    if (e) entries.delete(key);
    const f = flights.get(key);
    if (f && f.gen === gen) { stats.coalesced += 1; return f.promise; }
    stats.misses += 1;
    const g = gen;
    const t0 = now();
    // load() bir sonraki mikro görevde çağrılır: eşzamanlı (senkron) hata da reddedilen söz olarak döner ve uçuş kaydı
    // her durumda önce yazılmış olur.
    const promise = Promise.resolve().then(load).then(
      (value) => { store(key, value, g); return value; },
      (err) => { stats.errors += 1; throw err; },
    ).finally(() => {
      stats.loadMsTotal += now() - t0;
      if (flights.get(key)?.promise === promise) flights.delete(key);
    });
    flights.set(key, { promise, gen: g });
    return promise;
  }

  /** Tümünü geçersiz kılar (sürüm artar). Uçuştaki eski okumalar sonuçlarını yazamaz. */
  function invalidate() {
    gen += 1;
    stats.invalidations += 1;
    entries.clear();
  }

  const cache = {
    name, get, invalidate,
    size: () => entries.size,
    stats: () => ({ name, ttlMs, size: entries.size, max, generation: gen, ...stats }),
  };
  registry.set(name, cache);
  return cache;
}

/** Yönetim paneli (performans): önbellek başına isabet/ıska, birleşen istek, atılan eski yazım, hata. */
export function readCacheStats() {
  return [...registry.values()].map((c) => {
    const s = c.stats();
    const lookups = s.hits + s.misses + s.coalesced;
    return { ...s, hitRate: lookups ? (s.hits + s.coalesced) / lookups : 0, avgLoadMs: s.misses ? Math.round(s.loadMsTotal / s.misses) : 0 };
  });
}
