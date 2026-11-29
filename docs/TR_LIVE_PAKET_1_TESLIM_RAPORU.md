# TR Live — İlk Uygulama Paketi (Paket 1) Teslim Raporu

Sürüm: **2.163.0** · Tarih: 2026-11-29

> **Önemli sınır:** Bu oturumdan canlı sunucuya, Oracle Cloud'a veya canlı veritabanına erişim **yoktur**. Kod, betikler ve
> sunucu paneli işlemleri hazırlandı ve burada gerçek PostgreSQL üzerinde sınandı. Canlı sistemdeki adımları (yedek
> anahtarı, rol ayrımı, owner hesabı, prova) işletme sahibi **sunucu panelinden** yapar. Her adımın önce yedek alan,
> doğrulayan ve sorun çıkarsa kendiliğinden geri dönen bir akışı vardır (bölüm 8).

---

## 1. Envanter (değişiklikten önceki durum)

| Konu | Önceki durum |
|---|---|
| Coin üretimi | `admin` ve `support` (yardımcı admin) panelden Coin yükleyebiliyordu (`/api/admin/users/:id/coins`). |
| Diğer mali işlemler | Fasulye (USD) düzeltme, bayi stok yükleme, bayi talep onayı, elle ödeme onayı, Coin paketleri, maaş kademeleri ve ekonomi ayarları tüm yöneticilere açıktı. |
| İki adımlı doğrulama | Panelde vardı ama **zorunlu değildi**; Google/Facebook girişi 2FA'yı atlıyordu. |
| Veritabanı | Uygulama, Docker'ın ilk kullanıcısı `trlive` (**süper kullanıcı**) ile bağlanıyordu. |
| Yedek | Her gece `pg_dump | gzip`, **şifresiz**, sunucuda 7 kopya (+ isteğe bağlı uzak kopya). |
| Geri yükleme provası | Yoktu. |

## 2. Yedekleme ve doğrulama (değişiklikten önce)

- Sunucuda veriye dokunan iki işlem (rol ayrımı, şifreli yedek) **önce yedek alır**. Rol ayrımı betiği yedek alınamazsa
  hiçbir şey değiştirmez (`db_roles.sh` adım 1/6).
- Rol ayrımından önce ve sonra veri özeti karşılaştırılır: kullanıcı sayısı, toplam Coin / elmas / Fasulye, bayi stoğu,
  mali kayıt sayısı. Sonuçlar `state/dbroles.log` dosyasına yazılır (panelde görünür).
- Bu pakette **hiçbir bakiye, işlem geçmişi veya mali kayıt değiştirilmez**. Yeni eklenen tek veritabanı alanı
  `user_sessions.mfa_at` (oturumun 2FA ile açıldığı an) ve rol / sahiplik değişiklikleridir.

## 3. Owner (işletme sahibi) kimliği

- Owner, sunucu ayarı **`OWNER_USER_IDS`** ile belirlenir (sunucu panelinde alan var). Uygulamadaki ID numarası veya iç kimlik
  yazılabilir; virgülle birden fazla olabilir.
- Owner rolü veritabanında bir "rol" sütunu olarak tutulmaz: arayüzden veya bir yöneticinin hesabından **verilemez**.
- Owner istekte `admin` yetkilerinin tümüne sahiptir; ayrıca yalnızca ona açık işlemler vardır (bölüm 4).
- Owner hesabı korunur: owner olmayan yöneticiler owner'ın hesabında değişiklik yapamaz (ban, şifre, rol vb.); deneme
  kaydedilir (`owner_account_protected`).

### Owner hesabı kurulum adımları (işletme sahibi yapar)

1. Uygulamada **yeni** bir hesap açın (eski yönetici hesaplarından bağımsız). E-posta ve güçlü bir şifre kullanın.
2. Sunucu panelinde **"İşletme sahibi (owner) hesabının uygulamadaki ID numarası"** alanına bu hesabın ID'sini yazıp kaydedin.
3. Yönetim paneline bu hesapla girin → **İki adımlı doğrulamayı açın** (Authenticator uygulaması). Kurtarma kodlarını
   **çevrimdışı** saklayın.
