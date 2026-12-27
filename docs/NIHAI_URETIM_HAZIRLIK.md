# TR Live — Nihai üretim hazırlık raporu

Tarih: 2026-12-19 · Dal: `ccr-80e047e0-denetim` (= `tr-live-security-hardening`), PR #10 → `main`
Sürüm: **2.182.0+177** (backend 2.182.0). Canlıdaki sürüm: `main`'deki 2.178.3 (PR #9). PR #10 birleşmedi.

> Bu rapor üretim onayı değildir. Karar aşağıdaki ölçülebilir kanıtlara göre verildi. Hukuki uygunluk teknik denetimle
> kanıtlanamaz.

Durum etiketleri:
- **D1** — tamamlandı ve doğrulandı (test/ölçüm)
- **D2** — kodlandı; telefon/canlı ortam doğrulaması eksik
- **D3** — kısmen
- **D4** — yok / çalışmıyor

## 1. Mimari ve sürüm (kaynaktan doğrulandı)

| Parça | Gerçek değer | Kanıt |
|---|---|---|
| Mobil | Flutter 3.50.3 (CI), paket `com.trlive.tr_live`, kalıcı imza (SHA-256 `A40D…EB49`) | `mobile/pubspec.yaml`, `apk_build.yml` |
| Backend | Node.js, Express 5, tek süreç + PostgreSQL 18 | `deploy/oracle/compose.yml` |
| Medya | LiveKit sunucu v1.13.11 (aynı makinede); istemci livekit_client 2.14.0 / flutter_webrtc 1.6.3 | `compose.yml`, `pubspec.lock` |
| Ayrı medya sunucusu | Kurulum hazır (`deploy/livekit-sfu/`), **varsayılan kullanılmıyor** | `deploy/livekit-sfu/` |
| Dağıtım | `main` → sunucu kendisi çeker (`update.sh`), önce şifreli yedek, sağlık kontrolü, geri dönüş | `deploy/oracle/update.sh` |
| İkinci sunucu (finans B) | İç API altyapısı kodda (`FINANCE_MODE=local`), sunucu **yok** | §12 |

## 2. Doğrulanmış sistemler (D1)

| Alan | Kanıt |
|---|---|
| A. Finans çekirdeği: tekil işlem kimliği, idempotency, atomik işlem, mutabakat (Coin, Elmas, Fasulye, bayi stoğu) | CI PostgreSQL testleri (reconcile, finance_infra, dealer_payments, gateway, idor/authz), commit e5a2b31 yeşil |
| Ticari oranlar koddakiyle aynı: hediye 1 Coin = 1 Elmas, bozdurma 5 Elmas = 1 Coin | `gifts.routes.js` (`creditOf`), `me.routes.js:365`, `docs/EKONOMI.md` |
| B. Müzik konuşmada kısılmıyor (−6 dB ducking geri gelmedi); yalnız hediye efekt sesleri kısılıyor | `music_level.dart:22`, `room_audio.dart:71`, `music_level_test.dart` |
| B. Tek gürültü engelleme anahtarı (WebRTC NS hep açık, anahtar = RNNoise) | 2.180.0, mobil testler |
| B. Koltuk sayıları 2/5/8/9/12/15/20 sunucuda destekleniyor (ayrıca 4/6/25/30) | `rooms.service.js:11` `SUPPORTED_SEATS` |
| C. Güvenlik denetimi: 6 bulgu, 3'ü düzeltilip test edildi | `docs/security/SECURITY_FINDINGS.md` |
| D. Varlık koruması: korumalı medya, süreli imzalı adres, saatlik sınır, APK'da 162/162 görsel şifreli, kurcalama kilidi | `docs/security/VARLIK_KORUMA.md`, CI derle-ve-kur |
| E. Şifreli yedek → boş veritabanına geri yükleme → **199 tablo birebir aynı** (bugün, güncel şema, 155 migration) | `tools/yedek_geri_yukleme_provasi.sh`, aşağıda §5 |
| F. Moderasyon: şikâyet, engelleme, odadan atma, hesap ve IP yasağı, oda kapatma (yönetici); 18 yaş sınırı (doğum tarihi 18 altıysa reddediliyor), hesap silme | `safety.routes.js`, `admin` `/users/:id/ban`, `/rooms/:id/close`, `me.routes.js:111`, `account_delete.service.js` |
| H. Alarmlar: API hata oranı, veritabanı havuzu, gecikme, mutabakat farkı/durması, ödenmeyen hak ediş + **bugün eklenen** ses sunucusu ve toplu indirme | `alerts.service.js`, `alerts_media_pg.test.js` |
| J. Release imzası kalıcı; aynı anahtarla üzerine kurulum CI'da denendi | CI `derle-ve-kur` |

## 3. Eksikler (öncelikli)

