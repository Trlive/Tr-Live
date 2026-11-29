# TR LIVE — AŞAMA 1: İki sunuculu mimari ön denetimi

Tarih: 29 Kasım 2026 · Esas: `IKI_SUNUCU_NIHAI_MIMARI.md` · Kapsam: **yalnızca okuma**

## Bu denetim nasıl yapıldı (önce okuyun)

| Kaynak | Erişim | Ne doğrulanabildi |
|---|---|---|
| Depo: `deploy/oracle/*`, `backend/*`, şema | **var** | Sunucuya kurulan yapılandırmanın **tasarlanan** hali: konteynerler, portlar, Caddy şablonu, yedek betiği |
| Oracle hesabı (OCI CLI / konsol) | **yok** | Hiçbir Oracle değeri bu oturumdan okunamadı |
| Sunucu A (SSH) | **yok** | Canlı durum okunamadı |
| Sunucunun herkese açık HTTPS adresi | **engelli** | Bu çalışma ortamının ağ kuralı `130-61-222-48.sslip.io`'ya bağlantıya izin vermiyor. Ortam ayarını değiştirmek "salt okunur" kısıtına aykırı olacağı için açılmadı |
| Oracle'ın ve topluluğun herkese açık belgeleri | var | Fiyatlar, ücretsiz haklar, Bastion, Caddy modülleri. Kaynaklar sonda |

Bu yüzden:
- Oracle'a ve canlı sunucuya ait her değer **DOĞRULANMADI**. Doğrulamak için Ek 1'deki komutlar çalıştırılmalı.
- Depodan kanıtlanan değerler "DOĞRULANDI (depo)" diye işaretlendi. Bu, **sunucuya kurulan yapılandırmanın böyle
  olduğunu**, canlıda sonradan elle değiştirilmediği varsayımıyla gösterir.

Etiketler: **DOĞRULANDI** · **DOĞRULANMADI** · **RİSKLİ** · **DÜZELTİLMELİ**

---

## A. Mevcut altyapının durumu

| # | Bulgu | Etiket | Kanıt / not |
|---|---|---|---|
| A1 | Bölge Frankfurt, şekil VM.Standard.A1.Flex, 2 OCPU / 12 GB | DOĞRULANMADI | Kurulum belgesi ve önceki ekran görüntüsü böyle diyor. OCI çıktısı yok (Ek 1-1) |
| A2 | Disk boyutu (boot volume), ayrı blok disk var mı | DOĞRULANMADI | Depoda yok. Ek 1-1 |
| A3 | VCN / subnet CIDR'ları | DOĞRULANMADI | Varsayılan VCN ve **public subnet** ile kurulduğu biliniyor (KURULUM.md). CIDR'lar Ek 1-2 |
| A4 | Route table: Internet Gateway var; NAT ve Service Gateway yok | DOĞRULANMADI | Varsayılan VCN sihirbazı genelde IGW + NAT + SGW oluşturur. "Hızlı" kurulumda yalnızca IGW olabilir. Ek 1-2 |
| A5 | Konteynerler: postgres (iç ağ), backend 127.0.0.1:3000, panel 127.0.0.1:8090, web 127.0.0.1:8091, caddy ve livekit host ağında | DOĞRULANDI (depo) | `compose.yml` |
| A6 | Veritabanı portu dışarıya açılmamış (yalnız docker `internal` ağı) | DOĞRULANDI (depo) | `compose.yml`: postgres'te `ports` yok. Canlı teyit Ek 1-3 (`ss -lntp`) |
| A7 | Docker'dan bulut meta veri adresi (169.254.169.254) kapalı | DOĞRULANDI (depo) | `firewall.sh` |
| A8 | Sunucu içi güvenlik duvarı: 80, 443, 7881/tcp, 7882/udp, 5349/tcp, 3478/udp açık. 7880 yalnız docker ağından | DOĞRULANDI (depo) | `firewall.sh` |
| A9 | Anlık CPU / RAM / disk kullanımı | DOĞRULANMADI | Ek 1-3. Bilinen: yük testinde ~500 dinleyici, darboğaz CPU |
| A10 | Caddy imajı `caddy:2` (yüzen etiket), standart modüller | DOĞRULANDI (depo) | `compose.yml`, `install.sh` (`caddy validate` aynı imajla). Kesin sürüm Ek 1-4 |
| A11 | Caddy'de layer4 (SNI geçirme) modülü **yok** | DOĞRULANDI (depo) | Resmi `caddy:2` imajı layer4 içermez. Özel derleme gerekir |
| A12 | Web panelleri gizli kapı bağlantısı + çerezle korunuyor; kapısız erişim 404 | DOĞRULANDI (depo) | Caddy şablonu (kapı değerleri rapora alınmadı) |
| A13 | Uygulama sunucusu `/health` ve LiveKit `lk.` alt alan adı Caddy arkasında | DOĞRULANDI (depo) | Caddy şablonu |

