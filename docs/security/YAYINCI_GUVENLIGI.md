# Yayıncı Güvenliği (Publisher Guard) — 2.197.1

Tarih: 28.12.2026. Testler gerçek sunucu kodu ve gerçek PostgreSQL ile yapıldı. Canlı sunucuya ve canlı veritabanına dokunulmadı.

## Kısa sonuç

| Kural | Durum |
|---|---|
| Bir telefonda ikinci yayıncı hesabı olmaz | Kodlandı, test edildi. "Engelle" seçilince çalışır. |
| Aynı yayıncı yeni telefonuna geçebilir | Kodlandı, test edildi. |
| Bir kişi, bir yayıncı hesabı | Altyapı kodlandı, test edildi. Kişi doğrulaması açılmadan **kesin değildir**. |
| Fabrika ayarına dönen telefon | **Kesin tanınmaz** (madde 12). Güçlü benzerlik incelemeye düşer. |
| iPhone | Uygulama yok; denenmedi. |

Sürüm "Yalnız izle" ile kurulur: ihlaller kaydedilir, kimse engellenmez. **"Engelle" şu an açılamaz:** gerçek Google ve gerçek telefon denemeleri yapılmadı. Panel, bu denemelerin kaydı oluşmadan izin vermez (madde 15).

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

**İkinci bağımsız denetim (2.197.1).** Her açık önce düzeltmesiz kodda testle gösterildi, sonra kapatıldı:

| # | Açık | Düzeltme |
|---|---|---|
| 9 | Hesabı çalan kişi kendi e-postasını, ilk numarasını ya da iki adımlı kodunu ekleyip kendi telefonunu bağlayabiliyordu | Doğrulama yolu yayıncılıktan önce ya da en az 7 gündür duruyorsa kanıt sayılır; yoksa yönetim inceler. Yeni telefon bağlanınca hesaba bildirim gider |
| 10 | Uygulama verisi başka telefona kopyalanınca o telefon yayıncının sayılıyordu | Telefonu Android kimliği belirler; kurulum kimliğinin tutması yetmez |
| 11 | Yayıncı, kendi kurulum kimliğiyle başka yayıncının telefonundan yayın açabiliyordu | Ret |
| 12 | Google belgesi hesaba ve telefona bağlıydı ama yapılan işe bağlı değildi | Belge başvuru ya da telefon değişikliği için ayrı istenir; başka iş için alınan geçmez |
| 13 | Play Console'daki deneme cevabı gerçek sayılabiliyordu | "Belirsiz" sayılır |
| 14 | "Yalnız izle"de başka yayıncının telefonunu kullanan yayıncı incelemeye düşmüyordu | Çakışma kaydı açılır |
| 15 | Kayıtlar veritabanında toplu silinebiliyor (TRUNCATE), telefon satırı ve yayıncı satırı başka hesaba çevrilebiliyordu | Tetikleyicilerle engellendi |
| 16 | Doğrulanmış kişinin üzerine başka kişi yazılabiliyordu | Önce gerekçeli kaldırma gerekir |
| 17 | "Engelle" yalnız kayıt eksikliğine bakıyordu | Beş maddelik hazırlık kapısı (madde 15) |

**Atlatma yolları yeniden denetlendi:** ajans daveti, ajansa katılma, panelden onay, numara değiştirme, hesap silip açma, oturum yenileme, LiveKit anahtarı, oda açma, koltuk, doğrudan API. Yayıncı yetkisini yazan her yol merkezi denetimden geçiyor; veritabanı tetikleyicisi ikinci kapıdır.

## 3. Aynı telefonda ikinci yayıncı nasıl engellenir

Telefon iki kimlikle tanınır: uygulamanın kurulum kimliği ve Android'in yalnız bu uygulamaya verdiği kimliğin (ANDROID_ID) özeti. Biri başka yayıncıya bağlıysa başvuru reddedilir. Veritabanında her kimlik için en fazla bir "bağlı" kayıt olabilir (benzersiz indeks); aynı anda gelen iki başvurudan yalnız biri kazanır.

IMEI, seri numarası, MAC ve reklam kimliği okunmaz.

## 4. Farklı telefon numarası ve e-posta

