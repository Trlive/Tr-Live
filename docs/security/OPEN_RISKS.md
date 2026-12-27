# TR Live — Açık Riskler (güvenlik çalışması, 2026-12-19)

Finans/hukuk kaynaklı genel risk listesi `docs/OPEN_RISKS.md` (R-01…R-26) dosyasındadır; burada yinelenmez, yalnız
güvenlik çalışmasından doğan veya onu sınırlayan maddeler vardır.

## 1. Açık bulgular

| No | Öncelik | Durum | Risk | Kapatmak için gereken | Sahibi |
|---|---|---|---|---|---|
| SEC-01 | P2 | DOĞRULANDI | Eski Android imza anahtarı ve parolası git geçmişinde (eklendiği commit `422f9c6`, kaldırıldığı `55cf9f9`/`a1a9dd7`). Bugünkü APK farklı anahtarla imzalı | Play Console'da bu sertifikanın (parmak izi başı `25:98:74:44`) hiçbir uygulama/yükleme anahtarı olarak kayıtlı olmadığını teyit etmek. Kayıtlıysa Play'den yükleme anahtarı sıfırlama. Geçmişi yeniden yazmak öneri değil (tüm kopyalar ve PR'lar bozulur) | Owner |
| SEC-05 | P3 | OLASI | Çok IP'den yavaş şifre denemesi; giriş sayaçları süreç belleğinde (iki süreç ayrı sayar) | Gerekirse DB/Redis tabanlı hesap sayacı. Bugünkü sınırlar + 2FA ile kabul edildi | Ürün kararı |
| SEC-06 | P2 | DOĞRULANDI | KYC anahtarları varsayılan kapalı: kapalıyken para çekimi ve bayi aktarımı kimlik istemez (`docs/OPEN_RISKS.md` R-05, R-07) | Hukuk onayı sonrası panelden anahtarları açmak. Kendiliğinden açılmaz (kural gereği) | Owner + hukuk |

## 1b. Dijital varlık koruması (v2.182.0) — açık kalanlar

Ayrıntı: `VARLIK_KORUMA.md` §6.

| No | Risk | Durum |
|---|---|---|
| AV-R1 | APK arayüz görsellerinin şifre anahtarı uygulamada gömülü; tersine mühendislikle çözülebilir | Kabul edildi (yalnız zorlaştırır) |
| AV-R2 | Giriş yapmış kullanıcı görebildiğini kaydedebilir (saatte 1500'e kadar, ekran kaydı) | Sınır + sayaç + yönetim listesi ile izlenir |
| AV-R3 | İptal edilen oturumun JWT'si ≤1 saat (eski tip tokenlarda daha uzun) medya alabilir | Kabul edildi (performans) |
| AV-R4 | `/uploads/` altındaki eski dosyalar herkese açık | Canlıda salt okunur sayım önerildi |
| AV-R5 | Root'lu cihazda uygulama önbelleği düz dosya | Kabul edildi (VAP düz dosya ister) |
| AV-R6 | Zorunluluk ancak panelde en düşük sürüm ≥ 2.182.0 yapılınca açılır | Owner adımı |
| AV-R7 | Şifreli görseller, korumalı medya ve yeniden imzalı APK kilidi telefonda denenmedi | CİHAZDA DOĞRULANMADI |

## 2. Test edilemeyen alanlar (güvenli sayılmaz)

| Alan | Neden | Ne gerekir |
|---|---|---|
| Canlı sunucu (portlar, SSH, firewall, TLS, kullanıcılar) | Erişim yok, kural gereği bağlanılmadı | `INFRASTRUCTURE_SECURITY_AUDIT.md` §owner kontrolleri |
| Canlı DB rolleri ve ayrıcalıkları | Erişim yok | `db_roles.sh` çıktısının sunucuda salt okunur kontrolü |
| Dış oyun sunucuları | Bağlı oyun sunucusu yok | Panelden biri bağlanınca ayrı inceleme |
| Fiziksel cihaz (yedekleme kapalı, depolama, kök/jailbreak, ağ) | Cihaz yok | Telefonda deneme |
| APK birleşik manifest (`allowBackup=false`) | Yerelde Android derlemesi yok | CI `android_derleme` işi |
| Android Gradle bağımlılıkları ve yerel C kütüphaneleri CVE | Tarayıcı (osv.dev) erişimi kapalı | Ağ izni veya ayrı tarama |
| LiveKit sunucusu ve TURN | Üçüncü taraf altyapıya saldırı testi yapılmaz | Kendi test sunucusunda ayrı test |
| PayTR / Play gerçek geri çağrıları | Gerçek sağlayıcı kullanılamaz | Sağlayıcı test ortamı |
| KVKK hukuki uygunluk | Teknik denetim hukuki görüş değildir | Avukat |

## 3. Test ortamı notları

- Yerel PostgreSQL 16.15, üretim 18: sürüm farkı olası davranış farkı bırakır; CI PostgreSQL ile tekrar edilir.
- Yerelde Node 22 ile uçtan uca test süreci son testten sonra kapanmadı (açık bağlantı). Tüm testler geçmişti; süreci ben
  sonlandırdım. CI Node 20 kullanır; CI sonucu esas alınır. Kök neden (açık tutamaç) ayrıca incelenmeli.
- `agency_transfer_dispute` T5 testi daha önce bir kez kararsız düştü (`docs/OPEN_RISKS.md` R-23).
