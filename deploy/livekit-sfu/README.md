# Ayrı medya sunucusu (LiveKit SFU) — büyük odalar için

Bugün LiveKit, PostgreSQL, Node.js ve Caddy aynı makinede (Oracle A1, 2 OCPU) çalışıyor. Büyük bir odada ses dağıtımı
işlemciyi doldurursa veritabanı ve uygulama da yavaşlar. Bu klasör, LiveKit'i **ayrı bir makineye** taşımak için gereken
her şeyi içerir. Ana sunucu yalnız uygulama + veritabanı olarak kalır.

```
Telefonlar ──WSS/UDP 7882──► Medya sunucusu (LiveKit)  ──webhook (HTTPS)──► Ana sunucu (/livekit/webhook)
     └────────HTTPS────────► Ana sunucu (API, panel, PostgreSQL) ──oda yönetimi (HTTPS + API anahtarı)──► Medya sunucusu
```

## Kapasite (ölçüm + hesap)

Ölçüm: `tools/livekit_load` (gerçek WebRTC/Opus, 64 kbps, sürekli konuşma = DTX yok = en kötü durum), 4 vCPU x86,
yük üreticisi ve sunucu AYNI makinede. Ham veri: `tools/livekit_load/sonuclar.json`.

| Senaryo | İz | Kayıp | Sunucu CPU (çekirdek, medyan/tepe) | Sunucu RAM | Toplam bit hızı |
|---|---|---|---|---|---|
| 10 mik + 100 | 1000 | %0 | 0,14 / 0,16 | 0,44 GB | 40 Mbps |
| 10 mik + 300 | 3000 | %0 | 0,99 / 1,14 | 1,15 GB | 110 Mbps |
| 3 mik + 600 | 1800 | %0 | 0,72 / 0,88 | 1,33 GB | 68 Mbps |
| **3 mik + 1000** | 3000 | %0 | 0,83 / 1,07 | 2,23 GB | 100 Mbps |
| 10 mik + 600 | 6000 | %0,15 | — | — | güvenilmez (test makinesi doydu) |

Dinleyici başına, konuşan her mikrofon için ~**100 kbps** iniş (Opus 64 kbps + yedekli ses + başlıklar).

**1500 kişilik oda — HESAP (ölçüm değil):** bir oda LiveKit'te tek düğümde yaşar (açık kaynak LiveKit bir odayı
birden çok düğüme bölmez; Redis yalnız farklı odaları düğümlere dağıtır). Yani 1500 kişilik tek oda için **tek güçlü düğüm** gerekir.

| Durum | İz | Çıkış bant genişliği | İşlemci (x86 çekirdek, kaba) | RAM |
|---|---|---|---|---|
| 3 kişi aynı anda konuşuyor + 1500 dinleyici | 4500 | ~450 Mbps | ~1,5 | ~3,5 GB |
| 10 kişi aynı anda konuşuyor + 1500 dinleyici (en kötü) | 15000 | ~1,5 Gbps | ~5 | ~4–5 GB |

DTX sayesinde susan mikrofon neredeyse veri göndermez; gerçek odalarda aynı anda konuşan sayısı genelde 1–3'tür.

**Önerilen başlangıç makinesi:** 8 çekirdek / 16 GB (ör. Oracle A1 8 OCPU / 16+ GB; A1'de ağ bant genişliği OCPU başına
1 Gbps). ARM ile x86 çekirdek başarımı farklıdır: **seçilen makinede aşağıdaki testi mutlaka tekrarlayın.** 1500 kapasitesi
bu test yapılmadan onaylanmış sayılmaz.

**Trafik maliyeti (kaba):** 1500 dinleyici × 3 konuşan × 100 kbps ≈ 450 Mbps ≈ saatte ~200 GB çıkış. Bulut sağlayıcının aylık
ücretsiz çıkış kotasını ve GB fiyatını kendi hesabınızda kontrol edin.

## Kurulum (yaklaşık 10 dakika)

1. Yeni bir Ubuntu 22.04/24.04 makine açın. Bulut güvenlik kurallarında şu girişleri açın:
   `80/tcp, 443/tcp, 7881/tcp, 7882/udp` (+ TURN kullanılacaksa `3478/udp, 5349/tcp`).
2. DNS: `sfu.alanadi.com` (ve isterseniz `turn.alanadi.com`) → yeni makinenin genel IP'si.
3. Makinede (root):
   ```
   git clone <depo> /opt/trlive-src && cd /opt/trlive-src/deploy/livekit-sfu
   SFU_DOMAIN=sfu.alanadi.com MAIN_DOMAIN=alanadi.com NODE_IP=<genel IP> TURN_DOMAIN=turn.alanadi.com bash kur.sh
   ```
   Betik sonunda üç satır yazar.
4. Ana sunucuda Sunucu paneli → ek ayarlar (extra.env) içine o üç satırı yapıştırıp **Kaydet ve uygula**:
   ```
   LIVEKIT_EXTERNAL_URL=wss://sfu.alanadi.com
   LIVEKIT_EXTERNAL_KEY=API...
   LIVEKIT_EXTERNAL_SECRET=...
   ```
   Ana sunucu bundan sonra telefonlara medya sunucusunun adresini verir ve kendi LiveKit'ini durdurur.
5. Kontrol: bir odaya girin, ses gelsin; ana sunucunun kurulum kaydında "Medya: ayrı LiveKit sunucusu kullanılıyor" görünmeli.

**Geri dönüş:** extra.env'den üç satırı silip "Kaydet ve uygula" → ana sunucudaki LiveKit yeniden çalışır. Odadakiler
otomatik yeniden bağlanır (birkaç saniyelik kesinti).

## Birden çok medya düğümü (çok sayıda oda)

Her düğümde `REDIS_URL=redis://:parola@<özel IP>:6379` ile `kur.sh` çalıştırın; hepsi aynı Redis'i ve **aynı anahtarı**
kullanmalı (ilk düğümün `/opt/trlive-sfu/keys.env` dosyasını diğerlerine kopyalayın). Redis'i yalnız özel ağdan erişilebilir
tutun. Ana sunucuya tek adres verilir; önüne düğümleri dağıtan bir yük dengeleyici (veya DNS) konur. Tek bir 1500 kişilik oda
yine tek düğümde kalır.

## Kapasite testi (ayrı makineden)

Yük üreticisini **medya sunucusundan ayrı** bir makinede çalıştırın (aynı makinede üretici, sunucunun ~2,4 katı işlemci
harcar ve sonucu bozar). Canlı kullanıcılar varken çalıştırmayın: test anahtarıyla ayrı bir test medya sunucusu kurun.

```
cd tools/livekit_load   # README'deki derleme adımları
LK_API_KEY=<test anahtarı> LK_API_SECRET=<test sırrı> ./trload -url wss://sfu-test.alanadi.com -audio 3 -subs 1500 -dur 120s -rate 25
```
Senaryolar: 10+100, 10+300, 10+600, 3+600, 10+1000, 10+1500, 3+1500. Medya sunucusunda aynı anda `top` / `docker stats` ile
işlemci ve bellek, `ifstat`/`nload` ile çıkış bant genişliği kaydedin; üreticinin kendi işlemcisi ayrı makinede ölçülür.
