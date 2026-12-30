#!/usr/bin/env bash
# Günlük veritabanı yedeği: /opt/trlive/backups (son 7 gün; sürüm öncesi yedeklerin son 7'si ayrıca). Panelde uzak hedef (S3 uyumlu depolama) girilirse aynı yedek oraya da
# kopyalanır ve orada 30 gün saklanır; böylece sunucu kaybolsa da veri kaybolmaz (rapor K-07).
# Çıkış kodları: 0 tamam, 1 yerel yedek başarısız, 3 yerel yedek tamam ama uzak kopya başarısız (systemd "failed" gösterir).
set -euo pipefail
ROOT=${TRLIVE_ROOT:-/opt/trlive}
ENVF="$ROOT/env/extra.env"
STAMP=${BACKUP_STAMP:-$(date +%F)}
F="$ROOT/backups/trlive-$STAMP.sql.gz"
log() { echo "[trlive-backup $(date '+%F %T')] $*"; }

# <backup-helpers>
env_get() {   # $1 = anahtar, $2 = extra.env yolu → değer (tırnaksız; yoksa boş)
  local line
  line=$(grep -E "^$1=" "$2" 2>/dev/null | tail -n 1 || true)
  line=${line#*=}
  line=${line#\'}; line=${line%\'}
  line=${line#\"}; line=${line%\"}
  printf '%s' "$line"
}
# rclone her Linux'ta aynı yolla kurulur: resmî sürümün tek dosyası, özeti (sha256) burada sabit. Dağıtımın paketi kullanılmaz: Oracle
# Linux 9'un kendi depolarında rclone yok, eski kurulum komutu da yalnız Ubuntu'da (apt) çalışıyordu.
RCLONE_VER=v1.72.0
RCLONE_BIN=/usr/local/bin/rclone
rclone_kur() {
  local a sum d ok=1
  case "$(uname -m)" in
    aarch64|arm64) a=arm64; sum=c1669ef42d4ad65e3bb3f2cf0b2acf76cf0cbffefe463349a4f2244d8dbed701 ;;
    x86_64) a=amd64; sum=f3757aa829828c0f3359301bea25eef4d4fd62de735c47546ee6866c5b5545e2 ;;
    *) return 1 ;;
  esac
  d=$(mktemp -d)
  if curl -fsSL --retry 3 --connect-timeout 20 --max-time 300 -o "$d/r.zip" "https://github.com/rclone/rclone/releases/download/$RCLONE_VER/rclone-$RCLONE_VER-linux-$a.zip" \
     && echo "$sum  $d/r.zip" | sha256sum -c --status \
     && python3 -I -c 'import sys, zipfile; z = zipfile.ZipFile(sys.argv[1]); open(sys.argv[2], "wb").write(z.read(next(n for n in z.namelist() if n.endswith("/rclone"))))' "$d/r.zip" "$d/rclone" \
     && install -m 755 "$d/rclone" "$RCLONE_BIN"; then ok=0; fi
  rm -rf "$d"; return $ok
}
# </backup-helpers>

mkdir -p "$ROOT/backups" "$ROOT/state"
# Günlük yedekler ile sürüm öncesi yedekler ayrı sayılır: bir günde 7 sürüm çıkınca geçen günlerin yedekleri silinmesin.
rotate() {   # $1 = uzantı
  find "$ROOT/backups" -maxdepth 1 -name "trlive-????-??-??.$1" -printf '%T@ %p\n' | sort -rn | tail -n +8 | cut -d' ' -f2- | xargs -r rm -f
  find "$ROOT/backups" -maxdepth 1 -name "trlive-*-pre-*.$1" -printf '%T@ %p\n' | sort -rn | tail -n +8 | cut -d' ' -f2- | xargs -r rm -f
}
status() { printf '%s %s\n' "$(date '+%F %T')" "$*" > "$ROOT/state/backup.status" 2>/dev/null || true; }
trap 'rc=$?; rm -f "$ROOT/state/backup-request"; [ $rc -ne 0 ] && status "${WHY:-HATA (kod $rc) — ayrıntı: journalctl -u trlive-backup}"' EXIT
WHY=""   # uzak kopya gitmezse panelde görünecek neden

