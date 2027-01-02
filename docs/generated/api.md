# API uçları

> Otomatik üretildi: `node backend/scripts/gen_docs.mjs`. Elle düzenlemeyin.

Kimlik: **🔒** giriş gerekli · **🛠** yönetici + yardımcı admin (destek) · **👑** yalnızca yönetici · **🔑** yalnızca işletme sahibi (2FA) · açık: kapı uçun içinde denetlenir ya da herkese açıktır · **⏱** hız sınırı adı. (?) = ön eki çözülemeyen (dinamik bağlanan) router.

**Toplam 774 uç** (79 dosya).

## modules/admin/admin_activity.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/api/admin/activity/summary` | 👑 |  |  | `router` |
| GET | `/api/admin/activity/reconcile` | 👑 |  |  | `router` |
| GET | `/api/admin/activity/ledger` | 👑 |  |  | `router` |
| GET | `/api/admin/activity/users` | 👑 |  |  | `router` |

## modules/admin/admin_agencies.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/api/admin/agencies` | 🛠 |  | ---------------- Ajans ve yayıncı ---------------- | `router` |
| POST | `/api/admin/agencies` | 👑 |  | Yönetici bir kullanıcıyı (ID / kullanıcı adı ile seçilir) ajans sahibi yapar; ajans doğrudan aktif açılır. | `router` |
| POST | `/api/admin/agencies/:agencyId/referrer` | 👑 |  | Davet eden ajans (Davet Merkezi primi) sonradan ayarlanır / kaldırılır. | `router` |
| POST | `/api/admin/agencies/:agencyId/status` | 👑 |  | Komisyon para etkisi taşıdığı için yalnızca yönetici. | `router` |
| GET | `/api/admin/broadcasters` | 🛠 |  |  | `router` |
| POST | `/api/admin/broadcasters/:userId/status` | 🛠 |  |  | `router` |
| GET | `/api/admin/agency-config` | 🛠 |  | ---------------- Ajans ayarları ve maaş tablosu ---------------- | `router` |
| PUT | `/api/admin/agency-config` | 👑 |  |  | `router` |
| PUT | `/api/admin/pay-levels` | 🔑 |  | kind: 'audio' (sesli oda tablosu) / 'video' (görüntülü yayın tablosu). | `router` |
| GET | `/api/admin/pay-levels/previous` | 👑 |  | Son kayıttan (ya da varsayılana dönüşten) önceki tablo. YALNIZ OKUR: panel düzenleyiciyi doldurur, kayıt yine owner + 2FA. | `router` |
| POST | `/api/admin/pay-levels/preview` | 👑 |  |  | `router` |
| GET | `/api/admin/pay-levels/presets` | 👑 |  | YALNIZ OKUR: panel düzenleyiciyi doldurur, kayıt yine owner + 2FA ile PUT /pay-levels'tan yapılır. | `router` |
| POST | `/api/admin/pay-levels/reset` | 🔑 |  |  | `router` |
| POST | `/api/admin/agencies/:agencyId/commission-override` | 👑 |  |  | `router` |
| POST | `/api/admin/broadcasters/:userId/contract` | 👑 |  | / kullanılmadığı sürece kimsenin dikkatini çekmemişti. | `router` |
| GET | `/api/admin/agency-transfers` | 🛠 |  | ---------------- Transferler (platform incelemesi) ---------------- | `router` |
| POST | `/api/admin/agency-transfers/:id/decide` | 👑 |  |  | `router` |
| GET | `/api/admin/agency-disputes` | 🛠 |  | Kayıt ve takip; karar yalnız yazılı sonuçtur (otomatik para / ajans hareketi yok). Karar denetim kaydına yazılır. | `router` |
| POST | `/api/admin/agency-disputes/:id/decide` | 👑 |  |  | `router` |
| GET | `/api/admin/agency-applications` | 🛠 |  | ---------------- Ajans başvuruları (Davet Merkezi önerileri ve onaylı kurulumda kullanıcının kendi başvurusu) ---------------- | `router` |
| POST | `/api/admin/agency-applications/:id/decide` | 👑 |  |  | `router` |

