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

**Biçim (TRLB2, bölüm 11.1):** her yedek için rastgele 32 baytlık veri anahtarı → `AES-256-GCM` (doğrulanmış şifreleme,
1 MiB'lık parçalar, her parçanın etiketi ayrı doğrulanır); veri anahtarı işletme sahibinin **RSA-4096 açık anahtarıyla**
(OAEP-SHA256) kilitlenir. Veri anahtarı yalnızca bellek dosya sisteminde (tmpfs) durur ve hemen silinir. Eski TRLB1
(AES-256-CBC) yedekler yalnızca okunur, artık üretilmez.

**Anahtar yönetimi:**
- Anahtar çifti sunucu panelinde, **işletme sahibinin tarayıcısında** üretilir (WebCrypto). Özel anahtar yalnızca cihaza
  iner; sunucuya **yalnızca açık anahtar** gönderilir. Özel anahtar veritabanında, sunucuda veya GitHub'da **bulunmaz**.
- Panel, kaydetmeden önce "ikinci çevrimdışı kopyayı sakladım" onayı ister. İkinci kopyayı ayrı bir yerde (USB bellek,
  kasada çıktı) saklayın; e-posta / sohbet / bulut kullanmayın.
- Şifreleme kurulduktan sonra **şifresiz yedek hiçbir koşulda alınmaz**: açık anahtar silinirse / bozulursa yedek alınmaz,
  panelde kırmızı alarm çıkar (bölüm 11.2). Uzak kopya da yalnızca şifreli gider.
- Sunucudaki eski **şifresiz** yedekler (yerel ve uzak) ancak yeni biçimde şifreli yedek doğrulanıp **geri yükleme provası
  başarılı** olduktan sonra silinir.
- Şifreleme hiç kurulmadıysa (ilk kurulum öncesi) eski şifresiz yedek sürer ve panelde alarm görünür.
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
| Şifreli yedek | Şifresiz yedeğe dönülmez (bilerek). Anahtar kaybolduysa / sızdıysa panel → "Anahtarı kaldır" (`DEGISTIR`) → hemen yeni anahtar üretin; arada yedek alınmaz. Eski şifreli yedekler eski özel anahtarla açılır. |
| Finansal tablo kısıtları | `db_roles.sql` içindeki finansal bölüm kaldırılıp rol ayrımı panelden tekrar uygulanır, ya da panel → "Eski bağlantıya dön". |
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

---

## 11. Canlı öncesi son güvenlik düzeltmesi (2.163.0)

### 11.1 Yedek biçimi: TRLB2 (doğrulanmış şifreleme)

```
"TRLB2\n"
base64( RSA-4096-OAEP-SHA256( 32 baytlık veri anahtarı ) ) "\n"
nonce öneki (8 bayt, rastgele)
kayıt*  = başlık (4 bayt: üst bit "son kayıt", alt 31 bit uzunluk ≤ 1 MiB) + AES-256-GCM şifreli metin + 16 bayt etiket
nonce   = önek (8) + kayıt sırası (4)          AAD = "TRLB2" + önek + sıra + kayıt başlığı
```

- **Her yedekte yeni** rastgele veri anahtarı ve nonce öneki (`crypto.randomBytes` / `openssl rand`); her kayıtta farklı nonce.
- Her kayıt etiketiyle doğrulanmadan **tek bayt bile dışarı verilmez**. Değiştirilmiş, yeri değiştirilmiş, kesilmiş ya da
  sonuna ekleme yapılmış dosya **reddedilir**.
- `openssl enc` GCM desteklemediği için şifreleme panel imajındaki Node ile yapılır (`backup_crypto.mjs encrypt`). Veri anahtarı
  standart girdinin ilk 32 baytı olarak geçer: komut satırında, ortamda ya da diskte görünmez.
- Yedek alındıktan hemen sonra anahtar bellekteyken tüm dosya GCM ile çözülüp gzip bütünlüğü denetlenir; geçmezse yedek
  sayılmaz.
- **TRLB1** (AES-256-CBC + SHA-256 özet) yalnızca okunur: prova ve elle açma aracı eski dosyaları açar, yenisi üretilmez. İki biçim
  ilk satırdan ayırt edilir, karışmaz.
- Elle geri yükleme: `node backup_crypto.mjs open <yedek> <ozel-anahtar.pem> > yedek.sql.gz` (çıkış kodu 0 değilse çıktı
  kullanılmaz). Ayrıntı: `deploy/oracle/KURULUM.md` bölüm 7.

> Bu düzeltme sırasında testler bir hatayı yakaladı ve giderildi: komut satırı aracı veri anahtarını kopyalamadan sıfırlıyordu.
> Şifreleme ve doğrulama aynı (sıfır) anahtarla yapıldığı için betik içi doğrulama bunu göremezdi. Artık anahtar ayrı tampona
> kopyalanıyor ve "sıfır anahtarla açılamaz" testi var. Bu hata hiçbir zaman canlıya çıkmadı (TRLB2 ilk kez bu düzeltmede eklendi).

### 11.2 Şifresiz yedek engeli

| Durum | Yedek davranışı | Panel |
|---|---|---|
| Şifreleme hiç kurulmadı (`env/backup_encryption` ve açık anahtar yok) | Eski şifresiz yedek sürer (yedeksiz kalınmasın diye) | Üstte alarm: "Yedekler ŞİFRESİZ" |
| Kuruldu, açık anahtar var, prova henüz başarılı değil | **Yalnızca şifreli** yedek. Şifresiz eski yedekler yerelde ve uzakta **korunur** | "Kurulum tamamlanmadı" |
| Kuruldu, prova başarılı (`state/backup_drill_ok`) | Yalnızca şifreli. Şifresiz eski yedekler yerelden ve uzaktan **silinir** | "Kurulum tamam" |
| Kuruldu ama açık anahtar silinmiş / bozuk | Yedek **ALINMAZ**, çıkış kodu 1, şifresize dönülmez | Kırmızı alarm: "Yedek alınamadı" |

- "Kuruldu" işareti (`env/backup_encryption`) açık anahtar kaydedilince yazılır ve anahtar kaldırılınca **silinmez**.
- Prova yalnızca özet tam tutarsa ve yedek TRLB2 ise "başarılı" sayılır. Yeni anahtar kaydedilince ya da anahtar kaldırılınca
  bu işaret silinir, prova yeniden gerekir.
- Uzak kopya aynı kurala uyar: şifreleme kurulduysa yalnızca `.sql.gz.enc` yüklenir; şifresiz uzak yedekler prova başarılı
  olana kadar 30 günlük temizlikten de korunur.
- Panelde "Şimdi yedek al" düğmesi eklendi (kurulumu gece yedeğini beklemeden tamamlamak için).

### 11.3 `trlive_app` tablo bazında yetki matrisi

Kaynak: tüm migration'lar uygulanmış boş bir veritabanında `db_roles.sql` (iki kez, tekrar çalıştırılabilirlik) uygulandıktan
sonra PostgreSQL'in kendisinden okundu (`has_table_privilege`, `has_column_privilege`, `pg_class.relowner`). ALTER ve
sahiplik: hiçbir tabloda yok (hepsinin sahibi NOLOGIN `trlive_owner`; `trlive_app` bu role üye değil). REFERENCES / TRIGGER:
verilmedi. Rol: süper değil, rol / veritabanı oluşturamaz, RLS atlayamaz, `session_replication_role` değiştiremez.

| Grup | Tablo | SELECT | INSERT | UPDATE | DELETE | TRUNCATE | ALTER / sahiplik | Gerekçe / not |
|---|---|:-:|:-:|---|:-:|:-:|:-:|---|
| Bakiyeler (Coin/Diamond/Fasulye) | `agencies` | ✅ | ✅ | ✅ tümü | ❌ | ❌ | ❌ (sahibi `trlive_owner`) | Ajans ayarları güncellenir. Silme kaldırıldı: maaş kayıtları ajansa CASCADE ile bağlı. |
| Bakiyeler (Coin/Diamond/Fasulye) | `users` | ✅ | ✅ | ✅ tümü | ❌ | ❌ | ❌ (sahibi `trlive_owner`) | Her Coin/Diamond/Fasulye işleminde bakiye sütunu güncellenir; profil alanları da bu tabloda. |
| Bayi | `dealer_accounts` | ✅ | ✅ | ✅ tümü | ❌ | ❌ | ❌ (sahibi `trlive_owner`) | Bayi stoğu her satış/yüklemede güncellenir. |
| Bayi | `dealer_api_orders` | ✅ | ✅ | yalnızca `transaction_id` | ❌ | ❌ | ❌ (sahibi `trlive_owner`) | Yalnızca durum / onay sütunları. |
| Bayi | `dealer_topup_requests` | ✅ | ✅ | yalnızca `status`, `reviewed_by`, `reviewed_at`, `review_note` | ❌ | ❌ | ❌ (sahibi `trlive_owner`) | Yalnızca durum / onay sütunları. |
| Bayi | `dealer_transactions` | ✅ | ✅ | yalnızca `status` | ❌ | ❌ | ❌ (sahibi `trlive_owner`) | Yalnızca durum / onay sütunları. |
| Coin | `coin_budgets` | ✅ | ✅ | ✅ tümü | ✅ | ❌ | ❌ (sahibi `trlive_owner`) | Yardımcı admin Coin bütçesi AYARI (geçmiş kaydı değil); Paket 1 ile Coin yetkisi zaten kapalı. |
| Coin | `play_purchases` | ✅ | ✅ | yalnızca `status`, `consumed`, `voided_at`, `clawback_coins` | ❌ | ❌ | ❌ (sahibi `trlive_owner`) | Google iadesinde geri alım (voided_at, clawback_coins) ve tüketim işareti. |
| Coin | `wallet_transactions` | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ (sahibi `trlive_owner`) | Yalnızca eklenebilir defter. |
| Denetim | `financial_audit_logs` | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ (sahibi `trlive_owner`) | Yalnızca eklenebilir defter. |
| Diamond / hediye | `gift_transactions` | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ (sahibi `trlive_owner`) | Yalnızca eklenebilir defter. |
| Diamond / hediye | `period_diamond_conversions` | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ (sahibi `trlive_owner`) | Yalnızca eklenebilir defter. |
| Fasulye / maaş | `agency_commissions` | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ (sahibi `trlive_owner`) | Yalnızca eklenebilir defter. |
| Fasulye / maaş | `agency_statements` | ✅ | ✅ | yalnızca `status`, `paid_at`, `paid_by`, `pay_note` | ❌ | ❌ | ❌ (sahibi `trlive_owner`) | Yalnızca durum / onay sütunları. |
| Fasulye / maaş | `agency_transfers` | ✅ | ✅ | yalnızca `status`, `note`, `decided_at`, `decided_by` | ❌ | ❌ | ❌ (sahibi `trlive_owner`) | Yalnızca durum / onay sütunları. |
| Fasulye / maaş | `assistant_statements` | ✅ | ✅ | yalnızca `status`, `paid_at`, `paid_by`, `pay_note` | ❌ | ❌ | ❌ (sahibi `trlive_owner`) | Yalnızca durum / onay sütunları. |
| Fasulye / maaş | `host_statements` | ✅ | ✅ | yalnızca `status`, `paid_at`, `paid_by`, `pay_note`, `advance_cents`, `converted_diamonds`, `converted_coins` | ❌ | ❌ | ❌ (sahibi `trlive_owner`) | Ödeme durumu + avans düşümü (advance_cents) + Diamond→Coin çevirimi (converted_*) sütunları; maaş tutarı (salary_cents vb.) değiştirilemez. |
| Fasulye / maaş | `payout_periods` | ✅ | ✅ | yalnızca `wallet_mode` | ❌ | ❌ | ❌ (sahibi `trlive_owner`) | Yalnızca durum / onay sütunları. |
| Fasulye / maaş | `referral_statements` | ✅ | ✅ | yalnızca `status`, `paid_at`, `paid_by`, `pay_note` | ❌ | ❌ | ❌ (sahibi `trlive_owner`) | Yalnızca durum / onay sütunları. |
| Fasulye / maaş | `salary_advances` | ✅ | ✅ | yalnızca `applied_period_id` | ❌ | ❌ | ❌ (sahibi `trlive_owner`) | Yalnızca durum / onay sütunları. |
| Fasulye / maaş | `salary_transfer_runs` | ✅ | ✅ | yalnızca `finished_at`, `paid_count`, `paid_cents`, `skipped_count` | ❌ | ❌ | ❌ (sahibi `trlive_owner`) | Yalnızca durum / onay sütunları. |
| Fasulye / maaş | `usd_coin_exchanges` | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ (sahibi `trlive_owner`) | Yalnızca eklenebilir defter. |
| Fasulye / maaş | `usd_dealer_transfers` | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ (sahibi `trlive_owner`) | Yalnızca eklenebilir defter. |
| Fasulye / maaş | `usd_transactions` | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ (sahibi `trlive_owner`) | Yalnızca eklenebilir defter. |
| Çekim / ödeme | `game_wallet_tx` | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ (sahibi `trlive_owner`) | Yalnızca eklenebilir defter. |
| Çekim / ödeme | `payment_events` | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ (sahibi `trlive_owner`) | Yalnızca eklenebilir defter. |
| Çekim / ödeme | `payment_orders` | ✅ | ✅ | yalnızca `status`, `provider_ref`, `pay_data`, `note`, `paid_at`, `decided_by` | ❌ | ❌ | ❌ (sahibi `trlive_owner`) | Ödeme sonucu (durum, sağlayıcı referansı, ödeme bilgisi). Tutar (coins, price_try, amount_minor) değiştirilemez. |
| Çekim / ödeme | `usd_withdrawals` | ✅ | ✅ | yalnızca `status`, `admin_note`, `decided_by`, `decided_at` | ❌ | ❌ | ❌ (sahibi `trlive_owner`) | Yalnızca durum / onay sütunları. |

**Değiştirme yetkisi gereken yerler, nedeni ve riski:**

- **`users` / `dealer_accounts` bakiyeleri (tablo düzeyinde UPDATE):** Her Coin, Diamond, Fasulye ve bayi işlemi bakiye
  sütununu günceller. Bu yetki olmadan uygulama çalışmaz. **Risk:** uygulama süreci ele geçirilirse bakiye doğrudan
  yazılabilir. **Önlem:** bu tablolarda silme yok; her bakiye değişikliğinin karşılığı olan defter satırı
  (`wallet_transactions`, `usd_transactions`, `dealer_transactions` …) silinemez ve değiştirilemez. Bakiye ile defter
  arasındaki fark mutabakat işinde (`wallet_recon_*`) görünür. Bağımsız güvence ikinci sunucu mimarisindedir (bölüm 10).
- **`host_statements.advance_cents`, `converted_diamonds`, `converted_coins`:** Maaş avansının düşülmesi ve dönem sonu
  Diamond→Coin çevirimi bu sütunlara yazılır. Maaş tutarı sütunları (`salary_cents`, `base_salary_cents` …) değiştirilemez.
- **`play_purchases.clawback_coins` / `voided_at`:** Google iade bildiriminde geri alınan Coin kaydı.
- **Durum sütunları** (`status`, `paid_at`, `decided_by`, `review_note` …): onay, ödeme ve iptal akışı. Tutar ve kişi
  sütunları bu tablolarda değiştirilemez.
- **CASCADE notu:** Bazı maaş tabloları `agencies` / `payout_periods` / `users` silinince zincirleme silinir. Zincirleme silme
  tablo sahibinin yetkisiyle çalışır. Bu yüzden uygulamanın bu üst tablolardan silme yetkisi kaldırıldı.
- **Yeni tablolar:** Migration'ın ileride oluşturacağı tablolar varsayılan olarak okuma/yazma/silme alır. Finansal bir tablo
  eklenirse `db_roles.sql` politika satırına eklenmeli. Kod bir defter tablosuna UPDATE/DELETE ya da durum tablosunda yeni
  bir sütuna UPDATE eklerse `db_roles_grants.test.js` düşer.

### 11.4 Testlerin tek tek sonuçları (bu ortamda, gerçek PostgreSQL 16 + openssl + Node 22)

| # | Test | Dosya | Sonuç |
|---|---|---|---|
| 1 | Şifreli yedek (TRLB2) doğru özel anahtarla birebir açılır; dosyada düz metin yok; elle açma aracı çalışır | `backend/test/backup_crypto.test.js` | ✅ |
| 2 | Yanlış özel anahtarla açılamaz; elle açma aracı hiç çıktı vermez | aynı | ✅ |
| 3 | Şifreli verinin TEK baytı değişince reddedilir (şifreli metin, son etiket, nonce öneki, kayıt başlığı, orta) + kesilmiş dosya + sona ekleme | aynı | ✅ |
| 4 | Her yedekte farklı veri anahtarı ve nonce | aynı | ✅ |
| 5 | Şifreleme kuruluyken açık anahtar yoksa / bozuksa yedek alınmaz, şifresiz dosya oluşmaz, eski yedek silinmez | aynı | ✅ |
| 6 | Şifresiz eski yedekler yalnızca başarılı prova sonrası silinir | aynı | ✅ |
| 7 | Kurulum öncesi eski davranış + uyarı | aynı | ✅ |
| 8 | Eski TRLB1 yedeği hâlâ açılır; bozulmuş TRLB1 özetten reddedilir | aynı | ✅ |
| 9 | Komut satırı şifreleyicisi gerçek anahtarı kullanır (sıfır anahtarla açılamaz) | aynı | ✅ |
| 10 | Panel provası TRLB2: doğru anahtar → "veriler birebir aynı", kurulum "tamam"; değiştirilmiş dosya → reddedildi, prova başarılı sayılmadı | elle (panel + PostgreSQL) | ✅ |
| 11 | Koddaki her UPDATE/DELETE `db_roles.sql` politikasına uyuyor (6 alt test) | `backend/test/db_roles_grants.test.js` | ✅ |
| 12 | `trlive_app`: 10 defter tablosunda UPDATE / DELETE / TRUNCATE / ALTER / satır kilidi reddedildi; 8 durum tablosunda izinli sütun güncellendi, tutar sütunu reddedildi, DELETE / TRUNCATE reddedildi; `users`, `dealer_accounts`, `agencies` silinemez / boşaltılamaz / ALTER edilemez; tetikleyici kapatma, replikasyon modu, rol oluşturma reddedildi | `backend/e2e/api.e2e.js` (E2E_DB_ROLES=1) | ✅ |
| 13 | Tüm uçtan uca testler uygulama `trlive_app` ile çalışırken | aynı (E2E_DB_ROLES=1) | ✅ 64/64 (günlükte hiç "permission denied" yok) |
| 14 | Tüm uçtan uca testler (normal) | `backend/e2e/api.e2e.js` | ✅ 63/63 (+1 yalnızca rol modunda çalışan test atlandı) |
| 15 | Owner olmayan admin: Coin yükleme, Fasulye, ekonomi ayarı, Coin paketi → 403 + denetim kaydı; support: Coin → 403 + denetim kaydı; 2FA'sız → `mfa_required` | `backend/e2e/api.e2e.js` | ✅ (13 ve 14 içinde) |
| 16 | Birim testleri (tümü) | `backend/test` | ✅ 579 geçti, 0 hata (3 ortam testi atlandı) |
| 17 | Yönetim paneli tür denetimi | `web/panel` (tsc) | ✅ |

Not: Rol modunda ilk çalıştırmada "ay sonu" testi bir kez düştü. Sebep yetki değildi: kapanış bildirimi arka planda yazılıyor,
test ise hemen okuyordu (zamanlama yarışı; bu kısım test sürecinde süper kullanıcıyla çalışır). Uygulama davranışı
değiştirilmedi; test bildirimi kısa süre bekleyecek şekilde düzeltildi. Sonraki iki tam çalıştırmada geçti.

### 11.5 Değiştirilen dosyalar (bu düzeltme)

| Dosya | Değişiklik |
|---|---|
| `deploy/oracle/panel/backup_crypto.mjs` | TRLB2 (AES-256-GCM, parça doğrulama) yazma/okuma, TRLB1 yalnızca okuma, komut satırı (`encrypt`, `decrypt`, `open`) |
| `deploy/oracle/backup.sh` | TRLB2, şifresiz yedek engeli, prova sonrası silme, uzak kopya kuralı, panel isteği |
| `deploy/oracle/panel/server.mjs` | Prova iki biçim, kurulum durumu, alarm, "Şimdi yedek al", anahtar kaldırınca yedek durur |
| `deploy/oracle/install.sh` | `trlive-backupnow.path` (panelden yedek) |
| `deploy/oracle/db_roles.sql` | Finansal tablolar: yalnızca eklenebilir defterler, sütun düzeyinde UPDATE, silme yok |
| `deploy/oracle/db_roles.sh` | Canlı sınamaya tablo bazında denetimler |
| `deploy/oracle/KURULUM.md` | Şifreli yedekten geri yükleme |
| `backend/test/backup_crypto.test.js`, `backend/test/db_roles_grants.test.js` | Yeni testler |
| `backend/e2e/api.e2e.js` | `trlive_app` tablo bazında yetki testi |

### 11.6 Canlıya geçişte uygulanacak adımlar (sırayla)

1. Ekibin (admin / yardımcı admin) 2FA'yı açtığını doğrulayın (bölüm 5).
2. Zip'i GitHub'a yükleyin; sunucu en geç 5 dakikada günceller. Panel imajı yeniden derlenir (yeni şifreleyici).
3. Owner hesabını kurun (bölüm 3).
4. Sunucu paneli → **Yedek şifreleme** → anahtar üret → özel anahtarı indir → **ikinci çevrimdışı kopya** → kaydet.
5. **Şimdi yedek al** → durum "TAMAM (şifreli) … provası bekleniyor" olmalı.
6. **Geri yükleme provası** → "✅ PROVA BAŞARILI" ve üstte "Kurulum tamam". Özet tutmazsa gece yedeğinden sonra tekrarlayın.
7. Ertesi gün: durum satırı "TAMAM (şifreli)", şifresiz eski yedekler silinmiş olmalı (uzakta da).
8. Kullanıcı azken **Rolleri ayır** → kayıtta tüm ✓ satırları (defter, tutar, silme denetimleri dahil) ve "TAMAM".
9. Bir hata olursa: rol ayrımı kendiliğinden geri döner; yedek hatası panelde kırmızı alarm olarak görünür.

### 11.7 Canlı sistemde henüz yapılmamış işlemler

Bu oturumdan canlı sunucuya erişim yoktur; aşağıdakilerin **hiçbiri canlıda yapılmadı**:

- 2.163.0'ın sunucuya yüklenmesi
- Owner hesabının açılması, `OWNER_USER_IDS` girilmesi, owner 2FA
- Ekibin 2FA'yı açması
- Yedek anahtarının üretilmesi ve ikinci çevrimdışı kopya
- İlk TRLB2 yedeği ve geri yükleme provası
- Şifresiz eski yedeklerin silinmesi (prova sonrası kendiliğinden)
- PostgreSQL rol ayrımı ve finansal tablo kısıtları
- Canlı veritabanında yetki matrisinin doğrulanması (rol ayrımı kaydında görünür)

Canlıda veritabanı sıfırlanmadı, bakiye değiştirilmedi, kullanıcı silinmedi, canlı anahtarlara dokunulmadı.
