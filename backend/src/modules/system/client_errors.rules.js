// Telefonlardan gelen hata kayıtlarının ayıklanması (saf kurallar; veritabanı yok).
//
// Yönetim panelindeki "çökme oranı" ve "en sık hatalar" gerçek sorunları göstersin: Android'in uygulamayı arka planda
// olağan biçimde kapatması ya da silinmiş bir fotoğraf hata değildir. Yeni uygulama sürümleri bunları zaten göndermez;
// telefonda kalan eski sürümlerin gönderdikleri burada elenir.

/** Uygulamanın bir önceki kapanışını bildiren kayıt (mobile: CrashReport). */
export const EXIT_SOURCE = 'Uygulama kapandı';

// Android'in kendi kararıyla kapattığı durumlar. Uygulama öndeyken olursa kullanıcı "kendi kendine kapandı" der: hatadır.
// Java / yerel çökme, donma (ANR), başlatma hatası ve aşırı kaynak kullanımı bu listede YOK: arka planda da hatadır.
const SYSTEM_EXITS = ['Diğer', 'Sistem sinyaliyle kapandı', 'Bellek yetersizliği (sistem kapattı)'];

/** Olağan olay mı (kaydedilmez, sayılmaz)? */
export function isRoutine(source, message) {
  if (source === EXIT_SOURCE) {
    const reason = message.split(/ · |\n/, 1)[0];
    if (!SYSTEM_EXITS.includes(reason)) return false;
    // Kullanıcı son uygulamalardan kaydırarak kapattı ya da uygulama arka plandayken sistem yer açtı.
    return /SwipeUpClean/i.test(message) || message.includes('ön planda=false');
  }
  // Odaya girişte beklenen yarış; uygulama hemen kendisi giderir (2.189.1'den beri gönderilmiyor).
  if (source === 'Bağlantı · olay boşluğu') return message.startsWith('abonelik öncesi');
  // Silinmiş / değiştirilmiş fotoğraf: ekranda varsayılan resim görünür.
  return /^HTTP request failed, statusCode: (404|410)\b/.test(message);
}

/** Bağlantı ölçümleri (ses kalitesi, kopma, kaçan olay): izlenir ama "uygulama hatası" sayısına katılmaz. */
export const LINK_SQL = `source LIKE 'Bağlantı ·%'`;
