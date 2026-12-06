# TR Live — Kapsamlı Sistem Denetimi Teslim Raporu

Tarih: 5 Aralık 2026 · Dal: `ccr-80e047e0-denetim` (taban `357fb35` = `ccr-80e047e0-r0c4op`, ürün 2.163.7+144)
Üretime dağıtım, canlı veritabanı işlemi, bakiye değişikliği, DNS/Cloudflare/firewall değişikliği, mağaza gönderimi **yapılmadı**.
RNNoise çalışması bu dala karıştırılmadı (ayrı dal `ccr-80e047e0-r0c4op`, ayrı test APK'sı).

Statüler: **TAMAMLANDI** (test/kanıt var) · **DÜZELTİLDİ** (kod değişti, testi geçti) · **BLOKE** (dış erişim / cihaz /
kullanıcı kararı / canlı ortam izni gerekli) · **EKSİK** (yapılmadı).

---

## A. Genel durum

**Ne kadar tamam?** Uygulama işlevsel olarak geniş kapsamlı ve otomatik testlerle iyi korunuyor: backend 625 birim testi
(PostgreSQL ile 624+1 düzeltilen), 68 uçtan uca API testi, mobil 101 test, `flutter analyze` 0 hata/0 uyarı. Önceki
denetimlerin finans/yetki işleri (owner + 2FA, `finance_guard`, rol ayrımı, şifreli yedek) kodda ve testte yerinde.

**Bu denetimde bulunan ve düzeltilen gerçek hatalar**

| # | Öncelik | Sorun | Durum |
|---|---|---|---|
| 1 | P1 (finans) | Owner olmayan süper admin, haftalık etkinlik **Coin ödülünü** kazanan başına 100.000.000 Coin'e kadar ayarlayabiliyordu → dolaylı Coin üretimi ("Coin üretimi yalnız owner" kuralını deliyordu) | DÜZELTİLDİ `ee93acc` |
| 2 | P1 (finans paneli) | `GET /api/admin/finance/budgets` 2.163.1'den beri **her çağrıda SQL söz dizimi hatası** (WHERE, JOIN'den önce) → panel basım bütçesi kartları açılmıyordu | DÜZELTİLDİ `58f1a91` |
| 3 | P2 (test) | `reconcile.test.js` bütçe testi migration 128'den önce yazılmış, CI'da DB olmadığı için hep atlanıyordu (2. hatayı bu yüzden kimse görmedi) | DÜZELTİLDİ `58f1a91` + CI'da koşan e2e testi |
| 4 | P2 (mobil) | Özellik bayrakları yalnız açılışta/oda girişinde tazeleniyordu; panelden kapatılan bayrak uzun süre açık kalabiliyordu | DÜZELTİLDİ `be35635` |
| 5 | P3 (panel) | `npm run lint` yapılandırma hatasıyla hiç açılmıyordu (Next 16 düz alt yolları, kurulu 15) | DÜZELTİLDİ `0217f82` |
| 6 | P3 (mimari) | Backend modülleri arası bağımlılık denetimsiz; 25 modülden 21'i tek döngü | Güvenlik ağı eklendi `2a4bfab` (kötüleşmeyi engeller; döngü çözülmedi → EKSİK) |

**Yayına engel (kritik) konular**
1. Ses/müzik kalitesi ve RNNoise **gerçek telefonda ölçülmedi** (BLOKE: cihaz + dinleyici).
2. Canlı sunucu (A) ve OCI kaynakları **doğrulanamadı**: OCI/SSH erişimim yok (BLOKE).
3. Bu daldaki P1 finans düzeltmeleri canlıda değil (dağıtım kullanıcı onayı bekliyor).
4. Mağaza kurallarına uyum güncel kurallara karşı doğrulanmadı (BLOKE: Play Console / App Store Connect).

---

## B. Hibrit modül sistemi — **KISMEN TAMAMLANDI**

"Tamamlandı" ölçütleri ve kanıt:

