import { shortCache } from '../../shared/utils/load_guard.js';

/**
 * Ana sayfa oda listesinin herkese ortak satırları (GET /api/rooms). Açık her telefon listeyi 20 sn'de bir ister; ağır
 * sorgu kişi sayısıyla değil, süzgeç başına en çok 2 sn'de bir çalışır. Oda açılınca, kapanınca, ayarı ya da bir kişinin
 * gizliliği değişince hemen boşaltılır. Gizli odayı kimin göreceği burada tutulmaz: her istekte o an okunur.
 */
export const roomList = shortCache(2000);
