#!/usr/bin/env bash
# TR Live tek sunucu kurulumu (Oracle Cloud Always Free; Ubuntu 22.04/24.04 ya da Oracle Linux 9; ARM ya da x86).
# Kurar: Docker, güvenlik duvarı kuralları, PostgreSQL, uygulama sunucusu, LiveKit (ses/görüntü), Caddy (HTTPS),
# yönetim paneli (/panel), günlük yedek ve otomatik güncelleme (GitHub main dalı 5 dakikada bir kontrol edilir).
# Tekrar çalıştırmak güvenlidir: eksik olanı tamamlar, sırları ve veritabanını korur.
#
# Kullanım:  sudo PANEL_PASSWORD='harf-ve-rakam' bash install.sh   (ilk kurulum)
#            sudo bash install.sh --apply                          (ayarları uygula, yeniden başlat)
set -euo pipefail
export HOME=${HOME:-/root}
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

ROOT=/opt/trlive
SRC=$ROOT/src
ENVD=$ROOT/env
STATE=$ROOT/state
REPO=${TRLIVE_REPO:-https://github.com/Trlive/Tr-Live.git}
BRANCH=${TRLIVE_BRANCH:-main}
MODE=${1:-install}
PLACEHOLDER='BURAYA-EN-AZ-10-KARAKTER-SIFRE'
COMPOSE="docker compose -p trlive -f $SRC/deploy/oracle/compose.yml --env-file $ENVD/compose.env"

mkdir -p "$ENVD" "$STATE" "$ROOT/backups"
chmod 700 "$ENVD"
# Kayıt panelde de görünsün diye state/ altında.
exec > >(tee -a "$STATE/install.log") 2>&1
log() { echo "[trlive $(date '+%F %H:%M:%S')] $*"; }
console() { echo "$*" > /dev/console 2>/dev/null || true; echo "$*"; }
[ "$(id -u)" = 0 ] || { echo "root olarak çalıştırın (sudo)"; exit 1; }

# ---------- 1) Paketler (Ubuntu ya da Oracle Linux 9) ----------
if [ "$MODE" = install ]; then
  if command -v apt-get >/dev/null; then
    export DEBIAN_FRONTEND=noninteractive
    # İlk açılışta otomatik güncellemeler apt kilidini tutar: beklenir.
    echo 'DPkg::Lock::Timeout "900";' > /etc/apt/apt.conf.d/99trlive
    for _ in $(seq 1 180); do
      fuser /var/lib/dpkg/lock-frontend /var/lib/apt/lists/lock >/dev/null 2>&1 || break
      sleep 5
    done
    log "Paketler kuruluyor (Ubuntu)"
    apt-get update -qq
    apt-get install -y -qq git curl ca-certificates psmisc python3 >/dev/null
    if ! command -v docker >/dev/null; then
      log "Docker kuruluyor"
      curl -fsSL --retry 5 https://get.docker.com | sh >/dev/null
    fi
  elif command -v dnf >/dev/null; then
    log "Paketler kuruluyor (Oracle Linux)"
    dnf -y -q install git curl ca-certificates psmisc python3 dnf-plugins-core >/dev/null
    if ! command -v docker >/dev/null; then
      log "Docker kuruluyor"
      dnf config-manager --add-repo https://download.docker.com/linux/centos/docker-ce.repo >/dev/null
      dnf -y -q install docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin >/dev/null
    fi
    # SELinux, konteynerlerin ayar dosyalarını okumasını engellemesin.
    if command -v setenforce >/dev/null; then
      setenforce 0 2>/dev/null || true
      sed -i 's/^SELINUX=enforcing/SELINUX=permissive/' /etc/selinux/config 2>/dev/null || true
    fi
  else
    log "HATA: desteklenmeyen işletim sistemi (Ubuntu ya da Oracle Linux 9 gerekli)"; exit 1
  fi
  systemctl enable --now docker >/dev/null
  # Derleme sırasında bellek yetmezse diye 2 GB takas alanı.
  if ! swapon --show | grep -q /swapfile; then
    { fallocate -l 2G /swapfile || dd if=/dev/zero of=/swapfile bs=1M count=2048 status=none; } && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile
    grep -q /swapfile /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  fi
fi

# ---------- 2) Kaynak kod ----------
# GitHub hesabının adı değişti: eski adresle kurulmuş sunucu da kodu bugünkü adresten indirsin (yönlendirmeye güvenilmez).
case "$(git -C "$SRC" remote get-url origin 2>/dev/null || true)" in
  https://github.com/Merdo2134/*) git -C "$SRC" remote set-url origin "$REPO"; log "Kod adresi güncellendi: $REPO" ;;
esac
if [ "$MODE" = install ] || [ ! -d "$SRC/.git" ]; then
  if [ -d "$SRC/.git" ]; then
    git -C "$SRC" fetch -q --depth 1 origin "$BRANCH"
  else
    log "Kod indiriliyor: $REPO"
    git clone -q --depth 1 -b "$BRANCH" "$REPO" "$SRC"
  fi
  # Test kapısı (update.sh ile aynı): yalnız GitHub testlerinin hepsini geçen commit kurulur. Testler sürüyorsa en çok 30 dk beklenir.
  NEW=$(git -C "$SRC" rev-parse "origin/$BRANCH"); RUNNING=$(cat "$STATE/applied" 2>/dev/null || true); GATE=$(mktemp)
  git -C "$SRC" show "$NEW:deploy/oracle/ci_kapisi.py" > "$GATE" 2>/dev/null || true
  rc=0
  if [ "$NEW" != "$RUNNING" ]; then
    for _ in $(seq 1 30); do
      rc=0; WHY=$(CI_TOKEN=$(tr -d ' \r\n' 2>/dev/null < "$STATE/git-token" || true) python3 "$GATE" "$NEW" "$(printf '%s' "$REPO" | sed -E 's#^https://([^@/]*@)?github\.com/##; s#\.git$##')" "$BRANCH" 2>&1) || rc=$?
      [ "$rc" = 10 ] || break
      log "GitHub testleri bekleniyor: $WHY"; sleep "${TRLIVE_CI_SLEEP:-60}"
    done
    [ "$rc" != 0 ] || [ "$WHY" = 'bütün testler başarılı' ] || { rc=13; WHY="bu sürümde test kapısı yok ya da bozuk"; }
  fi
  rm -f "$GATE"
  if [ "$rc" = 0 ]; then
    git -C "$SRC" reset -q --hard "$NEW"; echo "$NEW" > "$STATE/ci-ok"
  elif [ -n "$RUNNING" ] && git -C "$SRC" cat-file -e "$RUNNING^{commit}" 2>/dev/null; then
    log "UYARI: yeni sürüm kurulmadı ($WHY); çalışan sürümle devam ediliyor."; git -C "$SRC" reset -q --hard "$RUNNING"
  else
    log "HATA: bu sürüm GitHub testlerinden geçmedi ($WHY); kurulum yapılmadı."; exit 1
  fi
fi

# ---------- 3) Güvenlik duvarı (her açılışta trlive-firewall servisi de çalıştırır) ----------
bash "$SRC/deploy/oracle/firewall.sh"

# Disk doluyken ayar dosyaları yarım yazılır: önce yer açılır, açılamazsa hiçbir ayara dokunmadan durulur.
if ! TRLIVE_ROOT="$ROOT" bash "$SRC/deploy/oracle/disk.sh" 307200 2>/dev/null; then
  log "HATA: disk dolu; ayarlara dokunulmadı, kurulum yapılmadı."; exit 1
fi

# ---------- 4) Sırlar (bir kez üretilir, sonra korunur) ----------
rnd() { tr -dc 'A-Za-z0-9' < /dev/urandom 2>/dev/null | head -c "$1" || true; }
if [ ! -f "$ENVD/secrets.env" ]; then
  log "Sırlar üretiliyor"
  cat > "$ENVD/secrets.env" <<EOF
POSTGRES_PASSWORD=$(rnd 32)
JWT_SECRET=$(rnd 48)
LIVEKIT_API_KEY=API$(rnd 12)
LIVEKIT_API_SECRET=$(rnd 40)
EOF
fi
if [ ! -f "$ENVD/panel.env" ]; then
  PW=${PANEL_PASSWORD:-}
  if [ ${#PW} -lt 10 ] || [ "$PW" = "$PLACEHOLDER" ] || ! [[ $PW =~ ^[A-Za-z0-9._@%+=:,!-]+$ ]]; then
    PW=$(rnd 16)
    console "=================================================================="
    console "TR LIVE PANEL SIFRESI (cloud-init sifresi uygun degildi): $PW"
    console "=================================================================="
  fi
  printf "PANEL_PASSWORD='%s'\n" "$PW" > "$ENVD/panel.env"
fi
# Finans veri şifreleme anahtarları (IBAN, yasal ad; backend/src/modules/finance/fin_crypto.js). Bir kez üretilir, sonra
# ASLA değiştirilmez ya da üzerine yazılmaz: kaybolursa şifreli veriler geri okunamaz. Yedek şifrelemesi kuruluysa her
# günlük yedekte owner'ın açık anahtarıyla şifreli kopyası alınır (backup.sh → trlive-finkeys.enc). Rotasyon:
# docs/FINANS_ANAHTAR_YONETIMI.md.
if ! grep -q '^FIN_DATA_KEYS=' "$ENVD/secrets.env"; then
  log "Finans şifreleme anahtarları üretiliyor"
  printf "FIN_DATA_KEYS='{\"k1\":\"%s\"}'\nFIN_DATA_KEY_ID='k1'\n" "$(openssl rand -base64 32)" >> "$ENVD/secrets.env"
fi
if ! grep -q '^FIN_HASH_KEY=' "$ENVD/secrets.env"; then
  printf "FIN_HASH_KEY='%s'\n" "$(openssl rand -base64 32)" >> "$ENVD/secrets.env"
fi
touch "$ENVD/extra.env"
# Web panel kapıları (v2.153.1): her panelin kuruluma özel, tahmin edilemez giriş bağlantısı. Bağlantıyla gelmeyen kişiye
# /yonetim/admin, /yonetim/agency, /yonetim/dealer sayfaları "bulunamadı" (404) döner. Sunucu panelindeki "Bağlantıları
# yenile" dosyayı siler; burada yenileri üretilir (eski bağlantılar ve eski tarayıcı izinleri geçersiz olur).
gate_ok() { [[ ${1:-} =~ ^[A-Za-z0-9]{24,64}$ ]]; }
if [ -f "$ENVD/gates.env" ]; then
  # shellcheck disable=SC1091
  set -a; . "$ENVD/gates.env"; set +a
fi
if ! gate_ok "${GATE_ADMIN:-}" || ! gate_ok "${GATE_AGENCY:-}" || ! gate_ok "${GATE_DEALER:-}"; then
  log "Panel giriş bağlantıları üretiliyor"
  GATE_ADMIN=$(rnd 32); GATE_AGENCY=$(rnd 28); GATE_DEALER=$(rnd 28)
  printf "GATE_ADMIN='%s'\nGATE_AGENCY='%s'\nGATE_DEALER='%s'\n" "$GATE_ADMIN" "$GATE_AGENCY" "$GATE_DEALER" > "$ENVD/gates.env"
fi
gate_ok "$GATE_ADMIN" && gate_ok "$GATE_AGENCY" && gate_ok "$GATE_DEALER" || { log "HATA: panel giriş bağlantıları üretilemedi"; exit 1; }
chmod 600 "$ENVD"/*.env
# shellcheck disable=SC1091
set -a; . "$ENVD/secrets.env"; set +a

# ---------- 5) Alan adı ----------
# sslip.io adı her zaman sunulur (kendi alan adı eklense bile panel ve uygulama bu adresle de çalışır).
if [ ! -s "$ENVD/sslip" ]; then
  IP=""
  for u in https://api.ipify.org https://ifconfig.me/ip https://icanhazip.com; do
    IP=$(curl -fsS --max-time 10 "$u" 2>/dev/null | tr -d ' \n\r' || true)
    [[ $IP =~ ^[0-9]+(\.[0-9]+){3}$ ]] && break
    IP=""
  done
  [ -n "$IP" ] || { log "HATA: sunucunun genel IP adresi bulunamadı"; exit 1; }
  echo "$(echo "$IP" | tr . -).sslip.io" > "$ENVD/sslip"
fi
SSLIP=$(tr -d ' \n\r' < "$ENVD/sslip")
[ -s "$ENVD/domain" ] || echo "$SSLIP" > "$ENVD/domain"
DOMAIN=$(tr -d ' \n\r' < "$ENVD/domain")
# Oyun dosyaları için ayrı köken (v2.174.0): panelden yüklenen oyun kodu, yönetim paneli ve uygulama oturumuyla aynı
# adreste çalışmasın. Varsayılan oyun.<sslip> (sslip her öneki kendiliğinden çözer, lk.<sslip> gibi). Sunucu panelinde
# extra.env'e GAME_DOMAIN=oyun.alanadi.com yazılırsa o adres kullanılır (DNS kaydı bu sunucuyu göstermeli);
# GAME_DOMAIN=off yazılırsa ayrı köken kapanır ve oyunlar eskisi gibi ana adresten sunulur.
# <game-host>
GAME_HOST=$( (grep -E "^GAME_DOMAIN=" "$ENVD/extra.env" 2>/dev/null || true) | tail -n 1 | cut -d= -f2- | tr -d "'\" \r\n" | tr 'A-Z' 'a-z')
case "$GAME_HOST" in
  off|0|no|false) GAME_HOST="" ;;
  "") GAME_HOST="oyun.$SSLIP" ;;
  *)
    if ! [[ $GAME_HOST =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$ ]] || [ "$GAME_HOST" = "$DOMAIN" ] || [ "$GAME_HOST" = "$SSLIP" ]; then
      log "GAME_DOMAIN geçersiz ya da ana adresle aynı: $GAME_HOST (varsayılan kullanılıyor)"
      GAME_HOST="oyun.$SSLIP"
    fi ;;
esac
GAME_BASE_URL=""; [ -n "$GAME_HOST" ] && GAME_BASE_URL="https://$GAME_HOST"
# </game-host>
log "Adres: https://$DOMAIN  (LiveKit: wss://lk.$DOMAIN)"

# Sunucu ayarları (her çalıştırmada yeniden yazılır; panelden girilenler extra.env'de kalır). Değerler tek tırnaklı:
# docker compose içlerindeki $ ve # işaretlerini yorumlamasın.
# Paket 1: rol ayrımı yapıldıysa (sunucu paneli → db_roles.sh → env/db_roles.env) uygulama süper olmayan trlive_app ile,
# migration ayrı trlive_migrator hesabıyla (şema sahibi role geçerek) çalışır. Dosya yoksa eski bağlantı sürer.
DB_APP_URL="postgresql://trlive:${POSTGRES_PASSWORD}@postgres:5432/trlive"
DB_MIG_LINES=""
if [ -s "$ENVD/db_roles.env" ]; then
  _app_pw=$(grep -E '^APP_DB_PASSWORD=' "$ENVD/db_roles.env" | tail -n 1 | cut -d"'" -f2)
  _mig_pw=$(grep -E '^MIGRATOR_DB_PASSWORD=' "$ENVD/db_roles.env" | tail -n 1 | cut -d"'" -f2)
  _fin_pw=$(grep -E '^FINANCE_DB_PASSWORD=' "$ENVD/db_roles.env" | tail -n 1 | cut -d"'" -f2)
  if [[ "$_app_pw" =~ ^[0-9a-f]{32,64}$ ]] && [[ "$_mig_pw" =~ ^[0-9a-f]{32,64}$ ]]; then
    DB_APP_URL="postgresql://trlive_app:${_app_pw}@postgres:5432/trlive"
    DB_MIG_LINES="MIGRATION_DATABASE_URL='postgresql://trlive_migrator:${_mig_pw}@postgres:5432/trlive'
MIGRATION_SET_ROLE='trlive_owner'"
    # Paket 1: İŞLETME SAHİBİ mali uçları AYRI trlive_finance bağlantısını kullanır (migration 130). Uygulamanın normal rolü
    # (trlive_app) mali kayıt yazamaz; ele geçirilse bile mint/onay yapamaz.
    if [[ "$_fin_pw" =~ ^[0-9a-f]{32,64}$ ]]; then
      DB_MIG_LINES="${DB_MIG_LINES}
FINANCE_DATABASE_URL='postgresql://trlive_finance:${_fin_pw}@postgres:5432/trlive'"
    fi
    log "Veritabanı: uygulama trlive_app, migration trlive_migrator, mali işlemler trlive_finance ile bağlanıyor (rol ayrımı açık)."
  fi
  unset _app_pw _mig_pw _fin_pw
fi
# <lk-external>
# Ayrı medya sunucusu (isteğe bağlı; büyük odalar için, deploy/livekit-sfu/README.md). extra.env'e üçü birden yazılırsa
# uygulama o LiveKit'e bağlanır ve bu makinedeki LiveKit durdurulur (işlemci veritabanı ve uygulamaya kalır):
#   LIVEKIT_EXTERNAL_URL=wss://sfu.alanadi.com   LIVEKIT_EXTERNAL_KEY=...   LIVEKIT_EXTERNAL_SECRET=... (en az 32 karakter)
# Eksik ya da geçersizse hiçbir şey değişmez (yerel LiveKit sürer). Geri dönüş: üç satırı silip "Kaydet ve uygula".
xenv() { (grep -E "^$1=" "$ENVD/extra.env" 2>/dev/null || true) | tail -n 1 | cut -d= -f2- | tr -d "'\" \r\n"; }
LK_EXT_URL=$(xenv LIVEKIT_EXTERNAL_URL); LK_EXT_KEY=$(xenv LIVEKIT_EXTERNAL_KEY); LK_EXT_SECRET=$(xenv LIVEKIT_EXTERNAL_SECRET)
LK_EXTERNAL=0
LK_PUB_URL="wss://lk.${DOMAIN}"; LK_API_URL="http://host.docker.internal:7880"; LK_KEY="$LIVEKIT_API_KEY"; LK_SECRET="$LIVEKIT_API_SECRET"
if [ -n "$LK_EXT_URL$LK_EXT_KEY$LK_EXT_SECRET" ]; then
  if [[ $LK_EXT_URL =~ ^wss://[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:[0-9]{2,5})?/?$ ]] && [[ $LK_EXT_KEY =~ ^[A-Za-z0-9_-]{3,64}$ ]] \
     && [[ $LK_EXT_SECRET =~ ^[A-Za-z0-9_-]{32,128}$ ]]; then
    LK_EXTERNAL=1; LK_PUB_URL="${LK_EXT_URL%/}"; LK_API_URL="https://${LK_PUB_URL#wss://}"; LK_KEY="$LK_EXT_KEY"; LK_SECRET="$LK_EXT_SECRET"
    log "Medya: ayrı LiveKit sunucusu kullanılıyor ($LK_PUB_URL); bu makinedeki LiveKit durdurulacak."
  else
    log "UYARI: LIVEKIT_EXTERNAL_* ayarı eksik ya da geçersiz; bu makinedeki LiveKit kullanılmaya devam ediyor."
  fi
fi
unset LK_EXT_SECRET
# </lk-external>
# Hazır hediye paketleri imaja girmez: klasör değişince bu ayar da değişir, compose uygulama sunucusunu yeniden açar ve paket kurulur.
GIFT_PACK_REV=$(git -C "$SRC" rev-parse -q --verify HEAD:hediyeler/hazir 2>/dev/null || true)
cat > "$ENVD/stack.env" <<EOF
NODE_ENV='production'
GIFT_PACK_REV='${GIFT_PACK_REV}'
PORT='3000'
DATABASE_URL='${DB_APP_URL}'
${DB_MIG_LINES}
DATABASE_SSL='false'
# Tek sunucuda PostgreSQL max_connections=100: 5'lik varsayılan havuz canlı yayın yükünde sorguları sıraya sokar. extra.env'deki değer bunu ezer.
DATABASE_POOL_MAX='20'
JWT_SECRET='${JWT_SECRET}'
FIN_DATA_KEYS='${FIN_DATA_KEYS}'
FIN_DATA_KEY_ID='${FIN_DATA_KEY_ID}'
FIN_HASH_KEY='${FIN_HASH_KEY}'
LIVEKIT_URL='${LK_PUB_URL}'
LIVEKIT_API_URL='${LK_API_URL}'
LIVEKIT_API_KEY='${LK_KEY}'
LIVEKIT_API_SECRET='${LK_SECRET}'
TRUST_PROXY='1'
# Tarayıcıdan API'ye istek atabilecek adresler. '*' üretimde kabul edilmiyor (denetim S-05).
CORS_ORIGIN='https://${DOMAIN}'
PUBLIC_BASE_URL='https://${DOMAIN}'
# Oyun dosyalarının ayrı kökeni (boşsa oyunlar ana adresten sunulur). Bkz. backend/src/shared/game_origin.js.
GAME_BASE_URL='${GAME_BASE_URL}'
UPLOAD_DIR='/app/uploads'
# Ajans ve bayi giriş bağlantıları: yönetim panelinde "bağlantıyı kopyala" için. Yönetim bağlantısı YALNIZCA giriş yapmış süper
# yöneticiye (uygulamada Ayarlar → Web yönetim paneli) verilir: sunucu paneli şifresi unutulursa web paneline erişim kesilmesin.
PANEL_LINK_ADMIN='https://${DOMAIN}/${GATE_ADMIN}'
PANEL_LINK_AGENCY='https://${DOMAIN}/${GATE_AGENCY}'
PANEL_LINK_DEALER='https://${DOMAIN}/${GATE_DEALER}'
EOF
printf "POSTGRES_PASSWORD='%s'\nDOMAIN='%s'\nSSLIP='%s'\n" "$POSTGRES_PASSWORD" "$DOMAIN" "$SSLIP" > "$ENVD/compose.env"
chmod 600 "$ENVD"/*.env

# Sunucunun genel IP'si (sslip adından): LiveKit telefonlara bu adresi bildirir. Dış IP'yi her açılışta STUN ile
# aramak yerine sabit yazmak, "Ses/görüntü bağlanamadı (Timeout)" hatasının sık bir sebebini ortadan kaldırır.
PUBIP=$(echo "$SSLIP" | sed -e 's/\.sslip\.io$//' -e 's/-/./g')
LK_OLD=$(md5sum "$ENVD/livekit.yaml" 2>/dev/null | cut -d' ' -f1 || true)   # yeni makinede dosya yoktur: kurulum durmasın
cat > "$ENVD/livekit.yaml" <<EOF
port: 7880
bind_addresses: ["0.0.0.0"]
rtc:
  tcp_port: 7881
  # Tüm medya tek UDP portundan (7882): güvenlik duvarında tek kural yeter.
  udp_port: 7882
  node_ip: ${PUBIP}
  use_external_ip: false
keys:
  ${LIVEKIT_API_KEY}: ${LIVEKIT_API_SECRET}
# Katılım ve yayın olayları uygulama sunucusuna bildirilir: izinsiz yayın (koltukta değil / susturulmuş) kesilir,
# odadan atılan katılımcı çıkarılır (backend/src/modules/rooms/livekit_webhook.routes.js). İstekler bu anahtarla imzalanır.
webhook:
  api_key: ${LIVEKIT_API_KEY}
  urls:
    - http://127.0.0.1:3000/livekit/webhook
logging:
  level: warn
EOF

# Ayrı Coin yükleme sitesi (v2.154.0, isteğe bağlı): sunucu panelinde PAY_DOMAIN (ör. odeme.alanadi.com) yazılırsa o adres
# YALNIZCA web yükleme sayfasını sunar (kök → /pay); panel, API ve diğer her şey orada 404. Alan adının DNS kaydı bu sunucuyu göstermeli.
PAY_DOMAIN=$( (grep -E "^PAY_DOMAIN=" "$ENVD/extra.env" 2>/dev/null || true) | tail -n 1 | cut -d= -f2- | tr -d "'\" \r\n" | tr 'A-Z' 'a-z')
if ! [[ $PAY_DOMAIN =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$ ]] || [ "$PAY_DOMAIN" = "$DOMAIN" ] || [ "$PAY_DOMAIN" = "$SSLIP" ]; then
  [ -n "$PAY_DOMAIN" ] && log "PAY_DOMAIN geçersiz ya da ana adresle aynı: $PAY_DOMAIN (yok sayıldı)"
  PAY_DOMAIN=""
fi
HOSTS="$SSLIP"; LKHOSTS="lk.$SSLIP"
if [ "$DOMAIN" != "$SSLIP" ]; then HOSTS="$SSLIP, $DOMAIN"; LKHOSTS="lk.$SSLIP, lk.$DOMAIN"; fi
cat > "$ENVD/Caddyfile" <<EOF
$HOSTS {
  encode gzip
  handle /panel* {
    reverse_proxy 127.0.0.1:8090
  }
  # ---- Web panel kapıları ----
  # Giriş bağlantısı (https://ALAN/<gizli>) tarayıcıya o panele özel bir izin çerezi bırakır ve giriş sayfasını açar.
  # Çerezi olmayan kişi panel sayfalarını göremez: 404 (panelin var olduğu bile anlaşılmaz). Çerez yalnızca o panelin
  # yoluna gider (Path), JavaScript okuyamaz (HttpOnly), başka siteden gönderilmez (SameSite). Asıl koruma yine şifre + sunucu yetkisidir.
  @gate_admin path /${GATE_ADMIN} /${GATE_ADMIN}/
  handle @gate_admin {
    header +Set-Cookie "trg_a=${GATE_ADMIN}; Path=/yonetim/admin; Max-Age=31536000; Secure; HttpOnly; SameSite=Lax"
    header Cache-Control "no-store"
    redir * /yonetim/admin/login/ 302
  }
  @gate_agency path /${GATE_AGENCY} /${GATE_AGENCY}/
  handle @gate_agency {
    header +Set-Cookie "trg_g=${GATE_AGENCY}; Path=/yonetim/agency; Max-Age=31536000; Secure; HttpOnly; SameSite=Lax"
    header Cache-Control "no-store"
    redir * /yonetim/agency/login/ 302
  }
  @gate_dealer path /${GATE_DEALER} /${GATE_DEALER}/
  handle @gate_dealer {
    header +Set-Cookie "trg_d=${GATE_DEALER}; Path=/yonetim/dealer; Max-Age=31536000; Secure; HttpOnly; SameSite=Lax"
    header Cache-Control "no-store"
    redir * /yonetim/dealer/login/ 302
  }
  @no_admin {
    path /yonetim/admin /yonetim/admin/*
    not header_regexp Cookie (^|;\s*)trg_a=${GATE_ADMIN}(;|$)
  }
  @no_agency {
    path /yonetim/agency /yonetim/agency/*
    not header_regexp Cookie (^|;\s*)trg_g=${GATE_AGENCY}(;|$)
  }
  @no_dealer {
    path /yonetim/dealer /yonetim/dealer/*
    not header_regexp Cookie (^|;\s*)trg_d=${GATE_DEALER}(;|$)
  }
  # Eski panel seçim sayfası kaldırıldı: /yonetim kökü de yok sayılır.
  @no_root path /yonetim /yonetim/ /yonetim/index.html /yonetim/index.txt
  handle @no_admin {
    respond 404
  }
  handle @no_agency {
    respond 404
  }
  handle @no_dealer {
    respond 404
  }
  handle @no_root {
    respond 404
  }
  # Yönetim / ajans / bayi paneli (yalnızca kapıdan gelenler) ve tanıtım sitesi. /yonetim/m/* uygulama içi sayfalardır, açık.
  @web path /yonetim /yonetim/* / /index.html /privacy.html /terms.html /kvkk.html /community.html /child-safety.html /contact.html /assets/*
  handle @web {
    reverse_proxy 127.0.0.1:8091
  }
  handle {
    reverse_proxy 127.0.0.1:3000
  }
}
$LKHOSTS {
  reverse_proxy 127.0.0.1:7880
}
EOF
if [ -n "$GAME_HOST" ]; then
  # Yalnız oyun dosyaları ve oyunun salt okunur API'si. Panel, uygulama API'si ve yüklemeler bu adreste YOK (404);
  # uygulama da aynı ayrımı ikinci kez yapar (game_origin.js).
  cat >> "$ENVD/Caddyfile" <<EOF
$GAME_HOST {
  encode gzip
  @game path /g/* /games/* /api/activity-play/*
  handle @game {
    reverse_proxy 127.0.0.1:3000
  }
  handle {
    respond 404
  }
}
EOF
  log "Oyun adresi: https://$GAME_HOST"
fi
if [ -n "$PAY_DOMAIN" ]; then
  cat >> "$ENVD/Caddyfile" <<EOF
$PAY_DOMAIN {
  encode gzip
  @root path /
  rewrite @root /pay
  @pay path /pay /pay/*
  handle @pay {
    reverse_proxy 127.0.0.1:3000
  }
  handle {
    respond 404
  }
}
EOF
  log "Ayrı yükleme sitesi: https://$PAY_DOMAIN"
fi

# ---------- Uzak yedek (isteğe bağlı) ----------
# Panelde "Uzak yedek" girildiyse gece yedeğinin uzak kopyası için rclone gerekir (backup.sh). Girilmediyse hiçbir şey yapılmaz.
if grep -qE "^BACKUP_REMOTE=.+" "$ENVD/extra.env" 2>/dev/null && ! command -v rclone >/dev/null 2>&1; then
  log "Uzak yedek için rclone kuruluyor"
  apt-get install -y rclone >/dev/null 2>&1 || log "UYARI: rclone kurulamadı; uzak yedek çalışmayacak (gece yedeği günlüğünde görünür)."
fi

# ---------- TURN (varsayılan AÇIK; kapatmak için extra.env'e TURN_ENABLED=0) ----------
# Bazı Wi-Fi ve operatör ağları ses/görüntünün kullandığı UDP kapısını (7882) keser. TURN, medyayı 3478/udp'den geçirir.
# TLS'li yol (5349/tcp) yazılır ama telefonlar ona ulaşamaz: LiveKit adresi hep 443 olarak verir, orada Caddy vardır (KURULUM.md 6).
# Panelde ayar YOKTUR; sertifika alınabiliyorsa kendiliğinden devreye girer.
# Ad: turn.<ip-tireli>.sslip.io. sslip.io joker adı sunucunun IP'sine kendiliğinden çözüldüğü için, kendi alan adın olsun
# olmasın ek DNS kaydı GEREKMEZ. Sertifikayı Caddy alır; LiveKit onu salt okunur bağlanmış Caddy veri klasöründen okur.
# Güvence: sertifika yoksa TURN yazılmaz; TURN'lü ayarla ses sunucusu açılmazsa TURN'süz ayara dönülür ve (sonsuz yeniden
# başlatma olmasın diye) state/turn-failed dosyası silinene kadar bir daha denenmez.
# <turn-helpers>
turn_requested() {   # $1 = extra.env yolu; TURN açık mı? Varsayılan EVET; yalnızca TURN_ENABLED=0 yazılıysa hayır.
  ! grep -qE "^TURN_ENABLED=['\"]?0['\"]?[[:space:]]*\$" "$1" 2>/dev/null
}
turn_cert_path() {   # $1 = Caddy veri klasörünün ana makinedeki yolu, $2 = ad → LiveKit konteynerindeki .crt yolu (yoksa boş)
  local vol=$1 host=$2 crt
  [ -n "$vol" ] && [ -d "$vol/caddy/certificates" ] || return 0
  crt=$(find "$vol/caddy/certificates" -type f -path "*/$host/$host.crt" 2>/dev/null | head -n 1 || true)
  if [ -n "$crt" ] && [ -s "$crt" ] && [ -s "${crt%.crt}.key" ]; then echo "/caddy-data${crt#"$vol"}"; fi
  return 0
}
turn_block() {       # $1 = ad, $2 = konteynerdeki .crt yolu
  printf 'turn:\n  enabled: true\n  domain: %s\n  tls_port: 5349\n  udp_port: 3478\n  cert_file: %s\n  key_file: %s\n' "$1" "$2" "${2%.crt}.key"
}
# </turn-helpers>
caddy_vol() { docker volume inspect -f '{{.Mountpoint}}' trlive_caddy_data 2>/dev/null || true; }

TURN_HOST="turn.$SSLIP"
TURN_ON=0; TURN_ACTIVE=0; LK_RESTARTED=0; CERT=""
if turn_requested "$ENVD/extra.env"; then
  if [ -e "$STATE/turn-failed" ]; then
    log "TURN daha önce açılamadı, kapalı tutuluyor (yeniden denemek için sunucuda $STATE/turn-failed dosyasını silin; KURULUM.md 6)."
  else
    TURN_ON=1
  fi
else
  rm -f "$STATE/turn-failed"
fi
[ "$LK_EXTERNAL" = 1 ] && TURN_ON=0   # ayrı medya sunucusunda TURN orada kurulur (deploy/livekit-sfu)
cp "$ENVD/livekit.yaml" "$ENVD/livekit.yaml.noturn"   # geri dönüş kopyası: TURN'süz ayar
if [ "$TURN_ON" = 1 ]; then
  printf '%s {\n  respond "TURN" 200\n}\n' "$TURN_HOST" >> "$ENVD/Caddyfile"   # Caddy bu ad için sertifika alsın
  CERT=$(turn_cert_path "$(caddy_vol)" "$TURN_HOST")
  if [ -n "$CERT" ]; then
    turn_block "$TURN_HOST" "$CERT" >> "$ENVD/livekit.yaml"; TURN_ACTIVE=1
  else
    log "TURN: sertifika henüz yok (Caddy $TURN_HOST için alıyor); kurulum sonunda beklenecek."
  fi
fi

# ---------- 6) Başlat ----------
FREE_KB=$(df -Pk / | awk 'NR==2{print $4}')
log "Boş disk: $((FREE_KB / 1024)) MB"
if [ "${FREE_KB:-0}" -lt 5000000 ]; then
  log "Disk az: eski derleme artıkları temizleniyor"
  docker builder prune -af >/dev/null 2>&1 || true
  docker image prune -af >/dev/null 2>&1 || true
  log "Temizlikten sonra boş disk: $(( $(df -Pk / | awk 'NR==2{print $4}') / 1024 )) MB"
fi
mkdir -p "$STATE"
[ -e "$STATE/git-token" ] || install -m 622 /dev/null "$STATE/git-token" 2>/dev/null || true
[ "$(stat -c %a "$STATE/update" 2>/dev/null)" = 666 ] || { systemctl stop trlive-apply.path 2>/dev/null; touch "$STATE/update" && chmod 666 "$STATE/update"; systemctl start trlive-apply.path 2>/dev/null; } || true
# Caddy ayarı devreye girmeden ÖNCE doğrulanır (panel kapıları v2.153.1 ile ayar büyüdü): geçersizse son çalışan ayar
# geri konur, site kapanmaz. İlk kurulumda doğrulanmış kopya yoksa ayar olduğu gibi denenir.
if docker run --rm -v "$ENVD/Caddyfile:/etc/caddy/Caddyfile:ro" caddy:2 caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >"$STATE/caddy-validate.log" 2>&1; then
  cp "$ENVD/Caddyfile" "$ENVD/Caddyfile.ok"
else
  log "HATA: yeni Caddy ayarı geçersiz (ayrıntı: $STATE/caddy-validate.log); son çalışan ayar kullanılıyor"
  tail -n 5 "$STATE/caddy-validate.log" 2>/dev/null | sed 's/^/    /' || true
  [ -f "$ENVD/Caddyfile.ok" ] && cp "$ENVD/Caddyfile.ok" "$ENVD/Caddyfile"
fi
# <udp-buffer>
# Ses ve görüntünün tamamı tek UDP soketinden geçer. Linux'un varsayılan tamponu (208 KB) sunucu bir an meşgulken dolar,
# paketler düşer ve herkesin sesi aynı anda kesilir. LiveKit en az 5 MB ister; soket açılırken okunur (LiveKit'ten ÖNCE).
if [ "$(sysctl -n net.core.rmem_max 2>/dev/null || echo 0)" -lt 5000000 ]; then
  printf 'net.core.rmem_max=5000000\nnet.core.wmem_max=5000000\n' > "${SYSCTL_CONF:=/etc/sysctl.d/99-trlive-media.conf}" \
    && sysctl -q -p "$SYSCTL_CONF" || log "UYARI: ses tamponu büyütülemedi (yoğun anda ses kesilebilir)"
fi
# </udp-buffer>
log "Servisler derleniyor ve başlatılıyor (ilk seferde birkaç dakika sürer)"
$COMPOSE up -d --build --remove-orphans
if [ "$LK_EXTERNAL" = 1 ]; then
  $COMPOSE stop livekit >/dev/null 2>&1 || true
  log "Bu makinedeki LiveKit durduruldu (medya ayrı sunucuda)."
fi
if [ "$MODE" = --apply ]; then
  # Ayar dosyası değişince Caddy yeniden okusun. Uygulama sunucusu yalnızca panelden "Kaydet ve uygula" ile yeniden
  # başlatılır; GitHub güncellemesinde imaj değiştiyse compose zaten yeniler (her yüklemede gereksiz kesinti olmasın).
  $COMPOSE exec -T caddy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1 || $COMPOSE restart caddy
  if [ "${TRLIVE_FROM_PANEL:-0}" = 1 ]; then $COMPOSE restart backend; fi
fi
# Mali işlem sahiplerini (finance_owners, migration 128) OWNER_USER_IDS ile eşitle (kurulumda hemen tanınsın).
bash "$SRC/deploy/oracle/finance_owners.sh" >/dev/null 2>&1 || true
# Eski çekim taleplerindeki düz metin ödeme bilgisini şifrele (docs/FINANS_ANAHTAR_YONETIMI.md). Yalnız: yedek şifrelemesi
# kuruluysa ve finans anahtarlarının şifreli yedeği o an başarıyla alındıysa (anahtar kaybı = veri kaybı). Backend ayağa
# kalkıp migration'lar bitince çalışır; işlenecek satır kalmayınca hiçbir şey yapmaz. Başarısızsa bir sonraki kurulumda
# yeniden denenir. Çıktıda ödeme bilgisi yoktur (yalnız sayılar).
fin_encrypt_legacy() {
  [ -s "$ENVD/backup_pub.pem" ] || { log "Çekim hesabı şifreleme: yedek şifrelemesi kurulu değil, atlandı."; return 0; }
  local i ok=0
  for i in $(seq 1 24); do curl -fsS -m 5 http://127.0.0.1:3000/health >/dev/null 2>&1 && { ok=1; break; }; sleep 5; done
  [ "$ok" = 1 ] || { log "Çekim hesabı şifreleme: backend hazır değil, sonraki kurulumda denenecek."; return 0; }
  bash "$SRC/deploy/oracle/backup.sh" --keys-only >>"$STATE/install.log" 2>&1 \
    || { log "Çekim hesabı şifreleme: anahtar yedeği alınamadı, atlandı."; return 0; }
  $COMPOSE exec -T backend sh -c 'DATABASE_URL="${MIGRATION_DATABASE_URL:-$DATABASE_URL}" node tools/encrypt_withdrawal_accounts.mjs --apply --anahtar-yedegi-alindi' \
    2>&1 | sed 's/^/    /' | while IFS= read -r l; do log "Çekim hesabı şifreleme: $l"; done || true
}
fin_encrypt_legacy || true
# LiveKit ayarı değiştiyse ses sunucusu yeniden okusun.
if [ "$LK_EXTERNAL" = 0 ] && [ -n "$LK_OLD" ] && [ "$(md5sum "$ENVD/livekit.yaml" | cut -d' ' -f1)" != "$LK_OLD" ]; then
  log "LiveKit ayarı değişti, ses sunucusu yeniden başlatılıyor"
  $COMPOSE restart livekit
  LK_RESTARTED=1
fi

# TURN: sertifika, Caddy yeni ada göre yeniden okuyunca gelir. İlk açılışta en çok 90 sn beklenir, gelirse etkinleştirilir.
if [ "$TURN_ON" = 1 ] && [ "$TURN_ACTIVE" = 0 ]; then
  if [ -n "$(find "$STATE/turn-cert-timeout" -mmin -360 2>/dev/null)" ]; then
    # Sertifika yakın zamanda alınamadıysa her güncellemede 90 sn bekleyip kurulumu yavaşlatma.
    log "TURN: sertifika son 6 saatte alınamamıştı; bu turda beklenmiyor."
  else
    for _ in $(seq 1 18); do
      CERT=$(turn_cert_path "$(caddy_vol)" "$TURN_HOST")
      if [ -n "$CERT" ]; then break; fi
      sleep 5
    done
    if [ -n "$CERT" ]; then
      rm -f "$STATE/turn-cert-timeout"
      turn_block "$TURN_HOST" "$CERT" >> "$ENVD/livekit.yaml"; TURN_ACTIVE=1
      log "TURN etkinleştiriliyor (ses sunucusu yeniden başlatılıyor)"
      $COMPOSE restart livekit
      LK_RESTARTED=1
    else
      touch "$STATE/turn-cert-timeout"
      log "TURN sertifikası 90 sn içinde alınamadı; TURN kapalı kaldı (80/443 portlarını kontrol edin; 6 saat sonra yeniden denenir)."
    fi
  fi
fi
# Sertifika yenilenince ses sunucusu YENİDEN BAŞLATILMAZ: açık odaların hepsinde ses kesilirdi, oysa TLS'li TURN yolunu
# bugün hiçbir telefon kullanamaz (KURULUM.md 6). Yeni sertifika, sunucu başka bir nedenle açıldığında okunur.
rm -f "$STATE/turn-cert.md5" "$STATE/turn-cert.host"
# Güvence: TURN'lü ayarla ses sunucusu açılmadıysa TURN'süz ayara dön (ses/görüntü kesintide kalmasın).
if [ "$TURN_ACTIVE" = 1 ] && [ "$LK_RESTARTED" = 1 ]; then
  sleep 10
  LKID=$($COMPOSE ps -q livekit 2>/dev/null | head -n 1 || true)
  LKSTATE=$(docker inspect -f '{{.State.Running}} {{.State.Restarting}}' "$LKID" 2>/dev/null || echo "false true")
  if [ "$LKSTATE" != "true false" ]; then
    log "UYARI: TURN'lü ayarla ses sunucusu açılmadı; TURN'süz ayara dönülüyor. TURN kapalı kaldı."
    cp "$ENVD/livekit.yaml.noturn" "$ENVD/livekit.yaml"
    $COMPOSE restart livekit
    touch "$STATE/turn-failed"
    TURN_ACTIVE=0
  fi
fi
docker image prune -f >/dev/null 2>&1 || true

# ---------- 7) Otomatik güncelleme, panel istekleri, yedek, güvenlik duvarı ----------
if [ "$MODE" = install ]; then
  unit() { cat > "/etc/systemd/system/$1"; }
  unit trlive-firewall.service <<EOF
[Unit]
Description=TR Live güvenlik duvarı kuralları
After=docker.service firewalld.service netfilter-persistent.service
Wants=docker.service
[Service]
Type=oneshot
ExecStart=/bin/bash $SRC/deploy/oracle/firewall.sh
[Install]
WantedBy=multi-user.target
EOF
  unit trlive-update.service <<EOF
[Unit]
Description=TR Live güncelleme kontrolü
After=docker.service
[Service]
Type=oneshot
Environment=HOME=/root
ExecStart=/bin/bash $SRC/deploy/oracle/update.sh
EOF
  unit trlive-update.timer <<'EOF'
[Unit]
Description=TR Live güncellemeyi 5 dakikada bir kontrol et
[Timer]
OnBootSec=3min
OnUnitActiveSec=5min
[Install]
WantedBy=timers.target
EOF
  # Panelden gelen istekler ("Kaydet ve uygula", "Şimdi güncelle") bu dosyalarla gelir.
  unit trlive-apply.path <<EOF
[Path]
PathModified=$STATE/apply
PathModified=$STATE/update
[Install]
WantedBy=multi-user.target
EOF
  unit trlive-apply.service <<EOF
[Unit]
Description=TR Live panel isteği
[Service]
Type=oneshot
Environment=HOME=/root
ExecStart=/bin/bash $SRC/deploy/oracle/update.sh --from-panel
EOF
  unit trlive-import.path <<EOF
[Path]
PathModified=$STATE/import-request
[Install]
WantedBy=multi-user.target
EOF
  unit trlive-import.service <<EOF
[Unit]
Description=TR Live eski veritabanını aktarma
[Service]
Type=oneshot
Environment=HOME=/root
ExecStart=/bin/bash $SRC/deploy/oracle/import.sh
EOF
  unit trlive-backup.service <<EOF
[Unit]
Description=TR Live veritabanı yedeği
[Service]
Type=oneshot
ExecStart=/bin/bash $SRC/deploy/oracle/backup.sh
EOF
  unit trlive-backup.timer <<'EOF'
[Unit]
Description=TR Live günlük yedek
[Timer]
OnCalendar=*-*-* 04:30:00
Persistent=true
[Install]
WantedBy=timers.target
EOF
  systemctl daemon-reload
  systemctl enable trlive-firewall.service >/dev/null
  systemctl enable --now trlive-update.timer trlive-apply.path trlive-import.path trlive-backup.timer >/dev/null
fi

# Ses/görüntü yük testi (sunucu panelinden): her kurulum/güncellemede yazılır (eski sunuculara da gelsin).
cat > /etc/systemd/system/trlive-loadtest.path <<EOF
[Path]
PathModified=$STATE/loadtest-request
[Install]
WantedBy=multi-user.target
EOF
cat > /etc/systemd/system/trlive-loadtest.service <<EOF
[Unit]
Description=TR Live ses/görüntü yük testi
[Service]
Type=oneshot
Environment=HOME=/root
TimeoutStartSec=3h
ExecStart=/bin/bash $SRC/deploy/oracle/loadtest.sh
EOF
# Paket 1: veritabanı rol ayrımı ve geri dönüş (sunucu panelinden istenir).
cat > /etc/systemd/system/trlive-dbroles.path <<EOF
[Path]
PathModified=$STATE/dbroles-request
[Install]
WantedBy=multi-user.target
EOF
cat > /etc/systemd/system/trlive-dbroles.service <<EOF
[Unit]
Description=TR Live veritabanı rol ayrımı
[Service]
Type=oneshot
Environment=HOME=/root
TimeoutStartSec=30min
ExecStart=/bin/bash $SRC/deploy/oracle/db_roles.sh
EOF
# Paket 1: sunucu panelinden "Şimdi yedek al" (aynı yedek servisi; şifreleme kuralları backup.sh'de).
cat > /etc/systemd/system/trlive-backupnow.path <<EOF
[Path]
PathModified=$STATE/backup-request
Unit=trlive-backup.service
[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload || true
systemctl enable --now trlive-loadtest.path >/dev/null 2>&1 || true
systemctl enable --now trlive-dbroles.path >/dev/null 2>&1 || true
systemctl enable --now trlive-backupnow.path >/dev/null 2>&1 || true

log "Bitti. Adres: https://${DOMAIN}  ·  Panel: https://${DOMAIN}/panel"
console "TR LIVE KURULUM TAMAM: https://${DOMAIN}/panel"
echo "$(date -Is) ok $DOMAIN" > "$STATE/installed"
