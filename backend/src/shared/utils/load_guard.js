import { fail } from '../errors/http.js';

/**
 * Kısa ömürlü bellek önbelleği. Aynı anahtarı aynı anda isteyenler tek yüklemeyi paylaşır (yavaş sorgu yüzlerce kez
 * çalışmaz); hata saklanmaz; süresi dolanlar bir sonraki yüklemede silinir. Yalnız herkese aynı olan veriler için.
 */
export function shortCache(ttlMs, max = 200) {
  const items = new Map(); // anahtar -> { at, value: Promise }
  return {
    get: (key, load, now = Date.now()) => {
      const hit = items.get(key);
      if (hit && now - hit.at < ttlMs) return hit.value;
      for (const [k, v] of items) if (now - v.at >= ttlMs) items.delete(k);
      if (items.size >= max) items.clear();
      const entry = { at: now, value: load() };
      items.set(key, entry);
      entry.value.catch(() => { if (items.get(key) === entry) items.delete(key); });
      return entry.value;
    },
    clear: () => items.clear(),
  };
}

/**
 * Aynı anda çalışan iş sayısını sınırlar: toplamda en çok `total`, aynı anahtar için en çok `perKey`. Fazlası sırada bekler
 * ve sırada beklerken hiçbir kaynak (veritabanı bağlantısı, kilit) tutmaz. `maxWaitMs` içinde sıra gelmezse iş HİÇ
 * başlamadan 503 döner.
 */
export function workSlots({ total, perKey, maxWaitMs }) {
  const busy = new Map(); const queue = []; let running = 0;
  const free = (key) => running < total && (busy.get(key) ?? 0) < perKey;
  const take = (key) => { running += 1; busy.set(key, (busy.get(key) ?? 0) + 1); };
  const give = (key) => {
    running -= 1;
    const left = busy.get(key) - 1;
    if (left) busy.set(key, left); else busy.delete(key);
    for (let i = 0; i < queue.length && running < total;) { // sıradaki uygun ilk iş; dolu anahtar diğerlerini bekletmez
      if (free(queue[i].key)) { const [w] = queue.splice(i, 1); take(w.key); w.start(); } else i += 1;
    }
  };
  const run = async (key, work) => {
    if (free(key)) take(key);
    else {
      await new Promise((resolve, reject) => {
        const w = { key, start: () => { clearTimeout(timer); resolve(); } };
        const timer = setTimeout(() => {
          queue.splice(queue.indexOf(w), 1);
          reject(fail('Sunucu şu anda yoğun. Lütfen birazdan tekrar deneyin.', 503));
        }, maxWaitMs);
        queue.push(w);
      });
    }
    try { return await work(); } finally { give(key); }
  };
  run.stats = () => ({ running, waiting: queue.length });
  return run;
}
