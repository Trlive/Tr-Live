// Canlı yayın ihlal kuralları — tek kaynak, bağımlılık yok, test edilebilir.
//
// Model (Bigo/TikTok tarzı puanlı ihlal sistemi): her ihlal kategorisinin bir puanı var; son 30 günde iptal edilmemiş
// ihlallerin toplamı cezayı belirler. Puanlar 30 gün sonra kendiliğinden düşer. Ağır ihlal (çıplaklık, cinsellik,
// reşit olmayan) ilk seferde doğrudan 24 saat; hafif ihlal (sigara, alkol, açık giyim) ilk seferde yalnız uyarı.

export const WINDOW_DAYS = 30;

export const CATEGORIES = {
  nudity: { points: 3, label: 'Çıplaklık' },
  sexual: { points: 3, label: 'Cinsel içerik' },
  underage: { points: 3, label: 'Reşit olmayan kişi' },
  drugs: { points: 2, label: 'Uyuşturucu' },
  weapon: { points: 2, label: 'Silah' },
  violence: { points: 2, label: 'Şiddet' },
  smoking: { points: 1, label: 'Sigara / tütün' },
  alcohol: { points: 1, label: 'Alkol' },
  suggestive: { points: 1, label: 'Müstehcen giyim / hareket' },
  other: { points: 1, label: 'Diğer kural ihlali' },
};

/** Toplam puana göre ceza. minutes = 0 ise yalnız uyarı (yayın sürer). */
export function penaltyFor(total) {
  if (total <= 1) return { action: 'warning', minutes: 0 };
  if (total === 2) return { action: 'ban', minutes: 60 }; // 1 saat
  if (total <= 4) return { action: 'ban', minutes: 24 * 60 }; // 1 gün
  if (total <= 6) return { action: 'ban', minutes: 7 * 24 * 60 }; // 1 hafta
  return { action: 'ban', minutes: 30 * 24 * 60 }; // 30 gün (+ yönetici kalıcı kapatmayı değerlendirir)
}

/** Panelde ve uygulamada gösterilen merdiven. */
export const LADDER = [
  { points: '1', penalty: 'Uyarı (yayın sürer)' },
  { points: '2', penalty: '1 saat yayın yasağı' },
  { points: '3–4', penalty: '24 saat yayın yasağı' },
  { points: '5–6', penalty: '7 gün yayın yasağı' },
  { points: '7+', penalty: '30 gün yayın yasağı ve kalıcı kapatma incelemesi' },
];

// Yayından alınan karede yapay zekâ eşikleri. Canlıda yanlış alarm yayını keser; bu yüzden fotoğraftan daha yüksek
// eşik ve iki ayrı karede doğrulama istenir (bkz. live_moderation.service.js).
export function frameVerdict(s) {
  const porn = s?.porn ?? 0;
  const hentai = s?.hentai ?? 0;
  const sexy = s?.sexy ?? 0;
  if (porn >= 0.85 || hentai >= 0.9 || porn + hentai >= 0.9) return 'explicit';
  if (porn >= 0.5 || sexy >= 0.9) return 'suggestive';
  return 'ok';
}

const pad = (n) => String(n).padStart(2, '0');
/** TSİ (UTC+3) kısa tarih: "21.12 14:30". */
export function fmtTr(d) {
  const t = new Date(new Date(d).getTime() + 3 * 3600e3);
  return `${pad(t.getUTCDate())}.${pad(t.getUTCMonth() + 1)} ${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}`;
}

export function durationText(minutes) {
  if (minutes < 60) return `${minutes} dakika`;
  if (minutes < 24 * 60) return `${Math.round(minutes / 60)} saat`;
  return `${Math.round(minutes / 1440)} gün`;
}

/** Kullanıcıya gösterilen ihlal mesajı. */
export function violationMessage({ category, action, minutes, until }) {
  const label = CATEGORIES[category]?.label ?? 'Kural ihlali';
  if (action === 'warning') return `Uyarı: ${label}. Topluluk kurallarına aykırı içerik yayınlamayın; tekrarında yayınınız kapatılır.`;
  return `${label} nedeniyle yayınınız kapatıldı. ${durationText(minutes)} boyunca (${fmtTr(until)} tarihine kadar) mikrofon ve kamera açamazsınız.`;
}