## B. Oracle kapasite ve kota tablosu

| Kalem | Değer | Etiket | Not |
|---|---|---|---|
| Hesaptaki A1 limiti | 2 OCPU / 12 GB | DOĞRULANMADI | Önceki ekran görüntüsünde görüldü. Ek 1-1'in son komutu kesinleştirir |
| Always Free A1 hakkı | **1.500 OCPU-saat + 9.000 GB-saat / ay = 2 OCPU / 12 GB** | RİSKLİ | Oracle'ın güncel ücretsiz katman verisi ve basın (InfoQ, Temmuz 2026) hakkın **yarıya indirildiğini** söylüyor. Oracle'ın bazı eski sayfaları hâlâ 3.000 / 18.000 (4 / 24) gösteriyor. Kaynaklar çelişiyor |
| A'nın kullandığı | 2 × 730 = 1.460 OCPU-saat · 12 × 730 = 8.760 GB-saat | — | Hesap |
| Kalan ücretsiz hak | ~40 OCPU-saat · ~240 GB-saat | RİSKLİ | **Sunucu B için ücretsiz yer yok** |
| Ücretli (PAYG) hesapta hak | Bazı kaynaklar ücretli hesapların eski 3.000 / 18.000 hakkını koruduğunu söylüyor | DOĞRULANMADI | Doğrulanırsa B ücretsiz sığar (2,19k / 13,1k < 3k / 18k). **Hesap yükseltmeden önce Oracle desteğinden yazılı teyit alınmalı** |
| Ücretsiz blok depolama | Toplam 200 GB (boot dahil) | DOĞRULANMADI | Eski belge. A'nın boot diski Ek 1-1 ile görülür |
| Bastion | Ücretsiz; Always Free'de de var; Bastion başına 20 oturum | DOĞRULANDI (Oracle SSS) | Bastion sayısı limiti (5?) yalnızca forumda geçiyor: DOĞRULANMADI |
| NAT Gateway | Fiyatı bulunamadı | DOĞRULANMADI | Oracle forumunda ücretsiz katmanda NAT olmadığına dair tartışma var. Ek 1-1'deki limit komutu `nat-gateway-count`'u da gösterir |
| Dış veri trafiği | İlk 10 TB / ay ücretsiz (eski belge) | DOĞRULANMADI | B'nin çıkışı küçük (ödeme API çağrıları) |

## C. Sunucu B aylık maliyet hesabı (1 OCPU / 6 GB, 730 saat)

Oracle'ın A1 liste fiyatı: **0,01 $ / OCPU-saat**, **0,0015 $ / GB-saat** (tüm bölgelerde aynı). Bu bilgi Oracle'ın A1
sayfasından alındı; sayfa eski, canlı fiyat listesiyle doğrulanmalı.

| Kalem | Hesap | Aylık |
|---|---|---|
| OCPU | 1 × 730 × 0,01 | 7,30 $ |
| Bellek | 6 × 730 × 0,0015 | 6,57 $ |
| Boot disk 50 GB | 200 GB ücretsiz havuzda yer varsa 0; yoksa ~50 × 0,0255 (+ performans birimi) | 0 – ~2 $ (DOĞRULANMADI) |
| NAT Gateway | fiyat bulunamadı | DOĞRULANMADI |
| Bastion | ücretsiz | 0 $ |
| Dış trafik | 10 TB altında | 0 $ |

| Senaryo | Aylık tahmin | Etiket |
|---|---|---|
| **S1: PAYG hesapta 3.000 / 18.000 hakkı geçerli** | ~0 $ (+ varsa NAT) | DOĞRULANMADI |
| **S2: Hak 1.500 / 9.000, B tamamen ücretli** | **~14 $** (+ disk ~0–2 $, + NAT ?) | RİSKLİ (en olası) |
| S3: A'yı 1 OCPU'ya düşürüp B'ye 1 OCPU vermek | 0 $; ama ses/görüntü kapasitesi ~yarıya iner | **önerilmez** |