Numara ve e-posta kişi kanıtı sayılmaz; telefon bağlıysa farklı numara ve e-posta sonucu değiştirmez. Daha önce başka (silinmiş dahil) bir yayıncının kullandığı numara ya da e-posta gelirse başvuru incelemeye düşer. Bunlar yalnız anahtarlı özet olarak saklanır.

## 5. Aynı kişinin başka telefonda ikinci hesabı

- **Kişi doğrulaması açıkken:** aynı kişi referansı ikinci yayıncı hesabına bağlanamaz; başvuru reddedilir.
- **Kapalıyken:** aynı kişi kesin bulunamaz. Yalnız ipuçları incelemeye düşürür: eski numara ya da e-posta, geçmişte kullanılmış yayıncı telefonu, kimlik onayındaki aynı ad.

IP adresi tek başına hiçbir kararı etkilemez; yalnız fabrika ayarı şüphesinde (madde 12) aynı telefon modeliyle birlikte bakılır ve en fazla incelemeye düşürür. Zayıf ipucu tek başına süresiz yasak getirmez.

## 6. Cihaz doğrulama teknolojileri

| Teknoloji | Durum |
|---|---|
| Play Integrity | Kullanılıyor. Belgeyi sunucu Google'a sorar; belge hesaba, telefona, yapılan işe ve 10 dakikalık tek kullanımlık soruya bağlıdır. Uygulama ve telefon sonucu ayrı değerlendirilir, panelde ayrı yazılır. Google cevap vermezse sonuç "belirsiz"dir, hiçbir zaman "doğrulandı" yazılmaz. Başvuru ve telefon değişikliğinde bakılır. |
| Play Integrity, yayın başlatırken | Yalnız telefon bağı ve kısıtlama denetlenir; her yayında yeni Google belgesi istenmez (gecikme ve günlük sınır). |
| Play Device Recall | **Kullanılamaz, koda eklenmedi.** Beta; Google'ın onayı ve yayındaki Play Integrity ile Play Billing kullanımında en az hacim gerekiyor ([Google belgesi](https://developer.android.com/google/play/integrity/device-recall), 28.12.2026). TR Live kapalı testte, satın alma kilitli. Şart oluşunca başvurulur. |
| Apple App Attest / DeviceCheck | **Yapılmadı.** Projede iPhone uygulaması yok. Apple belgeleri bu ortamdan okunamadı. iPhone olduğunu söyleyen başvuru incelemeye düşer. |

## 7. Kişi tekilleştirme mimarisi

Doğrulama sağlayıcısının kişi numarası (ya da işletme sahibinin elle doğruladığı kimlik) sunucudaki anahtarla HMAC özetine çevrilir; ham değer saklanmaz. Özet, sahiplik tablosunda benzersizdir. Kaydı yalnız işletme sahibi, iki adımlı doğrulamayla girer. Şu an bağlı bir sağlayıcı **yoktur** ve özellik kapalıdır. Kayıtlı kişi değiştirilemez; önce gerekçeyle kaldırılır, ikisi de silinemeyen günlüğe yazılır.

**Sağlayıcı araştırması** (28.12.2026; şirketlerin kendi sayfaları ve haberler, sözleşme ya da teklif alınmadı):