# Paket 1: şifreli yedek (TRLB2: AES-256-GCM + RSA-4096 OAEP-SHA256; biçim: panel/backup_crypto.mjs).
# Açık anahtar (env/backup_pub.pem) sunucu panelinde işletme sahibinin TARAYICISINDA üretilir; özel anahtar yalnızca onda.
#   - Şifreleme KURULDUYSA (env/backup_encryption var ya da açık anahtar var): yalnızca şifreli yedek alınır. Açık anahtar
#     yoksa / bozuksa yedek ALINMAZ, hata verilir. Şifresiz yedeğe ASLA kendiliğinden dönülmez.
#   - Şifresiz eski yedekler (yerel ve uzak) ancak geri yükleme provası başarılı olduktan sonra silinir (state/backup_drill_ok).
#   - Şifreleme hiç kurulmadıysa (ilk kurulum öncesi) eski şifresiz yedek sürer; panelde alarm gösterilir.
PUB="$ROOT/env/backup_pub.pem"
DUMP=${TRLIVE_DUMP_CMD:-"docker exec trlive-postgres-1 pg_dump -U trlive --no-owner trlive"}
SUMQ=${TRLIVE_SUM_CMD:-"docker exec trlive-postgres-1 psql -U trlive -d trlive -At -c"}
crypt() {   # şifreleme / doğrulama panel imajındaki Node ile (openssl enc GCM desteklemez)
  if [ -n "${TRLIVE_CRYPT_CMD:-}" ]; then $TRLIVE_CRYPT_CMD "$@"
  elif docker exec trlive-panel-1 true >/dev/null 2>&1; then docker exec -i trlive-panel-1 node /app/backup_crypto.mjs "$@"
  else docker run --rm -i --network none --entrypoint node trlive-panel /app/backup_crypto.mjs "$@"; fi
}
backup_finkeys() {
  # Finans şifreleme anahtarlarının owner açık anahtarıyla şifreli kopyası (aynı TRLB2 biçimi; çözülünce gzip'li env
  # satırları). Anahtar kaybolursa şifreli IBAN / yasal adlar geri okunamaz; bu dosya ve owner'ın özel anahtarı yeter.
  local FK="$ROOT/backups/trlive-finkeys.enc" T W
  grep -q '^FIN_' "$ROOT/env/secrets.env" 2>/dev/null || return 0
  T=$(mktemp -d /dev/shm/trlb.XXXXXX 2>/dev/null || mktemp -d); chmod 700 "$T"
  openssl rand 32 > "$T/k"
  if { cat "$T/k"; grep '^FIN_' "$ROOT/env/secrets.env" | gzip -6; } | crypt encrypt > "$T/b" \
     && { cat "$T/k"; cat "$T/b"; } | crypt decrypt | gzip -t 2>/dev/null; then
    W=$(openssl pkeyutl -encrypt -pubin -inkey "$PUB" -pkeyopt rsa_padding_mode:oaep -pkeyopt rsa_oaep_md:sha256 \
        -pkeyopt rsa_mgf1_md:sha256 -in "$T/k" | base64 -w0)
    if [ -n "$W" ] && { printf 'TRLB2\n%s\n' "$W"; cat "$T/b"; } > "$FK.tmp" && mv "$FK.tmp" "$FK"; then
      log "Finans anahtar yedeği tamam: $FK"; rm -rf "$T"; return 0
    fi
  fi
  rm -rf "$T" "$FK.tmp"; log "UYARI: finans anahtar yedeği alınamadı."; return 1
}
ENC_REQUIRED=0
{ [ -e "$ROOT/env/backup_encryption" ] || [ -e "$PUB" ]; } && ENC_REQUIRED=1
DRILL_OK=0
[ -s "$ROOT/state/backup_drill_ok" ] && DRILL_OK=1
# --keys-only: yalnız finans anahtar yedeği (install.sh, eski çekim hesaplarını şifrelemeden önce çağırır).
if [ "${1:-}" = --keys-only ]; then
  trap - EXIT
  { [ "$ENC_REQUIRED" = 1 ] && [ -s "$PUB" ]; } || { log "Yedek şifrelemesi kurulu değil; finans anahtar yedeği alınamaz."; exit 1; }
  backup_finkeys; exit $?
