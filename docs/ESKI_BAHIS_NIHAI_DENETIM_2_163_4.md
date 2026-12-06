# TR LIVE 2.163.4 — Nihai bahis kalıntıları, Coin mekanizmaları, veri bütünlüğü ve mağaza uyumluluğu denetimi

Taranan ve teslim edilen sürüm: **2.163.4+141**. Bu rapor yalnızca statik arama değil; eski bahis kalıntıları **işlevsel** olarak denetlendi, düzeltmeler **gerçek PostgreSQL 16** test ortamında doğrulandı. **Canlı veritabanına dokunulmadı, hiçbir gerçek mali kayıt silinmedi/değiştirilmedi, gerçek bakiyelere dokunulmadı.**

Durum etiketleri: **KANITLANDI** (kodda/şemada gösterildi) · **DÜZELTİLDİ** (kod değişti) · **TEST EDİLDİ** (gerçek PG / birim testinde çalıştırıldı) · **BEKLİYOR** (ürün/hukuk kararı) · **CANLIDA DOĞRULANMADI** (yalnızca canlı veriyle görülebilir).

---

## 1. Bulunan tüm eski bahis kalıntıları (işlevsel denetim)

| # | Kalıntı | İşlevsel bulgu | Durum |
|---|---|---|---|
| 1 | "King Bahsi" / "Wild King" dizgileri | Depoda 0 eşleşme (kod, ikili, arşiv). Panelde görünen VERİDEN gelir: `activity_items.title`, `game_plugins.name`, `wallet_transactions.description`, `financial_audit_logs.metadata`. | KANITLANDI |
| 2 | Eski Crash | migration 090 ile sökülmüş: `crash_bets`/`crash_rounds` DROP, `/g/crash/` etkinlikleri silinmiş, `game_kv.crash_settings` temizlenmiş. Kodda referans yok. | KANITLANDI |
| 3 | İstemci bildirimli bahis turları (`/bet`, `/settle`) | migration 091 ile kaldırılmış. Kodda `bet/bets/settle/crash/bahis` desenli **hiçbir API ucu yok** (guard testi zorlar). | KANITLANDI + TEST EDİLDİ |
| 4 | `activity_rounds` (bet/payout/multiplier) tablosu | **Yazan kod YOK** — `INSERT/UPDATE/DELETE activity_rounds` src'de hiç geçmiyor; yalnızca okunur denetim geçmişi. Arşiv servisi dışında referans yok. | KANITLANDI |
| 5 | Oyun SDK'sı (istemci) | SDK istemci tarafı **Coin hareketi başlatamaz ve sonucu belirleyemez** (kod yorumu + `sdk.test.js` regresyonu); Coin yalnızca sunucuda hareket eder. | KANITLANDI |
| 6 | Gizli/devre dışı/arşivli/trusted paketler | Paket kaydı canlı veridedir (depoda tohumlu paket yok). Denetim betiği `tools/sql/eski_bahis_denetimi.sql` bölüm B (`trusted`), C, D canlıda çalıştırılmalı. | CANLIDA DOĞRULANMADI |
| 7 | Eski bahsin farklı adla yeniden çalıştırılması | **İşlevsel risk gerçektir:** her oyun paketi `ctx.wallet` (CoinWallet) ile ve her sağlayıcı etkinliği `/:id/balance` ile "Coin yatır → rastgele sonuç → Coin öde" (Kategori C) yapabilir. İsim engeli bunu tek başına durduramaz; bu bir ürün/hukuk kararıdır (bölüm 6). | KANITLANDI + BEKLİYOR |

**Sonuç:** Birinci taraf bahis modülü (Crash, istemci bildirimli turlar) işlevsel olarak ölüdür. Coin'i tur başına düşüp yatıran **iki mekanizma çalışmaya devam eder** (sağlayıcı API'si = Kedi Çarkı; oyun paketi cüzdanı). Bunlar isimden bağımsız değerlendirilmiştir (bölüm 2).

---

