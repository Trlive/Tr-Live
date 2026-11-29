# TR Live 2.163.0 — Canlı Kurulum Kontrol Listesi

Tarih: 2026-11-29 · Bu belge canlı sunucuya bağlanmadan, kod ve testler üzerinden hazırlandı. Canlıda hiçbir işlem yapılmadı;
anahtar üretilmedi, yedek silinmedi, rol ayrımı yapılmadı.

---

## A. Ön denetim sonuçları

| # | Konu | Sonuç | Kanıt / not |
|---|---|---|---|
| 1 | Sürüm ve değişiklik listesi | ✅ | Bölüm B |
| 2 | Başarısız dağıtımda önceki sürüme dönüş | ⚠️ **Otomatik dönüş yok** | Bölüm C. Derleme hatasında eski sürüm çalışmaya devam eder; çalışırken çöken yeni sürüm kendiliğinden geri alınmaz. Elle dönüş paketi hazır. |
| 3 | Panel imajı Node ve TRLB2 | ⚠️ → ✅ (önlem eklendi) | İmaj **Node 22 değil Node 24.22.3** getirir. Derleme sırasında öz-test eklendi (bölüm D). |
| 4 | Owner kurulmadan önce güvenli davranış | ✅ | `OWNER_USER_IDS` boşken owner yoktur; Coin üretimi **kimseye açık değil** (bölüm E). |
| 5 | Owner ID yanlış / boş | ✅ (bir açık kapatıldı) | Boş, biçimsiz, var olmayan ID → owner yok. Kullanıcı adından türemiş ID artık owner sayılmıyor (bölüm E). |
| 6 | MFA'nın ekip hesaplarına etkisi | ⚠️ Hazırlık gerekli | 2FA'sı olmayan admin/support yükleme anında yönetim API'sine erişemez (bölüm F). |
| 7 | TRLB2 anahtar kaybı / bozulması | ✅ | Bölüm G |
| 8 | Provanın canlı veritabanından izolasyonu | ✅ (aynı sunucunun kaynaklarını kullanır) | Bölüm H |
| 9 | Şifresiz yedeklerin prova öncesi silinmemesi | ✅ | Otomatik test + kod (bölüm H) |
| 10 | Rol ayrımında kesinti ve otomatik geri dönüş | ✅ (iki iyileştirme eklendi) | Bölüm I |
| 11 | Kurulum sonrası mutabakat yöntemi | ✅ (panel aracı eklendi) | Bölüm J |

Bu denetim sırasında yapılan küçük düzeltmeler (hepsi testli):

- Panel imajına derleme anı TRLB2 öz-testi eklendi: Node 24'te uyumsuzluk varsa imaj derlenmez, eski sürüm çalışır.
- Owner ID çözümlemesinde kullanıcı adından türemiş ID dışarıda bırakıldı.
- Rol ayrımı SQL'i tek işlemde (`psql -1`) uygulanıyor; kurulum sonrasında uygulama kaydı 3 dakika "permission denied"
  için izleniyor, varsa otomatik geri dönülüyor.
- Panele salt okunur **Mutabakat kanıtı** (taban al / karşılaştır) eklendi.
- Bayi etkinlik/promosyon ödülleri, kullanıcıya bütçeden basılan Coin ile aynı kurala alındı: hareket listelerinde görünmez;
  defterde ve mali denetim kaydında durur.
- 2.162.0'dan kalan bir hata düzeltildi: uygulama içinde (WebView) açılan üç bayi sayfası tarayıcının onay kutusunu
  kullanıyordu; bu kutu kullanıcıya sunucu adresini gösterir. Uygulama içi onay kutusuna çevrildi. Bu yüzden düşen
  `npm run check` artık geçiyor (önceki raporlarda bu kontrolün geçtiği yanlış bildirilmişti).

---

## B. Yüklenecek sürüm

