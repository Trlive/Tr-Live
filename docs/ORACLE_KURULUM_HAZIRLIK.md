# Oracle Cloud: B sunucusu için erişim, yapılandırma ve güvenlik hazırlığı (K5)

> **Dürüst durum:** Bu oturumun Oracle Cloud (OCI) hesabına **erişimi yok**. Bu belgedeki hiçbir adım uygulanmadı.
> Hiçbir sunucu, ağ, kural ya da sertifika oluşturulmadı ve doğrulanmadı. Aşağıdakiler bir **hazırlık listesidir**.
> "Hazır" yazan yerler yalnız depodaki kod ve betikleri anlatır.

İlgili belgeler:
- `docs/IKI_SUNUCU_NIHAI_MIMARI.md`: tasarım; §6 kota, §7 anahtarlar, §8 P1–P17 testleri.
- `docs/IKI_SUNUCU_IC_API_KURULUM.md`: iç API ortam değişkenleri.
- `docs/B_SUNUCUSU_FINANS_UCLARI.md`: taşınacak uçlar ve onay bekleyen kurallar.
- `deploy/oracle/KURULUM.md`: bugünkü A sunucusunun kurulumu.

## 1. Sizden gereken erişimler

**Önerilen yol: hesabınızı bana açmayın.** Komutları siz Cloud Shell'de çalıştırın, çıktıyı bana iletin. Ben
değerlendirir ve bir sonraki adımı hazırlarım. Bu yolda hiçbir kimlik bilgisi paylaşılmaz.

| # | Erişim | Neden | Nasıl (en az yetki) |
|---|---|---|---|
| E1 | OCI konsolu + **Cloud Shell** (sizin hesabınız) | Ön kontrol ve kurulum komutları | Kendi hesabınız. Bana şifre ya da API anahtarı vermeyin |
| E2 | *(İsteğe bağlı)* Ayrı IAM kullanıcısı `trlive-b-kurulum` | Komutları benim çalıştırmamı isterseniz | Yalnız bir bölmeye (compartment) yetkili grup, ilke aşağıda. İş bitince kullanıcıyı silin |
| E3 | Alan adı DNS'i (Cloudflare ya da kayıt şirketi) | `pay.` / `fin.` alt alan adı ve B yönetim girişi için Cloudflare Access | Siz eklersiniz; ben kaydı yazarım |
| E4 | GitHub depo **Secrets** | B için dağıtım iş akışı yazılırsa | Siz eklersiniz. Değerleri sohbete yazmayın |
| E5 | PayTR mağaza paneli, Google Play Console | Taşımadan sonra anahtarları **yenilemek** (mimari §7) | Yalnız siz |
| E6 | B yöneticisi: **yalnız owner** | Kararınız: iki kişi onayı yok | Hesap kurtarma planı: `docs/KARAR_SON_NETLESTIRME.md` §3.3 |

E2 için IAM ilkesi (tenancy düzeyinde; `<BOLME>` = B için yeni bölme adı):

```
Allow group trlive-b-kurulum to manage virtual-network-family in compartment <BOLME>
Allow group trlive-b-kurulum to manage instance-family in compartment <BOLME>
Allow group trlive-b-kurulum to manage volume-family in compartment <BOLME>
Allow group trlive-b-kurulum to manage bastion-family in compartment <BOLME>
Allow group trlive-b-kurulum to manage object-family in compartment <BOLME>
Allow group trlive-b-kurulum to read limits in tenancy
Allow group trlive-b-kurulum to read usage-budgets in tenancy
```

Bu ilke **tenancy yöneticiliği, faturalama, kullanıcı/ilke yönetimi ve A'nın bölmesine erişim vermez**.

## 2. Sizin vermeniz gereken kararlar

