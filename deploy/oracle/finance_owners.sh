#!/usr/bin/env bash
# Paket 1: mali işlem sahipleri listesini (finance_owners, migration 128) sunucu ayarı OWNER_USER_IDS ile eşitler.
# Kurulumda ve her güncelleme denetiminde (5 dk) çalışır; owner hesabı ayardan SONRA açılsa da en geç 5 dk'da tanınır.
# Süper kullanıcıyla çalışır: uygulama (trlive_app) bu listeyi yazamaz. Tekrar çalıştırılabilir; ayar boşsa liste boşalır
# (Coin üretimi kimseye açık olmaz). Kullanıcı adından türemiş ID (yönetici yapılan hesap) owner sayılmaz.
set -uo pipefail
ROOT=${TRLIVE_ROOT:-/opt/trlive}
PSQL=${TRLIVE_PSQL_CMD:-"docker exec -i trlive-postgres-1 psql -U trlive -d trlive"}
IDS=$( (grep -E "^OWNER_USER_IDS=" "$ROOT/env/extra.env" 2>/dev/null || true) | tail -n 1 | cut -d= -f2- | tr -d "'\" \r\n")
OUT=$($PSQL -q -At -v ON_ERROR_STOP=1 -v ids="$IDS" -f - 2>&1 <<'SQL'
SELECT CASE WHEN to_regclass('finance_owners') IS NULL THEN 'yok' ELSE 'var' END AS t \gset
SELECT :'t' = 'yok' AS skip \gset
\if :skip
SELECT 'tablo-yok';
\else
BEGIN;
CREATE TEMP TABLE want ON COMMIT DROP AS
  SELECT DISTINCT u.id FROM users u, unnest(string_to_array(:'ids', ',')) x
   WHERE x <> '' AND (u.id::text = lower(x) OR (x ~ '^[0-9]{3,20}$' AND u.public_id = x AND u.public_id IS DISTINCT FROM u.username));
DELETE FROM finance_owners WHERE user_id NOT IN (SELECT id FROM want);
INSERT INTO finance_owners(user_id) SELECT id FROM want ON CONFLICT DO NOTHING;
COMMIT;
SELECT 'owner=' || count(*) FROM finance_owners;
\endif
SQL
)
rc=$?
mkdir -p "$ROOT/state"
if [ $rc -ne 0 ]; then
  printf '%s HATA: mali işlem sahipleri eşitlenemedi: %s\n' "$(date '+%F %T')" "$(echo "$OUT" | tail -n 1)" > "$ROOT/state/finance_owners.status"
  exit 1
fi
printf '%s %s (ayar: %s)\n' "$(date '+%F %T')" "$(echo "$OUT" | tail -n 1)" "${IDS:-boş}" > "$ROOT/state/finance_owners.status"