| | |
|---|---|
| Sürüm | 2.163.0 (+137) |
| Yüklenecek commit (dal `ccr-80e047e0-r0c4op`) | Kod: `ca6898e463e2fc85e349a31677d0b533ae71e840`. Zip, bu belgenin kimlik bilgisini işleyen bir sonraki commit'ten (yalnızca bu belge değişir) üretilir; tam kimliği teslim mesajında. Güncelleme kaydındaki kısa kimlik onunla aynı olmalı (E1) |
| Canlıdaki (GitHub `main`) | `a1a9dd7` = 2.160.0+134. Ağacı bu daldaki `41465fc` (v2.160.0) ile birebir aynı (`.github` hariç): main'de bu dalda olmayan değişiklik **yok** |
| Fark | 2.160.0 → 2.163.0: 2.161.0, 2.162.0 ve 2.163.0 birlikte gider |
| Yeni migration | `126_owner_mfa_session.sql` (sütun ekler), `127_dealer_promo.sql` (dizin ekler). İkisi de yalnızca ekleme yapar; eski kodla uyumlu |

Değişiklik listesi (CHANGES.md ayrıntılı):

- **2.161.0:** Bayi sistemi Google Play kurallarına uygun; Play sürümünde bayi stok alımı kapalı.
- **2.162.0:** Bayi Merkezi sunucuya taşındı (`/yonetim/m/dealer/`, uygulamada WebView); stok alımı Play ülkesi ve panel
  listesine göre açılır.
- **2.163.0 (Paket 1):** Coin ve mali işlemler yalnızca owner'da; admin/support için zorunlu 2FA; owner hesabı korumalı;
  PostgreSQL rol ayrımı (panelden); şifreli yedek TRLB2 + geri yükleme provası; şifresiz yedek engeli; finansal tablolarda
  en az yetki; mutabakat kanıtı; bayi etkinlik/promosyon ödülü (yalnızca owner, haftalık 10.000.000 Coin).
- Commit'ler (2.160.0 `41465fc`'den sonra, bu dalda): 2.161.0 `68768db`, 2.162.0 `445dc9e`, Paket 1 `0b3f57f` `878d4a9` `a7fd2be` `1b8b2ae` `ca6898e` + bu belgenin kimlik commit'i.

---

## C. Otomatik güncelleme ve geri dönüş

Sunucu her 5 dakikada `main`'i çeker (`update.sh`) ve `install.sh --apply` → `docker compose up -d --build` çalıştırır.

| Arıza | Ne olur | Kendiliğinden geri döner mi |
|---|---|---|
| İmaj derlenemez (panel öz-testi, web derlemesi, backend) | Compose önce tüm imajları derler; hata varsa hiçbir konteyner değişmez. **Eski sürüm çalışmaya devam eder.** Panel → güncelleme kaydında "HATA" | Gerek yok (değişmedi). 20 dakikada bir yeniden denenir |
| Web paneli (Next.js) derlenemez | Güncelleme **durmaz**: uygulama sunucusu güncellenir, ama `/yonetim` (yönetim, ajans, bayi paneli ve uygulamadaki Bayi Merkezi WebView'i) yerine "panel derlenemedi" sayfası gelir | Hayır. Bu sürümün üretim derlemesi burada aynı ayarlarla **başarılı** (`npm run build`, `out/index.html` ve `m/dealer` oluştu) |
| Yeni backend açılırken çöker (ör. migration hatası) | Konteyner yeniden başlamaya çalışır; uygulama kapalı kalır | **Hayır** |
| Uygulama açılır ama bir özellik bozuk | Yalnızca o özellik çalışmaz | **Hayır** |

`update.sh`, eski commit'i diskten temizler (`git gc --prune=now`); sunucuda yerel "önceki sürüme dön" yoktur. **Dönüş
yöntemi:** GitHub `main`'e geri dönüş paketi yüklenir (`TR-Live-v2.160.0-geri-donus.zip`, `41465fc`'den üretildi; canlıdaki
sürümle aynı ağaç). Sunucu en geç 5 dakikada eski sürüme döner. 126/127 migration'ları eski kodu etkilemez.