fi
# Yedek diski doldurup veritabanını durdurmasın: gereken yer (son yedek kadar, şifrelide iki katı, artı 512 MB) yoksa önce
# en eski yedekler silinir, yine yetmezse yedek alınmaz.
LAST=$(find "$ROOT/backups" -maxdepth 1 \( -name 'trlive-*.sql.gz' -o -name 'trlive-*.sql.gz.enc' \) -printf '%T@ %s\n' | sort -rn | awk 'NR==1{print $2}')
if ! bash "$(dirname "$0")/disk.sh" $(( ${LAST:-0} / 1024 * (1 + ENC_REQUIRED) + 524288 )) 2>/dev/null; then
  log "HATA: diskte yedek için yer yok; yedek alınmadı."
  status "HATA: disk dolu — yedek ALINMADI"; trap - EXIT; rm -f "$ROOT/state/backup-request"; exit 1
fi
if [ "$ENC_REQUIRED" = 1 ]; then
  if ! { [ -s "$PUB" ] && openssl pkey -pubin -in "$PUB" -noout 2>/dev/null; }; then
    log "HATA: yedek şifrelemesi kurulu ama açık anahtar yok ya da bozuk. Yedek ALINMADI (şifresiz yedek alınmaz)."
    status "HATA: şifreleme anahtarı yok — yedek ALINMADI. Sunucu panelinden yeni anahtar üretin."
    trap - EXIT; rm -f "$ROOT/state/backup-request"; exit 1
  fi
  E="$ROOT/backups/trlive-$STAMP.sql.gz.enc"
  M="$ROOT/backups/trlive-$STAMP.manifest"
  T=$(mktemp -d /dev/shm/trlb.XXXXXX 2>/dev/null || mktemp -d)
  chmod 700 "$T"
  cleanup() { rm -rf "$T" "$E.body" "$E.tmp"; }
  # Her yedeğe ayrı 32 baytlık rastgele veri anahtarı: yalnızca bellek dosya sisteminde (tmpfs), iş bitince silinir.
  # Anahtar şifreleyiciye standart girdinin ilk 32 baytı olarak verilir (komut satırında / ortamda görünmez).
  openssl rand 32 > "$T/k"
  if ! { cat "$T/k"; $DUMP | gzip -6; } | crypt encrypt > "$E.body"; then
    cleanup; log "HATA: şifreli yedek alınamadı."; exit 1
  fi
  SIZE=$(stat -c %s "$E.body")
  if [ "$SIZE" -lt 1024 ]; then cleanup; log "HATA: yedek şüpheli derecede küçük ($SIZE bayt)."; exit 1; fi
  # Doğrulama: her kayıt GCM etiketiyle doğrulanarak çözülür ve gzip bütünlüğü denetlenir (anahtar hâlâ bellekte).
  if ! { cat "$T/k"; cat "$E.body"; } | crypt decrypt | gzip -t 2>/dev/null; then
    cleanup; log "HATA: şifreli yedek doğrulanamadı (GCM / gzip)."; exit 1
  fi
  W=$(openssl pkeyutl -encrypt -pubin -inkey "$PUB" -pkeyopt rsa_padding_mode:oaep -pkeyopt rsa_oaep_md:sha256 \
      -pkeyopt rsa_mgf1_md:sha256 -in "$T/k" | base64 -w0)
  [ -n "$W" ] || { cleanup; log "HATA: yedek anahtarı kilitlenemedi (açık anahtar)."; exit 1; }
  if ! { { printf 'TRLB2\n%s\n' "$W" && cat "$E.body"; } > "$E.tmp" && mv "$E.tmp" "$E"; }; then
    cleanup; log "HATA: yedek dosyası yazılamadı (disk dolu olabilir)."; exit 1
  fi
  cleanup
  # Geri yükleme provasında karşılaştırmak için özet (gizli değil: sayılar ve toplamlar).
  $SUMQ "SELECT 'users='||count(*)||' coins='||coalesce(sum(coins),0)||' diamonds='||coalesce(sum(diamonds),0)||' usd_cents='||coalesce(sum(usd_cents),0) FROM users" > "$M" 2>/dev/null || true
  log "Şifreli yedek tamam (TRLB2): $E ($SIZE bayt)"
  rotate sql.gz.enc; rotate manifest
  if [ "$DRILL_OK" = 1 ]; then
    # Prova başarılı: şifresiz eski yedekler artık gerekmez.
    rm -f "$ROOT"/backups/trlive-*.sql.gz
    status "TAMAM (şifreli) $(basename "$E")"
  else
    status "TAMAM (şifreli) $(basename "$E") — kurulum tamamlanmadı: geri yükleme provası bekleniyor (şifresiz eski yedekler korunuyor)"
  fi
  F="$E"
  SUFFIX=".sql.gz.enc"
  backup_finkeys || true   # anahtar yedeği alınamazsa veritabanı yedeği yine geçerli (uyarı yazılır)
