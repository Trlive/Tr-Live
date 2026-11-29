# TR Live: iki sunuculu mimariye geçiş ön denetimi

Tarih: 29 Kasım 2026 · Durum: **yalnızca rapor ve plan.** Sunucuda, veritabanında, kodda hiçbir şey değiştirilmedi.

**Kaynaklar:**
- Depodaki kurulum dosyaları (`deploy/oracle/*`) ve uygulama kodu (`backend/src`).
- Daha önce paylaşılan Oracle ekran görüntüleri ve yük testi sonucu.

**Erişim notu:** Bu çalışmada Oracle hesabına ve sunucuya doğrudan erişim yoktu. 1–4. maddelerde koddan
çıkarılamayan değerler için **salt okunur** komutlar verildi (Ek A). Çıktıları paylaşınca bu bölümler kesinleşir.

---

## 1. Mevcut sunucu (Sunucu A)

| Bilgi | Değer | Kaynak |
|---|---|---|
| Bölge | Frankfurt (eu-frankfurt-1) | KURULUM.md |
| Şekil (shape) | VM.Standard.A1.Flex (Ampere ARM) | KURULUM.md, ekran görüntüsü |
| İşlemci / bellek | 2 OCPU / 12 GB | ekran görüntüsü |
| İşletim sistemi | Ubuntu 22.04/24.04 ya da Oracle Linux 9 | install.sh. **Kesin değer Ek A-1 ile** |
| Genel IP | 130.61.222.48 (`130-61-222-48.sslip.io`) | panel ayarı |
| Alan adı | yok, `sslip.io` kullanılıyor | — |
| Takas alanı | 2 GB | install.sh |

**Çalışan servisler (docker compose, `deploy/oracle/compose.yml`):**

| Servis | Dinlediği yer | Dışarıdan erişim |
|---|---|---|
| postgres (18) | yalnızca iç docker ağı `internal` | **yok** |
| backend (Node.js) | 127.0.0.1:3000 | yalnızca Caddy üzerinden |
| panel (sunucu paneli) | 127.0.0.1:8090 | Caddy üzerinden `/panel` |
| web (yönetim + site) | 127.0.0.1:8091 | Caddy üzerinden `/yonetim`, `/` |
| caddy | host ağı: 80, 443 | **açık** (HTTPS) |
| livekit | host ağı: 7880 (iç), 7881/tcp, 7882/udp, TURN 5349/tcp, 3478/udp | **açık** (ses/görüntü) |

## 2. Ağ yapılandırması (VCN, subnet, route, NSG, security list)

Koddan bilinen:
- Kurulumda varsayılan VCN ve **public subnet** kullanıldı. Kurallar **Default Security List**'e eklendi:
  0.0.0.0/0 → TCP 80, 443, 7881; UDP 7882. SSH (22) Oracle'ın varsayılan kuralıyla açık.
- NSG kullanılmıyor (kurulum belgesinde yok).
- Sunucu içi güvenlik duvarı (`firewall.sh`): 80, 443, 7881, 7882/udp, 5349, 3478/udp açık. 7880 yalnızca docker
  ağından erişilebilir. Bulut meta veri adresi (169.254.169.254) docker'dan kapalı.

**Kesinleşmesi gereken (Ek A-2):**
- VCN CIDR'ı (varsayılan çoğunlukla 10.0.0.0/16).
- Subnet CIDR'ı (çoğunlukla 10.0.0.0/24).
- Route table'da Internet Gateway olup olmadığı.
- Security list'te 22'nin 0.0.0.0/0'a açık olup olmadığı.

## 3. CPU, RAM, disk kullanımı

Bilinen: Yük testinde 2 OCPU'da **en kötü durumda ~500 dinleyici hatasız**. Darboğaz işlemci (LiveKit + Node).
Anlık kullanım değerleri koddan çıkarılamaz. Ek A-3'teki komutlarla alınır: `uptime`, `free -h`, `df -h`,
`docker stats --no-stream`.