4. Çıkış yapıp **e-posta/şifre + doğrulama kodu** ile tekrar girin. (Google/Facebook ile girişte mali işlemler açılmaz.)
5. Panelde "Coin yükle" artık yalnızca bu hesapta çalışır.

**Kurtarma:** Telefon kaybolursa kurtarma kodlarıyla girilir ve 2FA yeniden kurulur. Hesap tamamen kaybedilirse sunucu
panelinden `OWNER_USER_IDS` yeni bir hesabın ID'siyle değiştirilir (bu işlem yalnızca sunucu paneli şifresiyle yapılabilir).

## 4. Yetki matrisi (en az yetki)

| İşlem | Owner | Admin | Support (yardımcı admin) |
|---|:-:|:-:|:-:|
| Kullanıcıya Coin yükleme / düşme | ✅ | ❌ | ❌ |
| Fasulye (USD) düzeltme | ✅ | ❌ | ❌ |
| Bayi stoğuna Coin yükleme | ✅ | ❌ | ❌ |
| Bayi yükleme talebini **onaylama** | ✅ | ❌ | ❌ |
| Bayi yükleme talebini reddetme | ✅ | ✅ | ❌ |
| Elle ödeme siparişini onaylama | ✅ | ❌ | ❌ |
| Coin paketleri (oluştur / Play / aktiflik) | ✅ | ❌ | ❌ |
| Maaş kademeleri (değiştir / sıfırla) | ✅ | ❌ | ❌ |
| Ekonomi ayarları (şans oyunu, check-in, Fasulye, maaş, ödeme yöntemi ülkeleri) | ✅ | ❌ (değeri değiştiremez) | ❌ |
| Owner hesabında değişiklik | ✅ | ❌ | ❌ |
| Kullanıcı yönetimi, moderasyon, raporlar, diğer ayarlar | ✅ | ✅ | Mevcut sınırlı liste (Coin çıkarıldı) |

- Denetim **sunucu tarafındadır** (`requireOwner` ara katmanı); düğmeyi gizlemek yalnızca kolaylıktır. Doğrudan API isteği de
  `403` alır.
- Reddedilen her deneme `financial_audit_logs` tablosuna yazılır: `owner_only_denied`, `owner_mfa_denied`, `staff_mfa_denied`,
  `support_finance_denied`, `owner_config_denied`, `owner_account_protected`. 2FA açma/kapama/kurtarma kodu yenileme de
  kaydedilir (`mfa_enabled`, `mfa_disabled`, `mfa_recovery_regenerated`).
- Support rolünün Coin yetkisi kod düzeyinde kaldırıldı (izin listesinden ve uç noktadan).

## 5. Zorunlu iki adımlı doğrulama (MFA)

- Owner, admin ve support için **yönetim API'sinin tamamı** şu iki koşulu ister: hesapta 2FA açık **ve** bu oturum 2FA kodu
  doğrulanarak açılmış. Aksi halde `403` ve `code: mfa_required`.