| Ölçüt | Durum | Kanıt / eksik |
|---|---|---|
| Özellik bayrakları (yüzdelik yayın, izin/ret listesi, en düşük sürüm, platform, denetim kaydı, önbellek) | TAMAMLANDI | `backend/src/modules/system/feature_flags.service.js`, panel `admin/feature_flags`, testler |
| Mobilde güvenli varsayılan (bilinmeyen bayrak kapalı, ağ hatasında değer korunur) | TAMAMLANDI | `mobile/lib/hybrid/feature_flags/feature_flags.dart`, `test/feature_flags_test.dart` (CI geçti) |
| Bayrağın panelden kapatılınca uygulamaya ulaşması | DÜZELTİLDİ | öne gelince ≤1 dk'da bir tazeleme (`be35635`) |
| SDUI: şema doğrulama, sürüm uyumu, önbellek, zorunlu yerel geri dönüş ekranı | TAMAMLANDI | `sdui_v2.service.js` (`screenFor`, minAppVersion, filterTree), `SduiScreenView(fallback:)` |
| SDUI kapsamı | EKSİK | Planlanan 11 ekranın 3'ü + ana sayfa SDUI'de; 8 ekran yerel kodda |
| Hata izolasyonu (bir modül çökünce uygulama çökmesin) | TAMAMLANDI | `main.dart`: `FlutterError.onError`, `runZonedGuarded`, `ErrorWidget.builder`; `/api/client-errors` |
| WebView modülleri (izin listesi iki taraflı, köprü) | TAMAMLANDI | `hybrid/webview`, `hybrid/js_bridge`, `WebViewPolicy.applyConfig` |
| Backend modül sınırları | EKSİK | 25 modül, 109 modüller arası kenar, **21 modüllük döngü**. Bayraklar backend modüllerini açıp kapatmıyor (ayar anahtarlarıyla tek tek kapatılıyor: `luckyEnabled`, `cardGameEnabled`…) |
| Mobil katmanlama (core/shared/features) | EKSİK | Yalnız `features/live_rooms`; `room_screen` hâlâ çok büyük |
| Modül bağımlılık denetimi | DÜZELTİLDİ (ağ) | `backend/tools/module_graph.mjs` + `test/module_graph.test.js`: yeni modüller arası import ancak bilerek eklenir |

**Neden "tamamlandı" değil:** altyapı (bayrak, SDUI, geri dönüş, izolasyon) çalışır ve testli; ama modüller bağımsız
açılıp kapatılamıyor, backend modülleri döngüsel, SDUI kapsamı planın %27'si. Döngüyü tek seferde çözmek yeniden yazım
olur (kural dışı); güvenlik ağı ile kademeli çözüm önerilir.

---

## C. İki sunuculu mimari

Gerçek OCI / SSH erişimim **yok**. "Oracle A1.Flex 2 OCPU / 12 GB" bilgisi **doğrulanamadı**.

| # | Soru | Kod / belge | Gerçek kurulum | Canlı doğrulama |
|---|---|---|---|---|
| 1 | Mimari tasarım tamam mı? | **Evet** — `docs/IKI_SUNUCU_NIHAI_MIMARI.md` (sınır, tehdit modeli, mTLS+HMAC, outbox, idempotency, dört göz, P1–P17 testleri) | — | — |
| 2 | Backend kodu hazır mı? | **Hayır.** `FINANCE_MODE`, iç API, mTLS, outbox, B defteri, B yönetimi yok (aşama 4). Bu denetimde yalnız HMAC imza/tekrar koruması yapı taşı eklendi (`83990ca`, bağlı değil, 9 test) | — | — |
| 3 | A sunucusu hazır mı? | Tek sunucu kurulumu kodda hazır: `deploy/oracle/compose.yml` (postgres 18, backend/panel/web yalnız 127.0.0.1, livekit, caddy), `firewall.sh` (80/443/7881/7882u/5349/3478u, meta-veri engeli), `install.sh`, `update.sh` (sağlık kontrolü + geri dönüş) | BLOKE (erişim yok) | BLOKE |
| 4 | B sunucusu oluşturulmuş mu? | — | **Bilinmiyor / büyük olasılıkla hayır** (kodu yok); oluşturulmadı (onay gerekir) | BLOKE |
| 5 | Özel ağ ve güvenli iletişim | VCN/subnet/NSG/Bastion planı belgede; mTLS kodu yok; HMAC yapı taşı var | BLOKE | BLOKE |
| 6 | Veritabanı ve yedek | DB yalnız iç ağda (compose); rol ayrımı `db_roles.sql/sh` + test; şifreli yedek (AES-GCM, `backup_crypto.mjs`) + uzak kopya (rclone S3) + `restore_test.sh` | BLOKE (canlıda çalıştığı doğrulanamadı) | BLOKE |
| 7 | Servisler arası işleyiş test edildi mi? | Hayır (iç API yok). İmza sözleşmesinin birim testleri var (P10/P11 karşılığı) | — | — |
| 8 | Kalan işler | Aşama 1 (kota doğrulama, alan adı, bütçe uyarısı) → aşama 4 kodu → 5–10 (ağ, B kurulumu, P1–P17, prova taşıma, taşıma, anahtar yenileme). Kararlar: Pay As You Go, alan adı, 2 B yöneticisi, bakım penceresi | — | — |

