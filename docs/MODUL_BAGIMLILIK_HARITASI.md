# Backend modül bağımlılık haritası (K3)

Araç: `node backend/tools/module_graph.mjs`. Testi `backend/test/module_graph.test.js`, anlık görüntüsü
`backend/test/module_graph.json`'dur. Yalnız `src/modules/<modül>` klasörleri arasındaki `import`'lar sayılır;
`shared`, `infrastructure` ve `middleware` modül sayılmaz.

## 0. v2.178 (EK4) — güncel durum

| | K3 sonrası | **v2.178** |
|---|---|---|
| Modül | 27 | 27 |
| Modüller arası kenar | 101 | **96** |
| Döngüsel kümeler | 7 + 2 + 2 | **6** (tek küme) |
| En büyük küme | 7 | **6**: `events, families, games, moderation, rooms, users` |

Yapılanlar **yalnız yer değiştirme**dir: fonksiyon gövdeleri, SQL, maaş/Fasulye/Coin kuralları ve değerleri değişmedi.
Taşınan dosyaların eski yerinde dışa verilen adlar korunduğu (ya da bütün içe aktarmalar `tools/move_module.mjs` ile
güncellendiği) için API sözleşmesi aynıdır.

| # | Ne taşındı | Nereden → nereye | Kaldırdığı döngü/kenar |
|---|---|---|---|
| E1 | `agency_metrics.service.js`, `agency_rewards.service.js`, `salary_rules.js` (ajans/yayıncı dönem ölçümleri, seviye ödülleri, kendine hediye kuralı) | `agencies/` → `payroll/` | `wallet → agencies` (bordro bu ölçümleri okuyordu) |
| E2 | `salary_weights.rules.js` (saf ağırlık motoru), `advance_ledger.service.js` (avans defteri okuması) | `wallet/` → `payroll/` | `agencies → wallet` (ölçüm tarafı) — **agencies ↔ wallet döngüsü bitti** |
| E3 | Toptan paket kataloğu (`DEALER_TOPUP_PACKAGES`, `loadPackages`) | `dealers/dealer_topup.service.js` → `payments/dealer_packages.js` (bayi modülü aynı adlarla dışa verir) | `payments → dealers` — **dealers ↔ payments döngüsü bitti** |
| E4 | `two_factor.service.js`, `totp.service.js` (hesap 2FA) | `auth/` → `users/` | `games → auth` — **auth kümeden çıktı** |
| E5 | `ACTIVITY_TX_TYPES` (etkinlik işlem türü sabiti) | `games/activity_coins.service.js` → `shared/rules/activity_tx.rules.js` (eski yer aynı adla dışa verir) | `users → games`, `admin → games` (sabit için) |

`payroll` artık maaş katmanının tamamıdır (tablo kuralları, dönem, ölçümler, ödüller, avans okuması). Kural aynı:
`payroll` hiçbir modüle bağlanmaz, yalnız altyapıya (veritabanı) bağlanır. `agencies` (ekranlar) → `wallet` (bordro
dökümleri) → `payroll` (hesap) yönü tek yönlüdür.

Güvenlik ağı (`test/module_graph.test.js`) sıkılaştırıldı: en büyük küme **≤ 6**, **en çok bir** döngüsel küme;
`auth, agencies, wallet, dealers, payments` döngüye geri giremez.

Doğrulama (v2.178, yerel): birim testleri 753 test, 737 geçti, 0 kaldı, 16 atlandı (veritabanı isteyenler);
`npm run check` temiz; tam birim takımı 753 test (737 geçti, 0 kaldı, 16 atlandı); e2e temiz veritabanında 76 test (74 geçti, 0 kaldı, 2 atlandı).

**6'lı küme neden bırakıldı:** çekirdek bağ hâlâ `users ⇄ rooms` (ban/hesap silmede odadan çıkarma, gizli mod/çevrimiçi
durum) ve `rooms → games` (oda kapanınca oyun iadesi — mali yol). Aşağıdaki 3.1 değerlendirmesi geçerli: bunlar olay
kuyruğu ya da bağımlılık enjeksiyonu ister, yani davranış değişikliğidir. Ban sonrası odadan çıkarma ve Coin iadesi
kuyruk hatasında sessizce kaybolmamalı; bu iş gerçek yük testi ile ayrı sürümde yapılmalı.

