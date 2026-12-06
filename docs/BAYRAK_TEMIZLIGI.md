# Bayrak, test modu ve alternatif paket temizliği (2.164.3)

Amaç: normal kullanımda gereksiz kalan test bayraklarını ve geçici uygulamaları kaldırmak; güvenlik ve operasyon
kontrollerini korumak. Her kalem için önce kodda kim okuyor, eski yol nerede, hangi test/belge bağlı diye bakıldı.

## 1. Sunucu bayrakları (`feature_flags`)

| Bayrak | Kim okuyordu | Karar | Neden / etki |
|---|---|---|---|
| `webview_games` | Hiç kimse (yalnız 096'daki satır) | **Silindi** | Ölü bayrak. Panelde kafa karıştırıyordu. |
| `game_sdk_v2` | Hiç kimse | **Silindi** | Ölü bayrak. |
| `asset_bundles` | `asset_prefetch.dart` (eski yol `warmGifts` yanında) | **Silindi, özellik her zaman açık** | Sunucu ucu (`/api/assets/manifest`) var; liste alınamazsa/boşsa eski yola, inen dosyaların ≥%90'ı başarısızsa önceki listeye dönüş kodun içinde. Kapalı kaldığı için özellik fiilen test durumundaydı. Ölçülü bağlantıda yine hiçbir şey indirilmez. |
| `music_media_path` | `music_service.dart`, `music_level.dart` | **Silindi, müzik her zaman medya yolundan** | Karar sahibinin talimatı. `_playerKey/_wantKey/_rebindPlayer` ve ses yolu dinleyicileri sadeleşti. **Cihazda ölçülmedi.** |
| `sdui_home` | `sdui_engine.dart` (kapalıyken `layout()` hep null) | **Korundu, varsayılan AÇIK** | SDUI hatası tüm ana ekranı etkileyebilir; tek düğmeyle kapatma değerli. Kapalıyken panelden yayınlanan ekranlar hiç görünmüyordu (fiilen test durumu). Yayın ekran başına ayrıca kapılı: ekran yayınlanmadıkça hiçbir şey değişmez. |
| `game_center` | Sunucu kapısı + uygulama girişleri | **Korundu (açık)** | Coin'li özelliğin acil kapatma düğmesi. |
| `module_*` (dinamik) | `middleware/hybrid/module_gate.js` | **Korundu** | Modül bazlı acil kapatma; satır yoksa modül açık. |

Silinen satırların önceki hâli `feature_flag_audit`'e `delete` olarak yazılır (migration **140**). Geri alma:
`tools/sql/geri_al_140_flag_cleanup.sql`.

## 2. Derleme / sunucu mekanizmaları

| Kalem | Karar |
|---|---|
| `TRLIVE_RNNOISE` (Dart derleme bayrağı) | **Kaldırıldı.** Android'de her derlemede açık; kullanıcı kapatabilir (`ai_denoise`), cihaz yetişemezse kendiliğinden bırakılır. |
| `TEST_ONLY_FLAGS` / `TEST_ONLY_MAX_USERS` (sunucu) | **Kaldırıldı.** Kullanan bayrak kalmadı. Kısıt metinleri çeviri dosyasından da silindi. |
| `CHANNEL` (`direct` / `play`) | **Korundu.** Gerçek dağıtım kanalı (Play faturalama kuralları). |
| `API_URL` | **Korundu.** |
| Backend ortam değişkenleri (`STAFF_MFA_REQUIRED`, `OWNER_USER_IDS`, `FINANCE_DATABASE_URL`, ...) | **Korundu.** Güvenlik/operasyon ayarları; test modu değil. Backend'de test/mock/atlama kipi bulunamadı. |

## 3. Alternatif / test paketleri

| Kalem | Karar |
|---|---|
| `.github/workflows/rnnoise_test_apk.yml` (ayrı `com.trlive.tr_live.rnnoisetest` APK'sı) | **Silindi.** Kullanıcıya ayrı test uygulaması verilmez. |
| `mobile/yerel/trlive_voice/tools/test_apk.py` | **Silindi** (yalnız o iş akışı kullanıyordu). |
| `docs/RNNOISE_TEST_APK_KURULUM.md` | **Silindi.** Eski raporlardaki atıflar tarihîdir. |
| `voice_engine.yml` "RNNoise=true APK" adımı | **Bayraksız ana uygulama derlemesine** çevrildi; APK denetimi (kütüphane, model SHA) aynen sürüyor. |
| Game Center oyun başına `test` durumu | **Korundu.** Yayın öncesi owner kontrolü; varsayılan hiçbir şeyi açmaz. |
| Ludo/TEK/Game Center örnek oyun (Refleks) | Yayınlanmadı; ayrı alan adı gerekir. |

## 4. Kilit
`backend/test/flag_cleanup.test.js`: kaldırılan bayraklar kodda geri gelirse, uygulamada `sdui_home`/`game_center` dışında
bayrak okunursa, derleme bayrağı ya da test APK'sı geri gelirse kırılır.

## 5. Açık riskler
- Müzik medya yolu ve RNNoise **fiziksel cihazda denenmedi**. Bluetooth'ta görüşme bağlantısı (SCO) açıkken müzik bazı
  telefonlarda susabilir ya da hoparlöre gidebilir. Müzik yolu için artık sunucudan kapatma yok; yeni APK gerekir.
- `asset_bundles` yolu gerçek CDN ve gerçek telefonda denenmedi; geri dönüşler kodda ve testte.