**Bütçe önlemi:** Hesap yükseltilirse ilk iş olarak 20 $/ay bütçe ve %50 / %100 uyarısı kurulmalı.

## D. Özel ağ mimarisi (B yalnızca çıkış yapar, genel IP almaz)

```
İnternet ──► Cloudflare (DNS + proxy) ──┬──► Sunucu A genel IP: 443 (uygulama, web)
                                       │    + 7881/7882/3478/5349 doğrudan (LiveKit Cloudflare'den geçemez)
                                       │
                                       └──► Cloudflare Tunnel ──(B'den dışarı açılan bağlantı)──► Sunucu B
                                            pay.<alanadi> (ödeme bildirimleri, web yükleme, bayi)

VCN (mevcut, ör. 10.0.0.0/16)
├── Public subnet (mevcut, A)      route: 0.0.0.0/0 → Internet Gateway
└── Private subnet (YENİ, B)       route: 0.0.0.0/0 → NAT Gateway (yalnız çıkış)
                                          Oracle servisleri → Service Gateway (yedekler)
                                   "Prohibit public IP on VNIC" = açık · Internet Gateway YOK
```

| # | Tasarım kararı | Etiket |
|---|---|---|
| D1 | B'nin subnet'i **özel**, kendi route table'ı ve **kendi security list'i** olacak. Varsayılan security list B'ye bağlanmayacak | DÜZELTİLMELİ (tasarımda zorunlu; bkz. E5) |
| D2 | Çıkış: NAT Gateway. Giriş: yok. Yönetim: Bastion | — |
| D3 | **Öneri değişikliği:** Finans trafiği A'dan SNI geçirmeyle değil, **Cloudflare Tunnel** ile doğrudan B'ye gelir. `cloudflared` B'de çalışır, Cloudflare'e **dışarıdan içeriye değil, içeriden dışarıya** bağlanır. Sonuç: A, finans trafiğini **hiç görmez** (ne şifreli ne açık); A'da Caddy'ye özel modül (layer4) gerekmez; B'nin hâlâ genel IP'si ve açık portu yok | Önerilen |
| D4 | A ↔ B iç API (B→A Coin yükleme, A→B okuma) VCN içinden, özel IP'lerle, mTLS + HMAC | — |
| D5 | NSG'ler: `nsg-app` (A): mevcut kurallar + B'den TCP 3000. `nsg-fin` (B): A'dan TCP 3100, Bastion'dan TCP 22. Başka giriş yok | — |
| D6 | B'nin veritabanı yalnız 127.0.0.1 | — |

### 9. A ↔ B özel bağlantı ve mTLS gereksinimleri

| Gereksinim | Etiket | Not |
|---|---|---|
| A ve B aynı VCN'de, aynı bölgede (Frankfurt) | DOĞRULANMADI | Kurulumda böyle yapılacak. VCN Ek 1-2 |
| Aynı VCN'de subnet'ler arası yönlendirme otomatik (yerel yönlendirme) | DOĞRULANDI (Oracle davranışı) | Ek kural yalnız security list / NSG |
| mTLS: özel CA (çevrim dışı), A ve B için 30 günlük sertifikalar, yalnızca TLS 1.3 | Tasarım | `IKI_SUNUCU_NIHAI_MIMARI.md` 2.1 |
| A'nın iç API'si (3000) bugün **127.0.0.1'e bağlı**. B'nin erişmesi için A'da ayrı bir iç dinleyici (özel IP:3443, mTLS zorunlu) gerekir. Bu, **Aşama 4'te kod + compose değişikliği** | DÜZELTİLMELİ (ileride) | Şu an değiştirilmedi |
| Saat eşitliği (HMAC ±120 sn için): her iki sunucuda NTP / chrony | DOĞRULANMADI | Ek 1-3 (`timedatectl`) |

### 10. Caddy ve Cloudflare TLS seçenekleri

