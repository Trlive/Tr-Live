# TR Live — Finans İyileştirme Planı (PR sırası)

Tarih: 2026-12-19 · Kararlar: `docs/FINANCIAL_DECISIONS.md` · Riskler: `docs/OPEN_RISKS.md`

> Kurallar her PR için geçerlidir:
> - Coin/Elmas oranı, hediye fiyatı, maaş tablosu, ajans ve bayi komisyonları değişmez.
> - Yeni Coin cüzdanı veya ikinci Coin defteri yok. Migration'lar yalnız ekleyicidir; geri alma betiği `tools/sql/geri_al_<no>.sql`.
> - Her PR gerçek PostgreSQL testleriyle gelir; CI'da `--test-force-exit` listesine eklenir.
> - Çalışma dalında yapılır; ana dala birleştirme = canlı güncelleme (migration otomatik çalışır). Birleştirme owner kararıdır.
> - Canlı finansal işlem açan hiçbir adım, OPEN_RISKS R-01…R-04 doğrulanmadan yapılmaz.

## Durum etiketleri
- **TAMAMLANDI VE TEST EDİLDİ** (yerel PostgreSQL + CI) · **KODLANDI, TEST BEKLİYOR** · **BEKLİYOR** · **DIŞ BAĞIMLILIK**

## Sıra

| Sıra | PR | İçerik | Karar | Durum | Ön koşul |
|---|---|---|---|---|---|
| 1 | PR-1 | Fasulye + bayi stok günlük mutabakatı (salt okunur), migration 150 | — | **TAMAMLANDI VE TEST EDİLDİ** (yerel PG 4/4; CI: unit, e2e (gerçek PostgreSQL), panel, analiz hepsi geçti — commit 2202139). Canlıda çalışmadı | — |
| 2 | PR-2 | IBAN / hesap bilgisini loglarda, API yanıtlarında ve panelde maskeleme; tam değer yalnız tam yetkili yöneticiye ayrı ve denetim kaydına yazılan istekle | G7 | TAMAMLANDI VE TEST EDİLDİ (yerel + CI; canlıya alınmadı) | — |
| 3 | PR-8 | `agency_commissions` yeni yazımını kapatma (`REVOKE INSERT` veya reddeden tetikleyici), panelde "arşiv" etiketi. Satır ve tablo silinmez | G8 | BEKLİYOR | Owner'ın salt okunur sayımı (OPEN_RISKS §4) |
| 4 | PR-3 | Sipariş anlık görüntü sütunları (müşteri ülkesi + kaynağı, tahsilat para birimi, kur referansı), `fx_rates` (TCMB/CBA, kaynak-zaman-değer; sessiz eski kur yok) | G1, G3 | **TAMAMLANDI VE TEST EDİLDİ** (yerel PG + birim; commit 9ee2cbe; canlıya alınmadı). Migration 151–152; `fx_required_for_orders` KAPALI | — |
| 5 | PR-4 | Play `regionCode` okuma, ülke çözümleyici, çelişki inceleme kuyruğu (Coin yüklemesi durmaz) | G1, G1-a | Kısmen: Play `regionCode` okunur ve siparişe `payment_country` olarak yazılır (**TAMAMLANDI VE TEST EDİLDİ** (yerel PG + birim; commit 9ee2cbe; canlıya alınmadı)). Çelişki inceleme kuyruğu YOK | PR-3 |
| 6 | PR-5 | Ödeme adaptör kaydı: PayTR, USDT, havale **davranış değişmeden** | — | BEKLİYOR | PR-3 |
| 7 | PR-7a | KYC çekim kapısı (`kyc_status = approved`), alıcı hesabı tablosu (şifreli IBAN, mod-97, sahiplik durumu), üçüncü kişi istisnası (belge + owner 2FA), toplu/tek ödeme KYC tutarlılığı | G7 | **TAMAMLANDI VE TEST EDİLDİ** (yerel PG + birim; commit 9ee2cbe; canlıya alınmadı). Kapı `kyc_profiles` (owner onaylı yasal ad) + doğrulanmış ödeme hesabı ister; `withdraw_kyc_required` ve `dealer_transfer_kyc_required` KAPALI. Banka hesap sahipliği kanıtı dış belgeyle (R-04) | R-04 hukuki teyit; anahtarlar (FINANS_ANAHTAR_YONETIMI.md); geçiş duyurusu (owner) |
| 8 | PR-6 | İade/ters ibraz durum makinesi, ekleme-yalnız ters kayıt, borç + mahsup, kısmi iade tavanı, tekrar bildirimde tek borç, ban; 365 gün cihaz taraması → **elle inceleme listesi** (otomatik yasak yok) | G4, G4-a | **TAMAMLANDI VE TEST EDİLDİ** (yerel PG + birim; commit 9ee2cbe; canlıya alınmadı). Migration 154; panelden açılır, otomatik sağlayıcı bildirimi yok (Play iadesi hariç) | — |
| 9 | PR-9 | Sağlayıcının zorunlu tuttuğu rezervi izleme (yalnız sağlayıcı ekstresinden; TR Live rezervi yok, hiçbir bakiye bloke edilmez) | G5 | BEKLİYOR | Sağlayıcı sözleşmesi (DIŞ BAĞIMLILIK) |
| 10 | PR-10 | Bayi gerçek tahsilat para birimi alanları; TL karşılığı G3 kurundan | G6 | BEKLİYOR | PR-3 |
| 11 | PR-T | TR + AZ ortak işlem testleri (hediye, maaş, ajans, bayi, ülke raporu) | G1, G6 | BEKLİYOR | PR-3, PR-4 |
| 12 | PR-11 | Çift taraflı muhasebe gölge görünümü + mutabakat raporu | — | **TAMAMLANDI VE TEST EDİLDİ** (yerel PG + birim; commit 9ee2cbe; canlıya alınmadı). `fin_journal` görünümü (155) + günlük kontroller + panel özeti | — |
| — | PR-1b (öneri) | Mutabakat tabanlarını uygulama rolü için ekleme-yalnız yapma (`db_roles.sql`) | — | Öneri, karar yok | — |
| — | Otomatik cihaz yasağı | Güçlü cihaz kanıtı (ör. Play Integrity) eklenince | G4-a | DIŞ BAĞIMLILIK | Güçlü eşleşme + test |
| — | Gelecek | AZN fiyat/ödeme katmanı | G2 | Uygulanmayacak (ilk aşama) | Yönetim kararı + sözleşme |

