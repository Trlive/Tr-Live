/**
 * Anahtar başına seyreltme (sondaki çağrı kaybolmaz): ilk çağrı hemen çalışır; [ms] içinde gelen sonraki çağrılar
 * tek çağrıya iner ve süre sonunda bir kez çalışır. Skor tablosu ve PK puanı gibi "son durum" yayınları için.
 */
export function createKeyedThrottle({ now = Date.now, setTimer = setTimeout } = {}) {
  const state = new Map(); // key → { lastAt, timer, run }
  return function throttle(key, ms, run) {
    const t = now();
    const s = state.get(key);
    const fire = (fn) => { try { const r = fn(); r?.catch?.(() => {}); } catch (_) { /* yayın hatası yoksayılır */ } };
    if (!s || (!s.timer && t - s.lastAt >= ms)) {
      state.set(key, { lastAt: t, timer: null, run: null });
      fire(run);
      if (state.size > 4000) for (const [k, v] of state) if (!v.timer && t - v.lastAt > 60000) state.delete(k);
      return true;
    }
    s.run = run; // en son istenen çalışır
    if (!s.timer) {
      const timer = setTimer(() => {
        const cur = state.get(key);
        if (!cur) return;
        const fn = cur.run;
        cur.timer = null;
        cur.run = null;
        cur.lastAt = now();
        if (fn) fire(fn);
      }, Math.max(0, s.lastAt + ms - t));
      timer?.unref?.();
      s.timer = timer;
    }
    return false;
  };
}
