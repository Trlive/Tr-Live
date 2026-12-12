// Ana sayfa oda listesinin (GET /api/rooms) kısa ömürlü ortak önbelleği.
//
// Neden: uygulama ana sayfadaki her kullanıcı için listeyi 20 sn'de bir yeniler. Sorgu her açık oda için ~15 alt sorgu
// çalıştırır (üye sayısı, mikrofon, son 30/5 dk hediye, PK, avatarlar, görünüm öğeleri). Yerel ölçümde yük altında veritabanı
// süresinin %95'i bu sorguydu (docs/VERITABANI_PERFORMANS_2_173.md §3). Liste kullanıcıdan bağımsızdır (gizli odalar hariç),
// bu yüzden aynı süzgeçle gelen istekler birkaç saniye aynı sonucu paylaşabilir.
//
// Kapsam: yalnızca arama yapılmayan, "takip ettiklerim / yakındakiler" olmayan, gizli odası olmayan görüntüleyicinin listesi.
// Sonuç oda sahibinin herkese açık görünümünü taşır; görüntüleyiciye özel biçimlendirme (roomUser) her istekte yapılır.
// Süre: 3 sn (±%15). Oda açılınca / kapanınca sürüm artar: yeni oda bir sonraki istekte görünür, kapanan oda listeden düşer.
import { createReadCache } from '../../infrastructure/cache/read_cache.js';

export const ROOM_LIST_TTL_MS = 3000;
export const roomListCache = createReadCache({ name: 'room_list', ttlMs: ROOM_LIST_TTL_MS, max: 64 });

/** Oda açıldı / kapandı / gizliliği değişti: liste önbelleği hemen geçersiz. */
export function invalidateRoomList() { roomListCache.invalidate(); }

/** Süzgeç değerlerinden anahtar (yalnızca normalleştirilmiş, sınırlı değerler gelir). */
export const roomListKey = ({ type, tag, region, fresh, country }) => JSON.stringify([type, tag, region, fresh, country]);
