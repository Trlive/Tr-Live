# Ses kalitesi geri yükleme ve regresyon analizi (v2.179.0)

Durum etiketleri: **ANALİZ EDİLDİ / UYGULANDI / OTOMATİK TEST EDİLDİ / SİMÜLASYONDA ÖLÇÜLDÜ / CİHAZDA DOĞRULANMADI**.
Bu belgedeki hiçbir ölçüm telefonda ya da dinleme testiyle yapılmadı.

## 1. Kaliteli sesin bulunduğu sürüm

**v2.163.6, commit `f65169b` (2026-12-05)** — gürültü engelleme çalışmalarının ilk commit'i olan `f68c8a0`
("M2: Merkezi 3 ses profili") öncesindeki son sürüm. (ANALİZ EDİLDİ)

O sürümün mikrofon zinciri (kaynak koddan):
- Kayıt: flutter_webrtc 1.6.3 varsayılanı — `VOICE_COMMUNICATION`, tek kanal, telefonun donanım AEC + NS'si (destekleniyorsa).
- WebRTC işleme (m150 APM): yankı giderme + otomatik ses düzeyi (AGC1) açık. Gürültü engelleme AÇIK (varsayılan) iken
  WebRTC NS + düşük frekans süzgeci + tık bastırma da açık.
- Yayın: Opus 64 kbps (tasarrufta 32 kbps), DTX açık.
- Yapay zekâ motoru yok, çalışma anında işleme ayarı değişikliği yok, yerleşik NS'ye uygulama dokunmuyor.

Bugünle karşılaştırma: SDK sürümleri (livekit_client 2.14.0, flutter_webrtc 1.6.3, WebRTC 150.7871.04), MainActivity ses
kodu, yayın ayarları ve yakalama seçenekleri **aynı**. Değişen tek şey yapay zekâ gürültü engelleme yolu.

## 2. Sesi bozan değişiklikler

| Commit | Değişiklik | Etki |
|---|---|---|
| `708b79a` (v2.164.2) | Yapay zekâ (RNNoise) varsayılan AÇIK | Gürültü engelleme AÇIK iken WebRTC NS kapatılıp yerine RNNoise konuyor |
| `037cb62`, `68d9fd7` | Tek anahtar; çalışma anında WebRTC işleme ayarı + yerleşik NS açma/kapama | Oda girişinde ve anahtar değişiminde işleme zinciri değişiyor |
| `f049999` (v2.178.3) | `[controller]` düzeltmesi | Yapay zekâ motoru telefonda **ilk kez gerçekten çalıştı**. Önceki sürümlerde telefon fiilen v2.163.6 zinciriyle çalışıyordu |

Ölçüm (aşağıda): RNNoise zinciri (B), v2.163.6 zincirine (A) göre konuşmanın kendisini **2,1–5,3 dB** daha fazla kısıyor,
bozulmayı (SI-SDR) **2,3–4,1 dB** artırıyor, kalabalıkta çıkış düzeyini **1,5 dB** düşürüyor ve **14 ms** ek gecikme ekliyor.
Kullanıcının "ses boğuldu / kısıldı" şikâyetiyle uyumlu. (SİMÜLASYONDA ÖLÇÜLDÜ)

## 3a. v2.180.0 güncellemesi: bayraklar kaldırıldı, tek anahtar (UYGULANDI, OTOMATİK TEST EDİLDİ, CİHAZDA DOĞRULANMADI)

Ürün sahibinin kararı: tek anahtar "Gürültü engelleme". WebRTC gürültü bastırması **her zaman kendiliğinden açık**
(v2.163.6 zinciri, A). Anahtar yalnız yapay zekâyı (RNNoise) açar; açıkken WebRTC NS'nin yerine geçer (iki NS üst
üste çalışmaz). Varsayılan KAPALI, tercih cihazda kalıcı. Anahtar KAPALI iken zincire hiç dokunulmaz (A ile birebir).
- Sunucu bayrakları kaldırıldı: `trlive_ai_noise_suppression`, `trlive_smart_music_preservation`, `trlive_spatial_audio`
  (migration 156, denetim kaydıyla; geri alma `tools/sql/geri_al_156_ses_bayraklari.sql`).
- Müzik koruma yapay zekâ açıkken kendiliğinden; 3D ses kablolu/USB kulaklıkta kendiliğinden (anahtar yok).
- Acil kapatma derleme anahtarlarıyla kalır (`TRLIVE_AI_NOISE_SUPPRESSION`, `TRLIVE_SMART_MUSIC_PRESERVATION`,
  `TRLIVE_SPATIAL_AUDIO`, varsayılan açık).
- Aşağıdaki 3. bölüm v2.179.0 durumunu anlatır (tarihçe).

## 3. Yapılan düzeltme — v2.179.0 (tarihçe)