| Seçenek | Ne yapar | A finans trafiğini görür mü | A'da değişiklik | Değerlendirme |
|---|---|---|---|---|
| **T1: Cloudflare Tunnel → B** | `pay.` alan adı Cloudflare'den doğrudan B'ye | **Hayır** | Yok | **Önerilen** |
| T2: Cloudflare proxy → A (Caddy layer4 SNI geçirme) → B | TLS'i B çözer, A yalnız aktarır | Hayır (şifreli geçer) | Özel Caddy derlemesi (`xcaddy --with caddy-l4`), Caddyfile değişikliği | Çalışır ama A'ya karmaşıklık ekler |
| T3: Cloudflare proxy → A (Caddy TLS çözer) → B'ye reverse_proxy | Basit | **Evet** | Caddyfile | Önceki raporun hedefini (A ele geçirilirse finans trafiği okunamasın) **karşılamaz** |
| Cloudflare proxy (turuncu bulut) uygulama ve web için | DDoS, IP gizleme | — | A'da 443'ün yalnızca Cloudflare IP'lerine açılması (sonra) | Önerilen. **LiveKit (UDP) Cloudflare'den geçemez**, IP'si görünür kalır |
| Origin sertifikası | Cloudflare ↔ A arası Cloudflare Origin CA ya da mevcut Let's Encrypt; "Full (strict)" | — | — | Alan adı gelince |

Cloudflare için **kendi alan adı şart**: `sslip.io` ile Cloudflare kullanılamaz. Etiket: **DOĞRULANMADI** (alan adı yok).

## E. Güvenlik açıkları ve riskler