---

## D. Müzik sistemi

### Ses akış şeması (koddan çıkarıldı)

```
 DJ telefonu                           Sunucu (A)                         Dinleyici telefonu
 ───────────                           ─────────                          ──────────────────
 dosya seç ──yükle (orijinal, dönüştürme yok,  ──► music_tracks (url, gain_db ← ffmpeg EBU R128, hedef -18 LUFS, yalnız kısar)
             mp3/m4a/aac/ogg/wav/flac ≤25 MB)      room_music (track, position_ms, status, volume)
 oynat/duraklat/ileri ─────────────────────────►   WebSocket "music" olayı ───────────────► MusicService.apply()
                                                                                              │ (60 sn'de bir tazeleme;
 DJ de AYNI yolu kullanır (yerel çalar)                                                       │  sapma >1500 ms ise atla)
                                                                                              ▼
                                         just_audio ── dosyayı HTTP'den indirir, YEREL çözer
                                                       düzey = kullanıcı × oda × parça kazancı × (biri konuşuyorsa 0,5)
                                                       ses yolu: oda açıkken voiceCommunication / speech (RoomAudio, panel `voiceAudioPath`)
                                                                                              ▼
                                                                                      hoparlör / kulaklık
 Mikrofon zinciri (AYRI):  mikrofon → WebRTC APM (AEC + NS/AGC; Dengeli profilde ses izolasyonu) → [RNNoise yalnız test APK'sı]
                           → Opus 64 kbps mono, DTX → LiveKit → diğerleri
```

**Önemli tespit:** Müzik LiveKit'e **gönderilmiyor**. Her telefon dosyayı kendisi çalıyor (sunucuyla eşzamanlı yerel
çalma). Koda göre müzik mikrofona karıştırılmıyor ve RNNoise/NS/AGC'den geçmiyor. Tek istisna akustik sızıntı:
hoparlörden çıkıp mikrofona giren müzik yankı giderici (AEC) tarafından silinmezse konuşma işlemesinden geçer.

### Kök neden (koddan; cihazda ÖLÇÜLMEDİ)

Olasılık sırasıyla adaylar:
1. **Görüşme ses yolu.** Oda açıkken müzik `voiceCommunication / speech` olarak çalınıyor. Bluetooth'ta bu, dar bantlı
   SCO/HFP bağlantısı (8–16 kHz) demek; müzik "telefon sesi" gibi boğuk duyulur. Hoparlör/kablolu kulaklıkta da üreticiye
   göre konuşma son işlemesi, mono ve görüşme ses düzeyi uygulanabilir. Belgedeki "kablolu kulaklıkta ve hoparlörde fark
   yoktur" iddiası doğrulanmamıştı; düzeltildi (`afd4978`).
2. **Düzey dalgalanması.** Biri konuştukça müzik −6 dB kısılıyor (900 ms bekleme, ~300 ms geçiş). Kalabalık odada sürekli
   inip çıkma "dalgalanma" olarak algılanabilir. Yüksek kayıtlı bir parça (−9 dB kazanç) konuşma sırasında toplam ≈ −15 dB
   çalar (birim testle sabitlendi).
3. **Akustik sızıntı.** AEC'nin müziği tanıması, cihazın donanım AEC'sinin görüşme yolundaki tüm çıkışı referans almasına
   bağlı. Yazılım AEC'ye düşen cihazlarda `just_audio` çıkışı referansta olmayabilir; sızan müzik NS/ses izolasyonuyla
   (RNNoise açıksa onunla da) bozulup diğerlerine "kesik yankı" olarak gider. Cihaz testi gerekir.
