-- Sözleşme/onay sadeleşmesi (kullanıcı kararı): "hiçbir uygulamada sözleşmeler peş peşe gösterilmez; yayıncılık, ajans ve
-- bayilik işlemleri yapılırken sözleşme OTOMATİK kabul edilmiş sayılır, kullanıcı yalnızca isterse görür. Yalnızca KAYIT
-- sırasında 'okudum, kabul ediyorum' kutusu olur." Bu migration genel kullanım koşulları için yeni bir sözleşme türü
-- ('general') ekler ve okunabilir numarası için sayaç açar. Davranış değişikliği (otomatik kabul, bloke eden ekranın
-- kaldırılması) uygulama kodundadır; burada yalnızca ŞEMA genişletilir. Mevcut kayıtlar/şablonlar DEĞİŞMEZ.
ALTER TABLE contract_templates DROP CONSTRAINT IF EXISTS contract_templates_kind_check;
ALTER TABLE contract_templates ADD CONSTRAINT contract_templates_kind_check
  CHECK (kind IN ('broadcaster', 'agency', 'dealer', 'general'));

-- Genel koşullar için okunabilir numara: GEN-000001.
CREATE SEQUENCE IF NOT EXISTS contract_no_general;

-- Kabulün yapıldığı işlem ('via') artık otomatik kabulleri de içerir: 'register' (kayıtta genel koşullar),
-- 'auto_broadcaster' / 'auto_agency' / 'auto_dealer' (ilgili hizmete geçerken otomatik). Sütun zaten serbest METİN
-- (120'de eklendi), bu yüzden şema değişmez; bu yorum yalnızca değerleri belgeler.