## 2. Coin ve oyun mekanizmalarının ayrıştırılması (A/B/C/D)

Coin'e dokunan 23 servis dosyası tarandı. Her mekanizma: kaynak → düşüş → kazanç hesabı → ödül aktarımı → bakiye etkisi → API/DB → yönetici yetkisi.

### Kategori A — Normal hediye ve Coin harcama (rastlantı yok)
| Mekanizma | Coin kaynağı | Düşüş | Kazanç/aktarım | Bakiye/DB | Yetki |
|---|---|---|---|---|---|
| Hediye gönderme (`gifts.routes`) | satın alma/yükleme | `UPDATE users.coins` + `wallet_transactions` (tx) | alıcıya elmas/puan | atomik, defter | kullanıcı |
| Mağaza (mic_skins, room_themes, store, WIP, CP, aile, checkin ödülü) | yüklü bakiye | aynı | ürün/özellik | atomik, defter | kullanıcı/admin |
| Seviye/ödül, günlük giriş | sistem | yalnızca ekleme | sabit ödül | defter | sistem |

Rastlantısal sonuç yok; bahis şekli yok. **Değişmedi, korunması gereken normal ekonomi.** — KANITLANDI

### Kategori B — Rastlantısal ödüllü etkinlikler (hukuk/mağaza incelemesi gerekir)
| Mekanizma | İşleyiş | Not |
|---|---|---|
| **Şanslı hediye** (`lucky.rules`, `luckybag.routes`) | HAVUZLU: gönderilen şanslı hediyenin payı havuza girer; rastgele çarpan (x1…x1000) gönderene Coin döndürür. RTP havuzla sınırlı (varsayılan %60); havuz eksiye düşmez. | Ayrı havuz mekanizması; bahis modülünden bağımsız. Coin yatır→rastgele→Coin dön şekli taşır → bölüm 6. |
| Haftalık etkinlik ödülleri (`weekly_events`) | sıralama/katılım ödülü; bazı dağıtımlar rastgele | kullanıcı Coin yatırmaz; ödül sistemdendir |

