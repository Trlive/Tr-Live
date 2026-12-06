# Kalan işler: teslim raporu (dal `ccr-80e047e0-denetim`)

**Canlıya hiçbir şey yapılmadı.** Dağıtım, canlı migration, finans taşıması ve üretim panelinde SDUI yayını yok. Canlı
veritabanına bağlanılmadı. Bakiye, Coin, Diamond, Fasulye ve WIP kayıtlarına dokunulmadı. Fiziksel cihaz testi
yapılmadı.

## Maddelerin durumu

| # | İş | Sonuç | Kanıt | Belge |
|---|---|---|---|---|
| 1 | Migration 134–137 planı ve test veritabanında doğrulama | **Tamam** (canlıya uygulanmadı) | Prova her adımda 165 tablonun özetini aldı: geri al → uygula → geri al → yeniden uygula. Normal veritabanında **43/43**, rol ayrımlı veritabanında **43/43** geçti. 15 para/kimlik tablosu bayt bayt aynı kaldı. CI her itmede provayı yeniden koşuyor | `docs/MIGRATION_134_137_PLANI.md`, `backend/tools/migration_rehearsal.mjs`, `tools/sql/geri_al_13x_*.sql` |
| 2 | 5 SDUI ekranı test panelinde yayınlanabilir; mevcut ekranla karşılaştırma | **Tamam** (üretim paneline yayın yok) | Gerçek panel tarayıcıda açıldı, yerel test sunucusuna bağlıydı. Beş yuva panelden yayınlandı ve geri çekildi: **36/36**. Karşılaştırma testi Flutter CI'de **121/121** (15 yuva testi dahil). e2e **69/69**. Bulunan iki panel hatası düzeltildi: yanlış "yayınlanmamış değişiklik" uyarısı ve eski `agency` etiketi | `docs/SDUI_SCREEN_MAP.md`, `tools/panel_sdui_slot_rehearsal.mjs` |
| 3 | 10'lu modül döngüsü | **10 → 7** (+ 2'li agencies↔wallet) | Üç saf dosya taşındı, davranış aynı. `contracts` döngüden çıktı. Riskli kenarlar zorla ayrılmadı: ban → odadan çıkarma, oyun iadesi, aile puanı, maaş okumaları. Birim 651/651, e2e 69/69 | `docs/MODUL_BAGIMLILIK_HARITASI.md` |
| 4 | B sunucusu finans uçları ve iş kuralları | **Envanter tamam, taşıma yok** | 78 uç ve 4 arka plan işi listelendi: yetki, limit, idempotency, bugünkü kurallar, yazılan tablolar, B'deki karşılığı. **14 iş kuralı kararı** onayınızı bekliyor | `docs/B_SUNUCUSU_FINANS_UCLARI.md` |
| 5 | Oracle erişim, yapılandırma ve güvenlik hazırlığı | **Hazırlık tamam, kurulum yok** | OCI erişimi yok; hiçbir kaynak oluşturulmadı ya da doğrulanmadı. En az yetkili IAM ilkesi yazıldı. Cloud Shell'de çalışacak, yalnız okuyan ön kontrol betiği eklendi. Hazır olanlar ve olmayanlar ayrı tabloda | `docs/ORACLE_KURULUM_HAZIRLIK.md`, `deploy/oracle/b/oci_on_kontrol.sh` |
| 6 | RNNoise APK: bağlantı, belge, SHA-256 ve sürüm | **Doğrulandı** | ZIP bu oturumda indirildi ve aşağıdakiler burada hesaplandı | `docs/RNNOISE_TEST_APK_KURULUM.md` |
| 7 | Müzik otomatik kısma düzeltmesi ve `music_media_path` | **Korundu** | Konuşma müziği kısmıyor. Varsayılan yol `followSession`. Bayrak sunucuda yalnız izinli test kullanıcılarına açılıyor (en çok 5, oran 0). Elle %100 yapılsa bile listede olmayana açılmıyor. Birim ve e2e testi var | `backend/src/modules/system/feature_flags.service.js` |