4. **Şarkı söyleyen konuşmacı.** Dengeli profilde NS + ses izolasyonu, mikrofona söylenen şarkıyı bozar. Bunun için "Hafif"
   profil var (tasarım gereği).

Örnekleme hızı/yeniden örnekleme: dosya cihazda çözülüyor, sunucu dönüştürme yapmıyor; LiveKit yolunda müzik yok.
Bu yüzden "sunucu üzerinden aktarılan müzik" bozulması bu mimaride oluşamaz.

### Ayrı müzik izi mi, eşzamanlı yerel çalma mı?

| | Eşzamanlı yerel çalma (bugün) | Ayrı LiveKit müzik izi (planlı, uygulanmadı) |
|---|---|---|
| Kalite | Dosyanın kendi kalitesi; stereo mümkün. Bozulma yalnız cihazın çıkış yolundan | 128 kbps stereo Opus; DJ'in yükleme hattına ve kayba bağlı |
| Ağ | Dinleyici başına bir kez dosya indirme | DJ sürekli yükler, SFU herkese dağıtır |
| Risk | Görüşme yolu boğukluğu | Yeni yayın mimarisi; konuşmacı başına yeni iz, kural dışı büyük değişiklik |

**Karar:** mimari doğru (en az değişiklik + en iyi kaynak kalitesi). Sorun çıkış yolunda. Cihaz ölçümü olmadan ses yolunu
değiştirmek, daha önce düzeltilen "kulaklıkta ses gelmiyor" ve "müzik yankısı" hatalarını geri getirebilir. Bu yüzden
varsayılan **değiştirilmedi**. Panelde zaten geri dönüş anahtarı var: `voiceAudioPath` kapatılırsa müzik medya yoluna (A2DP,
stereo) döner. Yeni APK gerekmez.

**Yapılan:** düzey kuralları saf fonksiyona ayrıldı + 6 birim testi (`music_level.dart`, `afd4978`, davranış aynı);
doğrulanmamış iddia düzeltildi. Önce/sonra ses kalitesi ölçümü **yok** (cihaz yok).

### Gerçek telefonda yapılması gerekenler (BLOKE)
1. Aynı parça × {hoparlör, kablolu, Bluetooth} × `voiceAudioPath` {açık, kapalı}: kayıt + dinleme (boğukluk, mono).
2. Hoparlörde müzik çalarken konuşan kişinin karşı tarafa giden sesi: müzik yankısı var mı (donanım AEC'li ve AEC'siz iki cihaz).
3. Kalabalık odada 10 dk: kısma dalgalanması rahatsız ediyor mu (gerekirse 0,5 → 0,7 kararı).
4. Bluetooth'ta `voiceAudioPath` kapalıyken: müzik ve konuşma aynı anda duyuluyor mu (SCO/A2DP çakışması).
5. RNNoise test APK'sında 2. madde tekrar.

---

## E. Diğer sistemler

| Alan | Durum | Not |
|---|---|---|
| Mobil | TAMAMLANDI (otomatik) / BLOKE (cihaz) | analyze 0 hata/0 uyarı (316 bilgi), 101 test (koltuk kuralları `seat_rules_test` dahil). Ekran akışları, bellek/pil/ANR gerçek cihazda ölçülmedi |
| Backend ve API | TAMAMLANDI | 625 birim, 68 e2e (yerel PG 16 ile 66 geçti, 2 yalnız `E2E_DB_ROLES=1`), CI e2e geçti (PG 18). İki P1 düzeltildi |
| WebSocket | TAMAMLANDI (kod+e2e) | Kimlik doğrulama, olay sıra numarası, tekrar bağlanma önceki işlerde var ve testli; yük altında WS ölçülmedi (EKSİK) |
| Veritabanı | TAMAMLANDI | 133 migration temiz DB'ye uygulandı; `pg_legacy_check` "TÜM GERÇEK-PG KONTROLLERİ GEÇTİ" |
| Finans | DÜZELTİLDİ | Owner-only uçlar (`requireOwner` + 2FA + `finance_guard`) yerinde; dolaylı Coin üretimi açığı kapatıldı (etkinlik ödülü). İş kuralı, oran, bakiye değişmedi |
| Paneller | DÜZELTİLDİ | `next build` geçiyor; lint onarıldı (0 hata, 15 uyarı); panel otomatik testi yok (EKSİK) |
| Güvenlik | Bkz. tablo aşağıda | |
| Performans | Ölçüldü (yalnız test ortamı) | Bkz. F |
| Mağaza/yasal | BLOKE | Gizlilik, şartlar, KVKK, çocuk güvenliği sayfaları ve hesap silme ucu var (e2e). Güncel Play/App Store kurallarına uyum doğrulanmadı |

