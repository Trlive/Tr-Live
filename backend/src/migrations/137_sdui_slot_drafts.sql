-- Yuva (gömülü alan) ekranları için referans TASLAKLAR: events, family, settings, profile_sections, agency.
--
-- YALNIZCA TASLAK: published NULL kalır, kullanıcıda HİÇBİR ŞEY DEĞİŞMEZ (yuva, yayın yokken görünmez). Panelde
-- "yayınla" denene kadar bu göç etkisizdir. Yalnız hiç elle düzenlenmemiş taslak güncellenir (yöneticinin emeği ezilmez).
-- Düzenler sunucu doğrulayıcısından geçer (test/sdui_v2_drafts.test.js). Geri alma: taslakları panelden değiştirmek
-- ya da varsayılan boş taslağa döndürmek yeterli; yayına dokunulmadığı için kullanıcı tarafında geri alınacak bir şey yok.

UPDATE sdui_screens
   SET draft = '{"schemaVersion": 2, "screenId": "events", "root": {"type": "column", "padding": 12, "gap": 8, "children": [{"type": "notice", "icon": "event", "tone": "gold", "text": "Haftalık etkinlik duyuruları burada görünür. Bu alan yalnız panelden yayınlanınca açılır."}, {"type": "listItem", "title": "Sıralamalar", "subtitle": "Haftanın öne çıkanları", "icon": "trophy", "tone": "gold", "action": {"type": "openScreen", "screen": "leaderboards"}}]}}'::jsonb
 WHERE screen_id = 'events' AND draft_updated_by IS NULL AND published IS NULL;

UPDATE sdui_screens
   SET draft = '{"schemaVersion": 2, "screenId": "family", "root": {"type": "column", "padding": 12, "gap": 8, "children": [{"type": "notice", "icon": "group", "tone": "primary", "text": "Aile duyurusu ve kurallar bu alana panelden eklenir."}, {"type": "listItem", "title": "Aile konularında yardım", "icon": "help", "tone": "primary", "action": {"type": "openScreen", "screen": "support", "arg": "Aile"}}]}}'::jsonb
 WHERE screen_id = 'family' AND draft_updated_by IS NULL AND published IS NULL;

UPDATE sdui_screens
   SET draft = '{"schemaVersion": 2, "screenId": "settings", "root": {"type": "column", "padding": 12, "gap": 8, "children": [{"type": "listItem", "title": "Yardım merkezi", "subtitle": "Sık sorulanlar ve destek konuları", "icon": "help", "tone": "primary", "action": {"type": "openScreen", "screen": "help"}}, {"type": "listItem", "title": "Çevrimiçi müşteri hizmetleri", "icon": "chat", "tone": "gold", "action": {"type": "openScreen", "screen": "support"}}]}}'::jsonb
 WHERE screen_id = 'settings' AND draft_updated_by IS NULL AND published IS NULL;

UPDATE sdui_screens
   SET draft = '{"schemaVersion": 2, "screenId": "profile_sections", "root": {"type": "column", "padding": 12, "gap": 8, "children": [{"type": "row", "gap": 8, "children": [{"type": "card", "title": "Etkinlikler", "action": {"type": "openScreen", "screen": "events"}, "children": [{"type": "icon", "name": "event", "size": 24, "tone": "gold"}]}, {"type": "card", "title": "Sıralamalar", "action": {"type": "openScreen", "screen": "leaderboards"}, "children": [{"type": "icon", "name": "trophy", "size": 24, "tone": "gold"}]}]}]}}'::jsonb
 WHERE screen_id = 'profile_sections' AND draft_updated_by IS NULL AND published IS NULL;

UPDATE sdui_screens
   SET draft = '{"schemaVersion": 2, "screenId": "agency", "root": {"type": "column", "padding": 12, "gap": 8, "children": [{"type": "notice", "icon": "info", "tone": "primary", "text": "Maaş, elmas ve ödeme kuralları hakkında sorunuz varsa Yardım merkezine bakın.", "action": {"type": "openScreen", "screen": "help"}}, {"type": "listItem", "title": "ACM ve yayıncı desteği", "icon": "mic", "tone": "gold", "action": {"type": "openScreen", "screen": "support", "arg": "ACM ve Yayıncı"}}]}}'::jsonb
 WHERE screen_id = 'agency' AND draft_updated_by IS NULL AND published IS NULL;
