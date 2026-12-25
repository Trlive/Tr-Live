#!/usr/bin/env bash
# TR Live — ayrı medya sunucusu (LiveKit SFU) kurulumu. AYRI bir Ubuntu makinede root olarak çalıştırılır (ana sunucuda DEĞİL).
#   SFU_DOMAIN=sfu.alanadi.com MAIN_DOMAIN=alanadi.com bash kur.sh
# İsteğe bağlı:
#   NODE_IP=<genel IP>          Telefonlara bildirilecek adres (boşsa LiveKit STUN ile kendisi bulur)
#   TURN_DOMAIN=turn.alanadi.com Kısıtlı ağlar için TURN/UDP 3478 (TLS'li yola telefonlar ulaşamaz: ../oracle/KURULUM.md 6)
#   REDIS_URL=redis://:parola@10.0.0.5:6379  Birden çok medya düğümü (her oda TEK düğümde yaşar; Redis odaları dağıtır)
# Tekrar çalıştırmak güvenlidir: anahtarlar bir kez üretilir, sonra korunur. Ayrıntı: README.md.
set -euo pipefail
log() { echo "[sfu] $*"; }
: "${SFU_DOMAIN:?SFU_DOMAIN gerekli (ör. sfu.alanadi.com)}" "${MAIN_DOMAIN:?MAIN_DOMAIN gerekli (ana sunucunun adresi)}"
DOM_RE='^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'
SFU_DOMAIN=$(echo "$SFU_DOMAIN" | tr 'A-Z' 'a-z'); MAIN_DOMAIN=$(echo "$MAIN_DOMAIN" | tr 'A-Z' 'a-z'); TURN_DOMAIN=$(echo "${TURN_DOMAIN:-}" | tr 'A-Z' 'a-z')
[[ $SFU_DOMAIN =~ $DOM_RE ]] || { log "HATA: SFU_DOMAIN geçersiz"; exit 1; }
[[ $MAIN_DOMAIN =~ $DOM_RE ]] || { log "HATA: MAIN_DOMAIN geçersiz"; exit 1; }
[ -z "$TURN_DOMAIN" ] || [[ $TURN_DOMAIN =~ $DOM_RE ]] || { log "HATA: TURN_DOMAIN geçersiz"; exit 1; }
[ -z "${NODE_IP:-}" ] || [[ $NODE_IP =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]] || { log "HATA: NODE_IP geçersiz"; exit 1; }
ROOT=${SFU_ROOT:-/opt/trlive-sfu}
DRY=${SFU_DRY_RUN:-0}   # 1: yalnız ayar dosyalarını yazar (test); Docker/güvenlik duvarına dokunmaz
mkdir -p "$ROOT"; cp "$(dirname "$0")/compose.yml" "$ROOT/compose.yml"; cd "$ROOT"

# Anahtarlar: bir kez üretilir. Ana sunucu bu anahtarla oda/katılım bileti imzalar; LiveKit olayları ana sunucuya bununla imzalar.
umask 077
if [ ! -s keys.env ]; then
  printf "LK_KEY='API%s'\nLK_SECRET='%s'\n" "$(openssl rand -hex 6)" "$(openssl rand -hex 24)" > keys.env
  log "Yeni API anahtarı üretildi ($ROOT/keys.env; yedekleyin)."
fi
# shellcheck disable=SC1091
. ./keys.env
umask 022

