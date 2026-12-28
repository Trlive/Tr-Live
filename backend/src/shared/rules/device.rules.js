// İstemci cihaz bilgisi doğrulayıcısı (saf, veritabanına ve oturuma dokunmaz).
// Önceden users/sessions.service.js içindeydi; davranış aynı, yalnız yeri değişti.
/** İstemcinin gönderdiği cihaz bilgisini temizler. Hiçbir alan zorunlu değildir. */
export function cleanDevice(raw) {
  const d = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const str = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f​-‏‪-‮]/g, '').trim().slice(0, max) || null : null);
  const id = str(d.id, 64);
  const version = str(d.appVersion, 20);
  return {
    id: id && /^[A-Za-z0-9_-]{8,64}$/.test(id) ? id : null,
    name: str(d.name, 80),
    platform: ['android', 'ios'].includes(d.platform) ? d.platform : null,
    appVersion: version && /^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(version) ? version : null,
    emulator: d.emulator === true,
    // Android'in bu uygulamaya özel kimliğinin (ANDROID_ID) özeti: uygulama silinip kurulunca değişmez, donanım kimliği değildir.
    ...(typeof d.key === 'string' && /^[0-9a-f]{64}$/.test(d.key) ? { key: d.key } : {}),
  };
}