| # | Karar | Seçenekler / öneri |
|---|---|---|
| K-a | Bölge | A ile **aynı bölge** (özel ağ ve gecikme için zorunluya yakın) |
| K-b | Ücret | Ön kontrolde A1 kullanılabilir ≥ 1 OCPU / 6 GB ise ücretsiz. Değilse Pay As You Go + aylık bütçe uyarısı (ör. 20 $, %50 ve %100) |
| K-c | Alan adı | `pay.<alanadi>` (ödeme ve bayi) + B yönetimi için Access arkasında ayrı alt alan adı |
| K-d | B yöneticisi | Yalnız owner (kararınız); TOTP zorunlu |
| K-e | Bakım penceresi | Taşıma günü ~15 dk finans kesintisi (mimari §5.2) |
| K-f | Gizli bilgi saklama | **OCI Vault** (önerilen, ücretsiz katmanda 20 anahtara kadar) ya da root 600 dosya |

## 3. Yapılandırma adımları (sıralı; hepsi YAPILMADI)

| # | Adım | Ayrıntı | Doğrulama |
|---|---|---|---|
| Y1 | Ön kontrol | `deploy/oracle/b/oci_on_kontrol.sh <BOLME_OCID> <A_OCID>`: **yalnız okur** (kota, VCN, subnet, ağ geçitleri, NSG, VNIC/IP, bütçe) | Çıktıyı bana iletin |
| Y2 | Bölme | `trlive-b` bölmesi (A'dan ayrı yetki sınırı) | Konsol |
| Y3 | Özel subnet | A'nın VCN'inde yeni subnet, ör. `10.0.2.0/24`, **Prohibit public IP = Evet** | P2 |
| Y4 | Yönlendirme | Özel subnet route table: `0.0.0.0/0 → NAT Gateway`, Oracle hizmetleri → **Service Gateway** (yedekler Object Storage'a internetsiz gider). Internet Gateway **yok** | P3 |
| Y5 | NSG `nsg-b` | Giriş: A'nın özel IP'si → 3100/tcp; Bastion → 22/tcp. Başka giriş yok. Çıkış: 443/tcp (PayTR, TronGrid, Google), 123/udp (NTP) | P6, P7 |
| Y6 | NSG `nsg-a` ekleri | Çıkış: B özel IP → 3100/tcp. Giriş: B özel IP → A iç API portu (B→A `credit`) | P6 |
| Y7 | Bastion | OCI Bastion hizmeti (ücretsiz), hedef özel subnet, oturum süresi en çok 3 saat | Bastion oturumu açılır |
| Y8 | B örneği | `VM.Standard.A1.Flex`, 1 OCPU / 6 GB, Ubuntu 24.04 aarch64, 50 GB önyükleme diski (Oracle tarafından şifreli). Genel IP **atanmaz**. NSG `nsg-b` | P1, P4 |
| Y9 | Yazılım | Docker + compose, PostgreSQL 16 yalnız `127.0.0.1`, otomatik güvenlik güncellemeleri. Örnek: A için olan `deploy/oracle/cloud-init.sh` | P8 |
| Y10 | Veritabanı rolleri | A ile aynı rol ayrımı: `deploy/oracle/db_roles.sql` (owner, migrator, app, ro, finance). Uygulama süper kullanıcı değil | P17 |
| Y11 | Yedek | Object Storage kovası, **şifreli** yedek (`deploy/oracle/backup.sh` mantığı). Saklama kuralı ve silme kilidi (retention rule). WAL arşivi 15 dk (mimari §5.3) | Geri yükleme provası (`restore_test.sh` benzeri) |
| Y12 | İzleme | OCI Monitoring alarmları: örnek kapandı, CPU > %80 ve disk > %80 (10 dk). Notifications ile e-posta. Ayrıca outbox `dead` uyarısı (kodda var) | Deneme alarmı |
| Y13 | Kayıt saklama | OCI Audit saklama süresi 365 gün | Konsol |

## 4. Güvenlik adımları (hepsi YAPILMADI)

| # | Adım | Ayrıntı | Durum |
|---|---|---|---|
| G1 | Özel CA | Çevrim dışı makinede (internete bağlı olmayan dizüstü ya da USB'den açılan sistem) P-256 CA. `ca.key` sunuculara **asla** konmaz | Komutlar hazır (`IKI_SUNUCU_IC_API_KURULUM.md` §2, madde 2); üretilmedi |
| G2 | Sunucu sertifikaları | `trlive-a` ve `trlive-b`, 30 gün, yenileme takvimi. İptal için parmak izi engel listesi | Kod CN denetimi yapıyor (`INTERNAL_PEER_CN`); üretilmedi |
| G3 | HMAC anahtarları | Yön başına ayrı, `openssl rand -hex 32`. 90 günde bir değişir; geçişte `eski,yeni` | Kod aynı anahtarı iki yönde reddeder |
| G4 | SSH | Yalnız anahtar, parola kapalı, root girişi kapalı. B'ye yalnız Bastion'dan. A'nın 22 portu **en son** kapatılır (kilitlenmemek için önce Bastion'dan giriş denenir) | — |
| G5 | Sunucu sertleştirme | Varsayılan iptables reddi + yalnız gerekli portlar; fail2ban; `unattended-upgrades`; saat eşitleme | A için `deploy/oracle/firewall.sh` ve `deploy/fail2ban` var; B'ye uyarlanmadı |
| G6 | Gizli bilgiler | PayTR, TronGrid ve Google hizmet hesabı **yalnız B'de** (Vault ya da 600 dosya). Yedeklerde gizli bilgi yok | — |
| G7 | Anahtar yenileme | Taşıma bitince PayTR anahtarları ve Google hizmet hesabı anahtarı **yenilenir**, A'dakiler silinir (bugüne kadar A'da durdukları için) | Siz (E5) |
| G8 | TLS geçirme (SNI passthrough) | A'daki nginx, `pay.<alanadi>` trafiğini çözmeden B'ye aktarır (`stream` + `ssl_preread`). TLS'i B çözer | **Yazılmadı**; depoda `ssl_preread` yapılandırması yok |
| G9 | B yönetimi | Yalnız Cloudflare Access ya da Bastion arkasında. Yalnız owner + TOTP (her finans işleminde yeniden kod) | **Yazılmadı** (B yönetim arayüzü ve onay akışı yok) |
| G10 | B'nin oturum anahtarı | EdDSA özel anahtar yalnız B'de (bayi oturumu, karar 11.2) | **Yazılmadı** |
| G11 | Bütçe | Pay As You Go'ya geçilecekse önce bütçe ve uyarı | Siz |

## 5. Doğrulama

- Kurulum adımlarından sonra mimari belgesindeki **§8 P1–P17** testleri çalıştırılır. Hepsi beklenen sonucu vermeden
  canlıya geçilmez.
- P9–P12 (mTLS reddi, yanlış HMAC, tekrar oynatma, idempotency) bugün yalnız **yerel testlerle** kanıtlı:
  `backend/test/internal_*.test.js`, gerçek sertifikalar ve gerçek PostgreSQL ile. Gerçek sunucularda doğrulanmadı.

## 6. Hazır olanlar ve olmayanlar

| Hazır (depoda, testli) | Hazır değil |
|---|---|
| İç API altyapısı: mTLS, HMAC, nonce, idempotency, outbox (`backend/src/infrastructure/internal_auth/`) | B için cloud-init / kurulum betiği |
| Migration 136 (iç API tabloları; canlıya uygulanmadı) | A'da SNI geçirme yapılandırması (G8) |
| Rol ayrımı betiği (`db_roles.sql`), şifreli yedek ve geri yükleme betikleri (A için) | B yönetim arayüzü, owner onay akışı, B defteri (G9) |
| Yalnız okuyan ön kontrol betiği (`deploy/oracle/b/oci_on_kontrol.sh`) | Finans uçlarının iki modlu hâli (`FINANCE_MODE=remote` yolları); karar listesi onay bekliyor |
| Taşınacak uç envanteri (`docs/B_SUNUCUSU_FINANS_UCLARI.md`) | Gerçek OCI ağı, örnek, sertifika ve anahtarlar |

## 7. Sizden ilk istenen

1. Cloud Shell'de `bash oci_on_kontrol.sh <BOLME_OCID> <A_INSTANCE_OCID>` çalıştırıp çıktıyı iletin. Betiği
   depodan kopyalayın; yalnız okur.
2. Bölüm 2'deki kararları (K-a … K-f) verin.
3. `docs/B_SUNUCUSU_FINANS_UCLARI.md` bölüm 11'deki iş kurallarını onaylayın ya da düzeltin.