REDIS_BLOCK=""
if [ -n "${REDIS_URL:-}" ]; then
  if [[ $REDIS_URL =~ ^redis://(:([^@]+)@)?([A-Za-z0-9.-]+):([0-9]{2,5})$ ]]; then
    REDIS_BLOCK="redis:
  address: ${BASH_REMATCH[3]}:${BASH_REMATCH[4]}"
    [ -n "${BASH_REMATCH[2]}" ] && REDIS_BLOCK="$REDIS_BLOCK
  password: ${BASH_REMATCH[2]}"
  else
    log "HATA: REDIS_URL biçimi redis://:parola@host:6379 olmalı"; exit 1
  fi
fi
if [ -n "${NODE_IP:-}" ]; then IPLINES="  node_ip: ${NODE_IP}
  use_external_ip: false"; else IPLINES="  use_external_ip: true"; fi

write_yaml() {   # $1 = TURN bloğu (boş olabilir)
  cat > livekit.yaml <<YAML
port: 7880
# Dışarıya yalnız Caddy (443, TLS) üzerinden açılır.
bind_addresses: ["127.0.0.1"]
rtc:
  tcp_port: 7881
  # Tüm medya tek UDP portundan: güvenlik duvarında tek kural yeter (port aralığı ~40 kişiden sonra bağlantı hatası verdi).
  udp_port: 7882
${IPLINES}
keys:
  ${LK_KEY}: ${LK_SECRET}
# Katılım/yayın olayları ana sunucuya bildirilir (izinsiz yayın kesilir). İstekler bu anahtarla imzalanır.
webhook:
  api_key: ${LK_KEY}
  urls:
    - https://${MAIN_DOMAIN}/livekit/webhook
${REDIS_BLOCK}
$1
logging:
  level: warn
YAML
  chmod 600 livekit.yaml
}
CERT_DIR=/caddy-data/caddy/certificates/acme-v02.api.letsencrypt.org-directory
turn_block() {
  printf 'turn:\n  enabled: true\n  domain: %s\n  tls_port: 5349\n  udp_port: 3478\n  cert_file: %s/%s/%s.crt\n  key_file: %s/%s/%s.key\n' \
    "$TURN_DOMAIN" "$CERT_DIR" "$TURN_DOMAIN" "$TURN_DOMAIN" "$CERT_DIR" "$TURN_DOMAIN" "$TURN_DOMAIN"
}
write_yaml ""
{ printf '%s {\n  reverse_proxy 127.0.0.1:7880\n}\n' "$SFU_DOMAIN"; [ -n "$TURN_DOMAIN" ] && printf '%s {\n  respond "TURN" 200\n}\n' "$TURN_DOMAIN"; } > Caddyfile

if [ "$DRY" = 1 ]; then
  [ -n "$TURN_DOMAIN" ] && write_yaml "$(turn_block)"
  log "Deneme: ayar dosyaları $ROOT içine yazıldı."; exit 0
fi

command -v docker >/dev/null 2>&1 || { log "Docker kuruluyor"; curl -fsSL https://get.docker.com | sh; }
# Güvenlik duvarı: HTTPS (Caddy), medya TCP/UDP, TURN. Oracle'da ayrıca bulut "Security List" kurallarını açın (README).
open_port() {  # $1 port $2 proto
  if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -q "Status: active"; then ufw allow "$1/$2" >/dev/null
  else iptables -C INPUT -p "$2" --dport "$1" -j ACCEPT 2>/dev/null || iptables -I INPUT -p "$2" --dport "$1" -j ACCEPT; fi
}
for p in 80/tcp 443/tcp 7881/tcp 7882/udp; do open_port "${p%/*}" "${p#*/}"; done
[ -n "$TURN_DOMAIN" ] && { open_port 3478 udp; open_port 5349 tcp; }
command -v netfilter-persistent >/dev/null 2>&1 && netfilter-persistent save >/dev/null 2>&1 || true

# <udp-buffer>
# Ses ve görüntünün tamamı tek UDP soketinden geçer. Linux'un varsayılan tamponu (208 KB) sunucu bir an meşgulken dolar,
# paketler düşer ve herkesin sesi aynı anda kesilir. LiveKit en az 5 MB ister; soket açılırken okunur (LiveKit'ten ÖNCE).
if [ "$(sysctl -n net.core.rmem_max 2>/dev/null || echo 0)" -lt 5000000 ]; then
  printf 'net.core.rmem_max=5000000\nnet.core.wmem_max=5000000\n' > "${SYSCTL_CONF:=/etc/sysctl.d/99-trlive-media.conf}" \
    && sysctl -q -p "$SYSCTL_CONF" || log "UYARI: ses tamponu büyütülemedi (yoğun anda ses kesilebilir)"
fi
# </udp-buffer>
docker compose -f compose.yml up -d
if [ -n "$TURN_DOMAIN" ]; then
  log "TURN sertifikası bekleniyor (en çok 2 dk)"
  VOL=$(docker volume inspect -f '{{.Mountpoint}}' "$(basename "$ROOT")_caddy_data" 2>/dev/null || true)
  for _ in $(seq 1 24); do [ -n "$VOL" ] && [ -s "$VOL/caddy/certificates/acme-v02.api.letsencrypt.org-directory/$TURN_DOMAIN/$TURN_DOMAIN.crt" ] && break; sleep 5; done
  if [ -n "$VOL" ] && [ -s "$VOL/caddy/certificates/acme-v02.api.letsencrypt.org-directory/$TURN_DOMAIN/$TURN_DOMAIN.crt" ]; then
    write_yaml "$(turn_block)"; docker compose -f compose.yml restart livekit; log "TURN açık."
  else log "UYARI: TURN sertifikası alınamadı (DNS kaydı ve 80/443 portları?). TURN kapalı; betiği sonra yeniden çalıştırın."; fi
fi
for _ in $(seq 1 20); do curl -fsS -m 3 http://127.0.0.1:7880 >/dev/null 2>&1 && break; sleep 2; done
curl -fsS -m 3 http://127.0.0.1:7880 >/dev/null 2>&1 || { log "HATA: LiveKit açılmadı: docker compose -f $ROOT/compose.yml logs livekit"; exit 1; }
cat <<MSG

[sfu] Medya sunucusu hazır: wss://${SFU_DOMAIN}
[sfu] Ana sunucuda Sunucu paneli → ek ayarlar (extra.env) içine şu üç satırı yazıp "Kaydet ve uygula" deyin:

LIVEKIT_EXTERNAL_URL=wss://${SFU_DOMAIN}
LIVEKIT_EXTERNAL_KEY=${LK_KEY}
LIVEKIT_EXTERNAL_SECRET=${LK_SECRET}

[sfu] Geri dönüş: o üç satırı silip yeniden "Kaydet ve uygula" (ana sunucudaki LiveKit yeniden çalışır).
MSG