**Güvenlik bulguları (önem sırasıyla)**

| Önem | Bulgu | Durum |
|---|---|---|
| Yüksek | Admin'in etkinlik ödülüyle dolaylı Coin üretmesi | DÜZELTİLDİ `ee93acc` |
| Orta | Panel bağımlılığı: `next@15.5.29` içindeki `postcss@8.4.31` (2 bildirim: XSS ve kaynak eşleme ile dosya okuma). Panel statik dışa aktarım; postcss yalnız derlemede kendi CSS'imizi işliyor → sömürülebilirlik düşük. Düzeltme Next 16 (büyük sürüm) ya da derleme doğrulamalı `overrides` | EKSİK (P3; denendi, kilit dosyası temiz güncellenmedi, geri alındı) |
| Düşük | Etkinlik ödülü korumasının veritabanı tetikleyicisi yok (yalnız uygulama katmanı). Diğer ekonomi ayarları `finance_guard` ile DB'de de korunuyor | EKSİK (migration gerekir → onay) |
| Bilgi | Depoda gizli anahtar yok (desen taraması 1115 dosya; yalnız `.env.example`). Backend `npm audit` 0. Üretimde JWT_SECRET zorunlu ve ≥32 karakter | TAMAMLANDI |
| Bilgi | Mobil yerel çökme/ANR toplama yok (yalnız Dart hataları `/api/client-errors`) | EKSİK (P3) |

---

## F. Test sonuçları

| Test | Sonuç | Ortam |
|---|---|---|
| flutter analyze | 0 hata, 0 uyarı, 316 bilgi | CI (Mobile, `83990ca`) |
| flutter test | 101 geçti | CI |
| Backend birim (`npm test`) | 625: 613 geçti + 12 DB'li atlandı → DB ile 624 geçti, 1 bayat test düzeltildi → 625/625 | yerel |
| Backend e2e | 68 test: 66 geçti, 0 hata, 2 atlandı (`E2E_DB_ROLES`) | yerel PostgreSQL **16**; CI'da PG 18 ile `83990ca`, `58f1a91` ve `a524fd3` geçti |
| Gerçek-PG kontrolleri (`test:pg`) | TÜMÜ GEÇTİ | yerel PG 16 |
| HMAC yapı taşı | 9/9 | yerel |
| Modül grafiği | 4/4 | yerel + CI |
| Panel | `next build` başarılı; `eslint` 0 hata / 15 uyarı | yerel |
| Güvenlik taraması | backend audit 0; panel audit 1 yüksek + 1 orta (postcss, derleme zamanı); gizli anahtar taraması temiz | yerel |
| Yük testi | 100 eşzamanlı kullanıcı, 60 sn (15 sn rampa): **9.172 istek, %0 hata, 117,5 istek/sn**. p95: `me` 15 ms, `room_list` 11 ms, `app_config` 2 ms, `register` 456 ms (bcrypt, beklenen) | **yalnız test ortamı**: 4 çekirdek/15 GB konteyner, aynı makinede PG 16, ağ gecikmesi yok. Üretim kapasitesi değildir; WebSocket ve hediye trafiği bu araçta yok |
| CI | Backend (birim Node 20/22 + e2e PG 18) ve Mobile, denetim dalının her itmesinde geçti (`be35635`, `83990ca`, `58f1a91`, `a524fd3`) | GitHub Actions |
| Gerçek cihaz | **YAPILMADI**: ses/müzik/RNNoise dinleme, Bluetooth, uzun süreli oda, pil/ısınma, ANR | BLOKE |

---