| # | Bulgu | Etiket | Öneri / aşama |
|---|---|---|---|
| E1 | Uygulama veritabanına **süper kullanıcıyla** bağlanıyor; migration da aynı kullanıcıyla her açılışta çalışıyor | DÜZELTİLMELİ | Rol ayrımı (nihai rapor §3). Aşama 3 |
| E2 | Yedekler **şifrelenmiyor** (gzip + isteğe bağlı S3) | DÜZELTİLMELİ | Şifreli yedek + geri yükleme provası. Aşama 2 |
| E3 | SSH (22) varsayılan security list'te **0.0.0.0/0'a açık** olabilir | RİSKLİ · DOĞRULANMADI | Ek 1-2 ile bak. Bastion'a geçiş en son adımda (kısıt gereği şimdi kapatılmadı) |
| E4 | Ödeme anahtarları (PayTR, USDT, Google) **A'nın** ortam dosyasında | DÜZELTİLMELİ | B'ye taşınacak ve **yenilenecek**. Aşama 10. Bu denetimde anahtarlar görüntülenmedi |
| E5 | Varsayılan security list'teki 0.0.0.0/0 kuralları (80, 443, 7881, 7882, 22), yeni subnet aynı listeye bağlanırsa B'ye de uygulanır | RİSKLİ | B subnet'ine ayrı, boş başlayan security list + NSG (D1) |
| E6 | `caddy:2` yüzen etiket: sunucu yeniden kurulunca habersiz ana sürüm değişebilir | RİSKLİ | Sürüm sabitlenmeli (LiveKit'te yapıldığı gibi). Küçük kod değişikliği, ayrı onayla |
| E7 | Sunucu paneli (`/panel`) yalnız şifreyle korunuyor (iki aşamalı doğrulama yok), adresi tahmin edilebilir | RİSKLİ | Cloudflare Access (e-posta + kod) ya da IP kısıtı. Alan adı sonrası |
| E8 | Web panellerinin gizli kapı değerleri Caddyfile'da düz metin (sunucuda, dosya izni root) | DOĞRULANDI (depo) · düşük risk | Kapı ek katman; asıl koruma şifre + 2FA. Değişiklik gerekmez |
| E9 | LiveKit portları her durumda genel IP'de | DOĞRULANDI (depo) · kabul edilen risk | WebRTC gereği. İleride ayrı ses sunucusu |
| E10 | Oracle ücretsiz hak değişikliği: limit aşılırsa ücretsiz hesapta yeni sunucu açılmaz ya da beklenmedik ücret çıkabilir | RİSKLİ | Hesap kararı öncesi Oracle'dan yazılı teyit + bütçe uyarısı |
| E11 | A'nın 3000 portu 127.0.0.1'de; B bağlantısı için açılması gerekecek | DÜZELTİLMELİ (Aşama 4) | Ayrı iç dinleyici, yalnız mTLS. Mevcut port aynı kalır |

## F. Önerilen kurulum sırası

| Sıra | İş | Canlıya etkisi | Ön şart |
|---|---|---|---|
| 1 | Ek 1 komutlarının çıktıları → bu raporun DOĞRULANMADI satırları kapanır | yok | — |
| 2 | Oracle'dan yazılı teyit: PAYG'de A1 hakkı. Karar: S1 / S2. Bütçe uyarısı | yok | 1 |
| 3 | Alan adı al, Cloudflare'e bağla (önce yalnız DNS, proxy kapalı) | yok | — |
| 4 | Şifreli yedek + geri yükleme provası (E2) | yok | onay |
| 5 | PostgreSQL rol ayrımı (E1) | ~5 dk bakım | 4 |
| 6 | Kod: finans servisi iki modlu (`FINANCE_MODE=local`), iç API, mTLS + HMAC, outbox, limitler, B defteri | yok | onay |
| 7 | Ağ: özel subnet + kendi security list'i, route table, NAT, Service Gateway, NSG'ler, Bastion (yalnız ekleme) | yok | 2 |
| 8 | Sunucu B kurulumu + Cloudflare Tunnel | yok | 6, 7 |
| 9 | Ağ ve güvenlik testleri (nihai rapor P1–P17) | yok | 8 |
| 10 | Prova taşıma → gerçek taşıma (bakım penceresi) | finans ~10–15 dk | 9 |
| 11 | Ödeme anahtarlarının yenilenmesi ve A'dan kaldırılması (E4) | yok | 10 |
| 12 | Cloudflare proxy açma, A'da 443'ü Cloudflare'e kısıtlama, SSH'ı Bastion'a alma (E3, E7) | düşük, sırayla | 11 |

## G. Henüz doğrulanamayan konular

1. A'nın gerçek şekli, OCPU/RAM, boot disk boyutu, işletim sistemi (Ek 1-1, 1-3).
2. VCN / subnet CIDR'ları, route table, IGW / NAT / SGW varlığı (Ek 1-2).
3. Security list ve NSG kuralları, özellikle 22'nin açık olup olmadığı (Ek 1-2).
4. Hesabın gerçek A1 limiti ve **ücretli hesapta ücretsiz hakkın ne olduğu** (Ek 1-1 + Oracle desteği).
5. NAT Gateway'in fiyatı ve ücretsiz hesapta kullanılabilirliği.
6. Bastion sayısı limiti.
7. Canlı sunucuda dinlenen portlar, CPU/RAM/disk, saat eşitliği (Ek 1-3).
8. Çalışan Caddy'nin kesin sürümü ve modül listesi (Ek 1-4).
9. Finans tablolarının satır sayıları (taşıma yöntemi kararı için) (Ek 1-3).
10. Alan adı (yok).

---

## Ek 1: Salt okunur komutlar

Hiçbiri bir şey değiştirmez. **Hiçbiri ortam dosyalarını, anahtarları ya da şifreleri göstermez.**
(`docker inspect` ve `cat /opt/trlive/env/*` **bilerek** kullanılmadı: anahtarları ekrana basar.)

**1-1 ve 1-2: Oracle Cloud Shell** (konsol sağ üst `>_`):
```bash
T=$(oci iam compartment list --include-root --query 'data[?"compartment-id"==null].id | [0]' --raw-output 2>/dev/null || oci iam compartment list --query 'data[0]."compartment-id"' --raw-output)
# Sunucular, şekil, OCPU/RAM
oci compute instance list -c $T --all --query 'data[].{ad:"display-name",sekil:shape,ocpu:"shape-config".ocpus,ram:"shape-config"."memory-in-gbs",durum:"lifecycle-state"}' --output table
# Boot diskleri
oci compute boot-volume-attachment list -c $T --availability-domain $(oci iam availability-domain list --query 'data[0].name' --raw-output) --all --output table
oci bv boot-volume list -c $T --all --query 'data[].{ad:"display-name",gb:"size-in-gbs"}' --output table
# Ağ
oci network vcn list -c $T --all --query 'data[].{ad:"display-name",cidr:"cidr-blocks"}' --output table
oci network subnet list -c $T --all --query 'data[].{ad:"display-name",cidr:"cidr-block",genelIPyasak:"prohibit-public-ip-on-vnic",rt:"route-table-id"}' --output table
oci network internet-gateway list -c $T --all --output table
oci network nat-gateway list -c $T --all --output table
oci network service-gateway list -c $T --all --output table
oci network route-table list -c $T --all --query 'data[].{ad:"display-name",kurallar:"route-rules"}' --output json
oci network security-list list -c $T --all --query 'data[].{ad:"display-name",giris:"ingress-security-rules"}' --output json
oci network nsg list -c $T --all --output table
oci bastion bastion list -c $T --all --output table
# Limitler (A1, NAT, Bastion)
oci limits value list -c $T --service-name compute --all --query "data[?contains(name,'a1')]" --output table
oci limits value list -c $T --service-name vcn --all --query "data[?contains(name,'nat')]" --output table
oci limits value list -c $T --service-name bastion --all --output table
```

**1-3: Sunucu A** (SSH):
```bash
uptime; nproc; free -h; df -h /; lsblk; head -3 /etc/os-release; timedatectl | grep -i sync
sudo docker stats --no-stream --format 'table {{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}'
sudo ss -lntup | awk 'NR==1||/LISTEN|UNCONN/'
C="sudo docker compose -p trlive -f /opt/trlive/src/deploy/oracle/compose.yml --env-file /opt/trlive/env/compose.env"
$C exec -T postgres psql -U trlive -d trlive -c "\du" \
  -c "SELECT pg_size_pretty(pg_database_size('trlive')) AS boyut" \
  -c "SELECT relname, n_live_tup FROM pg_stat_user_tables WHERE relname ~ '^(payment_|dealer_|play_purchases|usd_withdrawals|usd_dealer_transfers)' ORDER BY n_live_tup DESC"
```

**1-4: Caddy sürümü ve modülleri:**
```bash
$C exec -T caddy caddy version
$C exec -T caddy caddy list-modules | grep -E '^(layer4|http.handlers.reverse_proxy|tls)' | head
```

---

## Kaynaklar

- [Oracle: Always Free Resources](https://docs.oracle.com/en-us/iaas/Content/FreeTier/resourceref.htm)
- [Oracle Cloud Free Tier](https://cloud.oracle.com/free)
- [Oracle Free Tier JSON verisi](https://www.oracle.com/a/ocom/docs/oci-free-tier_v1.json)
- [InfoQ: Oracle Cloud free tier limits (2026)](https://infoq.com/news/2026/07/oracle-cloud-free-tier-limits/)
- [FreeTierWatch](https://buttondown.com/freetierwatch/archive/oracle-quietly-halved-its-famous-free-tier-and/)
- [Hacker News tartışması](https://news.ycombinator.com/item?id=49183750)
- [Oracle: Ampere A1 Compute](https://www.oracle.com/cloud/compute/arm/)
- [Oracle: A1 fiyatlandırma](https://www.oracle.com/cloud/compute/arm/pricing)
- [Oracle Cloud Price List](https://www.oracle.com/cloud/price-list/)
- [Mindcore: Always Free ve PAYG](https://mindcore.org/insights/oci-always-free-vm-payg-account)
- [Oracle: Bastion](https://www.oracle.com/security/cloud-security/bastion/)
- [Oracle: Bastion SSS](https://oracle.com/security/cloud-security/bastion/faq)
- [Oracle Forum: ücretsiz katmanda Bastion ve NAT](https://forums.oracle.com/ords/apexds/post/is-an-oci-bastion-useful-without-a-nat-on-the-free-tier-6570)
- [Caddy topluluğu: layer4 ile TLS geçirme](https://caddy.community/t/using-caddy-layer4-for-tls-passthrough/22256)
- [Caddy topluluğu: listener_wrappers ile L4 ve HTTP](https://caddy.community/t/possible-to-share-the-same-hostname-between-l4-and-http-with-listener-wrappers/33732)
- [Medium: Caddy-L4 ile SNI yönlendirme](https://medium.com/@panda1100/how-to-setup-layer-4-reverse-proxy-to-multiplex-tls-traffic-with-sni-routing-a226c8168826)
- [NetBird: caddy-l4 derlemesi](https://github.com/netbirdio/netbird/issues/5359)

---

**Bu aşamada hiçbir canlı sistem değişikliği yapılmadı.** Sunucu oluşturulmadı ve silinmedi. VCN, subnet, güvenlik
duvarı, NSG, SSH ve PostgreSQL ayarlarına dokunulmadı. Uygulama koduna, bakiyelere ve ödeme anahtarlarına erişilmedi.
Yalnızca bu rapor dosyası depoya eklendi.