Geri dönüşün yan etkileri (2.160.0'a dönülürse): Paket 1 korumaları kalkar (yardımcı admin Coin yetkisi geri gelir, MFA
zorunlu değildir); yedekler yeniden **şifresiz** alınır (2.160.0 şifrelemeyi bilmez); rol ayrımı yapıldıysa 2.160.0
uygulamayı yeniden süper kullanıcıyla bağlar (çalışır). Şifreli yedekler silinmez.

---

## D. Panel imajı, Node ve TRLB2

- `deploy/oracle/panel/Dockerfile`: `FROM postgres:18-alpine` + `apk add nodejs`. Resmî kaynak: `postgres:18` → Alpine
  **3.24** (docker-library `versions.json`); Alpine 3.24 `nodejs` = **24.22.3** (aports `3.24-stable`). Yani Node 24.
- Bu ortamda TRLB2 testleri Node 22.23.5 ile geçti. Node 24 burada çalıştırılamadı (indirme izni yok).
- **Önlem:** `RUN node /app/backup_crypto.mjs selftest`. İmaj derlenirken bu Node sürümünde şunlar sınanır: RSA-OAEP-SHA256
  anahtar sarma/açma, çok parçalı GCM gidiş-dönüş, tek bayt değişikliği, kesilme, yanlış anahtar, sıfır anahtar ve
  `backup.sh`'nin kullandığı komut satırı yolu. Biri bile tutmazsa **imaj derlenmez, eski sürüm çalışır**. Öz-testin önceki
  sıfır-anahtar hatasını yakaladığı ayrıca kanıtlandı (hatalı sürümde çıkış kodu 2).