else

# 1) Yerel yedek (şifreleme kurulmadıysa). Sessizce bozuk/boş yedek bırakmamak için üç denetim yapılır; başarısızsa hata verilir ve ESKİ YEDEKLER SİLİNMEZ.
if ! $DUMP | gzip -6 > "$F.tmp"; then
  rm -f "$F.tmp"; log "HATA: pg_dump başarısız oldu; yedek alınmadı."; exit 1
fi
if ! gzip -t "$F.tmp" 2>/dev/null; then
  rm -f "$F.tmp"; log "HATA: yedek dosyası bozuk (gzip denetimi geçmedi)."; exit 1
fi
SIZE=$(stat -c %s "$F.tmp")
if [ "$SIZE" -lt 1024 ]; then
  rm -f "$F.tmp"; log "HATA: yedek şüpheli derecede küçük ($SIZE bayt); alınmadı."; exit 1
fi
mv "$F.tmp" "$F"
log "Yerel yedek tamam: $F ($SIZE bayt)"
log "UYARI: yedek ŞİFRESİZ (şifreleme henüz kurulmadı). Sunucu panelinden yedek şifreleme anahtarını oluşturun."
status "UYARI: yedek ŞİFRESİZ — şifreleme kurulmadı $(basename "$F")"
rotate sql.gz
SUFFIX=".sql.gz"
fi