## 1. Sonuç

| | Önce (2.163.7 başı) | N5 sonrası | **Şimdi (K3)** |
|---|---|---|---|
| Modül | 25 | 25 | 26 (`payroll` eklendi) |
| Modüller arası kenar | — | 102 | **98** |
| En büyük döngüsel küme | 21 | 10 | **7** |
| Döngüsel kümeler | 1 × 21 | 10 + 2 | **7 + 2 + 2** |

- Kalan kümeler: `auth, events, families, games, moderation, rooms, users` (7), `agencies ↔ wallet` (2) ve
  `dealers ↔ payments` (2).
- `contracts` döngüden tamamen çıktı. Artık yalnız `system`'e bağlı.
- Test artık en büyük kümenin **≤ 7** kalmasını şart koşuyor. `payroll` ve `contracts` kümeye geri giremez, `payroll`
  hiçbir modüle bağımlı olamaz.

## 2. Bu turda yapılan güvenli ayırmalar

Üçü de **yalnız yer değiştirme**dir. Fonksiyonların içeriği değişmedi. Hiçbiri veritabanına, oturuma ya da başka
modüle dokunmaz (dosyalarda hiç `import` yok).

| # | Ne taşındı | Nereden → nereye | Kaldırdığı kenarlar | Neden güvenli |
|---|---|---|---|---|
| M1 | `cleanDevice` (cihaz bilgisi doğrulayıcısı) | `users/sessions.service.js` → `shared/rules/device.rules.js` | `agencies → users`, `contracts → users` | Saf fonksiyon. `sessions.service.js` aynı adı dışa aktarmayı sürdürüyor, eski içe aktarmalar da çalışır. |
| M2 | `staff.rules.js` (yardımcı admin yetki listesi, süreli ban, oda personel kalkanı) | `agencies/` → `shared/rules/` | `auth → agencies`, `rooms → agencies`, `users → agencies` (kısmen) | Saf kurallar. Ajansla ilgisi yok, yalnız tarihsel olarak orada duruyordu. Middleware zaten kullanıyordu. |
| M4 | `paytable.rules.js` + `settlement.service.js` (maaş tablosu, dönem sınırları, komisyon kademesi) | `games/` → yeni `payroll/` modülü | `agencies → games`, `wallet → games` | `games` içinde **hiç kullanılmıyordu**. Saf hesap fonksiyonları. Maaş kuralları ve değerleri değişmedi. |

Doğrulama:
- Birim testleri: 665 test, 651 geçti, 0 kaldı. Maaş tablosu (`paytable*`), dönem (`settlement`) ve yetki (`staff`)
  testleri yeni yollardan çalışıyor.
- e2e (temiz veritabanı): 69/69.
- `npm run check`: temiz.

## 3. Kalan döngüler ve neden zorla ayrılmadı

### 3.1 Yedili küme: `auth, events, families, games, moderation, rooms, users`

Çekirdek bağ **users ↔ rooms**. Bu bağ iki yönde de gerçek çalışma zamanı çağrısıdır:

