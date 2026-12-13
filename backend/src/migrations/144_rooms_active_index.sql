-- Açık odalar için kısmi indeks (v2.173.0, docs/VERITABANI_PERFORMANS_2_173.md).
-- Neden: rooms tablosu her oda açılışında yeni satır alır, kapanınca satır silinmez (is_active = FALSE). Ana sayfa oda
-- listesi, oda temizleyici ve "açık odam var mı" sorguları yalnız açık odalara bakar ama is_active üzerinde indeks
-- yoktu: her çağrı tüm tabloyu tarıyordu. Bu indeks yalnız açık odaları tutar (küçük kalır, kapanan oda düşer).
-- Kilit / süre: CREATE INDEX (CONCURRENTLY değil; migration çalıştırıcısı her dosyayı tek işlemde uygular) kurulum
-- süresince rooms tablosuna YAZMAYI bekletir, okumalar sürer. Yerel ölçüm: 100 200 satır / 19 MB tabloda 24 ms.
-- Geri alma: tools/sql/geri_al_144_rooms_active_index.sql (yalnız indeksi siler, veriye dokunmaz).
CREATE INDEX IF NOT EXISTS idx_rooms_active_created ON rooms (created_at DESC) WHERE is_active;
