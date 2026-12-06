-- Migration 137'yi geri alır: beş yuva ekranının TASLAĞINI 105'teki boş varsayılana döndürür.
-- Yalnız hiç elle düzenlenmemiş (draft_updated_by IS NULL) ve yayınlanmamış (published IS NULL) ekranlara dokunur.
-- Yayınlanmış bir ekran varsa önce panelden geri alınmalıdır (bu betik yayına dokunmaz).
BEGIN;
UPDATE sdui_screens
   SET draft = '{"schemaVersion":2,"root":{"type":"column","children":[]}}'::jsonb
 WHERE screen_id IN ('events', 'family', 'settings', 'profile_sections', 'agency')
   AND draft_updated_by IS NULL AND published IS NULL;
DELETE FROM schema_migrations WHERE version = '137';
COMMIT;
