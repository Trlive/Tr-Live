// Zorunlu güncelleme kapısının web paneli muafiyeti (bağımlılık yok, test edilebilir).
//
// Web yönetim/ajans paneli bir uygulama sürümü değildir; "en düşük sürüm"ün altında kalan uygulamalara uygulanan 426 ona uygulanmaz.
// Eskiden "X-Client: web-panel" başlığı HERHANGİ bir /api yolunda yeterliydi: eski bir uygulama bu başlığı ekleyerek zorunlu güncellemeyi
// atlayabiliyordu (rapor O-08). Artık muafiyet yalnızca panelin kendi API yollarında geçerlidir; oda, hediye, cüzdan gibi uygulama
// yollarında başlık işe yaramaz. Liste web/panel kaynağından çıkarıldı; update_gate.test.js panelin yeni bir yol parçası
// kullanmaya başlayıp bu listeyi güncellemeyi unutmasını CI'da yakalar.
//
// Kalan sınır: auth, me, users, dealer, broadcaster gibi uygulamayla ORTAK yollarda başlık hâlâ kapıyı atlatır; panelin giriş yapabilmesi için gerekli.
export const WEB_PANEL_PREFIXES = Object.freeze([
  'admin', 'agency-center', 'agencies', 'agency-disputes', 'agency-requests', 'agency-transfers', 'announcements',
  'auth', 'broadcaster', 'dealer', 'me', 'users', 'wip',
  // Panelin korumalı görsel çerezi (/api/media/session). Uygulama bu yolu kullanmaz; muafiyet yalnız oturum sahibine çerez verir.
  'media',
  // Merkez sayfalarındaki sözleşme ekranı (oku / onayla). Para hareketi yoktur.
  'contracts',
]);

/** path: /api altındaki yol (req.path), ör. '/admin/users'. */
export function isWebPanelRequest(xClientHeader, path) {
  if (xClientHeader !== 'web-panel') return false;
  const first = String(path ?? '').split('/')[1] ?? '';
  return WEB_PANEL_PREFIXES.includes(first);
}

// Uygulama OLMAYAN istemcilerin yolları: oyun sağlayıcısı sunucuları (sunucu → sunucu, imzalı) ve ayrı kökende açılan oyun
// sayfaları (kısa ömürlü oyun bileti). Bunlar uygulama sürüm başlığı göndermez; oyun sayfaları CORS kuralı gereği
// gönderemez de (izinli başlıklar yalnız Content-Type ve Authorization). Zorunlu güncelleme bunlara uygulanırsa panelde
// "en düşük sürüm" ayarlandığı anda bütün sağlayıcı bildirimleri ve oyun sayfaları 426 alır (Coin girişi, sonuç, iade dahil).
// Uygulamanın kendi oyun yolları (/game-center/catalog, /game-center/launch …) bu listede DEĞİL: onlar kapıdan geçmeye devam eder.
export const NON_APP_PREFIXES = Object.freeze([
  '/activity-provider/', '/activity-play/', '/game-center/play/', '/game-center/providers/', '/game-center/wallet/',
]);

/** path: /api altındaki yol (req.path). Önek tam parça olarak eşleşmelidir ('/game-center/players' eşleşmez). */
export function isNonAppPath(path) {
  const p = String(path ?? '');
  return NON_APP_PREFIXES.some((x) => p.startsWith(x));
}