## Kaldırılan iş

- **"İade rezervi gölge defteri (%10 / 120 gün)"** bu plandan **çıkarıldı** (G5 son kararı, 19.12.2026). Yerine PR-9 yalnız sağlayıcı rezervini izler.

## Owner'dan beklenenler (kod dışı)

0. Şifreleme anahtarlarını üretip yedeklemek: `docs/FINANS_ANAHTAR_YONETIMI.md`.
1. Canlıda `agency_commissions` salt okunur sayımı (PR-8 için): sunucu paneli → Mutabakat kanıtı → Taban al; satır `G8 ajans komisyonları …`. Ayrıntılı: `tools/sql/salt_okunur_agency_commissions.sql`.
2. Avukat: USDT (R-01), KYC/KVKK (R-04). Mali müşavir: vergi (R-03). PayTR: yabancı kart yazılı teyidi (R-02).
3. Sağlayıcı sözleşmelerinden zorunlu rezerv/bekletme maddeleri (PR-9).
4. KYC kapısı açılmadan önce mevcut yayıncılara duyuru metni ve geçiş süresi (PR-7a).
5. Fasulye → bayi aktarımı KYC kapısı kodlandı (`dealer_transfer_kyc_required`, KAPALI); açılıp açılmayacağı owner kararı (R-07).
6. Riskli çekim için sayısal eşikler (gün, tutar) — kararlarda yok, uydurulmadı.

## USD referanslı finans (19.12.2026 eki)

Yönetim yönlendirmesi: TRY gerçek tahsilat para birimi kalır, USD hesaplama referansı olur. Tasarım ve hesaplar
`docs/USD_REFERANSLI_FINANS.md` belgesinde (TASLAK, onay bekliyor). Bu belge yukarıdaki sırayı şöyle genişletir:

| PR | İçerik | Durum | Bağımlılık |
|---|---|---|---|
| PR-3U | `fx_rates` (yalnız ekleme) + sipariş anlık görüntüsü: USD referans, kur sürümü, gerçek tahsilat, sağlayıcı komisyonu, Play tutarı | TAMAMLANDI VE TEST EDİLDİ (9ee2cbe). Sağlayıcı komisyonu sütunu var, yazan kod yok (sağlayıcı raporu gerekir) | Kur kaynağı ve bant kararı |
| PR-3P | USD referanslı fiyat önizlemesi (salt okunur) + maaş önizlemesinin kur tablosuna bağlanması | Kısmen: çevrimdışı senaryo aracı `backend/tools/usd_scenarios.mjs` → `docs/USD_KUR_SENARYOLARI.md`. Panel önizlemesi YOK | PR-3U |
| PR-3F | Onaylı fiyat güncelleme (owner + 2FA, bant, yuvarlama) | BEKLİYOR | USD liste fiyatı onayı |
| PR-U1 | Çekim ödemesinde TL kuru / TL tutarı / kaynak kaydı | BEKLİYOR | PR-3U |
| PR-U2 | Finans raporu (USD ve TRY ayrı) | TAMAMLANDI VE TEST EDİLDİ (`GET /api/admin/fin/report` + panel) | PR-3U, PR-U1 |

Her PR için test, regresyon ve geri alma: `docs/USD_REFERANSLI_FINANS.md` §9 ve §11.

