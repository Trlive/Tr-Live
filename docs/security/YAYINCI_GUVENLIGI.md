# Yayıncı Güvenliği (Publisher Guard) — 2.197.0

Tarih: 28.12.2026. Testler gerçek sunucu kodu ve gerçek PostgreSQL ile yapıldı. Canlı sunucuya ve canlı veritabanına dokunulmadı.

## Kısa sonuç

| Kural | Durum |
|---|---|
| Bir telefonda ikinci yayıncı hesabı olmaz | Kodlandı, test edildi. "Engelle" seçilince çalışır. |
| Aynı yayıncı yeni telefonuna geçebilir | Kodlandı, test edildi. |
| Bir kişi, bir yayıncı hesabı | Altyapı kodlandı, test edildi. Kişi doğrulaması açılmadan **kesin değildir**. |
| Fabrika ayarına dönen telefon | **Tanınmaz** (madde 12). |
| iPhone | Uygulama yok; denenmedi. |

Sürüm "Yalnız izle" ile kurulur: ihlaller kaydedilir, kimse engellenmez. Açma adımları madde 15'te.

## 1. Mevcut yayıncı sisteminin gerçek durumu (bu sürümden önce)

- Yayıncı yetkisi `broadcasters.status = 'approved'` satırıdır. Üç yoldan veriliyordu: ajans davetini kabul, ajansa doğrudan katılma, panelden durum değiştirme.
- `/broadcaster/apply` ve `/agencies/:id/apply` her zaman 403 döner; yetki vermez.
- WebSocket'te yayıncı işlemi yoktur (yalnız odaya abone olma, çevrimiçi izleme, "yazıyor").
- Giriş yapan herkes oda açabilir ve koltuğa çıkabilir. Bu ürün kuralıdır, korundu: denetim yalnız yayıncı hesaplarına uygulanır.

## 2. Bulunan açıklar

| # | Açık | Durum |
|---|---|---|
| 1 | Yayıncı yetkisi verilirken telefon ya da kişi hiç denetlenmiyordu | Kapatıldı |
| 2 | Uygulama daveti kabul ederken telefon bilgisi göndermiyordu | Kapatıldı |
| 3 | Tarayıcıdan (web panel) davet kabulü | Kapatıldı: tarayıcıdan yayıncı olunamaz |
| 4 | Panelden "onaylı" yapmak | Kapatıldı: aynı denetimden geçer |
| 5 | Hesabı silip yeniden açmak | Kapatıldı: sahiplik kaydı silinmez |
| 6 | Kurulum kimliği, uygulama silinince değişiyordu | Kapatıldı: Android kimliği özeti eklendi |
| 7 | Google belgesinde tek kullanımlık soru yoktu, telefon bütünlüğüne bakılmıyordu | Kapatıldı (yayıncı işlemlerinde) |
| 8 | Yönetici numarayı değiştirince yeniden doğrulama istenmiyordu (testler buldu) | Kapatıldı |

## 3. Aynı telefonda ikinci yayıncı nasıl engellenir

Telefon iki kimlikle tanınır: uygulamanın kurulum kimliği ve Android'in yalnız bu uygulamaya verdiği kimliğin (ANDROID_ID) özeti. Biri başka yayıncıya bağlıysa başvuru reddedilir. Veritabanında her kimlik için en fazla bir "bağlı" kayıt olabilir (benzersiz indeks); aynı anda gelen iki başvurudan yalnız biri kazanır.

IMEI, seri numarası, MAC ve reklam kimliği okunmaz.

## 4. Farklı telefon numarası ve e-posta

Numara ve e-posta kişi kanıtı sayılmaz; telefon bağlıysa farklı numara ve e-posta sonucu değiştirmez. Daha önce başka (silinmiş dahil) bir yayıncının kullandığı numara ya da e-posta gelirse başvuru incelemeye düşer. Bunlar yalnız anahtarlı özet olarak saklanır.

## 5. Aynı kişinin başka telefonda ikinci hesabı

- **Kişi doğrulaması açıkken:** aynı kişi referansı ikinci yayıncı hesabına bağlanamaz; başvuru reddedilir.
- **Kapalıyken:** aynı kişi kesin bulunamaz. Yalnız ipuçları incelemeye düşürür: eski numara ya da e-posta, geçmişte kullanılmış yayıncı telefonu, kimlik onayındaki aynı ad.

IP adresi engelleme nedeni değildir. Zayıf ipucu tek başına süresiz yasak getirmez.

## 6. Cihaz doğrulama teknolojileri