| Kenar | Dosya | Çağrı | Değerlendirme |
|---|---|---|---|
| users → rooms | `ban.service.js`, `account_delete.service.js` | `closeRoom`, `leaveRoom` | Ban ya da hesap silme anında kullanıcıyı odadan çıkarır. **Riskli:** olay kuyruğuna çevrilirse, kuyruk hatasında banlı kullanıcı odada kalabilir. |
| users → rooms | `me.routes`, `wip.routes`, `privacy.service`, `users.service`, `profile.service` | `ghostNow`, `refreshGhost`, `isGhost`, `presenceView` | Gizli mod ve çevrimiçi durumu. Mantığı odadaki varlık durumunda yaşıyor. Taşımak `rooms/presence` ayrıştırması ister. **Orta risk.** |
| rooms → users | `rooms.shared`, `pk`, `room_pk`, `scoreboard`, `ghost` | `loadPublicRow(s)`, `activeEntranceEffect`, `newRoomNumber` | Herkese açık kullanıcı kartı. Doğal yön budur. Kalmalı. |
| rooms → games | `rooms.service.js` | `cancelRoomGame`, `forfeitUserInRoom` | Oda kapanınca açık oyun iade edilir (**Coin iadesi**). Mali yol. Dokunulmadı. |
| rooms → events | `rooms.shared.js` | `noteTask` | Günlük görev ilerlemesi. Kayıt/enjeksiyonla ayrılabilir, ama kayıt unutulursa görevler sessizce durur. **Orta risk.** |
| users → games | `me.routes.js` | `ACTIVITY_TX_TYPES` (sabit) | Sabit ortak katmana alınabilir. Tek başına kümeyi bölmez, çünkü `rooms → games` sürer. |
| users → families | `me.routes`, `wip.routes` | `familyDailyLogin`, `addLeaderSpend` | Aile puanı yazar. Olay kuyruğu adayı. **Orta risk.** |
| games → users / auth | `games.service`, `plugins.service` | `loadPublicRows`, 2FA doğrulama | Doğal yön. |
| events → users | `weekly_events.service` | `loadPublicRows`, `equipIfNone`, `announceUserChange` | Hafta ödülü eşya verir. Doğal yön. |
| families → users | `families.routes`, `family.service` | aile seviye sabitleri (`levels.rules`) | Saf, `families`'e taşınabilir. Tek başına kümeyi bölmez (simülasyonla doğrulandı). |
| families → moderation, moderation → users / rooms | `screenText`, `suspendUser`, `forgetTyping` | Metin denetimi ve askıya alma | Doğal yön. |

**Sonuç:** bu kümeyi bölmek için olay kuyruğu ya da bağımlılık enjeksiyonu gerekir (ban sonrası odadan çıkarma,
oyun iadesi, aile puanı). Bunlar davranışı etkileyen değişikliklerdir: "taşıma ile davranış değişikliği aynı sürümde
olmaz" kuralı gereği ayrı bir iş olarak, gerçek cihaz ve yük testiyle yapılmalıdır.

### 3.2 `agencies ↔ wallet` (v2.178'de çözüldü — bkz. §0 E1/E2)

- `wallet` (bordro, avans, dönem kapanışı, maaş aktarımı) ajans ölçümlerini okur (`loadPayConfig`,
  `hostPeriodMetrics`, `estimateHosts`, `grantLevelRewards`).
- `agencies` ekranları cüzdan dökümlerini çağırır (`hostStatementJson`, `salaryStatus`, `consumedDiamondsByUser`).

İkisi de maaş/Fasulye hesabının parçasıdır. Ayırmak bordro okumalarını yeniden düzenlemek demektir. **Maaş ve
Fasulye iş kuralları onaysız değiştirilmez. Zorla ayrılmadı.**

İleride düşük riskli tek adım: saf `wallet/salary_weights.rules.js` dosyası `payroll/` modülüne taşınabilir. Bu tek
başına kümeyi bölmez.

### 3.3 `dealers ↔ payments` (v2.178'de çözüldü — bkz. §0 E3)

- `payments.service.js` → `dealers/dealer_topup.service.js { loadPackages }`: ödeme siparişi oluşturulurken bayi
  paket listesi okunur.
- Ters yönde bayi uçları sipariş oluşturur ve kâr hesabı yapar.

İki sunuculu mimaride bu ikisi **birlikte B sunucusuna** taşınacaktır (`docs/B_SUNUCUSU_FINANS_UCLARI.md`). Taşıma
öncesi ayırmak gereksiz risktir.

## 4. Tam modül haritası (kalan kenarlar, özet)

```
Yaprak / alt katman (başka modüle bağımlı değil ya da yalnız bu katmana bağlı):
  system, payroll                      (hiçbir modüle bağlı değil)
  media, notifications, sdui, contracts (→ system)
  assets, music                        (→ media)

Döngüsüz üst katman (döngülere bağlı ama döngünün parçası değil):
  admin (17 modüle bağlı), gifts, messaging, relations, analytics, moments, store

Döngüler (v2.178):
  [6] users ⇄ rooms (çekirdek) ─ games, events, families, moderation
  (agencies → wallet → payroll ve dealers → payments artık tek yönlü; auth döngü dışında)
```

Kenarların tam listesi `backend/test/module_graph.json` içindedir. `node tools/module_graph.mjs` güncel özeti basar.
