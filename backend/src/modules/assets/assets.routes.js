import { Router } from 'express';
import { requireAuth } from '../../middleware/authentication/auth.js';
import { userLimit } from '../../middleware/security/firewall.js';
import { COOKIE, COOKIE_TTL_S, issueCookieToken } from '../media/media_access.service.js';
import { appSealKey } from '../media/media_seal.service.js';
import { buildManifest } from './manifest.service.js';

export const router = Router();

/// Varlık listesi. Uygulama açılışta ve Wi-Fi'ye geçince okur.
///
/// Yalnız oturumu olan istemciye (2026-12-19, AV-01): liste bütün hediye/efekt adreslerini içerir; girişsiz verilirse
/// kataloğun tamamı tek istekle toplanabiliyordu. Uygulama girişten önce okumaz (okursa hatayı yutar, eldeki liste kalır).
///
/// Liste sürümü ETag olarak gönderilir: içerik değişmediyse uygulama 304 alır ve gövde hiç inmez.
/// Yani her açılışta sorulması bedava.
router.get('/assets/manifest', requireAuth, async (_req, res, next) => {
  try {
    const m = await buildManifest();
    const etag = `"${m.version}"`;
    // Liste bir dakika taze sayılır: hediye eklendiğinde telefonlara en geç bir dakikada ulaşır,
    // bu arada her açılış sunucuya yük bindirmez.
    res.set({ ETag: etag, 'Cache-Control': 'private, max-age=60' });
    if (_req.headers['if-none-match'] === etag) return res.status(304).end();
    res.json(m);
  } catch (e) { next(e); }
});

/// Şifreli gelen hediye/çerçeve dosyalarını açan anahtar (media_seal.service.js). Uygulama bir kez alır, telefonun güvenli
/// deposunda saklar. Açık oturum ister; değiştirilmiş kopya olduğu anlaşılan uygulamanın oturumu kapanır (app_check.service.js).
router.get('/media/key', requireAuth, userLimit('media_key', 30, 3600e3), (_req, res) => res.json(appSealKey()));

/// Yönetim paneli (aynı alan adı, /yonetim) korumalı görselleri <img> ile gösterir; tarayıcı <img> isteğine başlık
/// ekleyemez. Panel girişten sonra bunu çağırır: 12 saatlik, yalnız /media yolunda gönderilen, JavaScript'in okuyamadığı
/// (HttpOnly) çerez. Başka siteden gelen istekte gönderilmez (SameSite=Strict).
router.post('/media/session', requireAuth, (req, res) => {
  res.cookie(COOKIE, issueCookieToken(req.user.id), {
    httpOnly: true, secure: req.secure || req.get('x-forwarded-proto') === 'https', sameSite: 'strict', path: '/media', maxAge: COOKIE_TTL_S * 1000,
  });
  res.json({ ok: true, expiresIn: COOKIE_TTL_S });
});

// Çıkışta çerez silinir. Token ister: sonraki yönlendiricilerin ortak oturum duvarı zaten bunu istiyor; açıkça yazıldı.
router.delete('/media/session', requireAuth, (_req, res) => {
  res.clearCookie(COOKIE, { path: '/media' });
  res.json({ ok: true });
});
