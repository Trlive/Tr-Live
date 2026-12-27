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
];

export const ITEM_TYPE_TEXT: Record<string, string> = { ...Object.fromEntries(ITEM_TYPES), profile_effect: "Profil efekti", colored_id: "Renkli ID" };

/** Uygulamada nerede göründüğü (yükleme formunda yazar). */
export const ITEM_WHERE: Record<string, string> = {
  frame: "Yuvarlak profil fotoğrafının çevresinde görünür.",
  live_frame: "Görüntülü odadaki ve konuk penceresindeki karenin çevresinde görünür. Görsel kare olmalı, ortası saydam olmalı (PNG / WebP).",
  room_card: "Ana sayfadaki oda kartının çevresinde görünür. Görsel kare olmalı, ortası saydam olmalı (PNG / WebP).",
};
