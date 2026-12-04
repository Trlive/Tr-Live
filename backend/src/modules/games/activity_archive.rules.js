// Etkinlik kaydı silinirken mali geçmişin korunması (bağımlılık yok, test edilebilir).
//
// `activity_orders` (sağlayıcı Coin siparişleri) ve `activity_rounds` (eski tur geçmişi) tabloları etkinliğe bağlıdır. Eskiden bu bağ
// ON DELETE CASCADE idi: panelden bir etkinliği (ya da oyun paketini) silmek, o etkinliğin TÜM mali geçmişini de kalıcı olarak silerdi.
// Karar: mali kaydı olan etkinlik SİLİNMEZ, arşivlenir (kapatılır ve panel listesinden gizlenir); mali kaydı olmayan silinir.
export function decideRemoval({ hasOrders, hasRounds }) {
  return hasOrders || hasRounds ? 'archive' : 'delete';
}