# 2) Uzak kopya (isteğe bağlı): panelde "Uzak yedek" alanı doluysa. Biçim (boşlukla ayrılmış): uç-nokta kova anahtar-kimliği gizli-anahtar [bölge]
#    Örnek: https://s3.us-west-004.backblazeb2.com kovam AKIA... gizli... us-west-004
REMOTE_CFG=$(env_get BACKUP_REMOTE "$ENVF")
if [ -z "$REMOTE_CFG" ]; then exit 0; fi   # uzak hedef ayarlanmamış
EP=""; BK=""; KID=""; SEC=""; REG=""
read -r EP BK KID SEC REG <<< "$REMOTE_CFG" || true
# Backblaze imzada bölgenin adresle aynı olmasını ister; yazılmadıysa adresten alınır (s3.<bölge>.backblazeb2.com).
if [ -z "$REG" ] && [[ "$EP" =~ ^https://s3\.([a-z0-9-]+)\.backblazeb2\.com/?$ ]]; then REG=${BASH_REMATCH[1]}; fi
remote_fail() { WHY="UYARI: sunucudaki yedek tamam ama DIŞ KOPYA gitmedi: $1"; log "$WHY"; exit 3; }
DAYS=30                                    # uzakta bu kadar gün saklanır
if [ -z "$EP" ] || [ -z "$BK" ] || [ -z "$KID" ] || [ -z "$SEC" ]; then
  remote_fail "uzak yedek ayarı eksik (uç-nokta, kova, anahtar kimliği ve gizli anahtar gerekir)."
fi
if ! command -v rclone >/dev/null 2>&1; then
  log "Uzak yedek için rclone $RCLONE_VER kuruluyor"
  rclone_kur || remote_fail "gönderme aracı (rclone) kurulamadı. Şimdi yedek al'a yeniden basın."
fi
# Kimlik bilgileri komut satırına değil ortam değişkenlerine yazılır (süreç listesinde görünmesin).
export RCLONE_CONFIG_OFFSITE_TYPE=s3 RCLONE_CONFIG_OFFSITE_PROVIDER=Other
export RCLONE_CONFIG_OFFSITE_ACCESS_KEY_ID="$KID" RCLONE_CONFIG_OFFSITE_SECRET_ACCESS_KEY="$SEC"
export RCLONE_CONFIG_OFFSITE_ENDPOINT="$EP" RCLONE_CONFIG_OFFSITE_REGION="$REG"
REMOTE="offsite:$BK/trlive"
# Hatanın son satırı panelde de görünür (anahtarlar çıkarılarak): sunucuya giriş olmadan neden anlaşılabilsin.
if ! ERR=$(rclone copyto "$F" "$REMOTE/trlive-$STAMP$SUFFIX" --s3-no-check-bucket 2>&1 >/dev/null); then
  ERR=${ERR//"$SEC"/***}; ERR=${ERR//"$KID"/***}
  printf '%s\n' "$ERR"
  remote_fail "uzak kopya yüklenemedi. $(printf '%s' "$ERR" | tail -n 1 | cut -c1-300)"
fi
log "Uzak kopya tamam: $REMOTE/trlive-$STAMP$SUFFIX"
status "$(cut -d' ' -f3- "$ROOT/state/backup.status") · dış kopya gönderildi"
if [ "$ENC_REQUIRED" = 1 ] && [ -s "$ROOT/backups/trlive-finkeys.enc" ]; then
  rclone copyto "$ROOT/backups/trlive-finkeys.enc" "$REMOTE/keys/trlive-finkeys.enc" --s3-no-check-bucket \
    || log "UYARI: finans anahtar yedeği uzağa yüklenemedi."
fi
# Uzak kopya da aynı kurala uyar: şifreleme kurulduysa yalnızca şifreli dosya yüklenir (yukarıda $F). Şifresiz uzak yedekler
# prova başarılı olana kadar yaşından bağımsız korunur; prova başarılıysa silinir.
if [ "$ENC_REQUIRED" = 1 ] && [ "$DRILL_OK" = 1 ]; then
  rclone delete "$REMOTE" --include 'trlive-*.sql.gz' --s3-no-check-bucket || log "UYARI: şifresiz uzak yedekler silinemedi."
fi
KEEP=()
[ "$ENC_REQUIRED" = 1 ] && [ "$DRILL_OK" = 0 ] && KEEP=(--exclude 'trlive-*.sql.gz')
if ! rclone delete "$REMOTE" --min-age "${DAYS}d" "${KEEP[@]}" --s3-no-check-bucket; then
  WHY="UYARI: yedek ve dış kopya tamam; $DAYS günden eski uzak yedekler temizlenemedi."; log "$WHY"; exit 3
fi
