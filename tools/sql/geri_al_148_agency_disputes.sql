-- Migration 148 (ajans ↔ yayıncı uyuşmazlık kaydı) geri alma. Yalnız 148'in eklediği iki tabloyu kaldırır.
--
-- DİKKAT: uyuşmazlık kayıtları ve geçmişleri silinir. Önce panelden (Ajanslar → Uyuşmazlıklar → Tümü) dışa alın ya da
-- yedekleyin. Personel kararlarının denetim kayıtları (financial_audit_logs, action = 'agency_dispute_decide') silinmez.
-- Ajans, yayıncı, transfer, maaş ve Coin kayıtlarına dokunulmaz.
-- Sıra: önce uygulamayı 148 öncesi sürüme döndürün (kod aynı kalırsa sunucu açılışta 148'i yeniden uygular), sonra bu betik.
-- Tek işlemde çalışır; bir adım başarısız olursa hiçbir şey değişmez.

BEGIN;
DROP TABLE IF EXISTS agency_dispute_events;
DROP TABLE IF EXISTS agency_disputes;
DELETE FROM schema_migrations WHERE version = '148';
COMMIT;
