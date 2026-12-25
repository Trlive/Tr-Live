#!/usr/bin/env bash
# TR Live — FELAKET KURTARMA (ayrı ortam). Sunucu ya da disk tamamen kaybolduğunda, UZAK şifreli yedekten ve
# ÇEVRİMDIŞI özel anahtardan yeni/boş bir veritabanına geri yükler. Canlı sunucuda ÇALIŞTIRMAYIN.
#
# Bu betik, sunucu panelindeki "geri yükleme provası"ndan FARKLIDIR:
#   - Prova: canlı sunucuda, en son YEREL yedeği geçici trlive_drill veritabanına açar, sayıları karşılaştırır, siler.
#            Amaç: yedeğin açılabildiğini düzenli doğrulamak. Canlı veriye dokunmaz ama canlı sunucunun kaynaklarını kullanır.
#   - Bu betik (restore.sh): BAŞKA bir makinede, UZAKtan indirilen şifreli yedeği GERÇEKTEN bir veritabanına yükler.
#            Amaç: sunucu kaybolduğunda hizmeti yeni bir makinede ayağa kaldırmak ya da kurtarmayı ayrı ortamda doğrulamak.
#
# Gerekenler (yeni makinede): node, psql, gzip ve bu depodaki deploy/oracle/panel/backup_crypto.mjs.
# Kullanım:
#   ./restore.sh <sifreli-yedek.sql.gz.enc> <ozel-anahtar.pem> <hedef-veritabani-URL>
#   Örnek: ./restore.sh trlive-2026-11-30.sql.gz.enc ~/anahtar.pem postgresql://postgres:sifre@127.0.0.1/trlive_restore
#
# Özel anahtar yalnızca bu işlem için okunur; diske kopyalanmaz, kayda yazılmaz. İş bitince makineden silin.
# ÖNEMLİ: Özel anahtarın İKİ çevrimdışı kopyası da kaybolduysa yedekler HİÇBİR ŞEKİLDE açılamaz; kurtarma mümkün değildir.
set -uo pipefail
ENC=${1:-}; KEY=${2:-}; URL=${3:-}; FORCE=${4:-}
CRYPTO="$(cd "$(dirname "$0")" && pwd)/panel/backup_crypto.mjs"
die() { echo "HATA: $*" >&2; exit 1; }
[ -n "$ENC" ] && [ -n "$KEY" ] && [ -n "$URL" ] || die "Kullanım: restore.sh <yedek.enc> <anahtar.pem> <hedef-URL> [--force]"
[ -s "$ENC" ] || die "Yedek dosyası yok: $ENC"
[ -s "$KEY" ] || die "Özel anahtar dosyası yok: $KEY"
command -v node >/dev/null || die "node gerekli"
command -v psql >/dev/null || die "psql gerekli"
command -v gzip >/dev/null || die "gzip gerekli"
[ -f "$CRYPTO" ] || die "backup_crypto.mjs bulunamadı: $CRYPTO"
# Güvenlik: canlı 'trlive' veritabanının üzerine yazmayı engelle (yanlışlıkla canlıda çalıştırma).
DBNAME=$(printf '%s' "$URL" | sed -E 's#.*/([^/?]+)(\?.*)?$#\1#')
if [ "$DBNAME" = "trlive" ] && [ "$FORCE" != "--force" ]; then
  die "Hedef veritabanı 'trlive' (canlı olabilir). Ayrı bir ad kullanın (ör. trlive_restore) ya da bilerek --force ekleyin."
fi
echo "1/4 Yedek bütünlüğü ve anahtar doğrulanıyor…"
# 'open' tüm dosyayı doğrular (TRLB2: her parçanın GCM etiketi; TRLB1: sha256). Çıkış kodu 0 değilse veri YAZILMAZ.
TMP=$(mktemp); trap 'rm -f "$TMP"' EXIT
if ! node "$CRYPTO" open "$ENC" "$KEY" > "$TMP" 2>"$TMP.err"; then
  echo "   $(tail -n1 "$TMP.err" 2>/dev/null)"; rm -f "$TMP.err"; die "yedek açılamadı (yanlış/bozuk anahtar ya da bozuk dosya). Veritabanına hiçbir şey yazılmadı."
fi
rm -f "$TMP.err"
echo "   ✓ doğrulandı ($(gzip -l "$TMP" 2>/dev/null | awk 'NR==2{print $2}') bayt sıkıştırılmamış)"
echo "2/4 Hedef veritabanı hazırlanıyor ($DBNAME)…"
psql "$URL" -v ON_ERROR_STOP=1 -At -c "SELECT 1" >/dev/null 2>&1 || die "hedef veritabanına bağlanılamadı ($DBNAME)."
TABLES=$(psql "$URL" -At -c "SELECT count(*) FROM information_schema.tables WHERE table_schema='public'" 2>/dev/null || echo 0)
if [ "${TABLES:-0}" -gt 0 ] && [ "$FORCE" != "--force" ]; then
  die "hedef veritabanı boş değil ($TABLES tablo). Yeni, boş bir veritabanı oluşturup onu verin (var olan tabloların üzerine yazılmaz)."
fi
# Veritabanı yetki ayrımı açık bir sunucunun yedeği bu rollere yetki verir; yeni makinede yoklarsa geri yükleme en sonda durur.
# Giriş izinsiz oluşturulurlar; şifreleri kurulumdaki yetki ayrımı (db_roles.sh) verir.
psql "$URL" -q -v ON_ERROR_STOP=1 >/dev/null 2>&1 <<'SQL' || die "veritabanı rolleri oluşturulamadı (hedefe yönetici kullanıcıyla bağlanın)."
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['trlive_owner','trlive_migrator','trlive_app','trlive_ro','trlive_minter','trlive_finance'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('CREATE ROLE %I NOLOGIN', r); END IF;
  END LOOP;
END $$;
SQL
echo "3/4 Geri yükleniyor…"
if ! gzip -dc "$TMP" | psql "$URL" -q -v ON_ERROR_STOP=1 >/dev/null 2>"$TMP.perr"; then
  echo "   $(tail -n3 "$TMP.perr" 2>/dev/null)"; rm -f "$TMP.perr"; die "geri yükleme sırasında hata."
fi
rm -f "$TMP.perr"
echo "4/4 Özet:"
psql "$URL" -At -c "SELECT 'kullanıcı=' || count(*) || '  Coin=' || COALESCE(sum(coins),0) || '  Diamond=' || COALESCE(sum(diamonds),0) || '  Fasulye(kuruş)=' || COALESCE(sum(usd_cents),0) FROM users" 2>/dev/null || true
psql "$URL" -At -c "SELECT 'bayi stoğu=' || COALESCE(sum(coin_balance),0) FROM dealer_accounts" 2>/dev/null || true
psql "$URL" -At -c "SELECT 'defter satırı=' || count(*) FROM wallet_transactions" 2>/dev/null || true
echo "TAMAM. Hizmeti bu veritabanına yöneltmeden önce özeti son yedek öncesi beklenen değerlerle karşılaştırın."
