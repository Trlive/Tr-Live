#!/usr/bin/env bash
# Şifreli yedek + geri açma provası (YALNIZ test veritabanı). Canlıda kullanılan GERÇEK betikleri çalıştırır:
#   deploy/oracle/backup.sh  → şifreli yedek (TRLB2), içinde kendi doğrulaması (GCM + gzip)
#   deploy/oracle/restore.sh → yedeği BOŞ bir veritabanına açar
# sonra kaynak ile geri açılan veritabanını tablo tablo karşılaştırır (satır sayısı + içerik özeti).
#
# Anahtar çifti bu prova için GEÇİCİ üretilir ve iş bitince silinir; canlı anahtarla ilgisi yoktur.
# Kullanım: bash tools/yedek_geri_yukleme_provasi.sh <kaynak_test_db_url> <boş_hedef_db_adı> [<hedef_sunucu_url>]
#   ör. bash tools/yedek_geri_yukleme_provasi.sh postgresql://postgres@127.0.0.1:55432/trlive_e2e trlive_restore_test
# <hedef_sunucu_url> verilirse yedek BAŞKA bir PostgreSQL sunucusuna açılır (ör. postgresql://postgres@127.0.0.1:55433).
# UZAK=evet: "sunucu tamamen kayboldu" denemesi. backup.sh yedeği S3 uyumlu bir depoya (bu makinede "rclone serve s3")
#   da yükler; yereldeki bütün dosyalar silinir ve geri yükleme YALNIZ depodan indirilen kopyayla yapılır (rclone ≥ 1.65).
set -euo pipefail
SRC=${1:?kaynak test veritabanı URL}; DST_NAME=${2:?hedef veritabanı adı}
REPO=$(cd "$(dirname "$0")/.." && pwd)
SRC_NAME=$(printf '%s' "$SRC" | sed -E 's#.*/([^/?]+)(\?.*)?$#\1#')
BASE=${SRC%/*}; DST_BASE=${3:-$BASE}; DST_BASE=${DST_BASE%/}
for n in "$SRC_NAME" "$DST_NAME"; do
  [[ "$n" =~ (test|e2e|prova|rehearsal) ]] || { echo "Reddedildi: '$n' test veritabanı adı değil."; exit 2; }
done
W=$(mktemp -d); S3PID=""
trap '[ -z "$S3PID" ] || kill "$S3PID" 2>/dev/null || true; rm -rf "$W"' EXIT
mkdir -p "$W/root/env" "$W/root/state" "$W/root/backups"
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:4096 -out "$W/ozel.pem" 2>/dev/null
openssl pkey -in "$W/ozel.pem" -pubout -out "$W/root/env/backup_pub.pem"
if [ "${UZAK:-}" = evet ]; then
  command -v rclone >/dev/null || { echo "UZAK=evet için rclone gerekli"; exit 2; }
  KID=prova$(openssl rand -hex 6); SEC=$(openssl rand -hex 16); PORT=${UZAK_PORT:-18099}; mkdir -p "$W/depo/kova"
  rclone serve s3 "$W/depo" --addr "127.0.0.1:$PORT" --auth-key "$KID,$SEC" >"$W/s3.log" 2>&1 & S3PID=$!
  for _ in $(seq 1 50); do (exec 3<>"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null && break; sleep 0.1; done
  printf "BACKUP_REMOTE='http://127.0.0.1:%s kova %s %s'\n" "$PORT" "$KID" "$SEC" > "$W/root/env/extra.env"
fi

echo "1) Şifreli yedek (gerçek backup.sh)"
TRLIVE_ROOT="$W/root" BACKUP_STAMP=prova \
TRLIVE_DUMP_CMD="pg_dump --no-owner $SRC" \
TRLIVE_SUM_CMD="psql $SRC -At -c" \
TRLIVE_CRYPT_CMD="node $REPO/deploy/oracle/panel/backup_crypto.mjs" \
  bash "$REPO/deploy/oracle/backup.sh"
ENC="$W/root/backups/trlive-prova.sql.gz.enc"
MANIFEST=$(cat "$W/root/backups/trlive-prova.manifest")
if [ -n "$S3PID" ]; then
  SHA=$(sha256sum "$ENC" | cut -d' ' -f1)
  rm -rf "$W/root"; mkdir -p "$W/yeni-makine"; ENC="$W/yeni-makine/trlive-prova.sql.gz.enc"
  RCLONE_CONFIG_OFFSITE_TYPE=s3 RCLONE_CONFIG_OFFSITE_PROVIDER=Other RCLONE_CONFIG_OFFSITE_ENDPOINT="http://127.0.0.1:$PORT" \
  RCLONE_CONFIG_OFFSITE_ACCESS_KEY_ID="$KID" RCLONE_CONFIG_OFFSITE_SECRET_ACCESS_KEY="$SEC" \
    rclone copyto "offsite:kova/trlive/trlive-prova.sql.gz.enc" "$ENC" 2>/dev/null
  [ "$(sha256sum "$ENC" | cut -d' ' -f1)" = "$SHA" ] || { echo "   ✗ depodan inen dosya farklı"; exit 1; }
  echo "   ✓ yerel dosyalar silindi; yedek uzak depodan indirildi ve birebir aynı"
fi
head -c 5 "$ENC" | grep -q TRLB2 && echo "   ✓ dosya şifreli (TRLB2 başlığı), boyut $(stat -c %s "$ENC") bayt"
if gzip -t "$ENC" 2>/dev/null; then echo "   ✗ dosya düz gzip olarak açılabiliyor"; exit 1; else echo "   ✓ anahtarsız açılamıyor"; fi

echo "2) Yanlış anahtarla açma denemesi (reddedilmeli, hiçbir şey yazılmamalı)"
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out "$W/yanlis.pem" 2>/dev/null
psql "$DST_BASE/postgres" -qAt -c "DROP DATABASE IF EXISTS $DST_NAME" -c "CREATE DATABASE $DST_NAME"
if bash "$REPO/deploy/oracle/restore.sh" "$ENC" "$W/yanlis.pem" "$DST_BASE/$DST_NAME" >/dev/null 2>&1; then echo "   ✗ yanlış anahtar kabul edildi"; exit 1; fi
echo "   ✓ reddedildi; hedefte tablo: $(psql "$DST_BASE/$DST_NAME" -At -c "SELECT count(*) FROM information_schema.tables WHERE table_schema='public'")"

echo "3) Doğru anahtarla geri açma (gerçek restore.sh)"
bash "$REPO/deploy/oracle/restore.sh" "$ENC" "$W/ozel.pem" "$DST_BASE/$DST_NAME"

echo "4) Kaynak ↔ geri açılan karşılaştırma (her tablo: satır sayısı + içerik özeti)"
SUMSQL="SELECT string_agg(format('%s=%s', c.relname, (xpath('/row/c/text()', query_to_xml(format('SELECT count(*)::text || '':'' || COALESCE(md5(string_agg(t::text, '','' ORDER BY t::text)), ''-'') AS c FROM %I t', c.relname), false, true, '')))[1]::text), E'\n' ORDER BY c.relname) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r'"
psql "$SRC" -At -c "$SUMSQL" > "$W/a.txt"; psql "$DST_BASE/$DST_NAME" -At -c "$SUMSQL" > "$W/b.txt"
N=$(wc -l < "$W/a.txt")
if diff -q "$W/a.txt" "$W/b.txt" >/dev/null; then echo "   ✓ $N tablonun tamamı birebir aynı"; else echo "   ✗ fark var:"; diff "$W/a.txt" "$W/b.txt" | head; exit 1; fi
for t in users wallet_transactions dealer_accounts dealer_transactions financial_audit_logs schema_migrations; do
  grep "^$t=" "$W/a.txt" | sed -E 's/^([^=]*)=([0-9]*):.*/   \1: \2 satır, özet aynı/'
done
echo "   manifest (yedek anındaki toplamlar): $MANIFEST"
psql "$DST_BASE/postgres" -qAt -c "DROP DATABASE IF EXISTS $DST_NAME"
echo "SONUÇ: GEÇTİ (kaynak: ${SRC##*@} · hedef: ${DST_BASE##*@}/$DST_NAME${S3PID:+ · yalnız uzak kopyadan})"
