// Hibrit modül kapısı: isteğe bağlı bir modül panelden (Özellik bayrakları) kapatılabilir, ayrı APK ya da sunucu
// dağıtımı gerekmez. Anahtar: `module_<ad>` (ör. module_families).
//
// GERİYE UYUM: bayrak satırı YOKSA modül AÇIKTIR (bugünkü davranış). Kapatmak için panelde bayrağı oluşturup kapalı
// bırakmak yeter; geri açmak için enabled=true + oran 100 ya da satırı silmek. Kademeli açma / izinli kullanıcı listesi
// diğer bayraklarla aynı kurallarla değerlendirilir (feature_flags.service.evaluate).
//
// Kapsam: yalnız İSTEĞE BAĞLI kullanıcı modülleri (bkz. GATED_MODULES). Çekirdek ve mali akışlar (giriş, oda, hediye,
// cüzdan, ödeme, bayi, yönetim paneli) kapıdan GEÇİRİLMEZ: onları kapatmak para/oturum tutarlılığını bozabilir.
// Bayraklar okunamazsa (veritabanı hatası) modül AÇIK kalır: kapı bir arıza noktası olmamalı.
import { allFlags, evaluate } from '../../modules/system/feature_flags.service.js';
import { authenticateToken } from '../authentication/auth.js';

export const GATED_MODULES = Object.freeze({
  families: '/api/families',
  cp: '/api/cp',
  guardians: '/api/guardians',
  checkin: '/api/checkin',
  leaderboards: '/api/leaderboards',
  mic_skins: '/api/mic-skins',
  room_themes: '/api/room-themes',
  events: '/api/events',
  activities: '/api/activities',
});

export const flagKey = (name) => `module_${name}`;

const bearer = (req) => {
  const h = req.get?.('authorization') || '';
  return h.startsWith('Bearer ') ? h.slice(7) : null;
};

/** Kapı middleware'i. deps testte değiştirilebilir. */
export function moduleGate(name, deps = {}) {
  if (!Object.hasOwn(GATED_MODULES, name)) throw new Error(`module_gate: bilinmeyen modül ${name}`);
  const flags = deps.flags ?? allFlags;
  const auth = deps.auth ?? authenticateToken;
  const log = deps.log ?? console;
  const key = flagKey(name);
  return async (req, res, next) => {
    let flag;
    try {
      flag = (await flags()).find((f) => f.key === key);
    } catch (e) {
      log.warn?.(`[modül kapısı] bayraklar okunamadı, ${name} açık bırakıldı: ${e.message}`);
      return next();
    }
    if (!flag) return next(); // bayrak yok → açık (geriye uyum)
    let userId = null;
    const t = bearer(req);
    if (t) { try { userId = (await auth(t))?.id ?? null; } catch { /* misafir */ } }
    const on = evaluate(flag, {
      userId,
      appVersion: String(req.get?.('x-app-version') || ''),
      platform: /ios/i.test(String(req.get?.('user-agent') || '')) ? 'ios' : 'android',
    });
    if (on) return next();
    return res.status(503).json({ code: 'module_disabled', module: name, message: 'Bu özellik şu an kullanılamıyor.' });
  };
}