| Teknoloji | Durum |
|---|---|
| Play Integrity | Kullanılıyor. Belge sunucuda çözülür; hesaba, telefona ve 10 dakikalık tek kullanımlık soruya bağlıdır. Başvuru ve telefon değişikliğinde bakılır. |
| Play Integrity, yayın başlatırken | Yalnız telefon bağı ve kısıtlama denetlenir; her yayında yeni Google belgesi istenmez (gecikme ve günlük sınır). |
| Play Device Recall | **Kullanılmadı.** Beta; Google onayı ile yayındaki Play Integrity ve Play Billing kullanımında en az hacim istiyor. TR Live kapalı testte, satın alma kilitli. |
| Apple App Attest / DeviceCheck | **Yapılmadı.** Projede iPhone uygulaması yok. Apple belgeleri bu ortamdan okunamadı. iPhone olduğunu söyleyen başvuru incelemeye düşer. |

## 7. Kişi tekilleştirme mimarisi

Doğrulama sağlayıcısının kişi numarası (ya da işletme sahibinin elle doğruladığı kimlik) sunucudaki anahtarla HMAC özetine çevrilir; ham değer saklanmaz. Özet, sahiplik tablosunda benzersizdir. Kaydı yalnız işletme sahibi, iki adımlı doğrulamayla girer. Şu an bağlı bir sağlayıcı **yoktur**.

## 8. Tablolar ve geçiş

`171_publisher_guard.sql`: `publisher_guard_settings`, `publisher_accounts`, `publisher_devices`, `publisher_identity_claims`, `publisher_requests`, `publisher_security_events`, `publisher_challenges`; ayrıca `users.publisher_restricted_until`, `user_sessions.device_ref`. Olay günlüğü değiştirilemez ve silinemez; sahiplik ve telefon kayıtları silinemez. "Engelle" açıkken `broadcasters` tetikleyicisi sahiplik kaydı olmayan yayıncıyı kabul etmez.

Geri alma: `tools/sql/geri_al_171_publisher_guard.sql`. Güvenlik kayıtlarını siler; bakiye, ajans ve yayıncı satırlarına dokunmaz.

## 9. Sunucu uçları

- **Yeni (uygulama):** `/api/publisher/status`, `/challenge`, `/device/email`, `/device/verify`, `/appeal`
- **Yeni (panel):** `/api/admin/publisher` altında istekler, hesaplar, olaylar, mevcut yayıncılar, ayarlar, telefon ve kişi bağı
- **Denetim eklenen:** ajans daveti yanıtı, ajansa katılma, panelden yayıncı durumu, oda açma, koltuğa çıkma, LiveKit anahtarı, numara değiştirme (kullanıcı ve yönetici), hesap silme, oturum açma ve yenileme

Merkezi servis: `backend/src/modules/publisher/`. İstenen yedi servis, projenin yapısına uygun olarak kurallar, denetim ve inceleme dosyalarında toplandı.

Risk sonucu: düşük = kabul · orta = ek doğrulama · yüksek = inceleme (telefon ya da kişi kesin eşleşirse ret) · kanıtlı ihlal = kısıtlama.

## 10. Uygulama ve panel

- **Uygulama:** ret, inceleme ve yeni telefon mesajları istenen metinlerle tek pencerede; e-posta, SMS, iki adımlı kod, yönetim incelemesi ve itiraz. Başka hesabın bilgisi gösterilmez.
- **Panel → Yayıncı Güvenliği:** inceleme, yayıncılar ve dosyaları, olaylar, ayarlar. Telefon ve kişi bağını yalnız işletme sahibi değiştirir. Eylemler gerekçe ister; elle eklenen kişi kaydında sağlayıcı ve dosya no yazılır.

## 11. Testler

Sunucu (gerçek HTTP + PostgreSQL), `backend/test/publisher_guard_pg.test.js`:

| Senaryo | Sonuç |
|---|---|
| Telefon A, hesap 1 yayıncı olur | PASS |
| Telefon A, hesap 2 farklı e-posta: ret | PASS |
| Telefon A, hesap 2 farklı numara: ret | PASS |
| Hesap 1, telefon B: doğrulama sonrası izin | PASS |
| Telefon B'de hesap 2: ret | PASS |
| Aynı doğrulanmış kişi telefon C'de: ret | PASS |
| Farklı doğrulanmış kişi, boş telefon: izin | PASS |
| Numara değişince yeniden doğrulama | PASS |
| Uygulama silinip kurulur: telefon tanınır | PASS (sunucuda, kimlik değerleriyle; gerçek telefonda NOT RUN) |
| Fabrika ayarı: telefon yine tanınır | **FAIL** — tanınmıyor, bilinen sınır |
| Telefon değişikliği: kontrollü doğrulama | PASS |
| İki hesap aynı anda başvurur: yalnız biri | PASS |
| İstemciden sahte yayıncı rolü | PASS |
| Sahte, başka isteğe ait, yeniden kullanılmış Google belgesi: inceleme | PASS (Google'ın cevabı taklit edildi; gerçek Google ile NOT RUN) |
| Yetkisiz hesaba LiveKit yayın izni verilmez | PASS |
| Yetkisiz yönetici sahiplik değiştiremez | PASS |
| Normal ikinci hesap kullanılmaya devam eder | PASS |
| SQL enjeksiyonu, IDOR, tekrar saldırısı, yarış, yetki yükseltme, doğrudan veritabanı | PASS |
| WebSocket ile yetki atlatma | NOT RUN — kod incelendi: WebSocket'te yayıncı işlemi yok |
| Hesap silip yeniden açma | PASS |
| İtiraz ve yanlış eşleşmeyi düzeltme | PASS |
| Mevcut yayıncılar: ön inceleme yazmaz, kayıt hak değiştirmez | PASS |
| Geri alma ve yeniden kurma: yayıncı, Coin toplamı, cüzdan kaydı aynı | PASS |

Bütün takımlar:

| Takım | Geçen | Kalan |
|---|---|---|
| Sunucu birim testleri | 891 | 0 |
| Sunucu uçtan uca | 76 | 0 |
| Sunucu veritabanı testleri (yukarıdaki 22 dahil) | 328 | 0 |
| Uygulama | 488 | 0 |
| Panel: tür denetimi, kod denetimi, derleme | hatasız | 0 |
| Android derlemesi ve Kotlin kodu | NOT RUN (bu ortamda Android derleyicisi yok; GitHub'da derlenir) | — |
| Gerçek telefon, gerçek SMS ve e-posta | NOT RUN | — |

## 12. Başarısız test ve giderilemeyen açıklar

1. Fabrika ayarına dönen telefonda iki kimlik de değişir; telefon yeni görünür. Device Recall açılana kadar kapanmaz.
2. Kişi doğrulaması olmadan, başka telefondaki aynı kişi kesin bulunamaz.
3. Kodu değiştirilmiş uygulama yanlış telefon kimliği gönderebilir. Google doğrulaması "Zorunlu" yapılınca, belge veremeyen başvuru incelemeye düşer.
4. Kendi hesabının bağlı telefonunu başkasına veren yayıncıyı sistem ayırt edemez.

## 13. Platform sınırları

- **Android:** Android kimliği imza anahtarına göre değişir. Aynı telefondaki Play sürümü ile GitHub APK'sı farklı kimlik gösterir. Yayıncılar tek kaynaktan, Play'den kurmalı. Google hizmeti olmayan telefon belge veremez.
- **iPhone:** proje yok. Uygulama yapılırsa App Attest ve DeviceCheck ayrıca eklenmelidir.

## 14. KVKK ve veri saklama (hukukçu bakmalı)

- Telefon kimliği özeti ve numara/e-posta özetleri kişisel veridir. Gizlilik metnine eklendi; metnin son hâlini hukukçu onaylamalı.
- Yayıncı sahiplik kaydı hesap silinince de kalır (ikinci hesabı önlemek için). Kod süre sınırı koymaz; **süreyi hukukçu belirlemeli.** Gizlilik metni diğer güvenlik kayıtları için en çok 2 yıl diyor.
- Kişi doğrulaması için ayrı aydınlatma, gerekirse açık rıza ve sağlayıcı sözleşmesi gerekir. O zamana kadar kapalı kalmalı.
- Play Console → Veri güvenliği formunda "Cihaz veya diğer kimlikler" sahtekârlığı önleme amacıyla işaretli olmalı.

## 15. Kapalı testte açma adımları

1. 2.197.0'ı Play kapalı testine yükle; yayıncılar güncellesin.
2. Panel → Yayıncı Güvenliği → Ayarlar: sonucu oku, "Mevcut yayıncıları kaydet"e bas.
3. Birkaç gün "Yalnız izle"de bırak; yayıncılar yeni sürümle birer yayın açsın. İncelemeye düşenlere bak.
4. "Engelle"yi seç. Kaydı olmayan yayıncı varken sistem bunu kabul etmez.
5. Google cevapları düzenli geliyorsa telefon doğrulamasını "Zorunlu" yap.

Sorun olursa "Yalnız izle"ye dönmek engellemeyi hemen kaldırır.

## 16. Canlıya geçmeden önce kalanlar

- İki gerçek telefonda deneme: ikinci hesap reddi, uygulamayı silip kurma, yeni telefona geçiş (e-posta ve SMS), itiraz
- Gerçek Google belgesinin panelde "Google doğruladı" göründüğünü görmek
- Hukukçu değerlendirmesi ve saklama süresi
- Kişi doğrulama sağlayıcısının seçimi ve sözleşmesi
- Play şartları oluşunca Device Recall başvurusu