## G. Değişiklik kayıtları (dal `ccr-80e047e0-denetim`)

| Commit | Konu | Dosyalar | Test |
|---|---|---|---|
| `2a4bfab` | Modül bağımlılık güvenlik ağı | `backend/tools/module_graph.mjs`, `backend/test/module_graph.{test.js,json}` | 4 yeni |
| `be35635` | Bayraklar öne gelince tazelenir | `mobile/lib/hybrid/feature_flags/feature_flags.dart`, `mobile/lib/main.dart` | `mobile/test/feature_flags_test.dart` (4) |
| `afd4978` | Müzik düzey kuralları saf fonksiyon | `mobile/lib/services/{music_level,music_service,room_audio}.dart` | `mobile/test/music_level_test.dart` (6) |
| `83990ca` | Sunucular arası HMAC yapı taşı | `backend/src/infrastructure/internal_auth/hmac.js` | `backend/test/internal_auth_hmac.test.js` (9) |
| `0217f82` | Panel lint onarımı | `web/panel/eslint.config.mjs` + 5 `.tsx` (kesme işareti) | lint/build |
| `ee93acc` | Etkinlik Coin ödülü owner'da | `backend/src/modules/admin/admin_security.routes.js`, `.../events/weekly_events.service.js` | e2e 1 yeni |
| `58f1a91` | Bütçe listesi SQL + bayat test | `backend/src/modules/wallet/coin_budgets.service.js`, `backend/test/reconcile.test.js` | e2e 1 yeni |

APK / derleme: bu dalda APK üretilmedi. RNNoise test APK'sı ayrı dalda (`357fb35`, `rnnoise_test_apk.yml`).
**Geri alma:** her commit bağımsız; `git revert <commit>`. Migration yok; veri değişikliği yok.
`ee93acc` geri alınırsa owner olmayan admin yeniden Coin ödülü ayarlayabilir.

---

## H. Kalan işler

| İş | Statü |
|---|---|
| Etkinlik Coin ödülü owner'a bağlı | DÜZELTİLDİ |
| Bütçe listesi SQL hatası | DÜZELTİLDİ |
| Bayrak tazeleme | DÜZELTİLDİ |
| Panel lint | DÜZELTİLDİ |
| Modül döngüsü güvenlik ağı | TAMAMLANDI (döngünün çözülmesi EKSİK) |
| SDUI kalan 8 ekran | EKSİK |
| Backend modüllerinin bayrakla açılıp kapanması | EKSİK |
| Mobil katmanlama, `room_screen` bölme | EKSİK |
| İki sunucu aşama 4 kodu (iç API, mTLS, outbox, B defteri) | EKSİK (finans akışını değiştirir → onaylı ayrı iş) |
| OCI kota/kurulum doğrulama, B sunucusu, ağ | BLOKE (erişim + onay + ücret kararı) |
| Canlı A sunucusu, yedek ve geri yükleme provası doğrulaması | BLOKE (erişim) |
| Müzik/ses gerçek cihaz testleri (D bölümü listesi) | BLOKE (cihaz) |
| RNNoise test APK'sının telefonda denenmesi | BLOKE (kullanıcı) |
| Panel postcss bildirimi | EKSİK (P3) |
| Etkinlik ödülü için DB tetikleyicisi | EKSİK (migration → onay) |
| Mobil yerel çökme/ANR toplama | EKSİK (P3) |
| WebSocket ve hediye yük testi; üretim benzeri ortamda yük testi | EKSİK / BLOKE (staging yok) |
| Mağaza uyumu doğrulaması | BLOKE |
| Bu dalın üretime alınması | BLOKE (kullanıcı kararı) |

---

## I. Yayına hazırlık kararı: **SADECE TEST ORTAMINDA HAZIR**

Gerekçe: Kod, test ortamında tüm otomatik testleri geçiyor ve bulunan iki P1 finans hatası düzeltilip testlendi. Ama:
(1) ses/müzik kalitesi gerçek telefonda ölçülmedi, (2) canlı sunucu ve OCI durumu doğrulanamadı, (3) P1 düzeltmeleri canlıda
değil, (4) mağaza uyumu doğrulanmadı. Bu dördü kapanmadan "üretime hazır" denemez. Son karar kullanıcınındır.