## modules/admin/admin_catalog.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/api/admin/coin-packages` | 👑 |  | ---------------- Coin paketleri (yönetici) ---------------- | `router` |
| POST | `/api/admin/coin-packages` | 🔑 |  |  | `router` |
| POST | `/api/admin/coin-packages/:id/play` | 🔑 |  | Google Play ürün kimliği (Play Console'daki "uygulama içi ürün" kimliğiyle aynı) ve ek Coin. Boş kimlik = Play'de satılmaz. | `router` |
| POST | `/api/admin/coin-packages/:id/active` | 🔑 |  |  | `router` |
| GET | `/api/admin/grantables` | 🛠 |  | Yönetici "öğe ver" listesi: kategoriye göre tüm katalog öğeleri. | `router` |
| POST | `/api/admin/users/:userId/grant` | 🛠 |  | Seçilen katalog öğesini kullanıcıya ver. days boş/0 = süresiz. | `router` |
| POST | `/api/admin/store/samples` | 👑 |  | 30 günlüğüne verip takar. Odaya girince araç, sohbette balon, mikrofonda dalga, profil/oda kartı denenebilir. | `router` |
| POST | `/api/admin/asset-pack` | 👑 |  |  | `router` |
| GET | `/api/admin/server/status` | 👑 |  | Kayıtlar sunucudaki /opt/trlive/state klasöründen gelir (compose ile /srv/state'e bağlı); yoksa boş döner. | `router` |
| POST | `/api/admin/server/git-token` | 👑 |  | Anahtar yalnızca sunucuya yazılır; geri okunamaz (dosya yalnız yazılabilir). Boş gönderilirse silinir. | `router` |
| POST | `/api/admin/server/update` | 👑 |  |  | `router` |
| GET | `/api/admin/asset-pack/status` | 👑 |  |  | `router` |
| POST | `/api/admin/media` | 👑 |  |  | `router` |
| GET | `/api/admin/media/:id/raw` | 👑 |  | başka adresten gelen videonun piksellerini (saydamlık maskesini) okuyamaz. | `router` |
| GET | `/api/admin/media-access` | 👑 |  | Korumalı medya (hediye/çerçeve/efekt) indirme sayaçları: toplu çekme girişimleri burada görünür. | `router` |
| GET | `/api/admin/media-budget` | 👑 |  |  | `router` |
| POST | `/api/admin/media-budget/run` | 👑 |  | Sıradaki dosyayı denetler / küçültür (her çağrıda bir dosya; uygulama "left" bitene kadar tekrar çağırır). | `router` |
| POST | `/api/admin/media-budget/optimize/:id` | 👑 |  |  | `router` |
| POST | `/api/admin/media-budget/revert/:id` | 👑 |  |  | `router` |
| POST | `/api/admin/media-budget/replace/:id` | 👑 |  | Onarılamayan ya da beğenilmeyen dosyanın yerine yeni yüklenen dosya: hediyenin adı, fiyatı ve sahipleri aynı kalır. | `router` |
| POST | `/api/admin/media-budget/exempt` | 👑 |  |  | `router` |
| POST | `/api/admin/media-budget/cleanup` | 👑 |  |  | `router` |
| POST | `/api/admin/gifts/fill-icons` | 👑 |  |  | `router` |
| POST | `/api/admin/gifts` | 👑 |  |  | `router` |
| POST | `/api/admin/frames` | 👑 |  |  | `router` |
| POST | `/api/admin/entrance-effects` | 👑 |  |  | `router` |
| GET | `/api/admin/store/items` | 👑 |  |  | `router` |
| POST | `/api/admin/store/items` | 👑 |  |  | `router` |
| POST | `/api/admin/store/items/:id/active` | 👑 |  |  | `router` |
| DELETE | `/api/admin/gifts/:id` | 👑 |  | Silme: geçmişte kullanılmışsa (satın alma/hediye kaydı) kayıtlar bozulmasın diye gizlenir, aksi halde tamamen silinir. | `router` |
| DELETE | `/api/admin/store/items/:id` | 👑 |  |  | `router` |
| DELETE | `/api/admin/frames/:id` | 👑 |  |  | `router` |
| GET | `/api/admin/catalog` | 👑 |  |  | `router` |
| POST | `/api/admin/catalog/:kind/:id/active` | 👑 |  |  | `router` |
| POST | `/api/admin/gifts/:id/edit` | 👑 |  | Ad / fiyat düzenleme (hediye, çerçeve, mağaza ürünü). Gönderilmeyen alan değişmez. | `router` |
| POST | `/api/admin/frames/:id/edit` | 👑 |  |  | `router` |
| POST | `/api/admin/store/items/:id/edit` | 👑 |  |  | `router` |
| POST | `/api/admin/music/tracks` | 👑 |  | Telif: yalnızca kullanım hakkına sahip olduğunuz parçaları ekleyin; lisans notu zorunludur. | `router` |
| GET | `/api/admin/music/tracks` | 👑 |  |  | `router` |

## modules/admin/admin_coins.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| POST | `/api/admin/users/:userId/coins` | 🔑 |  | admin bu ucu kullanamaz; denemeleri denetim kaydına yazılır (requireOwner). | `router` |

## modules/admin/admin_dealers.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/api/admin/panel-links` | 👑 |  |  | `router` |
| GET | `/api/admin/panel-links/admin` | 👑 |  | panelindeki ajans/bayi kopyalama kutusu bu bağlantıyı göstermez (ekran paylaşımında görünmesin). Denetim kaydına yazılır. | `router` |
| GET | `/api/admin/dealers` | 👑 |  |  | `router` |
| POST | `/api/admin/dealers/:dealerId/parent` | 👑 |  | / En fazla iki kat kuralı setDealerParent içinde zorlanır. | `router` |
| POST | `/api/admin/dealers` | 👑 |  |  | `router` |
| POST | `/api/admin/dealers/:dealerId/coins` | 🔑 |  | Bayi stoğunu elle yükleme yalnızca işletme sahibine aittir (Paket 1). | `router` |
| GET | `/api/admin/dealer-promos` | 🔑 |  | ve mutabakat buna bağlıdır, ama bayinin hareketlerinde, gelir-giderinde ve paneldeki bayi hareketlerinde görünmez. | `router` |
| POST | `/api/admin/dealer-promos` | 🔑 |  | Hepsi ya da hiçbiri: bir ID bulunamazsa ya da sınır aşılırsa hiçbir bayiye yüklenmez. | `router` |
| POST | `/api/admin/dealers/:dealerId/update` | 👑 |  | Bayi adını değiştir / bayiyi durdur-aç (pasif bayi satış yapamaz, panelden giremez; bakiyesi korunur). | `router` |
| GET | `/api/admin/dealers/:dealerId/transactions` | 👑 |  | Bayinin hareketleri (sayfalı). | `router` |
| GET | `/api/admin/topup-requests` | 👑 |  | Bekleyen (varsayılan) veya belirli durumdaki talepler. Onayda bayi bakiyesi artar; red bakiyeyi değiştirmez. | `router` |
| POST | `/api/admin/topup-requests/:id/review` | 🔑 |  | Talebi onayla (approve) veya reddet (reject). | `router` |

## modules/admin/admin_emojis.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/api/admin/mic-emojis` | 👑 |  |  | `router` |
| POST | `/api/admin/mic-emojis` | 👑 |  |  | `router` |
| PATCH | `/api/admin/mic-emojis/:id` | 👑 |  |  | `router` |
| DELETE | `/api/admin/mic-emojis/:id` | 👑 |  |  | `router` |

## modules/admin/admin_events.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| POST | `/api/admin/events` | 🛠 |  | ---------------- Resmi etkinlikler, dönem kapatma, KYC ---------------- | `router` |
| GET | `/api/admin/events` | 🛠 |  |  | `router` |
| POST | `/api/admin/events/:id/attendance` | 🛠 |  |  | `router` |
| GET | `/api/admin/payouts/salary-status/:userId` | 🛠 |  | Bir yayıncının maaşı neden yatmıyor: yayıncının gördüğü teşhisin aynısı (destek ekibi için). | `router` |
| POST | `/api/admin/payouts/close` | 👑 |  |  | `router` |
| GET | `/api/admin/salary-transfers` | 👑 |  | / atlananların sayısı, telefonunu doğrulamamış yayıncıları gösteriyor. | `router` |
| POST | `/api/admin/salary-transfers/:periodKey` | 👑 |  | / yapılmaz ve `already: true` döner. Bu uca iki kez basmak kimseye iki kez para yazdırmaz. | `router` |
| GET | `/api/admin/payouts` | 🛠 |  |  | `router` |
| GET | `/api/admin/payouts/:id` | 🛠 |  |  | `router` |
| POST | `/api/admin/statements/:kind/:id/pay` | 👑 |  | Yayıncı maaşı için KYC onayı şarttır. | `router` |
| POST | `/api/admin/payouts/:id/pay-all` | 👑 |  | atlanır, 'pending' kalır ve engel kalkınca sonraki ödemede yatar. | `router` |
| POST | `/api/admin/statements/:kind/:id/void` | 👑 |  | Özeti iptal et (hatalı / şüpheli). Yöntem 2 ile maaşa çevrilen elmaslar yayıncıya iade edilir. | `router` |
| GET | `/api/admin/kyc` | 🛠 |  |  | `router` |
| POST | `/api/admin/users/:userId/kyc` | 👑 |  |  | `router` |
| POST | `/api/admin/users/:userId/phone-verify` | 👑 |  | Maaş şartı (SALARY_PAYABLE_SQL) doğrulanmış telefon istiyor: Firebase ayarı yoksa yayıncı kendi başına doğrulayamaz. | `router` |
| GET | `/api/admin/finance/audit` | 👑 |  |  | `router` |

## modules/admin/admin_fin_ops.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/api/admin/fin/status` | 👑 |  | ---------------- Durum özeti ---------------- | `router` |
| GET | `/api/admin/fin/fx` | 👑 |  | ---------------- Kur (F1) ---------------- | `router` |
| POST | `/api/admin/fin/fx/manual` | 🔑 |  |  | `router` |
| POST | `/api/admin/fin/fx/:id/approve` | 🔑 |  |  | `router` |
| POST | `/api/admin/fin/fx/:id/reject` | 🔑 |  |  | `router` |
| PUT | `/api/admin/fin/switches/:key` | 🔑 |  | ---------------- Finans anahtarları ---------------- | `router` |
| GET | `/api/admin/fin/lock` | 🔑 |  | Tamamı owner + 2FA'lı oturum. Kilitleme anında; açılış önizleme kodu + engelleyici kontrol yoksa. | `router` |
| POST | `/api/admin/fin/lock/engage` | 🔑 |  |  | `router` |
| POST | `/api/admin/fin/lock/open` | 🔑 |  |  | `router` |
| GET | `/api/admin/fin/kyc/:userId` | 👑 |  | ---------------- Kimlik doğrulama (G7) ---------------- | `router` |
| GET | `/api/admin/fin/kyc/:userId/reveal` | 🔑 |  | Tam yasal ad yalnız owner'a, ayrı ve kayıt altına alınan bir istekle. | `router` |
| POST | `/api/admin/fin/kyc/:userId/approve` | 🔑 |  |  | `router` |
| POST | `/api/admin/fin/kyc/:userId/revoke` | 🔑 |  |  | `router` |
| GET | `/api/admin/fin/payout-accounts` | 👑 |  | ---------------- Ödeme alıcısı hesapları ---------------- | `router` |
| POST | `/api/admin/fin/payout-accounts/:id/approve` | 🔑 |  |  | `router` |
| POST | `/api/admin/fin/payout-accounts/:id/reject` | 🔑 |  |  | `router` |
| POST | `/api/admin/fin/payout-accounts/:id/revoke` | 🔑 |  |  | `router` |
| GET | `/api/admin/fin/disputes` | 👑 |  | ---------------- İade / ters ibraz (G4) ---------------- | `router` |
| POST | `/api/admin/fin/disputes` | 🔑 |  |  | `router` |
| POST | `/api/admin/fin/disputes/:id/decide` | 🔑 |  |  | `router` |
| GET | `/api/admin/fin/debts` | 👑 |  |  | `router` |
| POST | `/api/admin/fin/debts/:id/waive` | 🔑 |  |  | `router` |
| GET | `/api/admin/fin/restrictions` | 👑 |  |  | `router` |
| POST | `/api/admin/fin/restrictions` | 🔑 |  |  | `router` |
| POST | `/api/admin/fin/restrictions/:id/lift` | 🔑 |  |  | `router` |
| GET | `/api/admin/fin/device-review` | 👑 |  |  | `router` |
| POST | `/api/admin/fin/device-review/:id` | 🔑 |  |  | `router` |
| GET | `/api/admin/fin/checks` | 👑 |  | ---------------- Mutabakat, muhasebe görünümü, rapor (F5) ---------------- | `router` |
| GET | `/api/admin/fin/journal` | 👑 |  |  | `router` |
| GET | `/api/admin/fin/report` | 👑 |  |  | `router` |

## modules/admin/admin_finance.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/api/admin/finance/budgets` | 👑 |  | ---------------- Basım bütçeleri (sıfırdan üretilen Coin) ---------------- | `router` |
| PUT | `/api/admin/finance/budgets/:key` | 👑 |  |  | `router` |
| GET | `/api/admin/finance/reconcile` | 👑 |  |  | `router` |
| POST | `/api/admin/finance/reconcile/run` | 👑 |  |  | `router` |
| POST | `/api/admin/finance/reconcile/items/:id/resolve` | 👑 |  |  | `router` |
| POST | `/api/admin/finance/reconcile/dealer-items/:id/resolve` | 👑 |  |  | `router` |

## modules/admin/admin_flags.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/api/admin/flags` | 🛠 |  |  | `router` |
| PUT | `/api/admin/flags/:key` | 🛠 |  |  | `router` |
| GET | `/api/admin/flags/audit` | 🛠 |  |  | `router` |
| GET | `/api/admin/flags/:key/check` | 🛠 |  | / neden. Kovasını da gösterir, çünkü "%10'a çıkardım ama hâlâ görmüyor" durumunda cevap kovadadır. | `router` |
| GET | `/api/admin/storage/status` | 🛠 |  | --------------------------------------------------------------------------- | `router` |
| POST | `/api/admin/storage/offload` | 🛠 |  |  | `router` |
| POST | `/api/admin/storage/drop-db-copies` | 🛠 |  | / `storage_key` temizlenip eski davranışa dönülebilsin diye bir süre iki kopya birden durur. | `router` |

## modules/admin/admin_moderation.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/api/admin/reports` | 🛠 |  | ---------------- Şikâyetler (admin + support) ---------------- | `router` |
| POST | `/api/admin/reports/:id/resolve` | 🛠 |  |  | `router` |
| GET | `/api/admin/moderation/queue` | 🛠 |  | aynı kişiyle ilgili sekiz şikâyet sekiz ayrı karar gerektirmez. | `router` |
| GET | `/api/admin/moderation/queue/:userId` | 🛠 |  |  | `router` |
| POST | `/api/admin/moderation/queue/:userId/act` | 🛠 |  |  | `router` |

## modules/admin/admin_observability.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/api/admin/metrics` | 👑 |  |  | `router` |
| GET | `/api/admin/alerts` | 👑 |  |  | `router` |
| POST | `/api/admin/alerts/check` | 👑 |  | Elle çalıştırma: bir şeyi düzelttikten sonra alarmın kapandığını beklemeden görmek için. | `router` |
| POST | `/api/admin/alerts/:id/ack` | 👑 |  | haberdar olduğunu kaydeder, böylece iki kişi aynı sorunun peşine düşmez. | `router` |

## modules/admin/admin_panel.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `(?) /users/list` | açık |  | son 24 saatte aktif / yeni üye. Sıralama: yeni, eski, son görülme, Coin, Elmas, harcama, kazanç, ad. | `router` |
| GET | `(?) /users/:userId/detail` | açık |  | bağlı hesaplar (Google / Facebook e-postası), envanter, ajans ve KYC bilgilerini görür. | `router` |
| GET | `(?) /users/:userId/history` | 👑 |  | Kullanıcı geçmişi (yalnızca yönetici): cüzdan hareketleri, gönderdiği / aldığı hediyeler, kayıtlar. Sayfa başına 50. | `router` |
| GET | `(?) /rooms` | 👑 |  | ---------------- Odalar ---------------- | `router` |
| GET | `(?) /rooms/:roomId/detail` | 👑 |  |  | `router` |
| POST | `(?) /rooms/:roomId/close` | 👑 |  | Odayı kapat (kural ihlali vb.). Üyelere "oda kapandı" gider, ses/görüntü bağlantısı kesilir. | `router` |
| POST | `(?) /rooms/:roomId/members/:userId/kick` | 👑 |  | Kişiyi odadan çıkar. Yönetim hesabına uygulanamaz. | `router` |
| POST | `(?) /rooms/:roomId/messages/:messageId/delete` | 👑 |  | Oda mesajını sil (herkesten). Sohbet ekranından hemen kalkar. | `router` |
| GET | `(?) /gift-transactions` | 👑 |  | ---------------- Platform geneli hareketler ---------------- | `router` |
| GET | `(?) /wallet-transactions` | 👑 |  |  | `router` |
| GET | `(?) /stats/daily` | 👑 |  | Günlük istatistik (Türkiye saatiyle): yeni üye, hediye sayısı / Coin, açılan oda, şikâyet. | `router` |
| GET | `(?) /families` | 👑 |  | ---------------- Aileler ---------------- | `router` |
| GET | `(?) /overview/pending` | açık |  | ---------------- Bekleyen işler (menü rozetleri) ---------------- | `router` |

## modules/admin/admin_publisher.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/api/admin/publisher` | 👑 |  |  | `router` |
| GET | `/api/admin/publisher/requests` | 👑 |  |  | `router` |
| GET | `/api/admin/publisher/accounts` | 👑 |  |  | `router` |
| GET | `/api/admin/publisher/accounts/:userId` | 👑 |  |  | `router` |
| GET | `/api/admin/publisher/events` | 👑 |  |  | `router` |
| GET | `/api/admin/publisher/existing` | 👑 |  |  | `router` |
| POST | `/api/admin/publisher/requests/:id/decide` | 👑 |  |  | `router` |
| POST | `/api/admin/publisher/accounts/:userId/restrict` | 👑 |  |  | `router` |
| POST | `/api/admin/publisher/accounts/:userId/unrestrict` | 🔑 |  |  | `router` |
| POST | `/api/admin/publisher/devices/:id/release` | 🔑 |  |  | `router` |
| POST | `/api/admin/publisher/accounts/:userId/identity` | 🔑 |  |  | `router` |
| POST | `/api/admin/publisher/accounts/:userId/identity/revoke` | 🔑 |  |  | `router` |
| POST | `/api/admin/publisher/existing` | 🔑 |  |  | `router` |
| PUT | `/api/admin/publisher/settings` | 🔑 |  |  | `router` |

## modules/admin/admin_security.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/api/admin/security/events` | 👑 |  | ---------------- Güvenlik duvarı (yalnızca yönetici) ---------------- | `router` |
| GET | `/api/admin/security/blocks` | 👑 |  |  | `router` |
| GET | `/api/admin/security/app-check` | 👑 |  | Değiştirilmiş uygulama denetimi: Google bağlantısı çalışıyor mu, son 24 saatte ne görüldü. | `router` |
| POST | `/api/admin/security/blocks` | 👑 |  |  | `router` |
| DELETE | `/api/admin/security/blocks/:ip` | 👑 |  |  | `router` |
| GET | `/api/admin/weekly-events` | 👑 |  | ---------- Haftalık etkinlikler (Çift, Kral/Kraliçe, Yıldız): açık/kapalı, yıldız hediyesi, ödüller, kurallar ---------- | `router` |
| PUT | `/api/admin/weekly-events/:kind` | 👑 |  |  | `router` |
| GET | `/api/admin/hourly-ranking` | 👑 |  | değiştirir; yazım mali işlem işaretiyle yapılır (veritabanında da korunur, migration 160 hourly_coin_guard). | `router` |
| PUT | `/api/admin/hourly-ranking` | 👑 |  |  | `router` |
| GET | `/api/admin/hourly-ranking/results` | 👑 |  |  | `router` |
| GET | `/api/admin/banners` | 🛠 |  | ---------- Banner ve duyuru yönetimi (yalnızca yönetici) ---------- | `router` |
| PUT | `/api/admin/banners/image` | 🛠 |  |  | `router` |
| POST | `/api/admin/banners` | 🛠 |  |  | `router` |
| PATCH | `/api/admin/banners/:id` | 🛠 |  |  | `router` |
| DELETE | `/api/admin/banners/:id` | 🛠 |  |  | `router` |
| PUT | `/api/admin/announcements/image` | 🛠 |  | Duyuru kartı görseli (Mesajlar > Ekip / Etkinlik / Ödül). | `router` |
| GET | `/api/admin/push` | 👑 |  | (ayarlı değilse uygulama açılınca) düşer. | `router` |
| POST | `/api/admin/push` | 👑 | admin_push |  | `router` |
| POST | `/api/admin/announcements` | 🛠 |  |  | `router` |
| DELETE | `/api/admin/announcements/:id` | 🛠 |  |  | `router` |
| GET | `/api/admin/dashboard` | 👑 |  | ================= Canlı panel, hata kayıtları, işlem kaydı, uzaktan ayarlar, moderasyon ================= | `router` |
| GET | `/api/admin/client-errors` | 👑 |  |  | `router` |
| DELETE | `/api/admin/client-errors` | 👑 |  |  | `router` |
| GET | `/api/admin/actions` | 👑 |  | Yönetici/yardımcı admin işlemleri ve para hareketleri tek listede: kim, ne zaman, kime, ne yaptı. | `router` |
| GET | `/api/admin/app-config` | 👑 |  |  | `router` |
| PUT | `/api/admin/app-config` | 👑 |  |  | `router` |
| GET | `/api/admin/lucky-pools` | 👑 |  | Şanslı hediye havuzları: her şanslı hediyenin ana / büyük ödül havuzu, giren / çıkan ve gerçekleşen geri dönüş. | `router` |
| POST | `/api/admin/lucky-pools/:giftId/seed` | 🔑 |  | Havuzdaki Coin oyunculara ödül olarak çıkar: Coin üretimidir, yalnız işletme sahibine aittir (karar 11.6). | `router` |
| POST | `/api/admin/app-config/test-mail` | 👑 |  | SMTP ayarlarını denemek için yöneticinin yazdığı adrese deneme e-postası (kaydedilmiş ayarlarla). | `router` |
| GET | `/api/admin/moderation/strikes` | 👑 |  |  | `router` |
| POST | `/api/admin/users/:userId/chat-restriction` | 🛠 |  | Sohbet kısıtı: dakika (0 = kaldır). Yardımcı admin de kullanabilir (yalnızca normal kullanıcılara). | `router` |
| GET | `/api/admin/users/:userId/devices` | 👑 |  | Cihazlar: kullanıcının oturumları ve aynı cihazı kullanan diğer hesaplar (çoklu hesap / hile tespiti). | `router` |
| GET | `/api/admin/users/:userId/credentials` | 👑 |  | Kullanıcı adı, telefon ve şifre. Şifre hiçbir zaman gösterilmez; yalnızca yenisi verilebilir. | `router` |
| POST | `/api/admin/users/:userId/credentials` | 👑 |  | Şifre değişince kullanıcının tüm oturumları kapanır (yeni şifreyle yeniden giriş yapar). | `router` |
| POST | `/api/admin/users/:userId/sessions/revoke-all` | 👑 |  | Kullanıcının tüm cihazlarındaki oturumları kapatır (hesap çalındı şüphesi vb.). | `router` |

## modules/admin/admin_support.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/api/admin/support/threads` | 🛠 |  | ---------------- Müşteri hizmetleri (admin + yardımcı admin) ---------------- | `router` |
| GET | `/api/admin/support/:userId` | 🛠 |  |  | `router` |
| POST | `/api/admin/support/:userId/reply` | 🛠 |  |  | `router` |

## modules/admin/admin_users.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/api/admin/users` | 🛠 |  | ---------------- Kullanıcı arama ve durum ---------------- | `router` |
| POST | `/api/admin/users/:userId/ban` | 🛠 |  | Süreli veya süresiz ban. hours yoksa/0 ise süresiz. | `router` |
| POST | `/api/admin/users/:userId/delete` | 👑 |  | Kişinin kendi silmesiyle aynı işlem yapılır; gerekçe kayıt altına alınır. | `router` |
| POST | `/api/admin/users/:userId/unban` | 🛠 |  |  | `router` |
| POST | `/api/admin/users/:userId/display-name` | 🛠 |  | Kullanıcının görünen adını (nick) değiştirir. Yasaklı kelime denetimi uygulanmaz (yetkili işlemi) ama uzunluk denetlenir. | `router` |
| POST | `/api/admin/users/:userId/avatar` | 🛠 |  | Profil fotoğrafını kaldırır (avatarUrl boş) veya https adresiyle değiştirir. | `router` |
| POST | `/api/admin/users/:userId/staff-role` | 👑 |  | Yardımcı admin atama/alma: yalnızca yönetici, admin panelinden. | `router` |
| GET | `/api/admin/staff` | 👑 |  |  | `router` |
| POST | `/api/admin/users/:userId/level` | 🛠 |  | Yönetici: 1-300 arası her seviye (düşürebilir de). Yardımcı admin: yalnızca normal kullanıcıya, en fazla 100. seviye ve yalnızca yükseltir. | `router` |
| POST | `/api/admin/users/:userId/inventory` | 🛠 |  | ---------------- Envanter ---------------- | `router` |
| GET | `/api/admin/users/:userId/marks` | 🛠 |  | ---------------- Özel ID ve yayıncı rozeti ---------------- | `router` |
| POST | `/api/admin/users/:userId/special-id` | 👑 |  |  | `router` |
| DELETE | `/api/admin/users/:userId/special-id` | 👑 |  |  | `router` |
| POST | `/api/admin/users/:userId/host-badge` | 👑 |  |  | `router` |
| DELETE | `/api/admin/users/:userId/host-badge` | 👑 |  |  | `router` |

## modules/admin/admin_wip.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| POST | `/api/admin/users/:userId/wip` | 🛠 |  | ---------------- WIP ---------------- | `router` |
| DELETE | `/api/admin/users/:userId/wip` | 🛠 |  |  | `router` |
| PATCH | `/api/admin/wip/tiers/:level` | 👑 |  |  | `router` |
| POST | `/api/admin/wip/plans` | 👑 |  |  | `router` |

## modules/admin/admin.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/api/admin/me/permissions` | 🛠 |  |  | `router` |

## modules/agencies/agencies.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/api/agencies` | 🔒 |  | ---------------- Ajans ---------------- | `router` |
| GET | `/api/agencies/create-info` | 🔒 |  | panelden ajans açabilir (admin_agencies.routes.js). Kurallar: agency_create.service.js. | `router` |
| POST | `/api/agencies` | 🔒 | agency_create |  | `router` |
| GET | `/api/agencies/mine` | 🔒 |  |  | `router` |
| PATCH | `/api/agencies/:agencyId` | 🔒 |  |  | `router` |
| GET | `/api/agencies/:agencyId/dashboard` | 🔒 |  | Ajans paneli (v2.65 ve öncesi uygulamalar için; yeni uygulama /api/agency-center kullanır). | `router` |
| GET | `/api/agencies/:agencyId/statements` | 🔒 |  |  | `router` |
| GET | `/api/agencies/by-code/:code` | 🔒 |  | Ajans koduyla ajans bilgisi. | `router` |
| POST | `/api/agencies/apply-by-code` | 🔒 |  |  | `router` |
| GET | `/api/agencies/:agencyId/requests` | 🔒 |  |  | `router` |
| POST | `/api/agencies/:agencyId/invite` | 🔒 |  |  | `router` |
| POST | `/api/agencies/:agencyId/apply` | 🔒 |  |  | `router` |
| POST | `/api/agency-requests/:requestId/respond` | 🔒 |  | Davet eden değil, karşı taraf yanıtlar: davete kullanıcı, (eski) başvuruya ajans sahibi. | `router` |
| POST | `/api/agencies/:agencyId/self-join` | 🔒 |  | Ajans sahibi kendi ajansında yayıncı olabilir (davet beklemeden). | `router` |
| POST | `/api/agencies/:agencyId/broadcasters/:userId/remove` | 🔒 |  |  | `router` |
| POST | `/api/broadcaster/apply` | 🔒 |  | ---------------- Yayıncı ---------------- | `router` |
| GET | `/api/broadcaster/me` | 🔒 |  |  | `router` |
| POST | `/api/broadcaster/pay-pref` | 🔒 |  |  | `router` |
| GET | `/api/broadcaster/statements` | 🔒 |  |  | `router` |
| GET | `/api/broadcaster/requests` | 🔒 |  |  | `router` |
| GET | `/api/broadcaster/invites` | 🔒 |  | "Ajans Mesajı" sohbetindeki davet kartları (davet eden, ajans, durum, kalan süre). | `router` |
| GET | `/api/broadcaster/transfers` | 🔒 |  |  | `router` |
| POST | `/api/broadcaster/leave-agency` | 🔒 |  | Ajanstan ayrılma: bekleme süresi varsa ajans onayı (ya da süre dolunca otomatik) gerekir. | `router` |
| POST | `/api/agency-transfers/:id/respond` | 🔒 |  | Kaynak ajans sahibi bekleyen transferi onaylar / reddeder. | `router` |
| POST | `/api/agency-transfers/:id/escalate` | 🔒 |  | Reddedilen transferi yayıncı platform (yönetim) incelemesine taşır. | `router` |
| POST | `/api/agency-disputes` | 🔒 |  | Yetki ve ilişki kontrolü sunucuda (agency_disputes.service.js); hiçbir para/ajans hareketi yapmaz. | `router` |
| GET | `/api/agency-disputes/mine` | 🔒 |  |  | `router` |
| POST | `/api/agency-transfers/:id/cancel` | 🔒 |  |  | `router` |

## modules/agencies/agency_center.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/api/agency-center/me` | açık |  | ---------------- Rol / giriş ---------------- | `router` |
| GET | `/api/agency-center/pay-table` | açık |  |  | `router` |
| GET | `/api/agency-center/:agencyId/home` | açık |  | ---------------- Ajansım ---------------- | `router` |
| POST | `/api/agency-center/:agencyId/tasks/new-hosts/claim` | açık |  | "Yeni Yayıncı Alımı" görevinin ödülü (ayda bir; süreli süs eşyası). | `router` |
| GET | `/api/agency-center/:agencyId/hosts` | açık |  | ---------------- Yayıncı istatistikleri ---------------- | `router` |
| GET | `/api/agency-center/:agencyId/earnings` | açık |  |  | `router` |
| POST | `/api/agency-center/:agencyId/announcement` | açık |  | ---------------- Duyuru ve ayarlar ---------------- | `router` |
| POST | `/api/agency-center/:agencyId/settings` | açık |  |  | `router` |
| GET | `/api/agency-center/:agencyId/people` | açık | agency_people | Ara: davet, asistan ve hoş geldin paketi sayfalarında kişi isim ya da ID ile bulunur, görülüp seçilir. | `router` |
| POST | `/api/agency-center/:agencyId/invite` | açık |  | Yayıncı daveti (ajans sahibi ya da asistan). | `router` |
| POST | `/api/agency-center/:agencyId/invites` | açık | agency_invites | Birden çok ID'ye davet ("," veya ";" ile ayrılmış). Her ID'nin sonucu ayrı döner. | `router` |
| GET | `/api/agency-center/:agencyId/invites` | açık |  |  | `router` |
| GET | `/api/agency-center/:agencyId/welcome-packs` | açık |  | Hoş geldin paketi: yeni ajansın yayıncılarına / müşterilerine verdiği süreli süs eşyaları (Coin içermez). | `router` |
| POST | `/api/agency-center/:agencyId/welcome-packs` | açık | agency_welcome_pack |  | `router` |
| POST | `/api/agency-center/:agencyId/invites/:requestId/cancel` | açık |  |  | `router` |
| GET | `/api/agency-center/:agencyId/assistants` | açık |  | ---------------- Asistanlar ---------------- | `router` |
| POST | `/api/agency-center/:agencyId/assistants/invite` | açık |  |  | `router` |
| POST | `/api/agency-center/:agencyId/assistants/:id/share` | açık |  |  | `router` |
| POST | `/api/agency-center/:agencyId/assistants/:id/remove` | açık |  |  | `router` |
| GET | `/api/agency-assistant/invites` | açık |  | Davet edilen kişi: bekleyen asistan davetleri ve yanıt. | `router` |
| POST | `/api/agency-assistant/invites/:id/respond` | açık |  |  | `router` |
| POST | `/api/agency-assistant/resign` | açık |  |  | `router` |
| GET | `/api/agency-center/:agencyId/transfers` | açık |  | ---------------- Transfer geçmişi ---------------- | `router` |
| GET | `/api/agency-center/:agencyId/invite-center` | açık |  | ---------------- Davet merkezi ---------------- | `router` |
| POST | `/api/agency-center/:agencyId/referrals` | açık |  | Yeni ajans önerisi (yönetici onaylayınca açılır; davet eden ajans olarak kaydedilir). | `router` |
| POST | `/api/agency-center/:agencyId/referrals/:id/cancel` | açık |  |  | `router` |

## modules/analytics/leaderboards.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/api/leaderboards/hourly` | 🔒 |  | saat bitince ödül alan ilk 10'dur. | `router` |
| GET | `/api/leaderboards/hourly/host/:userId` | 🔒 |  |  | `router` |
| GET | `/api/leaderboards/hourly/results` | 🔒 |  | Kapanmış saatlerin sonuçları (varsayılan: son kapanan saat) + seçilebilir son 24 saat. | `router` |
| GET | `/api/leaderboards/hourly/my-rewards` | 🔒 |  | Benim saatlik ödül geçmişim. | `router` |
| GET | `/api/leaderboards` | 🔒 |  | Kendine gönderilen hediyeler sıralamaya dahil edilmez (kendi kendine puan basmayı önlemek için). | `router` |

## modules/assets/assets.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/api/assets/manifest` | 🔒 |  | / Yani her açılışta sorulması bedava. | `router` |
| GET | `/api/media/key` | 🔒 | media_key | / deposunda saklar. Açık oturum ister; değiştirilmiş kopya olduğu anlaşılan uygulamanın oturumu kapanır (app_check.service.js). | `router` |
| POST | `/api/media/session` | 🔒 |  | / (HttpOnly) çerez. Başka siteden gelen istekte gönderilmez (SameSite=Strict). | `router` |
| DELETE | `/api/media/session` | 🔒 |  | Çıkışta çerez silinir. Token ister: sonraki yönlendiricilerin ortak oturum duvarı zaten bunu istiyor; açıkça yazıldı. | `router` |

## modules/auth/auth_social.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/api/auth/providers` | açık |  |  | `router` |
| POST | `/api/auth/oauth/start` | açık | oauth_start |  | `router` |
| GET | `/api/auth/oauth/:provider/callback` | açık | oauth_cb |  | `router` |
| POST | `/api/auth/oauth/poll` | açık | oauth_poll | Uygulama sonucu birkaç saniyede bir sorar. Tamamlandıysa oturum bir kez verilir ve istek silinir. | `router` |

## modules/auth/auth.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| POST | `/api/auth/register` | açık | register |  | `router` |
| POST | `/api/auth/register-phone` | açık | register | kimlik token'ını (idToken) gönderir; numara token'dan alınır. Yapılandırılmamışsa eskisi gibi kodsuz kayıt. | `router` |
| POST | `/api/auth/login` | açık | login |  | `router` |
| GET | `/api/auth/2fa` | 🔒 |  | Kendi hesabının 2FA'sını yönetir. Başkasınınkine dokunulamaz: `req.user.id` dışında kimlik alınmaz. | `router` |
| POST | `/api/auth/2fa/setup` | 🔒 | totp_setup |  | `router` |
| POST | `/api/auth/2fa/confirm` | 🔒 | totp_confirm |  | `router` |
| POST | `/api/auth/2fa/disable` | 🔒 | totp_disable |  | `router` |
| POST | `/api/auth/2fa/recovery` | 🔒 | totp_recovery |  | `router` |
| POST | `/api/auth/refresh` | açık | refresh | Erişim token'ını yeniler. Yenileme token'ı her seferinde değişir; uygulama yenisini saklamalıdır. | `router` |
| POST | `/api/auth/session` | 🔒 | session_upgrade | Eski (30 günlük) token ile giriş yapmış uygulama güncellenince cihaz oturumuna geçer; yeniden giriş gerekmez. | `router` |
| POST | `/api/auth/logout` | (isteğe bağlı) | logout | Çıkış: bu cihazın oturumu sunucuda da kapanır (erişim token'ının süresi dolmuş olsa bile yenileme token'ıyla). | `router` |

## modules/contracts/contracts.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/api/admin/contracts/templates` | 👑 |  |  | `adminRouter` |
| POST | `/api/admin/contracts/templates` | 👑 | contract_publish |  | `adminRouter` |
| GET | `/api/admin/contracts/acceptances` | 👑 |  |  | `adminRouter` |
| GET | `/api/admin/contracts/pending` | 👑 |  |  | `adminRouter` |
| GET | `/api/contracts` | 🔒 |  |  | `router` |
| GET | `/api/contracts/acceptances` | 🔒 |  |  | `router` |
| GET | `/api/contracts/:kind` | 🔒 |  |  | `router` |
| POST | `/api/contracts/:kind/accept` | 🔒 | contract_accept | Tek dokunuşla kabul (ajans ve bayi paneli; eski uygulama sürümlerinde yayıncı da). Gösterilen metnin özeti karşılaştırılır. | `router` |

## modules/dealers/dealer_api.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/dealer-api/docs` | açık |  |  | `router` |
| GET | `/dealer-api/v1/me` | açık |  |  | `router` |
| GET | `/dealer-api/v1/users/:userId` | açık |  |  | `router` |
| POST | `/dealer-api/v1/recharges` | açık |  |  | `router` |
| GET | `/dealer-api/v1/recharges/:clientOrderId` | açık |  |  | `router` |
| POST | `/dealer-api/v1/recharges/:clientOrderId/cancel` | açık |  |  | `router` |
| GET | `/dealer-api/v1/recharges` | açık |  |  | `router` |

## modules/dealers/dealer_topup_page.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/dealer-topup` | açık | dealer_topup_page |  | `router` |

## modules/dealers/dealers.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/api/dealer/me` | 🔒 |  |  | `router` |
| GET | `/api/dealer/stats` | 🔒 |  | Satış istatistiği (son 50 hareketten değil, sunucuda gerçek toplam): bugün / 7 gün / 30 gün, satış adedi ve alıcı sayısı. | `router` |
| GET | `/api/dealer/lookup` | 🔒 | dealer_lookup | Alıcıyı satıştan ÖNCE göster (yanlış kişiye Coin gitmesin — geri alınamaz): uygulamadaki ID ya da kullanıcı adı. | `router` |
| POST | `/api/dealer/sell` | 🔒 | dealer_sell | Bayi kendi bakiyesinden kullanıcıya Coin satar. Alıcı kullanıcı adı veya kimlik ile bulunur. | `router` |
| POST | `/api/dealer/self` | 🔒 | dealer_self | Kendine yükle (Yoho "Kendine yükle"): bayi stokundan kendi kullanıcı hesabına, anında. | `router` |
| GET | `/api/dealer/subs` | 🔒 |  | / Alt bayilerim: bakiye ve satış özeti. | `router` |
| POST | `/api/dealer/subs/:subId/transfer` | 🔒 | dealer_sub_transfer | / iki kez aktarım demektir; aynı anahtarla gelen ikinci istek ilkinin sonucunu döndürür. | `router` |
| GET | `/api/dealer/transactions` | 🔒 |  |  | `router` |
| GET | `/api/dealer/topup-packages` | 🔒 |  | Toptan paket listesi (bayi ekranı için). | `router` |
| POST | `/api/dealer/topup-requests` | 🔒 | dealer_topup | Yeni talep oluştur. | `router` |
| GET | `/api/dealer/topup-requests` | 🔒 |  | Bayinin kendi talep geçmişi. | `router` |
| GET | `/api/dealer/shop` | 🔒 |  | sipariş no. Ödeme doğrulanınca stok OTOMATİK yüklenir (yönetici onayı gerekmez; havale hariç). Bonus siparişte sabitlenir. | `router` |
| POST | `/api/dealer/orders` | 🔒 | dealer_order |  | `router` |
| GET | `/api/dealer/orders` | 🔒 |  |  | `router` |
| GET | `/api/dealer/orders/:orderNo` | 🔒 |  |  | `router` |
| POST | `/api/dealer/transactions/:id/cancel` | 🔒 | dealer_cancel |  | `router` |
| GET | `/api/dealer/finance` | 🔒 |  |  | `router` |
| GET | `/api/dealer/api-keys` | 🔒 |  |  | `router` |
| POST | `/api/dealer/api-keys` | 🔒 | dealer_api_key |  | `router` |
| DELETE | `/api/dealer/api-keys/:id` | 🔒 |  |  | `router` |
| GET | `/api/admin/dealer-shop` | 👑 |  |  | `shopAdminRouter` |
| PUT | `/api/admin/dealer-shop/packages/:code` | 🔑 |  |  | `shopAdminRouter` |
| POST | `/api/admin/dealer-shop/discount` | 🔑 |  | olmayan paket atlanır. Eski fiyatlar denetim kaydına yazılır (geri dönmek için aynı ekrandan eski oran girilir). | `shopAdminRouter` |
| DELETE | `/api/admin/dealer-shop/packages/:code` | 🔑 |  |  | `shopAdminRouter` |
| POST | `/api/admin/dealer-shop/methods` | 🔑 |  |  | `shopAdminRouter` |
| PATCH | `/api/admin/dealer-shop/methods/:id` | 🔑 |  |  | `shopAdminRouter` |
| DELETE | `/api/admin/dealer-shop/methods/:id` | 🔑 |  |  | `shopAdminRouter` |

## modules/emoji/emoji.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/api/emoji/noto/:code` | açık | emoji | ?still=1: zayıf telefonlar için tek karelik hâli (hareketlinin ilk karesi bazı emojilerde yarımdır). | `router` |
| GET | `/api/emoji/mic` | 🔒 |  | Panelden eklenen emojiler ve kişinin WIP seviyesi (kilitli emojiyi göstermek için). | `router` |

## modules/events/events.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/api/events` | 🔒 |  | Banner'lar ve sayfa başlığı için özet: hangi etkinlik açık, her birinin şimdiki lideri. | `router` |
| GET | `/api/events/:kind` | 🔒 |  |  | `router` |

## modules/families/families.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/api/families/rules` | 🔒 |  | Kurallar ve seviye tablosu (Aile kuralları / seviye sayfaları) | `router` |
| GET | `/api/families` | 🔒 |  |  | `router` |
| GET | `/api/families/mine` | 🔒 |  |  | `router` |
| GET | `/api/families/:familyId` | 🔒 |  |  | `router` |
| POST | `/api/families` | 🔒 | family_create |  | `router` |
| PATCH | `/api/families/:familyId` | 🔒 |  | Bilgileri Düzenle: aile adı (en fazla 12) ve aile bildirimi (en fazla 100) | `router` |
| PUT | `/api/families/:familyId/logo` | 🔒 |  | Kapak resmi (aile logosu) yükleme: ham bayt (png, jpeg, webp), en fazla 3 MB | `router` |
| PUT | `/api/families/:familyId/settings` | 🔒 |  | İstek Ayarları: başvuranın en düşük zenginlik (gönderme) seviyesi | `router` |
| POST | `/api/families/:familyId/join` | 🔒 | family_join | Aileye katıl: başvuru (yönetici onaylar). Seviye şartı ve kontenjan kontrol edilir. | `router` |
| POST | `/api/families/:familyId/join/cancel` | 🔒 |  | Başvuruyu geri çek | `router` |
| GET | `/api/families/:familyId/requests` | 🔒 |  | İstekler (yönetici) | `router` |
| POST | `/api/families/:familyId/requests/:userId/:action` | 🔒 |  |  | `router` |
| POST | `/api/families/:familyId/leave` | 🔒 |  |  | `router` |
| GET | `/api/families/:familyId/members` | 🔒 |  | Aile üyeleri: rol ve bu haftaki katkı | `router` |
| POST | `/api/families/:familyId/members/:userId/kick` | 🔒 |  |  | `router` |
| POST | `/api/families/:familyId/members/:userId/role` | 🔒 |  |  | `router` |
| POST | `/api/families/:familyId/transfer` | 🔒 |  |  | `router` |
| DELETE | `/api/families/:familyId` | 🔒 |  |  | `router` |
| GET | `/api/families/:familyId/rewards` | 🔒 |  | ---------- Coins ödülü (haftalık katkı) ve başkan indirimi ---------- | `router` |
| POST | `/api/families/:familyId/rewards/:tier/claim` | 🔒 |  | Haftalık ödülü al (aile başkanı; Coin başkana geçer) | `router` |
| POST | `/api/families/:familyId/cashback/claim` | 🔒 |  | Başkan indirimini al (kişisel harcama en az 10K olmalı) | `router` |
| GET | `/api/families/:familyId/chat` | 🔒 |  |  | `router` |
| POST | `/api/families/:familyId/chat` | 🔒 | family_chat |  | `router` |
| GET | `/api/families/:familyId/chat/unread` | 🔒 |  | Okunmamış aile mesajı sayısı (Mesajlar'daki rozet) ve okundu işareti. | `router` |
| POST | `/api/families/:familyId/chat/seen` | 🔒 |  |  | `router` |
| POST | `/api/families/:familyId/notice` | 🔒 | family_notice | Sahibin açık bir odası varsa bildirime eklenir: dokunan üye odaya girer. | `router` |

## modules/game_center/game_center.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/api/admin/game-center/games` | 👑 |  |  | `adminRouter` |
| POST | `/api/admin/game-center/games` | 👑 |  |  | `adminRouter` |
| PATCH | `/api/admin/game-center/games/:id` | 👑 |  |  | `adminRouter` |
| POST | `/api/admin/game-center/games/:id/status` | 👑 |  |  | `adminRouter` |
| POST | `/api/admin/game-center/games/:id/maintenance` | 👑 |  |  | `adminRouter` |
| GET | `/api/admin/game-center/games/:id/versions` | 👑 |  |  | `adminRouter` |
| POST | `/api/admin/game-center/games/:id/publish` | 🔑 |  |  | `adminRouter` |
| POST | `/api/admin/game-center/games/:id/rollback` | 🔑 |  |  | `adminRouter` |
| PUT | `/api/admin/game-center/games/:id/compliance` | 🔑 |  |  | `adminRouter` |
| GET | `/api/admin/game-center/games/:id/access` | 👑 |  | Yönetici acil durumda oyunu yine "Kapalı" durumuna alabilir (POST /games/:id/status). | `adminRouter` |
| PUT | `/api/admin/game-center/games/:id/access` | 🔑 |  |  | `adminRouter` |
| GET | `/api/admin/game-center/games/:id/access/history` | 👑 |  |  | `adminRouter` |
| GET | `/api/admin/game-center/users/lookup` | 👑 |  |  | `adminRouter` |
| GET | `/api/admin/game-center/categories` | 👑 |  |  | `adminRouter` |
| PUT | `/api/admin/game-center/categories` | 👑 |  |  | `adminRouter` |
| GET | `/api/admin/game-center/providers` | 👑 |  |  | `adminRouter` |
| PUT | `/api/admin/game-center/providers` | 👑 |  |  | `adminRouter` |
| GET | `/api/admin/game-center/providers/contract` | 👑 |  |  | `adminRouter` |
| POST | `/api/admin/game-center/providers/:id/health` | 👑 |  |  | `adminRouter` |
| POST | `/api/admin/game-center/providers/:id/catalog/validate` | 👑 |  |  | `adminRouter` |
| GET | `/api/admin/game-center/status` | 👑 |  |  | `adminRouter` |
| GET | `/api/admin/game-center/reports` | 👑 |  |  | `adminRouter` |
| GET | `/api/admin/game-center/reconcile` | 👑 |  |  | `adminRouter` |
| GET | `/api/admin/game-center/sessions` | 👑 |  |  | `adminRouter` |
| GET | `/api/admin/game-center/sessions/:id` | 👑 |  |  | `adminRouter` |
| POST | `/api/admin/game-center/sessions/:id/cancel` | 🔑 |  |  | `adminRouter` |
| GET | `/api/admin/game-center/ledger` | 👑 |  |  | `adminRouter` |
| GET | `/api/admin/game-center/events` | 👑 |  |  | `adminRouter` |
| POST | `/api/game-center/play/exchange` | açık | gc_exchange |  | `playRouter` |
| GET | `/api/game-center/play/me` | açık | gc_play_me |  | `playRouter` |
| POST | `/api/game-center/play/event` | açık | gc_play_event |  | `playRouter` |
| POST | `/api/game-center/play/end` | açık | gc_play_end |  | `playRouter` |
| POST | `/api/game-center/providers/:providerId/result` | açık | gc_provider |  | `providerRouter` |
| POST | `/api/game-center/providers/:providerId/ops` | açık | gc_provider_ops |  | `providerRouter` |
| GET | `/api/game-center/status` | 🔒 |  |  | `router` |
| GET | `/api/game-center/catalog` | 🔒 | gc_catalog |  | `router` |
| GET | `/api/game-center/live` | 🔒 | gc_live | Ana ekran: oyun oynanan herkese açık odalar + oyun başına oynayan sayısı (yalnız okuma, 10 sn önbellek). | `router` |
| GET | `/api/game-center/activities` | 🔒 | gc_acts |  | `router` |
| POST | `/api/game-center/activities/:id/launch` | 🔒 | gc_act_launch |  | `router` |
| GET | `/api/game-center/games/:id` | 🔒 |  |  | `router` |
| PUT | `/api/game-center/favorites/:id` | 🔒 | gc_fav |  | `router` |
| POST | `/api/game-center/sessions` | 🔒 | gc_create |  | `router` |
| POST | `/api/game-center/match` | 🔒 | gc_match |  | `router` |
| POST | `/api/game-center/open` | 🔒 | gc_open | Masasız oyun: dokununca doğrudan açılır (ziyaret oturumu + tek kullanımlık açılış). Bu adımda Coin hareketi yok. | `router` |
| GET | `/api/game-center/sessions/:id` | 🔒 | gc_session_view | ?rev=N: oturum o sürümden beri değişmediyse yalnız { unchanged: true, rev } döner (yoklama trafiği azalır). | `router` |
| GET | `/api/game-center/rooms/:roomId/session` | 🔒 |  |  | `router` |
| POST | `/api/game-center/sessions/:id/join` | 🔒 | gc_join |  | `router` |
| POST | `/api/game-center/sessions/:id/leave` | 🔒 | gc_leave |  | `router` |
| POST | `/api/game-center/sessions/:id/start` | 🔒 | gc_start | Gövde (isteğe bağlı; eski uygulama göndermez → anında başlar): { countdownSec: 0–10, requireReady: bool } | `router` |
| POST | `/api/game-center/sessions/:id/countdown/cancel` | 🔒 | gc_start |  | `router` |
| POST | `/api/game-center/sessions/:id/ready` | 🔒 | gc_ready |  | `router` |
| POST | `/api/game-center/sessions/:id/kick` | 🔒 | gc_kick |  | `router` |
| POST | `/api/game-center/sessions/:id/launch` | 🔒 | gc_launch |  | `router` |
| POST | `/api/game-center/sessions/:id/invite` | 🔒 | gc_invite |  | `router` |
| GET | `/api/game-center/invites` | 🔒 | gc_invites |  | `router` |
| POST | `/api/game-center/invites/:id/accept` | 🔒 | gc_join |  | `router` |
| POST | `/api/game-center/invites/:id/decline` | 🔒 | gc_invite_reply |  | `router` |
| GET | `/api/game-center/history` | 🔒 |  |  | `router` |
| GET | `/api/game-center/leaderboard` | 🔒 |  |  | `router` |

## modules/game_center/wallet_gateway/routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `(?) /wallet/contract` | açık |  |  | `adminRouter` |
| GET | `(?) /wallet/summary` | açık |  |  | `adminRouter` |
| GET | `(?) /wallet/tx` | açık |  |  | `adminRouter` |
| GET | `(?) /wallet/alerts` | açık |  |  | `adminRouter` |
| GET | `(?) /wallet/reconcile` | açık |  |  | `adminRouter` |
| POST | `(?) /wallet/reconcile/provider` | 🔑 |  |  | `adminRouter` |
| POST | `(?) /wallet/adjust` | 🔑 |  |  | `adminRouter` |
| POST | `(?) /providers/:id/wallet` | 🔑 |  |  | `adminRouter` |
| POST | `/api/game-center/wallet/:providerId/v2/:op` | açık | gc_wallet |  | `walletRouter` |

## modules/games/activities.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/api/admin/activities/access` | 👑 |  | İzinli kişiler: ID (public_id) ya da kullanıcı adıyla ekle, listele, kaldır. | `adminRouter` |
| POST | `/api/admin/activities/access` | 👑 |  |  | `adminRouter` |
| DELETE | `/api/admin/activities/access/:userId` | 👑 |  |  | `adminRouter` |
| GET | `/api/admin/activities` | 👑 |  |  | `adminRouter` |
| POST | `/api/admin/activities` | 👑 |  |  | `adminRouter` |
| PATCH | `/api/admin/activities/:id` | 👑 |  |  | `adminRouter` |
| POST | `/api/admin/activities/:id/game` | 👑 |  | Oyun zip'i yükle: sunucu güvenle açar, /games/<id>/v<N>/ altında yayınlar, bağlantıyı kendisi yazar. | `adminRouter` |
| DELETE | `/api/admin/activities/:id/game` | 👑 |  |  | `adminRouter` |
| DELETE | `/api/admin/activities/:id` | 👑 |  |  | `adminRouter` |
| GET | `/games/_sdk.js` | açık |  |  | `hostedGamesRouter` |
| GET | `/games/:id/:ver` | açık | game_files |  | `hostedGamesRouter` |
| GET | `/games/:id/:ver/*path` | açık | game_files |  | `hostedGamesRouter` |
| POST | `/api/activity-play/:id/me` | açık | activity_play |  | `playRouter` |
| POST | `/api/activity-provider/:id/user` | açık | activity_provider |  | `providerRouter` |
| POST | `/api/activity-provider/:id/balance` | açık | activity_provider |  | `providerRouter` |
| GET | `/api/activities/access` | 🔒 |  |  | `router` |
| GET | `/api/activities` | 🔒 |  |  | `router` |
| GET | `/api/activities/wallet` | 🔒 |  | normal cüzdan geçmişinde GÖRÜNMEZ (ayrı tutulur); kullanıcı etkinlik turlarını burada görür. | `router` |
| POST | `/api/activities/:id/launch` | 🔒 | activity_launch |  | `router` |

## modules/games/games.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/api/rooms/:roomId/game` | 🔒 | game_view | için). canManage: bu kişi oyun kurabilir mi. | `router` |
| GET | `/api/games/:id` | 🔒 | game_view | Tek bir oyun (bitmiş olsa da): sonuç ekranı ve sayfanın kendini yenilemesi için. Eller yalnızca sahibine gider. | `router` |
| POST | `/api/rooms/:roomId/games` | 🔒 | game_create | Oyun kurma: oda sahibi / yardımcı sahip / moderatör. Ücretsizdir, Coin hareketi yoktur. | `router` |
| POST | `/api/games/:id/join` | 🔒 | game |  | `router` |
| POST | `/api/games/:id/leave` | 🔒 |  |  | `router` |
| POST | `/api/games/:id/start` | 🔒 |  |  | `router` |
| POST | `/api/games/:id/cancel` | 🔒 |  |  | `router` |
| POST | `/api/games/:id/roll` | 🔒 | game_move |  | `router` |
| POST | `/api/games/:id/move` | 🔒 | game_move |  | `router` |
| POST | `/api/games/:id/tek/play` | 🔒 | game_move |  | `router` |
| POST | `/api/games/:id/tek/draw` | 🔒 | game_move |  | `router` |
| POST | `/api/games/:id/tek/pass` | 🔒 | game_move |  | `router` |
| POST | `/api/games/:id/tek/challenge` | 🔒 | game_move |  | `router` |

## modules/games/plugins.service.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/api/admin/plugins` | 👑 |  |  | `pluginAdminRouter` |
| POST | `/api/admin/plugins/upload` | 👑 |  |  | `pluginAdminRouter` |
| PATCH | `/api/admin/plugins/:id` | 👑 |  |  | `pluginAdminRouter` |
| POST | `/api/admin/plugins/:id/trust` | 👑 |  | iki adımlı doğrulamadan sonra 409 ile reddedilir (sözleşme: yetkisiz 403, 2FA'sız 403, olmayan paket 404). | `pluginAdminRouter` |
| POST | `/api/admin/plugins/:id/restart` | 👑 |  |  | `pluginAdminRouter` |
| DELETE | `/api/admin/plugins/:id` | 👑 |  |  | `pluginAdminRouter` |
| GET | `/api/admin/plugins/audit` | 👑 |  |  | `pluginAdminRouter` |

## modules/gifts/gifts.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/api/gifts` | 🔒 |  |  | `router` |
| GET | `/api/gifts/global/recent` | 🔒 |  | Uygulama açılışında şeridi doldurmak için son global hediyeler. | `router` |
| POST | `/api/rooms/:roomId/gifts/send` | 🔒 | gift | Dakikada 180 gönderim (saniyede 3): şanslı hediye combo'sunda hızlı dokunan kullanıcı "çok hızlı" uyarısına takılmasın. | `router` |

## modules/gifts/luckybag.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/api/lucky-bags/config` | 🔒 |  |  | `router` |
| GET | `/api/rooms/:roomId/lucky-bags` | 🔒 |  |  | `router` |
| POST | `/api/rooms/:roomId/lucky-bags` | 🔒 | lucky_send |  | `router` |
| POST | `/api/lucky-bags/:id/claim` | 🔒 | lucky_claim |  | `router` |
| GET | `/api/me/daily` | 🔒 |  | Günlük görevler | `router` |

## modules/messaging/chat.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| POST | `/api/rooms/:roomId/messages` | 🔒 | chat10s, chat1m |  | `router` |
| GET | `/api/rooms/:roomId/messages` | 🔒 |  |  | `router` |
| DELETE | `/api/rooms/:roomId/messages` | 🔒 | chat_clear | Sohbeti temizle: yalnızca oda sahibi, yardımcı sahip ve moderatör. | `router` |
| DELETE | `/api/rooms/:roomId/messages/:messageId` | 🔒 |  |  | `router` |
| POST | `/api/rooms/:roomId/members/:userId/chat-mute` | 🔒 | moderate | Sohbette susturma: 0 = susturmayı kaldır, en fazla 24 saat. | `router` |

## modules/messaging/friends.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/api/friends` | 🔒 |  | Arkadaş listesi | `router` |
| GET | `/api/friends/requests` | 🔒 |  | Bana gelen bekleyen istekler | `router` |
| POST | `/api/friends/request/:userId` | 🔒 | friendreq | Arkadaşlık isteği gönder (karşı taraf zaten istek göndermişse otomatik kabul olur) | `router` |
| POST | `/api/friends/accept/:userId` | 🔒 |  |  | `router` |
| POST | `/api/friends/decline/:userId` | 🔒 |  |  | `router` |
| DELETE | `/api/friends/:userId` | 🔒 |  | Arkadaşlıktan çıkar veya gönderdiğim bekleyen isteği geri çek | `router` |

## modules/messaging/messages.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/api/messages/unread-count` | 🔒 |  |  | `router` |
| GET | `/api/messages/alerts` | 🔒 |  |  | `router` |
| GET | `/api/messages/conversations` | 🔒 |  |  | `router` |
| GET | `/api/messages/with/:userId` | 🔒 |  | Konuşma geçmişi (en yeni 50, eskiden yeniye). Karşı tarafın mesajları okundu işaretlenir. | `router` |
| POST | `/api/messages/with/:userId/read` | 🔒 |  | Sohbet açıkken gelen mesajlar: yalnızca okundu işareti (geçmiş yeniden indirilmez). | `router` |
| DELETE | `/api/messages/with/:userId` | 🔒 |  | Konuşmayı sil: yalnızca benim tarafımda; o ana kadarki mesajlar bana görünmez (karşı taraf görmeye devam eder). | `router` |
| PUT | `/api/messages/image` | 🔒 | dm_image | Sohbete fotoğraf: önce yüklenir, dönen adres mesajla gönderilir. | `router` |
| POST | `/api/messages/with/:userId` | 🔒 | dm10s, dm1h | mesajın kendisi zaten direct_messages'ta durur). Anahtar göndermeyen eski uygulamalar eskisi gibi çalışır. | `router` |

## modules/moderation/image_review.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/api/admin/image-review` | 🛠 |  |  | `router` |
| POST | `/api/admin/image-review/:id/approve` | 🛠 |  |  | `router` |
| POST | `/api/admin/image-review/:id/remove` | 🛠 |  |  | `router` |

## modules/moderation/live_moderation.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/api/admin/live-violations` | 🛠 |  |  | `adminRouter` |
| POST | `/api/admin/live-violations` | 🛠 |  |  | `adminRouter` |
| POST | `/api/admin/live-violations/reports/:id/dismiss` | 🛠 |  |  | `adminRouter` |
| POST | `/api/admin/live-violations/:id/revoke` | 🛠 |  |  | `adminRouter` |
| POST | `/api/live-moderation/frame` | 🔒 | live_frame |  | `router` |
| GET | `/api/live-moderation/me` | 🔒 |  |  | `router` |

## modules/moderation/safety.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/api/blocks` | 🔒 |  | ---------------- Kullanıcı engelleme ---------------- | `router` |
| POST | `/api/blocks/:userId` | 🔒 | block |  | `router` |
| DELETE | `/api/blocks/:userId` | 🔒 |  |  | `router` |
| POST | `/api/reports` | 🔒 | report | ---------------- Şikâyet ---------------- | `router` |

## modules/moderation/screenshots.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/api/admin/screenshots` | 🛠 |  |  | `adminRouter` |
| POST | `/api/screenshots` | 🔒 | screenshot |  | `router` |

## modules/moderation/support.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/api/support/messages` | 🔒 |  | Kendi müşteri hizmetleri yazışmam (son 200). Okunmamış destek yanıtları okundu olur. | `router` |
| GET | `/api/support/unread` | 🔒 |  |  | `router` |
| POST | `/api/support/messages` | 🔒 | support10s, support1h |  | `router` |

## modules/moments/feed.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/api/banners` | açık |  | ---------- Banner'lar ---------- | `router` |
| GET | `/api/announcements` | 🔒 |  |  | `router` |
| GET | `/api/inbox-summary` | 🔒 |  | (users.inbox_seen); hiç açılmamış türde eski ortak okunma zamanı (announcements_seen_at) geçerlidir. | `router` |
| POST | `/api/inbox-summary/seen` | 🔒 |  | Kart açılınca o türün rozeti sıfırlanır; tür verilmezse (eski sürüm) hepsi. | `router` |
| GET | `/api/posts` | (isteğe bağlı) |  | ---------- Gönderi akışı ---------- | `router` |
| PUT | `/api/posts/image` | 🔒 | post_image |  | `router` |
| POST | `/api/posts` | 🔒 | post_create |  | `router` |
| DELETE | `/api/posts/:id` | 🔒 |  |  | `router` |
| POST | `/api/posts/:id/like` | 🔒 | post_like |  | `router` |
| DELETE | `/api/posts/:id/like` | 🔒 |  |  | `router` |
| GET | `/api/posts/:id/comments` | (isteğe bağlı) |  | En yeni 200 yorum, eskiden yeniye (200'ü geçen gönderide yeni yorumlar da görünsün). | `router` |
| POST | `/api/posts/:id/comments` | 🔒 | post_comment |  | `router` |

## modules/music/music.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/api/music/tracks` | 🔒 |  | Müzik kütüphanesi (yalnızca yönetici tarafından eklenen, lisansı kayıtlı parçalar). | `router` |
| POST | `/api/rooms/:roomId/music/upload` | 🔒 |  |  | `router` |
| POST | `/api/rooms/:roomId/music/reuse` | 🔒 | music_reuse | Aynı kişi aynı şarkıyı bu odaya son saatlerde yüklediyse dosya yeniden gönderilmez (süresi uzatılıp kullanılır). | `router` |
| GET | `/api/rooms/:roomId/music` | 🔒 |  |  | `router` |
| POST | `/api/rooms/:roomId/music/queue` | 🔒 | music_queue |  | `router` |
| DELETE | `/api/rooms/:roomId/music/queue/:itemId` | 🔒 |  |  | `router` |
| POST | `/api/rooms/:roomId/music/play` | 🔒 | music_ctl |  | `router` |
| POST | `/api/rooms/:roomId/music/pause` | 🔒 | music_ctl |  | `router` |
| POST | `/api/rooms/:roomId/music/seek` | 🔒 | music_ctl |  | `router` |
| POST | `/api/rooms/:roomId/music/next` | 🔒 | music_ctl |  | `router` |
| POST | `/api/rooms/:roomId/music/volume` | 🔒 | music_volume | Ses düzeyi: müziği çalan (yetkili) ayarlar; herkesin cihazında bu düzeyde çalar. | `router` |
| POST | `/api/rooms/:roomId/music/stop` | 🔒 | music_ctl |  | `router` |

## modules/payments/pay.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/pay/api/config` | açık | pay_config |  | `router` |
| POST | `/pay/api/code` | açık | pay_code |  | `router` |
| POST | `/pay/api/login` | açık | pay_login |  | `router` |
| POST | `/pay/api/logout` | açık | pay_login |  | `router` |
| GET | `/pay/api/me` | açık | pay_me |  | `router` |
| POST | `/pay/api/orders` | açık | pay_order |  | `router` |
| GET | `/pay/api/orders/:orderNo` | açık | pay_poll |  | `router` |
| POST | `/pay/callback/paytr` | açık |  | "OK" dönmezse PayTR tekrar dener. İmza geçersizse Coin yazılmaz. | `router` |

## modules/payments/payments_admin.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/api/admin/payments/status` | 👑 |  |  | `router` |
| GET | `/api/admin/payments/summary` | 👑 |  |  | `router` |
| GET | `/api/admin/payments/orders` | 👑 |  |  | `router` |
| GET | `/api/admin/payments/orders/:orderNo/events` | 👑 |  |  | `router` |
| POST | `/api/admin/payments/orders/:orderNo/confirm` | 🔑 | pay_confirm | Ödemeyi elle onaylamak Coin / bayi stoğu yazar: yalnızca işletme sahibi (Paket 1). Otomatik onaylar (PayTR, USDT) etkilenmez. | `router` |
| POST | `/api/admin/payments/orders/:orderNo/cancel` | 👑 |  |  | `router` |
| GET | `/api/admin/payments/unmatched` | 👑 |  |  | `router` |
| GET | `/api/admin/payments/incentives` | 👑 |  | Ek Coin oranı gelirden verilir: kademe ve kampanyayı yalnız işletme sahibi değiştirir (karar 11.7); okumak her yöneticiye açık. | `router` |
| PUT | `/api/admin/payments/tiers` | 🔑 |  |  | `router` |
| POST | `/api/admin/payments/campaigns` | 🔑 |  |  | `router` |
| PATCH | `/api/admin/payments/campaigns/:id` | 🔑 |  |  | `router` |
| DELETE | `/api/admin/payments/campaigns/:id` | 🔑 |  |  | `router` |

## modules/payments/play.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/api/billing/play/products` | 🔒 |  |  | `router` |
| POST | `/api/billing/play/verify` | 🔒 | play_verify |  | `router` |

## modules/relations/cp.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/api/cp/requests` | 🔒 |  | Bana gelen bekleyen ilişki davetleri | `router` |
| GET | `/api/cp/with/:userId` | 🔒 |  | Bir kişiyle yakınlık durumu | `router` |
| POST | `/api/cp/with/:userId/request` | 🔒 | cpreq | İlişki daveti (Coin ile). Karşı taraf aynı türde davet göndermişse doğrudan kabul edilir (bu durumda Coin alınmaz). | `router` |
| POST | `/api/cp/with/:userId/accept` | 🔒 |  |  | `router` |
| POST | `/api/cp/with/:userId/decline` | 🔒 |  | Gelen daveti reddet ya da gönderdiğim daveti geri çek: Coin gönderene iade edilir. | `router` |
| POST | `/api/cp/with/:userId/end` | 🔒 |  | İlişkiyi bitir (yakınlık puanı korunur) | `router` |
| GET | `/api/cp/wall/:userId` | 🔒 |  |  | `router` |
| GET | `/api/cp/wall/:userId/:kind` | 🔒 |  |  | `router` |

## modules/room_entry/room_entry.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/api/rooms/:roomId/entry` | 🔒 | room_entry |  | `router` |

## modules/rooms/livekit_webhook.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| POST | `/livekit/webhook` | açık |  | Gövde HAM okunur: imza, gövdenin baytları üzerinden doğrulanır (JSON ayrıştırıp yeniden üretmek imzayı bozar). | `router` |

## modules/rooms/mic_skins.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| POST | `/api/admin/mic-skins/gift` | 👑 |  |  | `adminRouter` |
| GET | `/api/mic-skins` | 🔒 |  | Tasarım listesi + kullanıcının hakkının bitiş zamanı. | `router` |
| POST | `/api/mic-skins/:key/buy` | 🔒 | mic_skin_buy | Coin ile satın al (varsa süre uzar). | `router` |

## modules/rooms/pk.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| POST | `/api/pk/challenge` | 🔒 | pk | Meydan okuma: yalnızca kendi odanızın sahibi başka bir odaya PK daveti gönderir. | `router` |
| POST | `/api/pk/:id/respond` | 🔒 | pk |  | `router` |
| POST | `/api/pk/:id/cancel` | 🔒 |  | Bekleyen daveti geri çek (davet eden) veya süren PK'yı erken bitir (iki oda sahibinden biri). | `router` |
| GET | `/api/rooms/:roomId/pk` | 🔒 |  |  | `router` |
| GET | `/api/pk/rooms` | 🔒 |  | PK için aday odalar: açık, PK'sı olmayan, gizli olmayan odalar. | `router` |
| POST | `/api/pk/:id/peer-token` | 🔒 | pk_peer | Uygulama bununla rakip yayına ikinci bir bağlantı açar; bölünmüş ekranın sağında rakip yayıncı görünür ve sesi duyulur. | `router` |
| POST | `/api/rooms/:roomId/room-pk` | 🔒 | pk |  | `router` |
| POST | `/api/room-pk/:id/start` | 🔒 | pk | "Başla": Hazırlanıyor durumundaki turu başlatır (3-2-1 ve VS animasyonu herkeste oynar). | `router` |
| POST | `/api/room-pk/:id/end` | 🔒 | pk |  | `router` |
| GET | `/api/rooms/:roomId/room-pk` | 🔒 |  |  | `router` |

## modules/rooms/rocket.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/api/admin/rocket/config` | 👑 |  |  | `adminRouter` |
| PUT | `/api/admin/rocket/config` | 👑 |  |  | `adminRouter` |
| PUT | `/api/admin/rocket/self-fuel` | 👑 |  |  | `adminRouter` |
| GET | `/api/admin/rocket/explosions` | 👑 |  |  | `adminRouter` |
| GET | `/api/rooms/:roomId/rocket` | 🔒 |  |  | `router` |

## modules/rooms/room_activities.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/room-activities` | açık | room_activities |  | `router` |

## modules/rooms/room_game_page.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/room-game/:game` | açık | room_game_page |  | `router` |

## modules/rooms/room_themes.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/api/admin/room-themes` | 👑 |  |  | `adminRouter` |
| PUT | `/api/admin/room-themes/image` | 👑 |  | Görsel yükle → otomatik boyutlandırılmış tam ekran + küçük resim adresleri (sonra oluştur/düzenle ile kaydedilir). | `adminRouter` |
| POST | `/api/admin/room-themes` | 👑 |  |  | `adminRouter` |
| PATCH | `/api/admin/room-themes/:key` | 👑 |  |  | `adminRouter` |
| DELETE | `/api/admin/room-themes/:key` | 👑 |  | Sil: katalogdan kalkar, açılışta yeniden eklenmez; kullanan odalar varsayılana döner. | `adminRouter` |
| POST | `/api/admin/room-themes/gift` | 👑 |  | Ödül: katalog teması hediye et (süre verilmezse temanın kendi süresi). | `adminRouter` |
| POST | `/api/admin/room-themes/custom/grant` | 👑 |  | Ödül: özel tema hakkı (kullanıcı kendi görselini yükler, onaydan sonra [days] gün kullanır). | `adminRouter` |
| GET | `/api/admin/room-themes/custom` | 👑 |  |  | `adminRouter` |
| POST | `/api/admin/room-themes/custom/:id/approve` | 👑 |  |  | `adminRouter` |
| POST | `/api/admin/room-themes/custom/:id/reject` | 👑 |  |  | `adminRouter` |
| GET | `/api/room-themes` | 🔒 |  | yardımcı sahibiyse haklar ODA SAHİBİNE göre hesaplanır (tema hakları odanın sahibine aittir). | `router` |
| POST | `/api/room-themes/:key/buy` | 🔒 | room_theme_buy |  | `router` |
| PUT | `/api/room-themes/custom/:id/image` | 🔒 | custom_theme_upload | Özel tema görseli (uygulama 9:16 kırpar; sunucu yine de 1080x1920'ye getirir). Sonra yönetim incelemesine girer. | `router` |

## modules/rooms/rooms_media.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| POST | `/api/rooms/:roomId/livekit-token` | 🔒 | livekit_token | ---------- LiveKit ---------- | `router` |

## modules/rooms/rooms_mic.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| POST | `/api/rooms/:roomId/mic/take` | 🔒 | mic | ---------- Mikrofon / koltuk ---------- | `router` |
| POST | `/api/rooms/:roomId/mic-emoji` | 🔒 | mic_emoji | Mikrofon emojisi: koltuktaki kişinin gönderdiği hareketli emoji koltuğunda birkaç saniye oynar (bkz. emoji.service.js). | `router` |
| GET | `/api/rooms/:roomId/mic/queue` | 🔒 |  | ---------- Mikrofon sırası ---------- | `router` |
| POST | `/api/rooms/:roomId/mic/queue` | 🔒 | mic_queue |  | `router` |
| DELETE | `/api/rooms/:roomId/mic/queue` | 🔒 |  |  | `router` |
| DELETE | `/api/rooms/:roomId/mic/queue/:userId` | 🔒 |  | Yetkili: mikrofon isteğini reddeder (kullanıcıyı sıradan çıkarır). | `router` |
| POST | `/api/rooms/:roomId/mic/leave` | 🔒 |  |  | `router` |

## modules/rooms/rooms_moderation.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| POST | `/api/rooms/:roomId/members/:userId/mic-off` | 🔒 | moderate |  | `router` |
| POST | `/api/rooms/:roomId/members/:userId/kick` | 🔒 | moderate | kapatılıp açılsa da sürer); oda sahibi / yardımcı sahip "Yönetici kayıtları"ndan kaldırabilir. | `router` |
| POST | `/api/rooms/:roomId/members/:userId/block` | 🔒 | moderate |  | `router` |
| DELETE | `/api/rooms/:roomId/blocks/:userId` | 🔒 | moderate | Yasağı kaldır: engelleme (süresiz) ve atılma (24 saat) yasağının ikisi de kalkar. | `router` |
| GET | `/api/rooms/:roomId/moderation` | 🔒 |  | susturma, mikrofondan indirme, rol). Kayıtlar kalıcı odaya aittir; oda kapatılıp açılsa da görünür. | `router` |
| POST | `/api/rooms/:roomId/seats/:index/lock` | 🔒 | moderate | Koltuk kilitle / aç (oda sahibi ve moderatörler). Dolu koltuk kilitlenirse oturan kişi koltuktan indirilir (yetki yeterliyse). | `router` |
| POST | `/api/rooms/:roomId/seats/:index/mute` | 🔒 | moderate | mikrofon açılmaz (uygulama kapatır) ve koltukta "susturuldu" işareti görünür. Boş koltuk da susturulabilir. | `router` |
| POST | `/api/rooms/:roomId/members/:userId/mic-invite` | 🔒 | mic_invite | Mikrofona davet: davet edilen kişi kabul ederse mic/take ile oturur. | `router` |
| POST | `/api/rooms/:roomId/members/:userId/role` | 🔒 | moderate |  | `router` |

## modules/rooms/rooms_scoreboard.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/api/rooms/:roomId/scoreboard` | 🔒 |  | ---------- Hediye sayı tahtası (mikrofon koltuğu başına) ---------- | `router` |
| POST | `/api/rooms/:roomId/scoreboard/start` | 🔒 | scoreboard_start | Sayı tahtası oturumu (Yoho): başlat / durdur / geçmiş. Oda sahibi, yardımcı sahip ve moderatör yönetir. | `router` |
| POST | `/api/rooms/:roomId/scoreboard/stop` | 🔒 | scoreboard_stop |  | `router` |
| GET | `/api/rooms/:roomId/scoreboard/history` | 🔒 |  |  | `router` |
| POST | `/api/rooms/:roomId/scoreboard/reset` | 🔒 | scoreboard_reset |  | `router` |

## modules/rooms/rooms.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/api/rooms/countries` | açık |  | ülkeler · Diğer (tüm dünya listesi). | `router` |
| GET | `/api/rooms` | (isteğe bağlı) |  |  | `router` |
| GET | `/api/rooms/mine` | 🔒 |  | Kayıtlı odalarım ve şu an açık olanlar. | `router` |
| POST | `/api/rooms` | 🔒 | room_create | setup gönderilmeyen eski istekler kayıtlı bilgilere dokunmaz (gövdedeki ad yok sayılır). | `router` |
| GET | `/api/rooms/:roomId/managers` | 🔒 |  | Oda yöneticileri (oda kapalıyken de kalıcı). Oda sahibi ilk sırada. | `router` |
| GET | `/api/rooms/favorites` | 🔒 |  | Oda kapanınca silindiği için favori "oda" değil "yayıncı"dır; yayıncı yeni oda açınca listede açık görünür. | `router` |
| GET | `/api/rooms/recent` | 🔒 |  |  | `router` |
| POST | `/api/rooms/hosts/:userId/favorite` | 🔒 | favorite |  | `router` |
| DELETE | `/api/rooms/hosts/:userId/favorite` | 🔒 |  |  | `router` |
| GET | `/api/rooms/hosts/:userId/favorite` | 🔒 |  |  | `router` |
| GET | `/api/rooms/:roomId` | 🔒 |  |  | `router` |
| POST | `/api/rooms/by-code` | 🔒 | room_code | Gizli odaya davet koduyla ulaşılır. Kaba kuvvet denemelerine karşı sıkı sınır vardır. | `router` |
| POST | `/api/rooms/:roomId/join` | 🔒 | room_join |  | `router` |
| PATCH | `/api/rooms/:roomId` | 🔒 | room_settings | Oda ayarları: ad, etiketler, şifre, sohbet açık/kapalı (oda sahibi ve yardımcı sahip). | `router` |
| PUT | `/api/rooms/:roomId/cover` | 🔒 | room_cover | Oda kapak fotoğrafı (oda sahibi / yardımcı sahip). | `router` |
| PUT | `/api/rooms/:roomId/background` | 🔒 | room_background | (PATCH themeImageUrl) uygulanır; adres yalnız yükleyenin kendi görseli olabilir. | `router` |
| DELETE | `/api/rooms/:roomId/staff/:userId` | 🔒 | moderate | Yönetici silme: odada olmasa da kalıcı yönetici listesinden çıkarır (yalnızca oda sahibi). | `router` |
| GET | `/api/rooms/:roomId/contributions` | 🔒 |  | (oda kapanıp açılınca liste sıfırlanmaz). | `router` |
| POST | `/api/rooms/:roomId/leave` | 🔒 |  |  | `router` |
| POST | `/api/rooms/leave-stale` | 🔒 | room_leave_stale | eski odada asılı kalmasın; sahibi olduğu oda içeride yönetici yoksa kapanır). Başka cihazda gerçekten odadaysa dokunulmaz. | `router` |
| POST | `/api/rooms/:roomId/close` | 🔒 |  |  | `router` |
| GET | `/api/rooms/:roomId/members` | 🔒 |  |  | `router` |
| POST | `/api/rooms/:roomId/heartbeat` | 🔒 | heartbeat | Uygulamadan düzenli gelen "oda açık" sinyali: üyeyi canlı tutar ve oda arada kapanmışsa istemciye hemen 404 döner. | `router` |

## modules/sdui/sdui.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/api/admin/sdui/options` | 🛠 |  | / yazmak yerine sunucudan okunur: iki liste birbirinden ayrı düşmez. | `adminRouter` |
| GET | `/api/admin/sdui/:screen` | 🛠 |  |  | `adminRouter` |
| PUT | `/api/admin/sdui/:screen` | 🛠 |  |  | `adminRouter` |
| POST | `/api/admin/sdui/:screen/enabled` | 🛠 |  | / önce kapatılır ve uygulama yerleşik düzenine döner. | `adminRouter` |
| POST | `/api/admin/sdui/:screen/rollback` | 🛠 |  |  | `adminRouter` |
| GET | `/api/sdui/:screen` | (isteğe bağlı) |  | / Sürüm ETag olarak gönderilir: düzen değişmediyse gövde hiç inmez. | `router` |

## modules/sdui/v2/sdui_v2.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/api/admin/sdui2/catalog` | 👑 |  | / kabul etmeyeceği düzenler kaydettirmeye çalışırdı. | `adminRouter` |
| GET | `/api/admin/sdui2/screens` | 👑 |  |  | `adminRouter` |
| GET | `/api/admin/sdui2/screens/:screenId` | 👑 |  |  | `adminRouter` |
| PUT | `/api/admin/sdui2/screens/:screenId/draft` | 👑 |  |  | `adminRouter` |
| GET | `/api/admin/sdui2/screens/:screenId/preview` | 👑 |  | / Sürüm parametresi önemli — "eski telefonda nasıl görünecek" sorusu ancak böyle yanıtlanır. | `adminRouter` |
| POST | `/api/admin/sdui2/screens/:screenId/publish` | 👑 |  |  | `adminRouter` |
| POST | `/api/admin/sdui2/screens/:screenId/rollout` | 👑 |  |  | `adminRouter` |
| GET | `/api/admin/sdui2/screens/:screenId/history` | 👑 |  |  | `adminRouter` |
| POST | `/api/admin/sdui2/screens/:screenId/rollback` | 👑 |  |  | `adminRouter` |
| GET | `/api/sdui/v2/:screenId` | (isteğe bağlı) |  | / her seferinde birkaç KB indirmek, yavaş bağlantıda açılışı geciktiren en sessiz sebeptir. | `router` |

## modules/store/store.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/api/store/coin-packages` | 🔒 |  | Yükleme Merkezi paketleri | `router` |
| GET | `/api/store/items` | 🔒 |  |  | `router` |
| POST | `/api/store/buy` | 🔒 | store_buy | Satın al (kendin için) veya "Gönder" (başka bir kullanıcıya hediye). Süre: ürünün gün sayısı; aynı ürün tekrar alınırsa süre uzar. | `router` |

## modules/system/system.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/api/app/config` | (isteğe bağlı) |  |  | `router` |
| GET | `/api/push/latest` | açık | push_poll | Herkese açık duyuru olduğu için giriş gerektirmez. [after]: telefonda gösterilen son bildirimin numarası. | `router` |
| POST | `/api/client-errors` | (isteğe bağlı) | client_errors | Giriş ekranındaki hatalar da gönderilebilsin diye oturum zorunlu değildir; IP başına sınırlıdır. | `router` |
| GET | `/api/legal/terms.json` | açık |  |  | `router` |
| GET | `/api/legal/privacy.json` | açık |  |  | `router` |
| GET | `/api/legal/child-safety.json` | açık |  |  | `router` |
| GET | `/api/legal/terms` | açık |  |  | `router` |
| GET | `/api/legal/privacy` | açık |  |  | `router` |
| GET | `/api/legal/child-safety` | açık |  |  | `router` |
| GET | `/api/legal/data-deletion` | açık |  |  | `router` |

## modules/users/checkin.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/api/checkin` | 🔒 |  |  | `router` |
| POST | `/api/checkin` | 🔒 | daily_checkin |  | `router` |

## modules/users/guardian.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/api/guardians/of/:userId` | 🔒 |  | Bir kişinin koruyucuları (sıralama) ve benim durumum | `router` |
| POST | `/api/guardians/of/:userId/join` | 🔒 | guardjoin | Koruyucu ol (Coin ile) | `router` |
| POST | `/api/guardians/of/:userId/leave` | 🔒 |  | Koruyuculuğumu bitir | `router` |
| POST | `/api/guardians/remove/:guardianId` | 🔒 |  | Profil sahibi bir koruyucusunu çıkarır | `router` |
| GET | `/api/guardians/mine` | 🔒 |  | Koruyuculuğum: koruyucularım ve koruduklarım | `router` |
| POST | `/api/guardians/show/:guardianId` | 🔒 |  | Profilde gösterilecek koruyucuyu seç (profil sahibi) | `router` |
| PUT | `/api/guardians/settings` | 🔒 |  | Koruyucu açık / kapalı | `router` |

## modules/users/inventory.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/api/inventory` | 🔒 |  |  | `router` |
| POST | `/api/inventory/equip` | 🔒 |  |  | `router` |
| POST | `/api/inventory/unequip` | 🔒 |  |  | `router` |
| GET | `/api/inventory/catalog/frames` | 🔒 |  |  | `router` |
| GET | `/api/inventory/catalog/entrance-effects` | 🔒 |  |  | `router` |

## modules/users/me.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/api/me` | 🔒 |  |  | `router` |
| PATCH | `/api/me` | 🔒 |  |  | `router` |
| GET | `/api/me/notifications/pending` | 🔒 |  | Uygulama kapalıyken gelenler: telefon açılınca son gösterilen numaradan sonrakiler alınır (en fazla 20). | `router` |
| GET | `/api/me/notifications` | 🔒 |  | Mesajlar → Bildirimler: son 7 günün bildirimleri, en yeni en üstte (sayfalı). | `router` |
| GET | `/api/me/notifications/unread` | 🔒 |  | Okunmamış bildirim sayısı (Mesajlar'daki rozet). | `router` |
| POST | `/api/me/notifications/seen` | 🔒 |  |  | `router` |
| POST | `/api/me/push-token` | 🔒 | push_token | Telefon bildirimi jetonu (uygulama kapalıyken bildirim). Cihaz oturumu olmayan eski giriş kaydedilmez. | `router` |
| GET | `/api/me/notify-prefs` | 🔒 |  |  | `router` |
| PUT | `/api/me/notify-prefs` | 🔒 |  |  | `router` |
| PUT | `/api/me/avatar` | 🔒 | avatar_upload |  | `router` |
| PUT | `/api/me/cover` | 🔒 | cover_upload |  | `router` |
| POST | `/api/me/password` | 🔒 | password |  | `router` |
| DELETE | `/api/me` | 🔒 | acct_delete | Mağaza kuralları gereği uygulama içinden hesap silme. | `router` |
| GET | `/api/me/sessions` | 🔒 |  | ---- Cihaz oturumları ("Oturumlarım") ---- | `router` |
| DELETE | `/api/me/sessions/:id` | 🔒 | session_revoke |  | `router` |
| POST | `/api/me/sessions/revoke-others` | 🔒 | session_revoke | geçersiz olur. Bu cihaz yeni bir erişim token'ı alır. | `router` |
| POST | `/api/me/app-check` | 🔒 | app_check | kapatılır. Hesaba dokunulmaz: kopyayı kuran kişi de mağdurdur, resmî uygulamayla girip devam eder. | `router` |
| POST | `/api/me/accept-terms` | 🔒 |  | Kullanıcı Sözleşmesi ve Gizlilik Politikası onayı (kayıtta ve metinler güncellenince). Sürüm ve zaman saklanır. | `router` |
| POST | `/api/me/kyc/request` | 🔒 |  |  | `router` |
| POST | `/api/me/diamonds/exchange` | 🔒 | diamond_exchange |  | `router` |
| GET | `/api/me/wallet` | 🔒 |  |  | `router` |
| GET | `/api/me/earnings/summary` | 🔒 |  |  | `router` |
| GET | `/api/me/earnings/history` | 🔒 |  | Canlı yayın geçmişi (video/sesli): mikrofonda geçirilen oturumlar ve o oturumda alınan elmas. | `router` |
| GET | `/api/me/levels` | 🔒 |  | Seviye Merkezi: kullanıcı seviyesi (gönderilen coin) ve yayıncı seviyesi (alınan elmas), 300 kademe. | `router` |
| GET | `/api/me/badges` | 🔒 |  | Kırmızı rozetler (yeni ziyaretçi, yeni takipçi, bekleyen arkadaş isteği). | `router` |
| POST | `/api/me/seen` | 🔒 |  | Liste açılınca rozet sıfırlanır. | `router` |
| GET | `/api/me/visitors` | 🔒 |  | Profil ziyaretçileri: son 7 gün, en son ziyaret eden en üstte. Liste WIP kademesine bağlı (viewVisitors). | `router` |

## modules/users/publisher.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| POST | `/api/publisher/status` | 🔒 | publisher_status | Durum: POST, çünkü telefonun kimliği gövdede gelir (adres satırında ve kayıtlarda görünmesin). | `router` |
| POST | `/api/publisher/challenge` | 🔒 | publisher_challenge |  | `router` |
| POST | `/api/publisher/device/email` | 🔒 | publisher_device_mail |  | `router` |
| POST | `/api/publisher/device/verify` | 🔒 | publisher_device_verify | Yeni cihazı bağla. method: totp / email / phone (güçlü doğrulama) ya da review (hiçbiri yok: yönetim inceler). | `router` |
| POST | `/api/publisher/appeal` | 🔒 | publisher_appeal |  | `router` |

## modules/users/users.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/api/users/search` | 🔒 | user_search | Gizli kullanıcılar aramada çıkmaz. | `router` |
| GET | `/api/users/:userId/card` | 🔒 |  | Oda içi profil kartı: "Yakın Arkadaşlarım" (bu kişiye en çok hediye gönderen 5 kişi) ve "Madalyalar" (rozetler). | `router` |
| GET | `/api/users/:userId` | 🔒 |  |  | `router` |
| POST | `/api/users/:userId/follow` | 🔒 | follow |  | `router` |
| DELETE | `/api/users/:userId/follow` | 🔒 |  |  | `router` |
| GET | `/api/users/:userId/followers` | 🔒 |  |  | `router` |
| GET | `/api/users/:userId/following` | 🔒 |  |  | `router` |

## modules/users/verify.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| POST | `/api/verify/phone/link` | 🔒 | phone_link | Giriş yapmış kullanıcı telefonunu SMS ile doğrular / bağlar (hesapta başka numara varsa yenisiyle değiştirilir). | `router` |
| POST | `/api/verify/email/send` | 🔒 | email_send | E-posta ekleme / doğrulama: koda gönder. | `router` |
| POST | `/api/verify/email/confirm` | 🔒 | email_confirm |  | `router` |
| POST | `/api/verify/reset/email/send` | açık | reset_email | Şifremi unuttum (e-posta): hesap var mı yok mu belli edilmez; her durumda aynı yanıt. | `router` |
| POST | `/api/verify/reset/email` | açık | reset_email_confirm |  | `router` |
| POST | `/api/verify/reset/phone` | açık | reset_phone | Şifremi unuttum (telefon): SMS kodu uygulamada Firebase ile doğrulanır. | `router` |

## modules/users/wip.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/api/wip/tiers` | 🔒 |  | Kademeler ve satın alınabilir paketler. | `router` |
| GET | `/api/wip` | 🔒 |  |  | `router` |
| POST | `/api/wip/purchase` | 🔒 | wip_buy | düşük seviye aktifken satın alınamaz. | `router` |

## modules/wallet/usd.routes.js

| Yöntem | Yol | Kimlik | ⏱ | Not | Router |
|---|---|---|---|---|---|
| GET | `/api/admin/usd` | 👑 |  |  | `adminRouter` |
| POST | `/api/admin/usd/withdrawals/:id/pay` | 🔑 |  | Gerçek para çıkışı: yalnız işletme sahibi (karar 11.4). Ret, parayı kullanıcıya geri verir; her yöneticiye açıktır. | `adminRouter` |
| POST | `/api/admin/usd/withdrawals/:id/reject` | 👑 |  |  | `adminRouter` |
| GET | `/api/admin/usd/withdrawals/:id/account` | 👑 | usd_account_view | Tam ödeme bilgisi (IBAN / adres): listelerde maskelidir; ödeme anında ayrı istenir ve her görüntüleme denetim kaydına yazılır. | `adminRouter` |
| GET | `/api/admin/usd/users/:userId` | 👑 |  |  | `adminRouter` |
| POST | `/api/admin/usd/adjust` | 🔑 |  | Fasulye (dolar yükümlülüğü) elle düzeltme yalnızca işletme sahibine aittir (Paket 1). | `adminRouter` |
| GET | `/api/usd/me` | 🔒 |  |  | `router` |
| GET | `/api/usd/dealers` | 🔒 |  |  | `router` |
| POST | `/api/usd/withdrawals` | 🔒 | usd_withdraw | tam hali yalnız tam yetkili admin'e, kayıt altına alınan ayrı uçtan (/api/admin/usd/withdrawals/:id/account) verilir. | `router` |
| POST | `/api/usd/withdrawals/:id/cancel` | 🔒 | usd_cancel |  | `router` |
| POST | `/api/usd/dealer-transfers` | 🔒 | usd_dealer | Bayiye gönderim: { dealerId, amountCents }. Anında işlenir ve geri alınamaz. | `router` |
| POST | `/api/usd/coin-exchanges` | 🔒 | usd_exchange | Anında işlenir ve geri alınamaz. | `router` |