### P0 — üretimi engelleyen (hepsi kod dışı)
| # | Eksik | Neden P0 | Kim |
|---|---|---|---|
| P0-1 | **Telefonda duman testi yapılmadı**: giriş, oda, ses A/B (gürültü engelleme açık/kapalı), hediye/çerçeve/efekt görünümü (şifreli görseller + korumalı medya), satın alma ekranı | Ses ve görsel değişikliklerinin gerçek cihazda doğru çalıştığına dair kanıt yok | Sen (APK 2.182.0) |
| P0-2 | **Canlı veritabanı yedeğinin geri yüklenebildiği kanıtlanmadı** (prova yalnız test veritabanında) | Felaket kurtarma kanıtsız | Sen + ben (ayrı makinede, `deploy/oracle/restore.sh` + `deploy/oracle/KURULUM.md` felaket kurtarma bölümü) |
| P0-3 | **Ödemenin hukuki durumu**: PayTR yabancı kart, USDT, vergi/fatura, KYC zorunluluğu | Gerçek para; yanlışsa yasal risk | Hukuk/mali müşavir |

### P1 — yüksek
| # | Eksik | Durum |
|---|---|---|
| P1-1 | 1.500 kişilik oda: yalnız 3 mikrofon + 1000 dinleyici sanal yük testi yapıldı (%0 kayıp, aynı makine). 10+1500 yapılmadı | Ayrı yük makinesi gerekir |
| P1-2 | Eski imza anahtarı git geçmişinde (SEC-01) | Play Console'da kullanılmadığı teyit edilmeli |
| P1-3 | KYC anahtarları kapalı (SEC-06): açılana kadar para çekimi kimliksiz | Hukuk onayı sonrası panelden |
| P1-4 | Medya koruması panelde en düşük sürüm 2.182.0 yapılınca açılır | 2.182.0 dağıtıldıktan sonra |
| P1-5 | Sunucu altyapısı (port, SSH, güvenlik duvarı, TLS) canlıda denetlenmedi (erişim yok) | `docs/security/INFRASTRUCTURE_SECURITY_AUDIT.md` kontrol listesi |

### P2 / P3
- P2: Sertifika sabitleme yok (bilinçli; `VARLIK_KORUMA.md` §5). Disk doluluğu ve yedek yaşı için API içi alarm yok (sunucu betikleri ayrıca uyarıyor). Bağlı dış oyun sunucusu yok; panelden bağlanırsa ayrıca incelenmeli. iOS derlemesi yok.
- P3: Ticari ölçüm panoları (tutma, kampanya maliyeti) kısmen var; yeni ekran açılmadı.

## 4. Bugün yapılan düzeltmeler

| Dosya | Değişiklik |
|---|---|
| `backend/src/modules/notifications/alerts.service.js` | İki yeni alarm: **ses/görüntü sunucusu** (art arda 2 başarısız denetimde kritik; tek gecikmede çalmaz) ve **medya toplu indirme** (saatlik sınıra takılan hesaplar). Önceden LiveKit düşerse yalnız panelde görünüyordu, kimseye haber gitmiyordu. |
| `backend/test/alerts_media_pg.test.js` | 2 test (açılma, kapanma, yapılandırmasız sessizlik, sınır altı). Testlerin hata yakaladığı denendi: kural bozulunca ikisi de düştü. |
| `.github/workflows/backend.yml` | Yeni test CI listesinde. |
| `.github/workflows/*` | Yorumdaki yol düzeltildi (denetim betiği eksik dosya sanıyordu). |

Migration yok. Arayüz değişmedi.

## 5. Test sonuçları

| Test | Sonuç | Ortam |
|---|---|---|
| Backend birim (`npm test`) | 790 test: 771 geçti, 0 hata, 19 atlandı | Yerel |
| Alarm PG testi | 2/2 | Yerel PostgreSQL |
| Yedek → geri yükleme provası | GEÇTİ: 199 tablo birebir; yanlış anahtar reddedildi; 3,7 sn | Yerel PostgreSQL 16, test verisi |
| CI (commit e5a2b31/b3fcb22) | Backend, PG, e2e, mobil, panel, native, eklenti, emülatör, Android derle-ve-kur: **yeşil** | GitHub Actions |
| Telefonda | **Yapılmadı** | — |
| Canlı / staging | **Yapılmadı** (erişim yok, kural gereği) | — |

## 6. Cihaz ve kapasite

| Ölçüm | Sonuç | Tür |
|---|---|---|
| 3 mikrofon + 1000 dinleyici | 3000/3000 ses akışı, %0 kayıp, ~100 Mbps, 1 çekirdeğin %83'ü, 2,2 GB | Sanal yük testi (aynı makine) |
| 10 mikrofon + 300 dinleyici | %0 kayıp | Sanal yük testi |
| 10+1500, 3+1500 | Yapılmadı | — |
| Ses kalitesi (RNNoise vs WebRTC) | Masaüstü ölçüm: RNNoise konuşmayı 2–5 dB kısıyor; anahtar kullanıcıda | Masaüstü simülasyon |
| Gerçek cihaz (gecikme, Bluetooth, ağ geçişi) | Yapılmadı | — |

## 7. Finans

Değişiklik yok. Oran, fiyat, maaş ve komisyona dokunulmadı. Mutabakat Coin + Elmas + Fasulye + bayi stoğunu kapsıyor; fark
olursa kritik alarm. Ayrıntı: `docs/FINANCIAL_REMEDIATION_PLAN.md`, `docs/security/FINANCIAL_SECURITY_AUDIT.md`.