**Madde 6 doğrulama ayrıntıları**
- ZIP özeti GitHub kaydıyla aynı: `1e650dcc…`.
- APK SHA-256: `254ad0ffde22272fb53067da01188a540ff18d1c82099565e63b1af023ee0137`. ZIP içindeki `.sha256` dosyasıyla
  aynı.
- APK'nın kendi manifesti: `com.trlive.tr_live.rnnoisetest`, sürüm **2.163.7 (kod 144)**, API 24–36.
- `libtrlive_voice.so` arm64, armv7 ve x86_64 için var. İki RNNoise modeli `MODEL_SHA256SUMS` ile aynı.

## Bu turdaki son test durumu

- Birim: 665 test, 651 geçti, 0 kaldı, 14 atlandı.
- e2e (temiz veritabanı): 69/69 geçti, 2 atlandı. Atlananlar yalnız rol modunda çalışan finans bağlantısı testleri.
- Panel provası: 36/36. Migration provası: 43/43 + 43/43.
- `npm run check`: temiz.
- CI (son commit `78548e2`): Backend ✓, Mobile ✓.

## Sizden beklenen işlemler

> Tüm kararlar tek dosyada, tablolar hâlinde: **`docs/KARAR_DOSYASI.md`**.

### A. Onay gerektirenler (onayınız gelmeden yapılmayacak)

1. **Canlı dağıtım ve canlı migration 134–137: ikisi birlikte.** İmaj açılırken migration'lar kendiliğinden çalışır;
   biri olmadan diğerine onay verilemez. Prosedür: `docs/MIGRATION_134_137_PLANI.md` bölüm 7. Önce yedek alınır.
2. **Üretim panelinde SDUI yayını.** Yuva başına %1 ile başlanır, en düşük sürüm 2.163.7. Prosedür:
   `docs/SDUI_SCREEN_MAP.md`.
3. **Finans uçlarının B'ye taşınması.** Önce `docs/B_SUNUCUSU_FINANS_UCLARI.md` bölüm 11'deki **14 iş kuralı
   kararını** verin (öneriler tabloda). Özellikle:
   - 11.1: yöneticinin bayi stoğundan satış ucu kaldırılsın mı?
   - 11.3: tutar limitlerinin değerleri.
   - 11.4: Fasulye çekiminde iki kişi onayı ve eşikler.

### B. Sizin yapmanız gerekenler

4. **Oracle:** Cloud Shell'de `bash deploy/oracle/b/oci_on_kontrol.sh <BOLME_OCID> <A_INSTANCE_OCID>` çalıştırıp
   çıktıyı iletin (yalnız okur). `docs/ORACLE_KURULUM_HAZIRLIK.md` bölüm 2'deki kararları verin: bölge, ücret, alan
   adı, B yöneticisi (yalnız owner), bakım penceresi, gizli bilgi saklama yeri.
5. **RNNoise APK gerçek telefon testi** (Omix O1): belgedeki 9 senaryo. Sonuçlarınız gelmeden ses kalitesi hakkında
   hiçbir şey "doğrulandı" sayılmaz. APK **19 Aralık 2026**'ya kadar indirilebilir.
6. *(İsteğe bağlı)* `music_media_path` denemesi: panelde bayrağı açın, oranı 0 bırakın ve yalnız kendi kimliğinizi
   listeye ekleyin. Belgedeki 6, 7 ve 8. senaryoları tekrarlayın.

### C. Bilginize

- Bu oturumda APK'yı doğrulamak için ortamınızın ağ izinlerine **bir adres** eklendi:
  `productionresultssa6.blob.core.windows.net` (GitHub artifact deposu). İstemezseniz ortam ayarlarından
  kaldırabilirsiniz.