- Canlıda ikinci kanıt: ilk şifreli yedek + başarılı prova (aynı imajın Node'u ile).

---

## E. Owner kimliği

Kod: `backend/src/middleware/authentication/privilege.js`.

| `OWNER_USER_IDS` | Sonuç |
|---|---|
| Boş (varsayılan) | Owner yok. Coin yükleme, Fasulye düzeltme, bayi stoğu, bayi ödülü, ödeme onayı, Coin paketleri, maaş tablosu, ekonomi ayarları **herkese kapalı** (403 + denetim kaydı). Diğer yönetim işleri (2FA'lı) çalışır |
| Biçimsiz (harf, boşluk vb.) | Yok sayılır → owner yok |
| Var olmayan numara | Owner yok. Hesap açılınca tanınır (önbelleğe alınmaz) |
| Başka birine ait numara | **O kişi owner olur.** Bu yüzden numara owner hesabının profilinden kopyalanmalı (adım P3) |
| Kullanıcı adından türemiş numara | Owner **sayılmaz** (yönetici yapılan hesabın ID'si kullanıcı adına dönüşür; kullanıcı adı rakam olabilir) |

- Owner olsa bile her owner işlemi hesapta 2FA açık ve oturum kodla açılmış olmasını ister (Google/Facebook girişi yetmez).
- Owner hesabını owner olmayan yöneticiler değiştiremez (ban, rol, şifre…).
- Özel ID'ler (ayrı tablo) owner yapmaz.
- `OWNER_USER_IDS` ID numarası yerine hesabın değişmez kimliğini (UUID) de kabul eder; UUID hiçbir koşulda başka hesaba
  geçmez. ID numarası da yeterlidir (owner hesabının ID'si yalnızca owner yönetici yapılırsa değişir; owner hesabı
  korumalıdır).

---

## F. Zorunlu 2FA'nın ekibe etkisi

- Yükleme anından itibaren admin ve yardımcı admin için **tüm yönetim API'si**: hesapta 2FA açık + oturum kodla açılmış.
  Aksi halde `403 mfa_required`; panel 2FA kurulum kutusunu gösterir.
- 2FA'sı olmayan ekip üyesi panele girer ama hiçbir yönetim işlemi yapamaz; 2FA'yı panelden kurup yeniden girmesi gerekir.
- **Yalnızca Google/Facebook ile giren** ekip üyesi: 2FA'yı kurduğu oturum geçerlidir; sonraki girişlerde Google/Facebook
  yetmez, **kullanıcı adı/şifre + kod** gerekir. Şifresi yoksa önce "şifremi unuttum" (e-posta/telefon) ile şifre belirlemeli.
- Bayi ve ajans panelleri (ekip olmayan kullanıcılar) etkilenmez.
- Acil durum: sunucu paneli `STAFF_MFA_REQUIRED=0` → admin/support için geçici kapatma (owner için kapanmaz).

---

## G. Yedek anahtarı senaryoları (TRLB2)

| Senaryo | Etki | Ne yapılır |
|---|---|---|
| Özel anahtar kayboldu, ikinci kopya var | Yok | İkinci kopyayla devam; yeni bir ikinci kopya oluşturun |
| Özel anahtarın **iki kopyası da** kayboldu | Var olan şifreli yedekler **açılamaz**. Canlı veritabanı etkilenmez | Panel → Anahtarı kaldır (`DEGISTIR`) → hemen yeni anahtar → Şimdi yedek al → prova. Arada yedek alınmaz |
| Özel anahtar dosyası bozuk | Prova "Bu anahtar bu yedeği açamıyor" der; veri değişmez | İkinci kopyayı kullanın |
| Özel anahtar sızdı | Sızan anahtarla eski şifreli yedekler açılabilir | Anahtarı değiştirin (yukarıdaki gibi). Eski şifreli yedekler 7 gün (yerel) / 30 gün (uzak) içinde kendiliğinden döner |
| Sunucudaki açık anahtar silindi / bozuldu | Yedek **alınmaz** (şifresize dönülmez), panelde kırmızı alarm | Yeni anahtar çifti üretin (eski özel anahtarı eski yedekler için saklayın) |
| Bir yedek dosyası bozuldu / değiştirildi | GCM reddeder, tek bayt bile veritabanına gitmez | Önceki günün yedeği (7 yerel + 30 uzak) |

Test kanıtı: `backend/test/backup_crypto.test.js` (9/9).

---

## H. Prova izolasyonu ve şifresiz yedeklerin korunması

**Prova (panel → Geri yükleme provası):**
- Yedek `trlive_drill` adlı **ayrı bir veritabanına** açılır. Ad sabittir; canlı `trlive` veritabanı hiçbir komutta hedef
  olamaz (`DROP/CREATE DATABASE trlive_drill`, restore bağlantısı `…/trlive_drill`). Dökümde `\connect` yoktur
  (`pg_dump` düz biçim, `-C` yok).
- Uygulama yalnızca `trlive`'ye bağlanır; prova veritabanını görmez.
- Özel anahtar yalnızca bellekte; diske ve kayda yazılmaz.
- **Ortak olan:** aynı PostgreSQL sunucusu, aynı disk ve işlemci. Prova sırasında sunucu yavaşlayabilir; diskte en az
  veritabanı boyutu kadar boş yer gerekir (panel → Durum'da boyut görünür). Kullanıcı azken yapın.
- Başarılı sayılması için: TRLB2 + tüm parça etiketleri geçerli + özet birebir aynı. Değiştirilmiş dosyayla prova reddedildi
  ve başarılı sayılmadı (elle test edildi).

**Şifresiz yedekler:** `backup.sh` şifresiz yerel yedekleri (`*.sql.gz`) ve uzak şifresiz yedekleri yalnızca
`state/backup_drill_ok` varsa siler. Bu dosyayı yalnızca başarılı TRLB2 provası yazar; anahtar değişince silinir. Prova
olana kadar şifresiz uzak yedekler 30 günlük temizlikten de korunur. Test: "şifresiz eski yedekler yalnızca başarılı prova
sonrası silinir".

---

## I. Rol ayrımı: kesinti ve geri dönüş

Panel → Veritabanı yetkileri → `ROLLERI AYIR`. Akış (`deploy/oracle/db_roles.sh`):

1. Yedek (başarısızsa **hiçbir şey değişmez**). Şifreleme kuruluysa yedek şifreli alınır; anahtar yoksa iş durur.
2. Veri özeti.
3. Roller + yetkiler **tek işlemde** (hata → hiçbir değişiklik kalmaz, uygulama eski bağlantıda).
4. Sınama: süper değil, tablo oluşturamaz, 10 defter tablosu değiştirilemez/silinemez, bayi tutarı değiştirilemez, bayi
   durumu güncellenebilir, `users` / `dealer_accounts` / `agencies` silinemez, salt okunur rol yazamaz. Biri tutmazsa uygulama
   eski bağlantıda kalır.
5. Uygulama yeni rolle başlar: **1–3 dakika kesinti** (odalar kopar, uygulama yeniden bağlanır).
6. Sağlık (3 dakikaya kadar) + `trlive_app` bağlantısı + **3 dakika uygulama kaydında "permission denied" taraması**.
   Biri tutmazsa **otomatik geri dönüş** (ikinci kısa kesinti), "Geri dönüldü" yazar.

Toplam süre ~6–10 dakika. Geri dönüş sonrası da yanıt yoksa kayıtta "HATA" → bölüm K'daki durma adımı. Sonradan elle geri
dönüş: `GERI AL`. Uçtan uca testler uygulama `trlive_app` ile çalışırken 64/64 geçti; günlükte "permission denied" yok.

---

## J. Mutabakat yöntemi (kurulum sonrası "hiçbir şey değişmedi" kanıtı)

Canlıda trafik sürdüğü için "önce/sonra toplam aynı mı" yanıltıcıdır. Yöntem:

1. **Kesim anı C** (panel → Mutabakat kanıtı → **Taban al**): C'den önceki satırların sayısı ve tutar toplamları kaydedilir.
   Kapsam: Coin/Diamond defteri, hediye kayıtları, Fasulye defteri, Fasulye→Coin, Fasulye→bayi, Fasulye çekimleri, dönem sonu
   Diamond çevirimi, ajans komisyonları, bayi hareketleri, ödeme siparişleri, Google Play satın almaları, oyun cüzdanı, mali
   denetim kaydı.
2. **Karşılaştır** (her adımdan sonra): aynı C ile tekrar sayılır. **Hepsi ✅ olmalı.** C'den sonraki canlı işlemler sonucu
   bozmaz; geçmişte tek bir satırın tek Coin'i değişse ❌ çıkar (test veritabanında kanıtlandı).
3. **Fasulye bakiye ↔ defter:** son Fasulye defter satırındaki bakiye ile kullanıcının Fasulye bakiyesi farklı olan kullanıcı
   sayısı tabandakinden fazla olmamalı.
4. **Coin/Diamond bakiye ↔ defter:** yönetim paneli → Mutabakat → **Şimdi çalıştır** → fark 0, açık kalem 0 (mevcut günlük
   mutabakat; bakiye ve defter aynı sorguda okunur).
5. Toplam bakiyeler (kullanıcı, Coin, Diamond, Fasulye, bayi stoğu) bilgi amaçlı gösterilir; canlı işlemlerle değişebilir.

Sorgular yalnızca SELECT'tir ve salt okunur oturumda çalışır (yazma denemesi "read-only transaction" hatası verir; test
edildi).

---

## K. Kontrol listesi

Her satır: **kim** · adım · **başarı ölçütü**. Bir başarı ölçütü tutmazsa "Durma" sütunundaki işlemi yapın ve ilerlemeyin.

### K1. Kullanıcının panelden yapacakları

| # | Adım | Başarı ölçütü | Tutmazsa durma |
|---|---|---|---|
| P1 | Ekipteki her admin / yardımcı admin yönetim panelinde 2FA'yı açar (sosyal girişliler şifre belirler) | Her ekip üyesi kullanıcı adı/şifre + kodla girip panelde bir liste açabiliyor | Yüklemeyi erteleyin ya da yükledikten hemen sonra `STAFF_MFA_REQUIRED=0` |
| P2 | Sunucu paneli → **Mutabakat kanıtı → Taban al** (yüklemeden önce) | Kayıtta "TABAN alındı" ve bakiye satırı | İlerlemeyin (veritabanı okunamıyor) |
| P3 | Uygulamada yeni owner hesabı açılır; profilden ID kopyalanır | Hesap açık, ID biliniyor | — |
| P4 | `TR-Live-v2.163.0.zip` GitHub `main`'e yüklenir | 5–15 dk içinde panel güncelleme kaydında "tamam · sürüm …" ve uygulama açılıyor | Kayıtta HATA: bekleyin (eski sürüm çalışır). Uygulama kapalıysa → D1 |
| P5 | Sunucu paneli `OWNER_USER_IDS` = owner ID → Kaydet | Kayıt tamam | — |
| P6 | Owner hesabıyla yönetim paneli → 2FA aç → çıkış → şifre + kodla giriş | Panelde "owner" bildirimi yok (owner olmayanlara gösterilen uyarı çıkmıyor); Coin ekranı açık | ID'yi kontrol edin; owner değilse P5'i düzeltin |
| P7 | Owner olmayan bir admin Coin yüklemeyi dener | 403 "yalnızca işletme sahibine aittir" | DURUN → D1 |
| P8 | Sunucu paneli → Yedek şifreleme → Anahtar üret → indir → **ikinci çevrimdışı kopya** → kutuyu işaretle → Kaydet | Parmak izi görünür; "Kurulum tamamlanmadı" uyarısı | Kaydedemiyorsa tekrar deneyin; şifresiz yedekler sürer |
| P9 | **Şimdi yedek al** | Durum "TAMAM (şifreli) … provası bekleniyor" | Kırmızı alarm → G tablosu |
| P10 | **Geri yükleme provası** (özel anahtar dosyasıyla) | "✅ PROVA BAŞARILI" ve "Kurulum tamam" | "Özetler farklı": gece yedeğinden sonra tekrar. "Açamıyor": ikinci kopya |
| P11 | **Mutabakat kanıtı → Karşılaştır** | Tüm satırlar ✅, "Geçmiş finansal kayıtlar değişmemiş" | ❌ → DURUN → D1 |
| P12 | Kullanıcı azken **Veritabanı yetkileri → ROLLERI AYIR** | Kayıtta 1/6–6/6 ✓, "uygulama kaydında yetki hatası yok", "TAMAM: uygulama trlive_app ile çalışıyor" | "Geri dönüldü": bekleyin, kaydı saklayın. Yanıt yok → D2 |
| P13 | **Mutabakat kanıtı → Karşılaştır** + yönetim paneli → Mutabakat → Şimdi çalıştır | Tüm satırlar ✅; mutabakat fark 0, açık 0 | ❌ → `GERI AL` → D1 |
| P14 | Ertesi gün paneli açın | Son yedek "TAMAM (şifreli)"; alarm yok; şifresiz eski yedekler silinmiş | Alarm → G tablosu |

### K2. Otomatik yapılanlar

| # | Ne zaman | İş | Başarı ölçütü |
|---|---|---|---|
| A1 | P4'ten sonra ≤5 dk | `update.sh` çeker; imajlar derlenir (panel öz-testi dahil); migration 126/127; servisler yeniden başlar | Güncelleme kaydında "tamam"; öz-test satırı derleme kaydında "TRLB2 öz-test tamam" |
| A2 | Her istekte | Owner / 2FA / yalnızca-owner denetimi, reddedilenlerin mali denetim kaydı | P7 403 + kayıt |
| A3 | Her gece 04:30 + "Şimdi yedek al" | TRLB2 yedek, anında GCM doğrulama, özet dosyası, uzak kopya (şifreli), 7/30 gün döndürme | Durum "TAMAM (şifreli)" |
| A4 | Prova başarılı olunca | `backup_drill_ok`; sonraki yedekte şifresiz eskiler (yerel + uzak) silinir | P14 |
| A5 | P12 sırasında | Yedek → özet → tek işlemde roller → sınama → yeni rol → sağlık + yetki hatası taraması → gerekirse geri dönüş | P12 |
| A6 | Her gün | Coin/Diamond mutabakatı | Fark 0 |
| A7 | Hata olursa | 20 dk'da bir güncelleme yeniden denenir; derleme hatasında eski sürüm çalışır | Uygulama açık kalır |

### K3. Başarısız olursa durulacak işlemler

| # | Durum | Yapılacak | Başarı ölçütü |
|---|---|---|---|
| D1 | Uygulama kapalı / bozuk / ❌ mutabakat | Rol ayrımı yapıldıysa önce `GERI AL`. Sonra `TR-Live-v2.160.0-geri-donus.zip`'i `main`'e yükleyin | 5–15 dk içinde uygulama açık, sürüm 2.160.0. Hiçbir yedek, bakiye ya da kayıt silinmez |
| D2 | Rol ayrımından sonra uygulama yanıt vermiyor ve otomatik geri dönüş de olmadı | `GERI AL`; olmazsa D1 | Uygulama eski bağlantıyla açık |
| D3 | Ekip yönetim paneline giremiyor | `STAFF_MFA_REQUIRED=0` (geçici), ekip 2FA kurunca `1` | Ekip erişiyor; owner yine 2FA'lı |
| D4 | Yedek alınamıyor (kırmızı alarm) | Bölüm G | Durum "TAMAM (şifreli)" |
| D5 | Owner tanınmıyor | `OWNER_USER_IDS`'i kontrol edin (owner profilindeki ID); boş bırakmak güvenlidir (Coin herkese kapalı) | P6 |
| D6 | Durma kuralı | Herhangi bir ❌ ya da beklenmeyen bakiye farkında: ilerlemeyin, yeni işlem yapmayın, kayıtları (güncelleme, dbroles, drill, recon) saklayın | — |

### K4. Canlı doğrulama için gerekli kanıtlar

Her biri panelden ekran görüntüsü ya da kayıt metni olarak saklanır:

| # | Kanıt | Nereden | Beklenen |
|---|---|---|---|
| E1 | Güncelleme kaydı | Panel → Durum | "tamam · sürüm" (2.163.0 commit'inin kısa kimliği) |
| E2 | Owner olmayan admin Coin denemesi | Yönetim paneli yanıtı + mali denetim kaydı (`owner_only_denied`) | 403 + kayıt |
| E3 | Owner Coin işlemi (test amaçlı gerçek bakiye işlemi YAPMAYIN; yalnızca Coin ekranının açıldığı) | Yönetim paneli | Ekran açık, uyarı yok |
| E4 | 2FA'sız oturum | Ekipten biri Google ile girip bir yönetim işlemi dener | `mfa_required` |
| E5 | Yedek durumu + parmak izi | Panel → Yedek şifreleme | "Kurulum tamam", parmak izi özel anahtarla aynı |
| E6 | Prova kaydı | Panel → Geri yükleme provası | "Biçim: TRLB2", "tüm parçaların doğrulama etiketi geçerli", "PROVA BAŞARILI" |
| E7 | Rol ayrımı kaydı | Panel → Veritabanı yetkileri | 4/6 tüm ✓, "uygulama kaydında yetki hatası yok", "TAMAM" |
| E8 | Mutabakat kanıtı (P11 ve P13) | Panel → Mutabakat kanıtı | Tüm ✅ |
| E9 | Coin/Diamond mutabakatı | Yönetim paneli → Mutabakat | Fark 0, açık 0 |
| E10 | Ertesi gün yedek durumu | Panel | "TAMAM (şifreli)", alarm yok |

Not: Bayi etkinlik/promosyon ödülleri bu kanıtlarda tek tek görünmez (kullanıcı basımıyla aynı kural); yalnızca toplamlarda yer alır.
