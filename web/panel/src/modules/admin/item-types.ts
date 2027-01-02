/** Eşya türleri: panelin her yerinde aynı ad ve sıra. Üç çerçeve türü birbirinden bağımsızdır, kullanıcı her birini ayrı takar. */
export const ITEM_TYPES: [string, string][] = [
  ["frame", "Profil çerçevesi"],
  ["live_frame", "Yayın çerçevesi"],
  ["room_card", "Oda kartı"],
  ["entrance_effect", "Giriş efekti"],
  ["vehicle", "Araç"],
  ["chat_bubble", "Sohbet balonu"],
  ["badge", "Rozet"],
  ["mini_card", "Profil kartı"],
  ["mic_wave", "Mikrofon dalgası"],
  ["room_cover", "Hareketli oda profili"],
];

/** Mağazada satılmaz, yalnız yönetim verir. */
export const GRANT_ONLY = ["badge", "room_cover"];

export const ITEM_TYPE_TEXT: Record<string, string> = { ...Object.fromEntries(ITEM_TYPES), profile_effect: "Profil efekti", colored_id: "Renkli ID" };

/** Uygulamada nerede göründüğü (yükleme formunda yazar). */
export const ITEM_WHERE: Record<string, string> = {
  frame: "Yuvarlak profil fotoğrafının çevresinde görünür.",
  live_frame: "Görüntülü odadaki ve konuk penceresindeki karenin çevresinde görünür. Görsel kare olmalı, ortası saydam olmalı (PNG / WebP).",
  room_card: "Ana sayfadaki oda kartının çevresinde görünür. Görsel kare olmalı, ortası saydam olmalı (PNG / WebP).",
  room_cover: "Odanın kapak fotoğrafı olarak görünür (ana sayfa kartı ve oda başlığı). Kare, hareketli GIF ya da WebP yükleyin. Satılmaz; kullanıcı sayfasından ya da etkinlik ödülü olarak süreli verilir. Süre bitince odanın kendi fotoğrafı geri gelir.",
};