## 4. OCI limitleri ve kota

Paylaşılan ekran görüntüsüne göre bu hesabın A1 limiti **2 OCPU / 12 GB** ve **tamamı Sunucu A'da kullanılıyor**.

Bu, planın en önemli kısıtıdır:

| Seçenek | Sunucu B | Etkisi |
|---|---|---|
| **a) Hesabı "Pay As You Go"ya yükseltmek** | A1.Flex 1 OCPU / 6 GB | A'ya dokunulmaz. B ücretlidir; **tahmini** ayda ~10–15 $ (Oracle fiyat listesiyle doğrulanmalı). Ücretsiz kota hesabı yükseltince genelde korunur, ama bu da doğrulanmalı |
| b) A'yı 1 OCPU'ya düşürüp B'ye 1 OCPU vermek | A1.Flex 1 / 6 | Ücretsiz, ama **ses/görüntü kapasitesi yaklaşık yarıya iner** (~250 dinleyici). Önermiyorum |
| c) Always Free E2.1.Micro (1/8 OCPU, 1 GB) | x86 mikro | Ücretsiz, ama PostgreSQL + Node için çok zayıf. Yalnızca deneme için |

**Öneri: (a).** Kesin kota Ek A-4'teki komutla görülür.

## 5. Mevcut veritabanının erişim sınırları

| Kontrol | Durum |
|---|---|
| İnternetten erişim | **Yok.** Postgres portu dışarıya açılmamış, yalnızca docker'ın `internal` ağında |
| Sunucu içinden erişim | Yalnızca aynı docker ağındaki backend |
| Veritabanı kullanıcısı | `trlive`: `POSTGRES_USER` olduğu için **süper kullanıcı**. Uygulama tam yetkiyle bağlanıyor. **İyileştirilmeli** (en az yetkili rol) |
| Yedek | Günlük `pg_dump` → gzip → isteğe bağlı S3 kopyası (rclone). **Şifrelenmiyor.** İyileştirilmeli |
| Bakiye koruması | `users_balances_nonneg`, `dealer_balance_nonneg` kısıtları; para hareketleri tek işlemde, satır kilidiyle |
| Denetim kaydı | `financial_audit_logs` (önce/sonra bakiye), `wallet_transactions` |

## 6. A ↔ B özel ağ bağlantısı

Aynı VCN içinde iki subnet. Yeni VCN ya da peering gerekmez, gecikme en düşük olur.

```
                    İnternet
                       │
         ┌─────────────┴──────────────┐
         │  Internet Gateway          │
         ▼                            │
┌─ VCN 10.0.0.0/16 ──────────────────────────────────────────────┐
│                                                                │
│  Public subnet 10.0.0.0/24        Private subnet 10.0.1.0/24   │
│  ┌──────────────────────┐         ┌──────────────────────────┐ │
│  │ Sunucu A (uygulama)  │  3100   │ Sunucu B (finans/bayi)   │ │
│  │ Caddy · Node · LiveKit├────────►│ Node finans servisi      │ │
│  │ PostgreSQL (ana)     │◄────────┤ PostgreSQL (finans)      │ │
│  │ 10.0.0.x  + genel IP │  3000   │ 10.0.1.x  genel IP YOK   │ │
│  └──────────────────────┘ (iç API)└────────────┬─────────────┘ │
│                                                 │ çıkış         │
│                                   NAT Gateway ◄─┘ (PayTR API,   │
│                                   Service GW     TronGrid,      │
│                                   (Object Storage Google Play,  │
│                                    yedekleri)     paket güncel.)│
└────────────────────────────────────────────────────────────────┘
```