**Şanslı hediye işlevsel olarak B ile C arasındadır** (aşağıda C'de de listelenir): kullanıcı Coin değerli bir hediye gönderir ve rastgele Coin geri kazanabilir.

### Kategori C — Coin yatır → rastlantısal sonuç → Coin/parasal değer kazan (CANLI)
| Mekanizma | Coin kaynağı | Düşüş | Kazanç hesabı | Bakiye/DB | Yetki |
|---|---|---|---|---|---|
| **Sağlayıcı etkinliği** (Kedi Çarkı) `/api/activity-provider/:id/balance` | yüklü bakiye | HMAC imzalı sağlayıcı isteği `activity_spend` yazar | sağlayıcı sonucu `activity_win` | atomik, `activity_orders` + defter + denetim | sağlayıcı (app_secret); yönetici etkinliği açar |
| **Oyun paketi cüzdanı** `CoinWallet` (`ctx.wallet`) | yüklü bakiye | `debit` → `activity_spend` | paketin sunucu kodu → `credit` → `activity_win` | atomik, `FOR UPDATE`, idempotent (`game_wallet_tx.tx_id`), defter + denetim | paketi süper admin kurar |
| **Şanslı hediye** (yukarıdaki B) | yüklü bakiye | hediye bedeli | rastgele çarpanla Coin | havuzlu, atomik | kullanıcı |

**Parasal köprü:** Kazanılan Coin, Fasulye/USD yoluyla (`usd_wallet.service`: `withdraw_request` → admin onayı → uygulama dışı ödeme/USDT) nakde çevrilebilir. "Coin yatır → rastgele → Coin → nakit" zincirinin tamamı mevcuttur. Bu, bölüm 6'nın hukuki çekirdeğidir. — KANITLANDI + BEKLİYOR

### Kategori D — Eski bahis / kumar işlevleri
King Bahsi, Wild King, Crash, istemci bildirimli bahis turları. **İşlevsel olarak kaldırılmış ve engellenmiştir** (bölüm 1 + 4). Kalan `activity_rounds` yalnızca okunur geçmiştir. — KANITLANDI + DÜZELTİLDİ

> **Dürüst not:** Bir mekanizmanın adını değiştirmek (ör. "Kedi Çarkı") onu hukuken ya da mağaza politikası açısından bahis olmaktan çıkarmaz. Kategori C mekanizmaları işlevsel olarak değerlendirilmiş, yalnızca ada göre "uygun" sayılmamıştır.

---

## 3. Hâlâ Coin işlemi gerçekleştiren sistemler

| Sistem | Coin hareketi türü | Durum |
|---|---|---|
| Hediye, mağaza, aile, CP, checkin, seviye (Kategori A) | normal harcama/ödül | korunur |
| Yayıncı Diamond/Fasulye → USD maaş → çekim | kazanç → nakit | korunur (bölüm 6 hukuki) |
| Ajans/bayi Coin yükleme, bayi primi/ödül | mint (finance_guard korumalı) | korunur |
| Şanslı hediye (B/C) | havuzlu rastgele | korunur (bölüm 6) |
| Sağlayıcı etkinliği (Kedi Çarkı) + oyun paketi cüzdanı (C) | Coin yatır→rastgele→Coin | korunur (bölüm 6) |
| Eski bahis (D) | — | **çalışmaz** |

---

## 4. Tespit edilen riskler

| # | Risk | Şiddet | Durum |
|---|---|---|---|
| R1 | Etkinlik/paket silmek bağlı mali geçmişi de siliyordu (`ON DELETE CASCADE`) | Yüksek | DÜZELTİLDİ + TEST EDİLDİ |
| R2 | Eski adlı kayıt/paketin yeniden çalıştırılması | Yüksek | DÜZELTİLDİ (migration 131 + çalışma zamanı engeli) |
| R3 | Eski bahis açıklamalarının kullanıcı/yönetici ekranında görünmesi | Orta | DÜZELTİLDİ (gösterim maskeleme, veri değişmeden) |
| R4 | Yetkisiz (non-trusted) paketin ham SQL/defter erişimi | Yüksek | KANITLANDI kapalı (`sql_guard`) + TEST EDİLDİ |
| R5 | **Kategori C mekanizmalarının (nötr adla) işlevsel bahis olması + Coin→nakit köprüsü** | Yüksek (hukuk/mağaza) | BEKLİYOR (bölüm 6) |
| R6 | trusted paketin ham `query/tx` ile keyfi defter yazması | Orta | Azaltıldı (süper admin + 2FA + denetim); kalıcı çözüm ayrı süreç — kapsam dışı |

---

## 5. Yapılan kod düzeltmeleri

Tüm düzeltmeler 2.163.4'te uygulanmıştır; bu teslimde **gerçek PostgreSQL ile doğrulandı** ve tekrarlanabilir kılındı.

- **Veri koruma** — `131_legacy_betting_cleanup.sql`: `activity_orders`/`activity_rounds` → `activity_items` bağı **CASCADE → RESTRICT**; `activity_items.archived_at`; eski adlı etkinlik kartları kapatılıp arşivlenir, eski adlı paketler kapatılır. **Hiçbir defter/denetim/sipariş/tur satırı silinmez.**
- **Silme yolları arşive bağlandı** — `activity_archive.service.js` (`removeOrArchiveActivities`): mali kaydı olanı arşivler, olmayanı siler. `DELETE /activities/:id` ve `removePackage` bunu kullanır; doğrudan `DELETE activity_items` kalmadı.
- **Çalışma zamanı engeli** — eski adlı paket çalıştırılmaz/kurulamaz (`plugins.service`); eski adlı etkinlik Coin API'sinde reddedilir, oluşturulamaz/yeniden adlandırılamaz (`activities.routes`); `CoinWallet` eski ad/kimlikte `GAME_RETIRED` döner (`game_wallet.service`).
- **Gösterim temizliği (veri değişmez)** — `shared/legacy_terms.js`: kullanıcı/yönetici cüzdan ve denetim yanıtlarında eski terim maskelenir; yönetici yanıtında özgün değer `descriptionRaw`/`metadataRaw`'da. Yeni açıklamaya eski terimli serbest metin girmez (ham metin `activity_orders.reason`'da kalır).
- **Kalıcı koruma** — `legacy_cleanup_guard.test.js`: eski terim, bahis/tur/crash ucu, migration'ın mali tabloya dokunması veya denetim betiğinin değiştirici deyim içermesi CI'ı kırar.
- **Yeni (bu teslim):** `backend/tools/pg_legacy_check.mjs` (`npm run test:pg`) — gerçek PG doğrulama harness'ı; CI'ın e2e işine (postgres:18) bağlandı.