## 8. Güvenlik

`docs/security/` (10 belge) + `VARLIK_KORUMA.md`. Açık: SEC-01, SEC-06, AV-R1…R7.

## 9. Hukuki ve operasyonel (kodla çözülemez) — uzmana sorulacaklar

**Türkiye:**
1. Coin satışı 6502 sayılı Kanun kapsamında dijital içerik mi? Cayma hakkı istisnası nasıl gösterilmeli?
2. Bayi üzerinden Coin satışı ödeme hizmeti / elektronik para (6493) lisansı gerektirir mi?
3. Yayıncı hak edişi: serbest meslek mi, ticari kazanç mı? Stopaj ve fatura kimde?
4. USDT ile tahsilat yasal mı? (Kripto varlık düzenlemesi, MASAK.)
5. KVKK: yurt dışı aktarım (Oracle bölgesi, R2, LiveKit) için açık rıza mı, standart sözleşme mi?

**Azerbaycan:**
1. TR merkezli şirketin AZ kullanıcıya TRY ile satışı yerel tüketici ve vergi kurallarına uyar mı?
2. Kişisel veri kanunu: AZ vatandaşının verisinin TR/AB'de işlenmesi için koşul var mı?
3. Yayıncı ödemesi AZ'deki kişiye yapılırken vergi/kur yükümlülüğü var mı?

**İkisi için de:** PayTR'nin yabancı kartı kabul edip etmediği sözleşmeyle teyit edilmeli.

## 10. Maliyet ve ölçek

- Bugünkü tek sunucu: API, veritabanı ve LiveKit aynı makinede. Tek darboğaz ve tek arıza noktası.
- 1.500 kişilik oda için ölçümden hesap (doğrulanmadı):
  - 3 konuşmacı: ~450 Mbps, 1,5 çekirdek.
  - 10 konuşmacı: ~1,5 Gbps, 5 çekirdek.
  - Öneri: ayrı medya sunucusu, 8 çekirdek / 16 GB / ≥2 Gbps.
- Bugünkü değişikliklerin ek sunucu maliyeti yok.

## 11. Karar

**Bugün: NO-GO.** Gerekçe: P0-1 (telefonda doğrulama yok), P0-2 (canlı yedeğin geri yüklenebildiği kanıtsız) ve P0-3
(ödemenin hukuki durumu doğrulanmamış).

**P0-1 ve P0-2 kapanınca: CONDITIONAL GO**, şu sınırlarla:
- Yalnız Türkiye'de kontrollü yayın.
- Odalar en çok ~300 dinleyici (ölçülen güvenli aralık) ve ≤10 mikrofon.
- Para çekimi ve yabancı kart / USDT, hukuk onayına (P0-3) kadar kapalı ya da elle onaylı.
- PR #10 birleştikten sonra CI ve panelde mutabakat farkı 0.

## 12. Kalan işler (yalnız tamamlanmamışlar)

1. Telefonda duman testi (P0-1).
2. Canlı yedekten ayrı makinede geri yükleme (P0-2).
3. Hukuk soruları §9 (P0-3).
4. PR #10'u birleştir. 2.182.0 dağıtılınca panelde en düşük sürüm = 2.182.0.
5. 1.500 kişilik oda: ayrı yük makinesiyle test (P1-1).
6. SEC-01 Play Console teyidi.
7. **İkinci sunucu (finans B):** aşağıda.

### İkinci sunucu işi: kalanlar

Kodda hazır ve testli: sunucular arası güvenli bağlantı (mTLS + HMAC, tekrar koruması, idempotency, outbox; migration 136).
`FINANCE_MODE=local` olduğu için bugün hiçbir şey değiştirmiyor.

Eksikler:
1. **Senin kararların:**
   - `docs/KARAR_DOSYASI.md` §2'deki 14 finans kuralı (11.1 dışındakiler; 11.1'deki yönetici bayi satışı zaten kaldırılmış).
   - §3 B-1…B-6: bölge, ücret (ücretsiz A1 kotası var mı), alan adı, bakım saati, gizli anahtar saklama.
2. **Oracle erişimi:** `deploy/oracle/b/oci_on_kontrol.sh` çıktısı (salt okunur). Erişim olmadığı için ağ, sunucu, sertifika kurulamadı.
3. **Yazılmamış kod (kararlardan sonra):**
   - B tarafındaki para uçları (`credit`, `clawback`, `lookup`, bayi).
   - A'daki finans uçlarının iki modlu hâli.
   - B yönetim ekranı ve B defteri.
   - B kurulum betiği.
4. **Kurulum ve taşıma:**
   - Özel ağ, B sunucusu, sertifikalar.
   - P1–P17 güvenlik testleri.
   - Üretim yedeğiyle prova taşıma.
   - Gerçek taşıma (~15 dk finans kesintisi).
   - PayTR/Google anahtarlarının A'dan silinmesi.

Not: Ayrı **medya** sunucusu (`deploy/livekit-sfu/`) bundan bağımsızdır, kurulumu hazırdır. Yalnız kiralama ve DNS bekliyor.
