// Etkinlik (oyun) Coin hareketlerinin işlem türleri. Saf sabit; veritabanına ya da başka modüle bağlı değil.
//
// v2.178: games/activity_coins.service.js'ten taşındı (değer aynı). Kullanıcının cüzdan geçmişi (users/me.routes) ve
// yönetim paneli bu listeyi gizli işlem türlerine eklemek için okuyordu; bu yüzden users -> games bağımlılığı vardı.
// activity_coins.service.js aynı adı dışa vermeyi sürdürür (eski içe aktarmalar bozulmaz).
export const ACTIVITY_TX_TYPES = ['activity_spend', 'activity_win', 'activity_bet', 'activity_refund', 'activity_cancel'];
