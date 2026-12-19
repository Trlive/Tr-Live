# TR Live — Medya mühendisliği denetimi ve kapasite raporu (v2.179.0 üzerine)

Tarih: 2026-12-19 · Dal: `ccr-80e047e0-denetim` · Temel: v2.179.0 (ses zinciri v2.163.6 ile aynı; RNNoise bayrak arkasında, varsayılan KAPALI)

Statüler birbirinin yerine kullanılmadı:
**ANALİZ EDİLDİ** (kaynak koddan incelendi) · **UYGULANDI** (kod/ayar değişti) · **DERLENDİ** · **OTOMATİK TEST EDİLDİ** ·
**SİMÜLASYONDA DOĞRULANDI** (yerel makinede gerçek WebRTC trafiğiyle) · **FİZİKSEL CİHAZDA DOĞRULANDI** · **ÜRETİMDE DOĞRULANDI** · **BEKLİYOR**.

Bu çalışmada **hiçbir madde fiziksel cihazda veya üretimde doğrulanmadı.** Telefon erişimi yok; canlı sunucuya bağlanılmadı.

---

## 1. Mevcut mimari ve teknik durum — ANALİZ EDİLDİ

| Katman | Gerçek durum (kaynak) |
|---|---|
| Mobil | Flutter; `livekit_client 2.14.0`, `flutter_webrtc 1.6.3`, Android WebRTC m150 (`webrtc-sdk 150.7871.04`) |
| Yerel ses | `mobile/yerel/trlive_voice` (C + JNI): RNNoise yakalama sonrası işlemcisi — yalnız `trlive_ai_noise_suppression` bayrağı açıkken |
| Sunucu | Node.js; LiveKit anahtarı `backend/src/infrastructure/livekit/livekit.js` (15 dk ömür, `canPublishData:false`, koltuk/susturma kuralı `publish_policy.rules.js`) |
| SFU | `livekit-server v1.13.11`, tek makine (Oracle A1, 2 OCPU / 12 GB; aynı makinede PostgreSQL + Node + Caddy). Tek UDP port 7882, TCP 7881, isteğe bağlı TURN/TLS 5349 (`deploy/oracle/install.sh`) |
| Olaylar | Oda olayları kendi WebSocket'imizden; LiveKit veri kanalı kullanılmıyor |

Medya akışı: Mikrofon → Android `VOICE_COMMUNICATION` kayıt (donanım AEC/NS, API ≥ 29) → WebRTC APM (AEC3, AGC, NS, HPF) →
[bayrak açıksa RNNoise, WebRTC NS kapanır] → Opus 64 kbps (tasarruf modunda 32), DTX açık, RED açık (SDK varsayılanı) → LiveKit SFU →
dinleyici jitter buffer (WebRTC NetEq) → çözücü → çıkış (kulaklık/BT otomatik yönlendirme: `HeadsetAudio`, arama sırasında `CallGuard`).

## 2. Ses mühendisliği — ANALİZ EDİLDİ (+ önceki görevde OTOMATİK TEST EDİLDİ / SİMÜLASYONDA DOĞRULANDI)

- **Tek NS motoru:** Bayrak kapalıyken yalnız WebRTC/donanım NS; açıkken RNNoise çalışır ve WebRTC NS kapatılır (`Denoiser.applyNow`, `trackRecreated`). İki motor üst üste çalışmaz. *(OTOMATİK TEST EDİLDİ: `mobile/test/denoiser_flag_off_test.dart`, `denoiser_toggle_test.dart`)*
- **Tek AÇIK/KAPALI anahtar:** 3 seviyeli sistem geri getirilmedi.
- **Boğukluk / seviye düşmesi:** v2.179.0'da varsayılan zincir v2.163.6 ile aynı. Ölçüm: `docs/SES_KALITESI_GERI_YUKLEME.md` (gerçek m150 APM, masaüstü). *(SİMÜLASYONDA DOĞRULANDI — telefonda dinleme BEKLİYOR)*
- **Müzik:** konuşmada −6 dB kısma yok; müzik bağımsız (`RoomAudio`).
- **Yönlendirme senaryoları** (hoparlör, ahize, kablolu, BT, BT mikrofon, telefon araması, arka plan, ekran kilidi, başka uygulama sesi, izin değişimi, oda değişimi, yeniden katılım): kod yolları mevcut (`HeadsetAudio`, `CallGuard`, `RoomAudio.systemSilent`, `didChangeAppLifecycleState`). **FİZİKSEL CİHAZDA BEKLİYOR.**
- Bu görevde ses zincirinde **değişiklik yapılmadı** (talimat: ölçmeden çalışan zinciri bozma).