---

## 6. Değiştirilen dosyalar (2.163.3 → 2.163.4 ve bu teslim)

**2.163.4 çekirdeği:** `migrations/131_legacy_betting_cleanup.sql`, `shared/legacy_terms.js`, `games/activity_archive.rules.js`, `games/activity_archive.service.js`, `games/activities.routes.js`, `games/game_wallet.service.js`, `games/plugins.service.js`, `games/games.routes.js`, `games/tek.rules.js`, `admin/admin_panel.routes.js`, `admin/admin_security.routes.js`, `users/me.routes.js`, `shared/i18n/messages.en.json`, `web/panel/.../user-history.tsx`, `tools/sql/eski_bahis_denetimi.sql`, testler (`legacy_terms`, `activity_archive`, `legacy_cleanup_guard`, `wallet_retired`), `docs/ESKI_BAHIS_TEMIZLIK_RAPORU.md`, sürüm dosyaları.

**Bu teslim (doğrulama):** `backend/tools/pg_legacy_check.mjs` (yeni), `backend/package.json` (`test:pg`), `.github/workflows/backend.yml` (e2e'de `test:pg` adımı), `CHANGES.md`, bu rapor.

---

## 7. Migration sonuçları (gerçek PostgreSQL 16)

Atılabilir test veritabanında (`trlive_mtest`, superuser) çalıştırıldı:

| Kontrol | Sonuç | Durum |
|---|---|---|
| 128 migration sırayla (082/090/091/131 dahil) | hepsi uygulandı, hata yok | TEST EDİLDİ |
| migration 131 yeniden çalıştırma (idempotency) | doğrudan `psql -f` ile EXIT=0, FK sabit, UPDATE 0 | TEST EDİLDİ |
| FK `activity_orders`/`activity_rounds` → `activity_items` | `ON DELETE RESTRICT` (doğrulandı) | TEST EDİLDİ |
| `activity_games`/`activity_game_files` | CASCADE (oyun KODU dosyaları — kasıtlı, mali değil) | KANITLANDI |
| mali kaydı olan etkinliğin ham DELETE'i | FK ile reddedildi (SQLSTATE 23503) | TEST EDİLDİ |
| arşivle-yoksa-sil davranışı | siparişli arşivlendi (sipariş KORUNDU), boş silindi | TEST EDİLDİ |
| migration atomikliği | başarısız deyim tüm migration'ı geri aldı (tablo oluşmadı) | TEST EDİLDİ |
| yedek + geri dönüş | `pg_dump -Fc` → yeni DB → `pg_restore` temiz; 128 migration + FK RESTRICT korundu | TEST EDİLDİ |

---

## 8. Test sonuçları

| Test | Sonuç | Durum |
|---|---|---|
| `npm run check` (statik: sözdizimi, import, SQL yer tutucu, şema) | 308/308, temiz | TEST EDİLDİ |
| `npm run verify` | temiz | TEST EDİLDİ |
| `npm test` (birim) | **600 geçti, 0 başarısız, 3 atlandı** (atlananlar DB gerektirir, e2e'de koşar) | TEST EDİLDİ |
| `npm run test:pg` (gerçek PG harness) | tüm kontroller geçti (FK, arşiv, finance_guard, eşzamanlılık, idempotency, GAME_RETIRED) | TEST EDİLDİ |
| finance_guard: `admin_adjustment` finance_actor'sız | 42501 ile engellendi | TEST EDİLDİ |
| Coin bakiye tutarlılığı: 10 eşzamanlı debit | bakiye = defter toplamı | TEST EDİLDİ |
| Tekrar gönderim (idempotency): aynı txId ×2 | tek defter satırı, `dup=true` | TEST EDİLDİ |
| Yetkisiz paket: `users`/`wallet_transactions`/`admin_sessions`'a erişim | `sql_guard` reddediyor | KANITLANDI + TEST EDİLDİ (birim) |
| Eski uçların çalışmadığı | bahis/tur/crash ucu yok | KANITLANDI + TEST EDİLDİ |
| Yönetim paneli derleme (TSX) | 3 sözlük satırı; tip değişimi yok | BEKLİYOR (CI Mobil/panel işinde) |
| Flutter derleme/regresyon | Flutter koduna dokunulmadı | CANLIDA DOĞRULANMADI (CI Mobil işinde) |
| Eski sürüm istemci uyumu | gösterim temizliği SUNUCU tarafında (eski uygulama da düzelir) | KANITLANDI |

---

## 9. Google Play ve Apple App Store uyumluluğu

Her mekanizma iki mağaza politikası açısından ayrı değerlendirildi. **Kod tek başına hukuki uygunluğu sağlayamaz; aşağıdaki BEKLİYOR maddeleri hukuki/ürün kararıdır.**

| Konu | Google Play | Apple | Koddaki mevcut durum | Durum |
|---|---|---|---|---|
| Gerçek parayla Coin alımı | IAP zorunlu (Play Billing) | IAP zorunlu (StoreKit) | `play_billing.service`; kanal kapısı (`X-App-Channel`): Play sürümünde uygulama içi Play dışı ödeme yapılamaz (`altBillingEnabled`/`altBillingCountries`) | KANITLANDI (kanal kapısı) |
| Bayi/ajans uygulama dışı yükleme | Play sürümünde dijital içeriği Play dışı satın aldırmak yasak | Apple: aynı | Bayi Merkezi WebView + ülke/kanal bilgisi; Play sürümünde Play dışı ödeme engellenir | BEKLİYOR (hukuk: her ülke için kanal matrisi gözden geçirilmeli) |
| **Coin'in rastlantısal ödülde kullanımı** (Kedi Çarkı, oyun paketi, şanslı hediye) | Gerçek parayla alınan değer rastgele sonuca giriyorsa "loot box"/kumar; olasılık açıklaması ve/veya kaldırma gerekebilir | Apple 3.1.1/3.2.2: olasılık açıklaması; gerçek-para kumarı lisanssız yasak | Mekanizmalar işlevsel olarak Kategori C'dir; kod bunları engellemez (çalışan ekonomi) | **BEKLİYOR — hukuki inceleme** |
| **Ödülün nakde/USDT'ye dönüşmesi** | Kazanılan sanal değerin gerçek paraya çevrilebilmesi, rastgele mekanizmayı gerçek-para kumarına yaklaştırır | Apple: aynı | `usd_wallet` çekim talebi → admin onayı → uygulama dışı ödeme mevcuttur | **BEKLİYOR — hukuki inceleme** |
| Ödülün başka kullanıcıya aktarılması | sanal para transferi; para iadesi/kara para politikaları | Apple: aynı | `coin_send`, `dealer_transfer` (USD_OUT_TYPES) | BEKLİYOR (hukuk) |
| Yayıncı Diamond/Fasulye geliri + çekim | yaratıcı geliri meşru; ama kumar-şekilli Coin kaynağıyla birleşince risk | Apple: aynı | Diamond → USD maaş → çekim (finance_guard korumalı) | BEKLİYOR (hukuk) |

**Önerilen ürün ayrımı (uygulandı/uygulanabilir):**
- Kod seviyesinde **mağazaya uygunluğu doğrulanmamış özellikler açıkça ayrıştırılmıştır:** Kategori C mekanizmaları bu raporda ve denetim betiğinde işaretlidir; Play sürümünde Play dışı ödeme zaten kapalıdır.
- **Uygulanması hukuki karara bağlı (BEKLİYOR):** gerçek parayla alınan Coin'in rastgele ödül mekanizmalarına girmesinin Play sürümünde kısıtlanması/kaldırılması; Coin→nakit köprüsünün rastgele mekanizmalardan ayrılması. Bu kararlar işletme/hukuk onayı olmadan koda tek taraflı uygulanmamıştır (çalışan ekonomiyi bozmamak için).

---

## 10. Korunan mali kayıtların doğrulaması

- migration 131 ve tüm silme yolları **hiçbir** `wallet_transactions`, `financial_audit_logs`, `game_wallet_tx`, `usd_transactions`, `coin_mints`, `activity_orders`, `activity_rounds` satırını silmez/değiştirmez (guard testi + gerçek PG ile doğrulandı).
- Mali kaydı olan etkinlik silinemez (FK RESTRICT, 23503); yalnızca arşivlenir — satır durur, sipariş kaydı korunur. **TEST EDİLDİ.**
- `financial_audit_logs` kullanıcı silmeyi de engeller (FK) — mali denetim izi korunur. **TEST EDİLDİ.**
- Gösterim temizliği yalnızca API yanıtındadır; veritabanı satırı olduğu gibi kalır ve yönetici özgün değeri (`descriptionRaw`/`metadataRaw`) görür. **KANITLANDI.**

---

## 11. Canlıya geçiş için gereken işlemler

1. **Yedek:** canlı DB'nin tam yedeği (`pg_dump -Fc`). Geri dönüş planı: dağıtım başarısızsa yedekten `pg_restore`. (Yedek/geri dönüş round-trip test ortamında doğrulandı.)
2. **Test ortamı provası:** 2.163.4'ü önce canlı verinin kopyasında çalıştırın; `npm run test:pg` ve `npm run test:e2e` koşsun.
3. **Migration 131 canlıda:** migration_runner ile uygulanır (yalnızca `archived_at` ekler, FK'yı RESTRICT yapar, eski adlı katalog kayıtlarını kapatır; mali satıra dokunmaz).
4. **Denetim betiği (yalnızca okur):** `tools/sql/eski_bahis_denetimi.sql` bölüm A/B/E — Wild King kaydı hangisi, `trusted` mı, Kedi Çarkı dışında hangi etkinlikler sipariş yazmış; bölüm H — açık kalan eski adlı kayıt 0, `activity_orders/rounds` satır sayıları değişmemiş.
5. **Nötr adlı kalıntı:** Wild King kaydı eski terim içermeyen bir ada sahipse (ör. "Slot") migration kapatmaz; panelden kapatın/silin (mali kaydı varsa otomatik arşivlenir).
6. **Hukuki inceleme (BEKLİYOR):** bölüm 9'daki rastgele-ödül + Coin→nakit maddeleri mağaza başvurusu öncesi hukuk onayına sunulmalıdır.

---

## Nihai durum

Eski birinci-taraf bahis sistemi (King Bahsi/Wild King/Crash/istemci bildirimli turlar) işlevsel olarak **yeniden çalıştırılamaz** (KANITLANDI + TEST EDİLDİ). Normal hediye/Coin ekonomisi **bozulmadı** (Kategori A korunur). Mali kayıtlar **korunuyor** (gerçek PG ile TEST EDİLDİ). Güvenlik: yetkisiz paket defter erişimi kapalı, finance_guard defter mint'ini koruyor (TEST EDİLDİ). Mağaza politikasına uygunluğu **doğrulanmamış** Kategori C mekanizmaları (gerçek parayla alınan Coin → rastgele ödül → nakit köprüsü) açıkça **ayrıştırıldı ve hukuki incelemeye işaretlendi (BEKLİYOR)** — çalışan ekonomiyi bozmamak için koda tek taraflı kaldırma uygulanmadı.
