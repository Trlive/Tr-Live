#!/usr/bin/env bash
# Şifreli yedek + geri açma provası (YALNIZ test veritabanı). Canlıda kullanılan GERÇEK betikleri çalıştırır:
#   deploy/oracle/backup.sh  → şifreli yedek (TRLB2), içinde kendi doğrulaması (GCM + gzip)
#   deploy/oracle/restore.sh → yedeği BOŞ bir veritabanına açar
# sonra kaynak ile geri açılan veritabanını tablo tablo karşılaştırır (satır sayısı + içerik özeti).
#
# Anahtar çifti bu prova için GEÇİCİ üretilir ve iş bitince silinir; canlı anahtarla ilgisi yoktur.
# Kullanım: bash tools/yedek_geri_yukleme_provasi.sh <kaynak_test_db_url> <boş_hedef_db_adı>
#   ör. bash tools/yedek_geri_yukleme_provasi.sh postgresql://postgres@127.0.0.1:55432/trlive_e2e trlive_restore_test
set -euo pipefail
SRC=${1:?kaynak test veritabanı URL}; DST_NAME=${2:?hedef veritabanı adı}
REPO=$(cd "$(dirname "$0")/.." && pwd)
SRC_NAME=$(printf '%s' "$SRC" | sed -E 's#.*/([^/?]+)(\?.*)?$#\1#')
BASE=${SRC%/*}
for n in "$SRC_NAME" "$DST_NAME"; do
  [[ "$n" =~ (test|e2e|prova|rehearsal) ]] || { echo "Reddedildi: '$n' test veritabanı adı değil."; exit 2; }
done
W=$(mktemp -d); trap 'rm -rf "$W"' EXIT
mkdir -p "$W/root/env" "$W/root/state" "$W/root/backups"
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:4096 -out "$W/ozel.pem" 2>/dev/null
openssl pkey -in "$W/ozel.pem" -pubout -out "$W/root/env/backup_pub.pem"

echo "1) Şifreli yedek (gerçek backup.sh)"
TRLIVE_ROOT="$W/root" BACKUP_STAMP=prova \
TRLIVE_DUMP_CMD="pg_dump --no-owner --no-privileges $SRC" \
TRLIVE_SUM_CMD="psql $SRC -At -c" \
TRLIVE_CRYPT_CMD="node $REPO/deploy/oracle/panel/backup_crypto.mjs" \
  bash "$REPO/deploy/oracle/backup.sh"
ENC="$W/root/backups/trlive-prova.sql.gz.enc"
head -c 5 "$ENC" | grep -q TRLB2 && echo "   ✓ dosya şifreli (TRLB2 başlığı), boyut $(stat -c %s "$ENC") bayt"
if gzip -t "$ENC" 2>/dev/null; then echo "   ✗ dosya düz gzip olarak açılabiliyor"; exit 1; else echo "   ✓ anahtarsız açılamıyor"; fi

echo "2) Yanlış anahtarla açma denemesi (reddedilmeli, hiçbir şey yazılmamalı)"
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out "$W/yanlis.pem" 2>/dev/null
psql "$BASE/postgres" -qAt -c "DROP DATABASE IF EXISTS $DST_NAME" -c "CREATE DATABASE $DST_NAME"
if bash "$REPO/deploy/oracle/restore.sh" "$ENC" "$W/yanlis.pem" "$BASE/$DST_NAME" >/dev/null 2>&1; then echo "   ✗ yanlış anahtar kabul edildi"; exit 1; fi
echo "   ✓ reddedildi; hedefte tablo: $(psql "$BASE/$DST_NAME" -At -c "SELECT count(*) FROM information_schema.tables WHERE table_schema='public'")"

echo "3) Doğru anahtarla geri açma (gerçek restore.sh)"
bash "$REPO/deploy/oracle/restore.sh" "$ENC" "$W/ozel.pem" "$BASE/$DST_NAME"

echo "4) Kaynak ↔ geri açılan karşılaştırma (her tablo: satır sayısı + içerik özeti)"
SUMSQL="SELECT string_agg(format('%s=%s', c.relname, (xpath('/row/c/text()', query_to_xml(format('SELECT count(*)::text || '':'' || COALESCE(md5(string_agg(t::text, '','' ORDER BY t::text)), ''-'') AS c FROM %I t', c.relname), false, true, '')))[1]::text), E'\n' ORDER BY c.relname) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r'"
psql "$SRC" -At -c "$SUMSQL" > "$W/a.txt"; psql "$BASE/$DST_NAME" -At -c "$SUMSQL" > "$W/b.txt"
N=$(wc -l < "$W/a.txt")
if diff -q "$W/a.txt" "$W/b.txt" >/dev/null; then echo "   ✓ $N tablonun tamamı birebir aynı"; else echo "   ✗ fark var:"; diff "$W/a.txt" "$W/b.txt" | head; exit 1; fi
for t in users wallet_transactions dealer_accounts dealer_transactions financial_audit_logs schema_migrations; do
  grep "^$t=" "$W/a.txt" | sed -E 's/^([^=]*)=([0-9]*):.*/   \1: \2 satır, özet aynı/'
done
echo "   manifest (yedek anındaki toplamlar): $(cat "$W/root/backups/trlive-prova.manifest")"
psql "$BASE/postgres" -qAt -c "DROP DATABASE IF EXISTS $DST_NAME"
echo "SONUÇ: GEÇTİ"