- A → B: TCP 3100 (finans API), yalnızca A'nın özel IP'sinden.
- B → A: TCP 3000 (iç API: Coin yükleme, kullanıcı doğrulama), yalnızca B'nin özel IP'sinden.
- Trafik VCN içinde kalır ve internete çıkmaz. Ek olarak iki servis arası her istek paylaşılan anahtarla imzalanır
  (HMAC). Ağ yanlış ayarlansa bile istek sahteciliği engellenir.

## 7. Sunucu B: genel IP'siz özel subnet

| Ayar | Değer |
|---|---|
| Subnet | 10.0.1.0/24, **Private** ("Prohibit public IP on VNIC") |
| Route table (B'ye özel) | 0.0.0.0/0 → **NAT Gateway**; Oracle servisleri → **Service Gateway** |
| Internet Gateway | B'nin route table'ında **yok** |
| NSG "nsg-finance" (B) | Giriş: 10.0.0.x/32 (A) → TCP 3100. Bastion → TCP 22. Başka giriş yok. Çıkış: 443 (NAT üzerinden), 10.0.0.x/32 → TCP 3000 |
| NSG "nsg-app" (A) | Mevcut açık portlar aynen + giriş: 10.0.1.x/32 (B) → TCP 3000 |
| Yönetim erişimi | OCI **Bastion** servisi (yönetilen SSH oturumu, süreli) |
| Disk | Boot volume + ayrı block volume (veritabanı), Oracle tarafında şifreli (varsayılan) |

**Gelen ödeme bildirimleri:** B'nin genel IP'si olmadığı için dış servislerin bildirimleri (PayTR callback, `/pay`
sayfası, web bayi paneli API'leri, bayi API entegrasyonu) **A'daki Caddy'ye** gelir. Caddy bunları özel ağdan B'ye
iletir. Dışarıdan görünen tek adres A'dır.

## 8. Finans ve bayi servisleri: ayrı veritabanı

### Sınır: hangi veri nerede

| Sunucu A (uygulama veritabanı) | Sunucu B (finans veritabanı) |
|---|---|
| `users`: **coins, diamonds, usd_cents bakiyeleri burada kalır** | `payment_orders`, `payment_events` |
| `wallet_transactions` (Coin / Elmas hareketleri) | `play_purchases` |
| hediyeler, odalar, aile, PK, oyunlar, WIP, mağaza | `dealer_accounts`, `dealer_transactions`, `dealer_packages`, `dealer_tiers`, `dealer_campaigns`, `dealer_pay_methods`, `dealer_topup_requests`, `dealer_api_keys`, `dealer_api_orders` |
| `coin_packages` (katalog; B salt okunur kopya alır) | `usd_transactions`, `usd_withdrawals`, `usd_dealer_transfers`, `usd_coin_exchanges` |
| ajans / yayıncı ilişkileri | `payout_periods`, `host_statements`, `agency_statements`, `salary_advances`, `salary_transfer_runs` |
| | `financial_audit_logs` (finans kayıtları; A'nın kendi kayıtları A'da kalır) |

**Neden bakiyeler A'da kalıyor?** Coin bakiyesi kodda **19 modülde** değişiyor: hediye, şanslı çanta, mağaza, WIP,
oyunlar, aile, CP vb. Bunların her biri saniyede çok kez ve tek veritabanı işlemiyle çalışıyor. Bakiyeyi B'ye taşımak her
hediyeyi ağ çağrısına çevirir: hem yavaşlar hem de iki sunucu arasında tutarlılık riski doğar. B "paranın girdiği ve
çıktığı" yerleri tutar; A "uygulama içi ekonomiyi" tutar.

### Sunucu sınırını geçen işlemler

Bugün bu işlemler tek veritabanı işlemiyle yapılıyor. Ayrılınca **idempotent iç API + giden kutusu (outbox)** ile yapılır:

| İşlem | B'de | A'da | Anahtar |
|---|---|---|---|
| Ödeme onaylandı (kart / USDT / havale / Play) | sipariş "paid" + outbox | `POST /internal/coins/credit` | `order_no` |
| Bayi kullanıcıya Coin satar | bayi stoğu düşer + outbox | Coin yükleme | satış kimliği |
| Bayi stok siparişi | sipariş + bayi stoğu artar | — | — |
| Dönem kapanışı (maaş) | ekstreler | `GET /internal/stats/period`: elmas ve saat özetleri | dönem anahtarı |
| Maaş Fasulye'ye yatar | ekstre "ödendi" + outbox | `usd_cents` artar | ekstre kimliği |
| Fasulye → bayiye gönder | bayi stoğu artar (A onayından sonra) | `usd_cents` düşer | transfer kimliği |
| Fasulye → Coin | — (A'da kalabilir) | — | — |

**Kurallar:**
- Her çağrı aynı anahtarla tekrar edilebilir. A, aynı anahtarı ikinci kez görürse Coin'i yeniden yazmaz. Bugünkü
  `Idempotency-Key` altyapısı bunun temeli.
- B önce kendi işlemini kaydeder, sonra A'yı çağırır. A ulaşılamazsa outbox dakikada bir yeniden dener; Coin kaybolmaz
  ve iki kez yazılmaz.
- Para eksilten adımlar (bayi stoğu, Fasulye) **önce** düşülür, sonra karşı taraf yazılır. Kalıcı hata olursa
  telafi kaydı (iade) yazılır.
- Kimlik: B, kullanıcı oturumunu kendi başına kabul etmez. A gelen isteği doğrular ve B'ye kullanıcı kimliğini
  imzalı başlıkla iletir. B'nin oturum üretme yetkisi olmaz.

## 9. Mevcut verilerin taşınması

**Taşınmayanlar (A'da kalır, dokunulmaz):** kullanıcı hesapları, Coin / Elmas / Fasulye bakiyeleri, wallet_transactions.

**Taşınanlar:** 8. bölümdeki B tabloları.

| Adım | Ne yapılır | Kesinti |
|---|---|---|
| 0 | Tam yedek (şifreli) ve geri yükleme denemesi ayrı bir makinede | yok |
| 1 | B kurulur, boş finans veritabanı ve şema | yok |
| 2 | **Mantıksal çoğaltma** (PostgreSQL logical replication): A'daki finans tabloları B'ye canlı kopyalanır | yok |
| 3 | Doğrulama: satır sayıları + toplamlar (bayi stokları toplamı, sipariş tutarları, ekstre toplamları) A ve B'de aynı | yok |
| 4 | Bakım penceresi (~10–15 dk, gece): finans yazmaları durdurulur, son eşitleme, çoğaltma kesilir, A finans yollarını B'ye yönlendirir | **yalnızca ödeme / bayi / maaş işlemleri**. Oda, hediye, sohbet çalışmaya devam eder |
| 5 | A'daki eski finans tabloları **silinmez**, 30 gün salt okunur tutulur (geri dönüş için) | yok |
| Geri dönüş | Yönlendirme eski haline alınır, B'de oluşan yeni kayıtlar A'ya geri aktarılır | ~10 dk |

## 10. Güvenlik sınırları, portlar, API bağlantıları

| Kaynak → Hedef | Port | Amaç | Koruma |
|---|---|---|---|
| İnternet → A | 443/tcp, 80/tcp | Uygulama API, web, paneller | TLS, hız sınırları, güvenlik duvarı modülü |
| İnternet → A | 7881/tcp, 7882/udp, 5349/tcp, 3478/udp | LiveKit ses/görüntü, TURN | LiveKit belirteci |
| İnternet → A | 22/tcp | SSH | **Kapatılmalı** → Bastion |
| A → B | 3100/tcp (özel) | Finans API | NSG (yalnız A), HMAC imzası |
| B → A | 3000/tcp (özel) | Coin yükleme, istatistik | NSG (yalnız B), HMAC imzası, idempotency |
| B → İnternet | 443 (NAT) | PayTR, TronGrid, Google Play API | yalnızca çıkış |
| B → Object Storage | Service GW | Şifreli yedekler | IAM politikası |
| Bastion → A, B | 22 | Yönetim | süreli oturum, SSH anahtarı |
| A, B veritabanları | 5432 | — | **yalnızca localhost** / docker iç ağı |

**Gizli bilgiler:** PayTR anahtarları, USDT adresi, Google Play servis hesabı **yalnızca B'de** olur, A'dan
kaldırılır. A ele geçirilse bile ödeme anahtarlarına ulaşılamaz.

---

## Uygulama planı (onay sonrası, sırayla)

| Aşama | İş | Mevcut sisteme etkisi |
|---|---|---|
| **0. Hazırlık** | Ek A çıktıları; Pay As You Go kararı; alan adı (Cloudflare için) | yok |
| **1. Hemen yapılabilecek iyileştirmeler** (B'den bağımsız) | Yedek şifreleme; en az yetkili DB rolü; SSH'ın Bastion'a alınması | düşük, ayrı ayrı denenir |
| **2. Ağ** | Private subnet, route table, NAT ve Service Gateway, NSG'ler, Bastion | yok (A'nın kuralları değişmez, yalnızca eklenir) |
| **3. Sunucu B** | A1.Flex 1 OCPU / 6 GB, private subnet; docker, PostgreSQL, finans servisi iskeleti | yok |
| **4. Kod** | Finans modüllerinin ayrı servis olarak çalışabilmesi (`payments`, `dealers`, `wallet/usd`, `payouts`); iç API, HMAC, outbox. Önce tek sunucuda "iki servis" olarak test | yok (ayrı dalda, testlerle) |
| **5. Veri** | 9. bölümdeki çoğaltma, doğrulama, bakım penceresi | yalnızca finans işlemleri ~15 dk |
| **6. Sonrası** | Ödeme anahtarlarının A'dan kaldırılması; 30 gün sonra eski tabloların arşivlenmesi | yok |

**Tahmini iş:** 4. aşama (kod ayrımı) en büyük kısım. Mevcut testler (562 birim + 61 uçtan uca) her adımda korunur.

---

## Ek A: salt okunur komutlar (hiçbir şeyi değiştirmez)

**A-1 / A-2 / A-4: Oracle Cloud Shell** (konsolun sağ üstündeki `>_` simgesi):
```bash
T=$(oci iam compartment list --all --compartment-id-in-subtree true --query 'data[0]."compartment-id"' --raw-output)
oci compute instance list -c $T --query 'data[].{ad:"display-name",shape:shape,ocpu:"shape-config".ocpus,ram:"shape-config"."memory-in-gbs",durum:"lifecycle-state"}' --output table
oci network vcn list -c $T --query 'data[].{ad:"display-name",cidr:"cidr-block"}' --output table
oci network subnet list -c $T --query 'data[].{ad:"display-name",cidr:"cidr-block",ozel:"prohibit-public-ip-on-vnic"}' --output table
oci network route-table list -c $T --output json | head -60
oci network security-list list -c $T --output json | grep -E '"(source|protocol|min|max)"' | head -60
oci network nsg list -c $T --output table
oci limits value list -c $T --service-name compute --all | grep -iE 'a1|standard-a1' -A2
```

**A-3 / A-5: sunucu** (SSH ile):
```bash
uptime; nproc; free -h; df -h /; cat /etc/os-release | head -3
sudo docker stats --no-stream
sudo ss -lntup | grep LISTEN
sudo docker compose -p trlive -f /opt/trlive/src/deploy/oracle/compose.yml --env-file /opt/trlive/env/compose.env \
  exec -T postgres psql -U trlive -d trlive -c "\du" \
  -c "SELECT pg_size_pretty(pg_database_size('trlive'))" \
  -c "SELECT relname, n_live_tup FROM pg_stat_user_tables ORDER BY n_live_tup DESC LIMIT 25"
```