| Seçenek | Tek kişi bilgisi | Durum |
|---|---|---|
| Kimlik kartını NFC ile okuyan yerli sağlayıcı (Techsign, Enqura) | T.C. kimlik no (kartın çipinden) | Bankalara hizmet veriyorlar. TR Live gibi bir şirketle çalışma ve fiyat: **doğrulanmadı**, teklif istenmeli |
| [Didit](https://didit.me/solutions/countries/turkey.md) | T.C. kimlik no; ayrıca yüzle tekrar arama | Türkiye sayfasında tam kontrol 0,33 $, NFC okuma 0,15 $ yazıyor; dil sürümlerinde fiyatlar farklı, teyit gerekir. Yurt dışı aktarım |
| [Sumsub](https://docs.sumsub.com/reference/get-duplicate-applicants-check-result) | Kişi kaydı; tekrar eden başvuru sorgusu | Tekrar sorgusu belgeli. Türkiye fiyatı doğrulanmadı. Yurt dışı aktarım |
| Nüfus sistemi (KPS) | T.C. kimlik no doğrulama | Kurul kararı ve ikili anlaşma ister; özel şirkete açık olduğu **doğrulanmadı** |
| SİMA (Azerbaycan) | FİN kodu | Şirketlerle entegrasyon var; açık API belgesi bulunamadı, başvurulmalı |

**Öneri:** kartı NFC ile okuyup T.C. kimlik numarasını veren sağlayıcı. Kişi referansı `TR + kimlik no` olur; numara saklanmaz, yalnız anahtarlı özeti kalır. Farklı telefon, numara ya da e-posta özeti değiştirmez. Yüzle tekrar arama önerilmez: bütün yayıncıların yüz verisini tutmayı gerektirir. Kaydetme ucu hazır; sağlayıcı seçilince sonucunu bu uca bağlayan kısım yazılacak.

## 8. Tablolar ve geçiş

`171_publisher_guard.sql`: `publisher_guard_settings`, `publisher_accounts`, `publisher_devices`, `publisher_identity_claims`, `publisher_requests`, `publisher_security_events`, `publisher_challenges`; ayrıca `users.publisher_restricted_until`, `user_sessions.device_ref`. Olay günlüğü değiştirilemez ve silinemez; sahiplik, telefon, kişi ve karar kayıtları silinemez. "Engelle" açıkken `broadcasters` tetikleyicisi sahiplik kaydı olmayan yayıncıyı kabul etmez.

`172_publisher_hardening.sql` (yalnız ekler; 171'e dokunulmadı): deneme hesapları, belgenin iş bilgisi, ek tetikleyiciler.

Geri alma: önce `tools/sql/geri_al_172_publisher_hardening.sql` (kayıtlar durur; sunucu kodu da 2.197.0'a dönmeli), gerekirse sonra `tools/sql/geri_al_171_publisher_guard.sql` (güvenlik kayıtlarını siler). İkisi de bakiye, ajans ve yayıncı satırlarına dokunmaz.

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
| Fabrika ayarı: telefon kesin tanınır | **FAIL** — bilinen sınır |
| Telefon değişikliği: kontrollü doğrulama | PASS |
| İki hesap aynı anda başvurur: yalnız biri | PASS |
| İstemciden sahte yayıncı rolü | PASS |
| Sahte, başka isteğe ait, yeniden kullanılmış Google belgesi: inceleme | PASS (**taklit** Google cevabıyla) |
| Yetkisiz hesaba LiveKit yayın izni verilmez | PASS |
| Yetkisiz yönetici sahiplik değiştiremez | PASS |
| Normal ikinci hesap kullanılmaya devam eder | PASS |
| SQL enjeksiyonu, IDOR, tekrar saldırısı, yarış, yetki yükseltme, doğrudan veritabanı | PASS |
| WebSocket ile yetki atlatma | NOT RUN — kod incelendi: WebSocket'te yayıncı işlemi yok |
| Hesap silip yeniden açma | PASS |
| İtiraz ve yanlış eşleşmeyi düzeltme | PASS |
| Mevcut yayıncılar: ön inceleme yazmaz, kayıt hak değiştirmez | PASS |
| Geri alma ve yeniden kurma: yayıncı, Coin toplamı, cüzdan kaydı aynı | PASS |

İkinci denetim, `backend/test/publisher_hardening_pg.test.js` (13 test; 9–17. maddelerin testleri düzeltmeden önce kaldı, sonra geçti):

| Senaryo | Sonuç |
|---|---|
| Çalınan hesapta sonradan eklenen e-posta, numara, iki adımlı kod kanıt sayılmaz | PASS |
| Kopyalanmış uygulama verisi ve başka yayıncının telefonu | PASS |
| Uygulama güncellenince yayıncı kendi telefonunda takılmaz | PASS |
| Belge işe bağlı; süresi geçmiş, deneme ya da cihazı doğrulanmamış belge kabul edilmez | PASS (**taklit** Google cevabıyla) |
| Fabrika ayarı şüphesi incelemeye düşer; yalnız aynı internet ya da yalnız aynı model engel olmaz | PASS (kimlik değerleriyle) |
| İzleme kipinde çakışma incelemeye düşer | PASS |
| Toplu silme ve satır çevirme engellenir | PASS |
| Kişi kaydının üzerine yazılamaz; 2FA olmadan kişi eklenemez | PASS |
| Deneme hesapları engellenir, öbür yayıncılar etkilenmez | PASS |
| Hazırlık tamamlanmadan "Engelle" açılmaz; geri dönmek serbest | PASS |
| Geri alma 172 → 171 ve yeniden kurma: yayıncı, Coin toplamı, cüzdan kaydı aynı | PASS |

Gerçek Google ve gerçek telefon (hiçbiri yapılmadı, hiçbiri başarılı sayılmaz):

| Deneme | Sonuç |
|---|---|
| Gerçek Google Play Integrity doğrulaması | NOT RUN |
| 1. Aynı telefonda farklı e-posta ile ikinci başvuru | NOT RUN |
| 2. Aynı telefonda farklı numarayla ikinci başvuru | NOT RUN |
| 3. Yayıncının ikinci telefona geçmesi | NOT RUN |
| 4. İkinci telefonda başka hesapla yayıncı olma | NOT RUN |
| 5. Uygulamayı silip yeniden kurma | NOT RUN |
| 6. Fabrika ayarından sonra kurma | NOT RUN |
| 7. Gerçek SMS ve e-posta | NOT RUN |
| 9. Telefon değişikliği ve itiraz | NOT RUN |
| 10. Mevcut yayıncıların normal yayın açması | NOT RUN |

Bütün takımlar:

| Takım | Geçen | Kalan |
|---|---|---|
| Sunucu birim testleri | 891 | 0 |
| Sunucu uçtan uca | 76 | 0 |
| Sunucu veritabanı testleri (yukarıdaki 22 + 13 dahil) | 341 | 0 |
| Uygulama | 488 | 0 |
| Panel: tür denetimi, kod denetimi, derleme | hatasız | 0 |
| Android derlemesi ve Kotlin kodu | NOT RUN (bu ortamda Android derleyicisi yok; GitHub'da derlenir) | — |
| Gerçek telefon, gerçek SMS ve e-posta | NOT RUN | — |

## 12. Başarısız test ve giderilemeyen açıklar

1. Fabrika ayarına dönen telefonda iki kimlik de değişir; telefon yeni görünür. Device Recall açılana kadar kapanmaz. Aynı model, aynı internet ve ortadan kaybolan yayıncı telefonu bir aradaysa başvuru incelemeye düşer; farklı bağlantıdan gelen yakalanmaz. Aynı kişiyi kesin durduracak olan kişi doğrulamasıdır.
2. Kişi doğrulaması olmadan, başka telefondaki aynı kişi kesin bulunamaz.
3. Kodu değiştirilmiş uygulama yanlış telefon kimliği gönderebilir. Google doğrulaması "Zorunlu" yapılınca, belge veremeyen başvuru incelemeye düşer.
4. Kendi hesabının bağlı telefonunu başkasına veren yayıncıyı sistem ayırt edemez.

## 13. Platform sınırları

- **Android:** Android kimliği imza anahtarına göre değişir. Aynı telefondaki Play sürümü ile GitHub APK'sı farklı kimlik gösterir. Yayıncılar tek kaynaktan, Play'den kurmalı. Google hizmeti olmayan telefon belge veremez.
- **iPhone:** proje yok. Uygulama yapılırsa App Attest ve DeviceCheck ayrıca eklenmelidir.

## 14. KVKK ve veri saklama (hukukçu bakmalı)

- Telefon kimliği özeti ve numara/e-posta özetleri kişisel veridir. Gizlilik metnine eklendi; metnin son hâlini hukukçu onaylamalı.
- Yayıncı sahiplik kaydı hesap silinince de kalır (ikinci hesabı önlemek için). Kod süre sınırı koymaz; **süreyi hukukçu belirlemeli.** Gizlilik metni diğer güvenlik kayıtları için en çok 2 yıl diyor.
- Yüz karşılaştırması biyometrik veridir. KVKK Kurulu, açık rıza olsa bile ölçülülük ve daha hafif yöntem arıyor ([2026/921 duyurusu](https://www.kvkk.gov.tr/Icerik/8762/mesai-takibi-amaciyla-biyometrik-veri-islenmesi-hakkinda-kisisel-verileri-koruma-kurulunun-29-04-2026-tarihli-ve-2026-921-sayili-ilke-kararina-iliskin-kamuoyu-duyurusu), mesai takibi içindir; yayıncıya etkisini hukukçu değerlendirmeli).
- Yabancı sağlayıcı yurt dışına aktarım demektir; standart sözleşme imzadan sonra 5 iş günü içinde Kuruma bildirilir ([duyuru](https://www.kvkk.gov.tr/Icerik/8170/Yurt-Disina-Kisisel-Veri-Aktariminda-Kullanilacak-Standart-Sozlesmelerde-Dikkat-Edilmesi-Gereken-Hususlara-Iliskin-Kamuoyu-Duyurusu)).
- Kişi doğrulaması için ayrı aydınlatma, gerekirse açık rıza ve sağlayıcı sözleşmesi gerekir. O zamana kadar kapalı kalmalı.
- Play Console → Veri güvenliği formunda "Cihaz veya diğer kimlikler" sahtekârlığı önleme amacıyla işaretli olmalı.

## 15. Gerçek telefon denemesi ve açma adımları

Gerekenler: Play'den kurulmuş 2.197.1, iki Android telefon, iki deneme hesabı (biri onaylı e-postalı ve numaralı). Deneme sırasında yalnız bu iki hesap engellenir.

1. Panel → Yayıncı Güvenliği → Ayarlar: "Mevcut yayıncıları kaydet"e bas. Çakışan varsa İnceleme sekmesine düşer; kimsenin hakkı değişmez.
2. "Deneme hesapları"na iki hesabı ekle.
3. Telefon 1, hesap A: ajans davetini kabul et. Olaylar'da "Google: uygulama özgün, telefon sağlam" görünmeli.
4. Telefon 1, hesap B (farklı e-posta ve numara): davet kabul et. **Reddedilmeli.**
5. Telefon 2, hesap A: yayın aç; e-posta koduyla doğrula. Sonra yayın açılmalı. SMS'i de denemek için panelde hesap A'nın dosyasından telefon 2'nin bağını kaldır (iki satırı da), yeniden yayın aç ve bu kez SMS'i seç.
6. Telefon 2, hesap B: davet kabul et. **Reddedilmeli.** Aynı pencereden itiraz et; panelde karara bağla.
7. Telefon 1'de uygulamayı silip yeniden kur; hesap A yayın açabilmeli, hesap B yine reddedilmeli.
8. Mümkünse telefon 1'i fabrika ayarına döndür, hesap B ile dene. Kesin ret **beklenmez**; sonucu not et.
9. Başka bir gerçek yayıncı normal yayın açsın; takılmamalı.

**Hazırlık kapısı.** "Engelle" şu beş kayıt oluşmadan sunucuda reddedilir: bütün yayıncılar kayıtlı · Google'ın onayladığı bir gerçek işlem · iki ayrı telefonda ikinci hesap reddi · kodla telefon değişikliği · sonuçlanmış itiraz. Kapı, işlemin gerçekten yapıldığını olay kaydından okur; 5, 7, 8 ve 9. adımların sonucuna (SMS, silip kurma, fabrika ayarı, gerçek yayıncı) siz bakarsınız.

Google cevapları düzenli geliyorsa telefon doğrulamasını "Zorunlu" yapın. Sorun olursa "Yalnız izle"ye dönmek engellemeyi hemen kaldırır.

## 16. Production koşulları

| Koşul | Durum |
|---|---|
| Gerçek Google doğrulaması | NOT RUN |
| En az iki telefonda sahiplik denemesi | NOT RUN |
| Mevcut yayıncıların kaydı eksiksiz | Canlıda yapılmadı; panelden bir düğme |
| Yayıncı transferi | Sunucu testinde PASS; telefonda NOT RUN |
| Yanlış engelleme ve itiraz | Sunucu testinde PASS; telefonda NOT RUN |
| Ajans ve panel üzerinden atlatma yok | PASS |
| Geri dönüş planı | PASS (deneme veritabanında) |

**Sonuç: zorunlu engelleme production'da açılmaya hazır değil.** Ayrıca hukukçu değerlendirmesi, saklama süresi ve kişi doğrulama sağlayıcısı bekliyor.
