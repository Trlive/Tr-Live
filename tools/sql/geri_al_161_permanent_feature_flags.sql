BEGIN;
-- 161 geri alma: silinen bayrak satırlarını denetim kaydındaki son hâlleriyle geri yazar.
-- Sıra: Game Center'ı da geri alacaksanız önce bu (161), sonra 147 → 146 → 145 → 139 → 138.
-- Not: 2.184.0 ve sonrası kod bu bayraklara bakmaz; geri yükleme yalnız eski sürüme dönülürken anlamlıdır.
INSERT INTO feature_flags(key, enabled, rollout_percent, description, allow_user_ids, deny_user_ids, min_app_version, platforms,
                          updated_at, updated_by)
SELECT DISTINCT ON (a.key) a.key,
       COALESCE((a.before->>'enabled')::boolean, TRUE),
       COALESCE((a.before->>'rollout_percent')::int, 100),
       COALESCE(a.before->>'description', ''),
       COALESCE(ARRAY(SELECT jsonb_array_elements_text(a.before->'allow_user_ids'))::uuid[], '{}'),
       COALESCE(ARRAY(SELECT jsonb_array_elements_text(a.before->'deny_user_ids'))::uuid[], '{}'),
       COALESCE(a.before->>'min_app_version', ''),
       COALESCE(ARRAY(SELECT jsonb_array_elements_text(a.before->'platforms')), '{}'),
       COALESCE((a.before->>'updated_at')::timestamptz, NOW()),
       (a.before->>'updated_by')::uuid
  FROM feature_flag_audit a
 WHERE a.action = 'delete' AND a.admin_id IS NULL AND a.key IN ('game_center', 'room_rocket', 'sdui_home') AND a.before IS NOT NULL
 ORDER BY a.key, a.id DESC
ON CONFLICT (key) DO NOTHING;
-- Bu migration'ın yazdığı (yönetici kimliksiz) 'delete' denetim satırları geri alınır; panelden yapılan kayıtlara dokunulmaz.
DELETE FROM feature_flag_audit
 WHERE action = 'delete' AND admin_id IS NULL AND key IN ('game_center', 'room_rocket', 'sdui_home')
   AND key IN (SELECT key FROM feature_flags);
DELETE FROM schema_migrations WHERE version = '161';
COMMIT;