## 3. Görüntü ve video mühendisliği — ANALİZ EDİLDİ

| Konu | Durum (kaynak: `room_livekit.dart`, LiveKit 2.14.0) |
|---|---|
| Kamera | 540p varsayılan; canlıda güçlü cihaz (FxLoad tier 2) 720p; HD seçeneği 1080p (yalnız tier 2 + canlı + kullanıcı onayı); tasarruf modunda 360p |
| Bit hızı | Canlı: 1080p 3000 kbps @30, 720p 2000 kbps @25, 540p 1300 kbps @25 |
| Kodek | VP8 (SDK varsayılanı), simulcast açık, `dynacast` + `adaptiveStream` açık |
| Arka plan | Görüntülü odada arka plana geçince görüntü aboneliği/kamera durur, dönünce açılır (ses sürer) |
| Güzellik filtresi | Her kare telefonda işlenir; 540p seçiminin gerekçesi bu |

H.264 donanım kodlamaya geçiş CPU/pil kazandırabilir ama bazı Android kodlayıcılarda simulcast sorunları bilinir; **cihaz testi olmadan uygulanmadı (BEKLİYOR).**

## 4. LiveKit/WebRTC optimizasyonu — ANALİZ EDİLDİ

- **Opus/DTX/RED:** 64 kbps, DTX açık, RED açık (2.14.0'da `red ?? true`). Uygun; değiştirilmedi.
- **Yeniden bağlanma:** SDK kendi deneme dizisi (`defaultRetryDelaysInMs`) + uygulama düzeyinde 2/4/8/15 sn geri çekilme (`_scheduleLkRetry`); `duplicateIdentity`, `participantRemoved`, `roomDeleted` ayrı ele alınıyor.
- **Ağ geçişi (Wi-Fi ↔ mobil):** 2.14.0 ICE adaylarını bir kez toplar; geçişte ICE yeniden başlatmayı bekler. `livekit_client 2.15.0` (2026-12-04) sürekli aday toplamayı varsayılan yapıyor, ancak aynı sürüm `zeroPlayoutDelay`'i ve tek PeerConnection'ı da varsayılan açıyor — bunlar ses davranışını değiştirir. **Yükseltme bu görevde yapılmadı; ayrı, cihaz testli bir iş olarak BEKLİYOR.** 2.14.0'da bu ayarı geçirmenin yolu yok (`RTCConfiguration` alanı içermiyor).
- Önceki görevde düzeltilen kök neden korunuyor: `[controller]` hatası (ikincil FlutterEngine'lerin `sharedSingleton`'ı ezmesi → `WebRtcLookup`).

## 5. Native Android/iOS entegrasyonu — ANALİZ EDİLDİ / iOS BEKLİYOR

- Android: `MainActivity.kt` v2.163.6 ile aynı; `trlive_voice` JNI köprüsü ve RNNoise ARM64 derlemesi önceki görevlerde DERLENDİ ve OTOMATİK TEST EDİLDİ (C/JNI testleri).
- iOS: depoda `mobile/ios` klasörü yok; RNNoise eklentisinin iOS tarafı yok. **iOS desteği derlenmedi, test edilmedi — BEKLİYOR.**

## 6. Backend ve SFU kapasitesi — UYGULANDI + SİMÜLASYONDA DOĞRULANDI

Araç: `tools/livekit_load/` (livekit-cli v2.20.2 yük üreticisi, gerçek WebRTC/Opus trafiği), sunucu canlıyla aynı sürüm ve port ayarı.
Ortam: 4 vCPU x86 kapsayıcı, yerel ağ (kayıp/jitter yok), yük üreticisi ve sunucu aynı makinede. Ham sonuç: `tools/livekit_load/sonuclar.json`.

| Senaryo | Alınan iz | Kayıp | Sunucu CPU (1 çekirdeğin %'si, medyan / tepe) | Sunucu RAM |
|---|---|---|---|---|
| 10 mikrofon + 100 dinleyici | 1000/1000 | %0 | 13,6 / 15,8 | ≤ 438 MB |
| 10 mikrofon + 300 dinleyici | 3000/3000 | %0 | 99 / 114 | 1,15 GB |
| 3 konuşan + 600 dinleyici | 1800/1800 | %0 | 72 / 88 | 1,33 GB |
| 10 mikrofon + 600 dinleyici | 6000/6000 | %0,154 | 115 / 133 | 2,19 GB — **güvenilmez** (test makinesi doydu) |
| **ESKİ** `deploy/livekit.yaml` (port aralığı 50000–50100), 10 + 100 | **400/1000** | — | 100 dinleyicinin **60'ı bağlanamadı** | — |

**Bulunan ve düzeltilen hata (UYGULANDI, SİMÜLASYONDA DOĞRULANDI):** Genel kurulum dosyası `deploy/livekit.yaml` UDP medyayı 101 portluk
aralıktan veriyordu; ölçümde ~40 katılımcıdan sonra yeni bağlantılar kuruldu­ğunda başarısız oldu. Dosya canlı Oracle kurulumundaki gibi
tek UDP porta (7882) çevrildi; `deploy/ufw.sh` de 7882/udp açacak şekilde güncellendi. **Canlı Oracle kurulumu (`deploy/oracle/`) zaten
tek port kullanıyor; canlı sunucu bu değişiklikten etkilenmez.**

**10 mikrofon + 1500 dinleyici: ÇALIŞTIRILAMADI (BEKLİYOR).** Bu makine 600'de doydu. Ölçülen eğilimden kaba öngörü (ölçüm değil):
en kötü durumda (10 kişi sürekli konuşuyor) ~5 çekirdek / ~5 GB; canlı sunucu 2 OCPU ve aynı makinede veritabanı da var.
Sonuç: **mevcut tek sunucu 1500 dinleyicili odayı en kötü durumda kaldırmaz.** Bu ölçek için LiveKit'in ayrı ve daha güçlü bir
makineye (veya birden çok düğüme) taşınması ve orada aynı testin tekrarı gerekir — altyapı ve maliyet kararı sizde.

Sunucu tarafı diğer bulgular (ANALİZ EDİLDİ): anahtar ömrü 15 dk ve sunucu yeniliyor; veri kanalı yetkisi kapalı; webhook ile izinsiz yayın kesiliyor.

## 7. CPU/RAM/ağ performansı — ANALİZ EDİLDİ / BEKLİYOR

- Sunucu: yukarıdaki tablo (SİMÜLASYON).
- Telefon CPU/RAM/pil/ısı: ölçüm araçları mevcut (`MediaStats` getStats özeti: bit hızı, RTT, jitter, kayıp, FPS, kalite kısıtı). **Telefonda ölçüm BEKLİYOR.**

## 8. Önceki ve sonraki sürüm karşılaştırması

| Alan | v2.179.0 | Bu çalışma sonrası |
|---|---|---|
| Uygulama (APK) | — | **Değişmedi** (Dart/Kotlin/C kodu değişmedi) |
| Ses zinciri | v2.163.6 ile aynı | Aynı |
| Genel kurulum `deploy/livekit.yaml` | 101 portluk aralık (≈40+ kişide bağlantı hatası) | Tek UDP port 7882 |
| Canlı Oracle kurulumu | Tek port | Aynı (değişmedi) |
| Kapasite ölçümü | Yoktu | `tools/livekit_load` + ölçüm tablosu |

## 9. Düzeltilen hatalar ve değiştirilen dosyalar — UYGULANDI

- `deploy/livekit.yaml` — `port_range_start/end` → `udp_port: 7882` (gerekçe ve ölçüm yorumda)
- `deploy/ufw.sh` — `50000:50100/udp` → `7882/udp`
- `tools/livekit_load/` (yeni) — `main.go`, `calistir.sh`, `test.yaml`, `README.md`, `sonuclar.json`
- `docs/MEDYA_MUHENDISLIGI_RAPORU.md` (bu belge), `CHANGES.md`

Migration yok. Canlı sunucu/veritabanı değişmedi.

## 10. Gerçek test sonuçları

- Yük testleri: bölüm 6 (SİMÜLASYONDA DOĞRULANDI).
- Ses zinciri testleri (önceki görev, v2.179.0): denoiser/audio_profile Flutter testleri 29/29; backend `npm test` 754 test, 738 geçti, 0 başarısız, 16 atlandı; PR #10 CI: analyze, dependencies, unit (20) ve unit (22) başarılı.
- Bu görevde uygulama kodu değişmediği için Flutter/backend testleri yeniden çalıştırılmadı.

## 11. Henüz çözülemeyen sorunlar

1. 1500 dinleyici kapasitesi: tek 2 OCPU sunucu yetmez (öngörü); ayrı LiveKit makinesi gerekir.
2. Ağ geçişinde daha hızlı toparlanma: SDK 2.15.0 yükseltmesi gerekir (ses davranışını değiştiren varsayılanlarla birlikte gelir).
3. RNNoise kalabalıkta konuşmayı da kısıyor (önceki ölçüm); varsayılan kapalı tutuluyor.
4. iOS: yok.

## 12. Fiziksel cihazda doğrulanması gerekenler — BEKLİYOR

1. Sessiz oda, fan/klima, kalabalık ortamda AÇIK ve KAPALI ses kalitesi (dinleyerek).
2. Hoparlör / ahize / kablolu / Bluetooth geçişleri ve BT mikrofonu.
3. Odadayken telefon araması gelmesi ve bitmesi.
4. Wi-Fi ↔ mobil veri geçişinde sesin kaç saniyede döndüğü.
5. 30 dk oda: ısı, pil, ses kesilmesi.
6. Görüntülü odada 540p/720p/1080p akıcılık ve güzellik filtresi CPU yükü.

## 13. Sonraki teknik öncelikler

| Öncelik | İş | Not |
|---|---|---|
| P0 | Büyük odalar planlanıyorsa LiveKit'i ayrı makineye almak ve orada 1500 dinleyici testini tekrarlamak | Altyapı kararı |
| P1 | `livekit_client` 2.15.0 yükseltmesi (sürekli ICE toplama, daha hızlı yeniden bağlanma); `zeroPlayoutDelay`/tek PC varsayılanlarını bilinçli seçmek | Cihazda A/B gerekli |
| P1 | Cihazda yönlendirme ve ağ geçişi testleri (bölüm 12) | Cihaz gerekli |
| P2 | H.264 donanım kodlama denemesi (görüntülü odalar) | Cihaz gerekli |
| P3 | iOS platformu | Ayrı proje |

## 14. v2.181.0 eki — ağ geçişi, ayrı medya sunucusu, 1000 dinleyici

| Konu | Durum |
|---|---|
| Wi-Fi ↔ mobil geçişte sürekli ICE toplama (`mobile/lib/services/rtc_config.dart`, oda + Video PK) | UYGULANDI, DERLENDİ, OTOMATİK TEST EDİLDİ (3 test). Telefonda ağ geçişi: BEKLİYOR |
| livekit_client 2.15.0 + flutter_webrtc 1.7.0 | Ayrı deney dalı `ccr-80e047e0-deney-livekit-2.15`; analyze temiz, 250/250 test. Ana dala ALINMADI (cihazda üstünlük kanıtı yok) |
| zeroPlayoutDelay / tek PeerConnection | ANALİZ EDİLDİ: 2.14'te yok; 2.15'te yalnız `LiveKitClient.initialize` ile açılır, uygulama çağırmıyor → kapalı. Cihaz A/B'si olmadan açılmayacak |
| Ayrı SFU sunucusu (`deploy/livekit-sfu/`, `install.sh` LIVEKIT_EXTERNAL_*) | UYGULANDI, OTOMATİK TEST EDİLDİ (9 test); üretilen yapılandırma gerçek livekit-server 1.13.11 ile (Redis'li ve Redis'siz) başlatıldı. Üretim: BEKLİYOR |
| 3 mikrofon + 1000 dinleyici | SİMÜLASYONDA DOĞRULANDI: 3000/3000 iz, %0 kayıp, 100 Mbps, sunucu medyan 0,83 çekirdek, 2,2 GB (yük üreticisi aynı makinede, makine sınırda) |
| 10+1000, 10+1500, 3+1500 | BEKLİYOR: ayrı yük makinesi gerekir (komutlar README'de) |

1500 kişilik oda tahmini (ölçülen iz başı maliyetten doğrusal; doğrulanmadı): 3 konuşmacı ≈ 4500 iz, ~450 Mbps,
~1,5 çekirdek, ~3,5 GB; 10 konuşmacı ≈ 15000 iz, ~1,5 Gbps, ~5 çekirdek, ~4–5 GB. Önerilen ayrı SFU: 8 çekirdek /
16 GB, ≥2 Gbps. Bir oda tek SFU düğümünde yaşar; Redis yalnız farklı odaları düğümlere dağıtır.