- Google/Facebook girişi ve eski cihazsız jetonlar oturuma MFA işareti **koymaz** → bu yollarla yönetim işlemi yapılamaz
  (önceden 2FA'yı atlayan açık kapatıldı).
- 2FA kapatılırsa tüm oturumların MFA işareti silinir.
- Yönetim paneli `mfa_required` alınca 2FA kurulum kutusunu gösterir.
- **Acil durum anahtarı:** `STAFF_MFA_REQUIRED=0` (sunucu paneli) admin/support için zorunluluğu geçici kaldırır. **Owner için
  her zaman zorunludur.** Ekip 2FA'yı açmadan bu sürüm yayınlanırsa yönetim paneline erişimleri kesilir; önce ekibe 2FA
  açtırın.

## 6. PostgreSQL rol ayrımı

| Rol | Giriş | Yetki |
|---|:-:|---|
| `trlive` | ✅ | Mevcut süper kullanıcı. Yalnızca yedek, sunucu paneli ve elle yönetim. |
| `trlive_owner` | ❌ (NOLOGIN) | Tabloların, dizilerin, fonksiyonların sahibi. |
| `trlive_migrator` | ✅ | Yalnızca migration; `SET ROLE trlive_owner` ile çalışır. |
| `trlive_app` | ✅ | Uygulama: okuma/yazma. Süper değil, tablo oluşturamaz, şema değiştiremez. |
| `trlive_ro` | ✅ | Yalnızca okuma (rapor). |

- `financial_audit_logs` uygulama için **yalnızca eklenebilir**: güncelleme, silme, boşaltma yetkisi yok.
- Şifreler sunucuda üretilir (`openssl rand`), `/opt/trlive/env/db_roles.env` (izin 600) dosyasında durur; komut satırına,
  kayda, panele ve Git'e yazılmaz.
- Uygulama: sunucu panelinde **"Veritabanı yetkileri"** → onay için `ROLLERI AYIR` yazın → düğme. Akış: yedek → özet → roller
  → sınama → uygulamayı yeni rolle başlatma → sağlık + bağlantı kontrolü. Başarısızsa kendiliğinden eski bağlantıya döner.
  Uygulama 1-3 dakika kesilir.

## 7. Şifreli yedek ve geri yükleme provası

**Biçim (TRLB1):** her yedek için rastgele parola → `AES-256-CBC` (PBKDF2-SHA256, 200.000 tur) ile şifreli gövde; parola
işletme sahibinin **RSA-4096 açık anahtarıyla** (OAEP-SHA256) kilitlenir; gövdenin SHA-256 özeti başlıkta. Parola yalnızca
bellek dosya sisteminde (tmpfs) durur ve hemen silinir.

**Anahtar yönetimi:**
- Anahtar çifti sunucu panelinde, **işletme sahibinin tarayıcısında** üretilir (WebCrypto). Özel anahtar yalnızca cihaza
  iner; sunucuya **yalnızca açık anahtar** gönderilir. Özel anahtar veritabanında, sunucuda veya GitHub'da **bulunmaz**.
- Panel, kaydetmeden önce "ikinci çevrimdışı kopyayı sakladım" onayı ister. İkinci kopyayı ayrı bir yerde (USB bellek,
  kasada çıktı) saklayın; e-posta / sohbet / bulut kullanmayın.
- Şifreleme açıldıktan sonra sunucudaki eski **şifresiz** yedekler silinir; uzak kopya da şifreli gider.
- Anahtar yoksa yedek eskisi gibi alınır ve durum satırında "ŞİFRESİZ" uyarısı görünür (yedekleme hiç durmaz).
- Her yedek sonrası durum (`TAMAM` / `HATA`) sunucu panelinde görünür; hata bildirimi ve günlük kaydı sürer.

**Geri yükleme provası:** panelde **"Geri yükleme provası"** → özel anahtar dosyasını seçin → başlat. En son şifreli yedek
`trlive_drill` adlı **geçici** veritabanına açılır, kullanıcı sayısı ve Coin/elmas/Fasulye toplamları yedek anındaki
özetle karşılaştırılır, geçici veritabanı silinir. Canlı veriye dokunulmaz. Anahtar yalnızca bellekte kullanılır.

## 8. Testler ve sonuçlar (bu ortamda)

| Test | Sonuç |
|---|---|
| Birim testleri (backend) | ✅ hepsi geçti |
| Uçtan uca API testleri (gerçek PostgreSQL) | ✅ 62/62 |
| Uçtan uca testler, uygulama `trlive_app` rolüyle (`E2E_DB_ROLES=1`) | ✅ 62/62 — süper değil, tablo oluşturamıyor, mali kaydı değiştiremiyor/silemiyor, salt okunur rol yazamıyor |
| Support Coin yükleme denemesi | ✅ 403 + denetim kaydı |
| Admin (owner olmayan) Coin yükleme / ekonomi ayarı değiştirme | ✅ 403 + denetim kaydı |
| 2FA'sız yönetici isteği | ✅ 403 `mfa_required` |
| Owner (2FA ile) Coin yükleme | ✅ çalışıyor |
| `db_roles.sql` boş veritabanında + tekrar çalıştırma | ✅ tüm nesneler `trlive_owner`'da, veri değişmedi |
| Şifreli yedek → panel provası (doğru anahtar) | ✅ "veriler birebir aynı" |
| Prova (yanlış anahtar) | ✅ reddedildi |
| Tarayıcıda anahtar üretimi (Chromium) | ✅ indirilen özel anahtar ↔ kaydedilen açık anahtar eşleşti |
| Özel anahtar diskte / kayıtta | ✅ bulunmadı |
| Yönetim paneli tür denetimi (tsc) | ✅ |

Mobil uygulamada bu pakette değişiklik yoktur.

## 9. Geri dönüş yöntemleri

| Değişiklik | Geri dönüş |
|---|---|
| Rol ayrımı | Panel → "Eski bağlantıya dön" (`GERI AL`). Uygulama süper kullanıcı bağlantısına döner; roller zararsız biçimde kalır. Hata olursa kendiliğinden yapılır. |
| Zorunlu MFA | Panel → `STAFF_MFA_REQUIRED=0` (admin/support için). |
| Owner | Panel → `OWNER_USER_IDS` değiştirilir veya boşaltılır (boşsa Coin üretimi kimseye açık değildir). |
| Şifreli yedek | Panel → "Anahtarı kaldır" (`DEGISTIR`): sonraki yedekler şifresiz alınır. Eski şifreli yedekler eski özel anahtarla açılır. |
| Kod | Bir önceki sürüm (2.162.0) paketi yüklenir. `mfa_at` sütunu eski sürümü etkilemez. |

## 10. Kalan riskler ve güvenlik notu

> **Sunucu root erişimi ele geçirilirse A sunucusundaki yapılandırma ve uygulama kontrolleri değiştirilebilir. Owner rolü,
> A root saldırısına karşı bağımsız finansal güvenlik olarak sunulmamalıdır.** Owner, 2FA ve rol ayrımı; yardımcı yöneticilere,
> çalınmış yönetici şifrelerine, uygulama açıklarına ve yanlışlıkla yapılan işlemlere karşı korur. Sunucunun kendisini ele
> geçiren biri `OWNER_USER_IDS` ayarını, kodu veya süper kullanıcı şifresini değiştirebilir. Buna karşı bağımsız güvence,
> planlanan ikinci (özel) sunucu ve ayrı onay mimarisiyle sağlanacaktır; bu pakette kurulmadı.

Diğer riskler:

- Sunucu paneli veritabanına hâlâ süper kullanıcıyla bağlanır (yedek, prova ve rol işlemleri için). Panel şifresi güçlü
  tutulmalı.
- Eski veritabanını aktarma aracı rol ayrımından sonra süper kullanıcıyla çalışır; aktarma sonrası sahiplikler için rol
  ayrımı işlemi bir kez daha çalıştırılmalıdır (tekrar çalıştırılabilir).
- Oda içi moderasyon kalkanı owner hesabını ayrıca kapsamaz (yönetici korumasıyla aynı).
- Ekip 2FA açmadan yayınlanırsa yönetim erişimi kesilir (bölüm 5).
- Özel anahtar kaybolursa şifreli yedekler **açılamaz**: ikinci çevrimdışı kopya zorunludur.
- Bu rapordaki canlı adımlar burada yapılmadı; panelden yapıldıktan sonra kayıtları (`dbroles.log`, `drill.log`, yedek durumu)
  kontrol edin.