- Yeni sunucu bayrağı `trlive_ai_noise_suppression`, **varsayılan KAPALI**. Migration 149 bayrağı kapalı ve %0 olarak ekler (satır varsa dokunmaz;
  geri alma: `tools/sql/geri_al_149_ai_noise_flag.sql`). Sunucuda anahtar yoksa da kapalı sayılır. Kapalıyken:
  - yapay zekâ motoru başlatılmaz, mikrofon kancası takılmaz;
  - oda girişinde mikrofon izine çalışma anında işleme ayarı uygulanmaz;
  - telefonun yerleşik NS'sine dokunulmaz; müzik koruma motoruna çağrı gitmez;
  - gürültü engelleme anahtarı v2.163.6'daki gibi çalışır (iz yeni ayarla yeniden başlatılır);
  - durum satırı gösterilmez, açıklama yapay zekâ vaat etmez.
- Bayrak açılırsa (panelde, önce seçili test hesapları) yapay zekâ önceki gibi tek NS olarak çalışır.
- Dosyalar: `mobile/lib/services/denoiser.dart`, `mobile/lib/screens/room/room_livekit.dart`,
  `mobile/lib/screens/room/room_admin.dart`, `mobile/lib/services/audio_profile.dart`,
  `mobile/test/denoiser_flag_off_test.dart` (yeni), `mobile/test/denoiser_toggle_test.dart`.
- C motoru ve Android eklentisi DEĞİŞMEDİ.

## 4. A/B/C ölçümü (SİMÜLASYONDA ÖLÇÜLDÜ — masaüstü x86_64, telefon değil)

Araç: gerçek WebRTC m150 APM (Android AAR ile aynı kaynak damgası) + cihazdaki C motoru
(`tools/audio_eval/abc_regresyon.py`, sonuç `sonuclar/regresyon_v2.179.0.json`). Konuşma: LibriSpeech, etkin konuşma
-26 dBFS. Telefonun donanım NS/AEC'si simülasyonda YOK (A'da WebRTC yazılım NS'si kullanıldı).

| Senaryo | Zincir | Gecikme | Konuşma bileşeni | Çıkış düzeyi | STOI | eSTOI | SI-SDR | Aralarda gürültü |
|---|---|---|---|---|---|---|---|---|
| Sessiz oda | A v2.163.6 | 15 ms | -1,2 dB | -17,8 dBFS | 0,985 | 0,974 | -8,8 | -4,9 dB |
| | B RNNoise | 29 ms | -3,3 dB | -17,9 dBFS | 0,987 | 0,976 | -11,1 | -8,5 dB |
| Fan (SNR 10) | A | 15 ms | -1,0 dB | -18,1 dBFS | 0,921 | 0,847 | -8,2 | -9,9 dB |
| | B | 29 ms | -3,5 dB | -18,1 dBFS | 0,943 | 0,863 | -11,0 | -7,6 dB |
| Kalabalık (SNR 10) | A | 15 ms | -1,1 dB | -17,9 dBFS | 0,847 | 0,696 | -8,7 | +3,2 dB |
| | B | 29 ms | -6,4 dB | -19,4 dBFS | 0,883 | 0,754 | -12,8 | +2,8 dB |

- Kırpılma: hiçbir zincirde anlamlı değil (A'da AGC sınırlayıcısı tepeyi 0 dBFS'de tutuyor, oran < 0,00005).
- Frekans kaybı (4–8 kHz, konuşma bölümleri, 1–2 kHz'e göre): A ile B arasında fark ≤ 0,1 dB (sessiz/fan/kalabalık).
  Boğukluk algısı frekans kaybından değil, konuşma bileşeninin kısılması ve bozulmadan (SI-SDR) geliyor.
- Kalabalık: iki motor da arka plandaki insan sesini bastıramıyor (aralarda gürültü artıyor; AGC yükseltiyor). Bu,
  açık kaynak modellerin bilinen sınırı.
- B'nin üstün olduğu yer: STOI/eSTOI gürültüde biraz daha yüksek; klavye gibi anlık seslerde belirgin daha iyi.
- **C** (orijinal zincir + RNNoise, tek NS): simülasyonda B ile aynı zincirdir (yerleşik NS simüle edilemiyor).
  Ek olarak RNNoise'a konuşmada bant kazancı alt sınırı (-20/-15/-10 dB) denendi: konuşma bileşeni değişmedi
  (-3,3 dB), aralardaki bastırma azaldı. Kaliteyi geri getirmediği için **uygulanmadı**.

**Karar:** varsayılan zincir A (v2.163.6). RNNoise yalnız bayrakla, seçili hesaplarda, cihazda dinlenerek denenecek.

## 5. Dinleme

Simülasyon çıktıları (giriş, A, B) WAV olarak kullanıcıya ayrıca gönderildi. Ben dinleyemem; dinleme karşılaştırması
YAPILMADI.

## 6. Cihazda doğrulanması gerekenler (CİHAZDA DOĞRULANMADI)

1. v2.179.0 kurulduktan sonra gürültü engelleme AÇIK iken ses v2.163.6 dönemindeki gibi mi (doğallık, yükseklik).
2. AÇIK/KAPALI değiştirirken mikrofonun bir an kesilmesi (v2.163.6 davranışı; iz yeniden başlatılıyor).
3. Bayrak seçili bir test hesabında açılırsa: yapay zekâ ile/yapay zekâsız aynı odada A/B dinleme.
