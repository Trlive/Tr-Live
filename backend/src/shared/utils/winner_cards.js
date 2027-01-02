// Haftalık birincilere sistemin KENDİLİĞİNDEN verdiği oda kartları (sahibin kararı, 02.01.2027).
//  - Haftanın Kralı / Kraliçesi ve dört Haftalık Yıldız'ın 1.si: kendi oda kartı çerçevesi, 3 gün.
//  - Panelden girilen ödüllere EK verilir; panelde yazılı olması gerekmez. Diğer bütün ödüller elle girilir.
//  - Kral ve Kraliçe kartı yalnız o haftanın birincisindedir: satılmaz, elle verilmez, başka bir ödül listesine konmaz.
export const AUTO_CARD_DAYS = 3;
const CARD = { king: 'style:room_king', queen: 'style:room_queen', star: 'style:room_star' };
export const WINNER_ONLY_CARDS = [CARD.king, CARD.queen];

/** Etkinliğin otomatik kartı (image_url); yoksa null (çift). */
export const autoCardOf = (kind) => (kind.startsWith('star') ? CARD.star : CARD[kind] ?? null);

export const isWinnerOnly = (url) => WINNER_ONLY_CARDS.includes(url);
export const WINNER_ONLY_MESSAGE = 'Haftalık Kral ve Kraliçe oda kartı yalnız o haftanın birincisine, sistem tarafından verilir.';
export const winnerOnlyError = () => Object.assign(new Error(WINNER_ONLY_MESSAGE), { status: 400 });

// Yönetim hesaplarının (admin, yardımcı admin) oda kartı: panelden yalnız bu hesaplara verilir (veritabanı da korur: migration 179).
export const STAFF_CARD = 'style:room_staff';
export const isStaffRole = (role) => role === 'admin' || role === 'support';
export const STAFF_ONLY_MESSAGE = 'Yönetim oda kartı yalnız yönetim hesaplarına verilir.';
export const staffOnlyError = () => Object.assign(new Error(STAFF_ONLY_MESSAGE), { status: 400 });

/** Satışa çıkarılamayan ve ödül listelerine konamayan kartın hatası; serbest eşyada null. */
export const reservedCardError = (url) => (isWinnerOnly(url) ? winnerOnlyError() : url === STAFF_CARD ? staffOnlyError() : null);
