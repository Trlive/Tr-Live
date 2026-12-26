#!/usr/bin/env bash
# Disk güvencesi. Disk dolarsa PostgreSQL yazamaz ve durur (uygulamada 503), güncelleme de inemez: sunucu kendi kendine
# toparlanamaz. update.sh her turda (5 dk), backup.sh her yedekten önce çalıştırır.
# Kullanım: disk.sh [gereken KB]   Çıkış: 0 = gereken yer var, 1 = temizlikten sonra da yok. install.sh da ayarları yazmadan önce sorar.
# Sayı verilmezse (update.sh'nin turu) acil alan ayrılır ve duran servisler başlatılır.
# Yer azken sırayla: yarım yedek artıkları → kullanılmayan Docker kalıpları → en eski yedekler → ayrılmış acil alan.
# Veritabanına, yüklenen dosyalara, ayarlara ve çalışan sürüme dokunmaz (kod klasörünü update.sh temizler).
set -uo pipefail
ROOT=${TRLIVE_ROOT:-/opt/trlive}
STATE=$ROOT/state
GB=1048576
CRITICAL=$GB             # bunun altında veritabanı durabilir
NEED=${1:-$CRITICAL}
WANT=$((3 * GB)); [ "$WANT" -ge "$NEED" ] || WANT=$NEED   # temizlik bu kadar yer açılınca durur
RESERVE=$ROOT/acil-alan  # 1 GB boş dosya: temizlenecek başka şey kalmazsa silinir, sunucu ayakta kalır
note() { echo "$(date '+%F %H:%M:%S') $*" >> "$STATE/update.log"; }
free_kb() { df -Pk "$ROOT" | awk 'NR==2{print $4}'; }
enough() { [ "$(free_kb)" -ge "$WANT" ]; }
trim() {   # $1 = ad kalıbı, $2 = en yeni kaç tanesi kalsın; yer açılınca durur
  local f
  while read -r f; do
    enough && return 0
    rm -f "$f"; note "Disk az: eski yedek silindi ($(basename "$f"))"
  done < <(find "$ROOT/backups" -maxdepth 1 -name "$1" -printf '%T@ %p\n' | sort -rn | tail -n +$(($2 + 1)) | sort -n | cut -d' ' -f2-)
}

BEFORE=$(free_kb)
if ! enough; then
  find "$ROOT/backups" -maxdepth 1 -type f \( -name '*.tmp' -o -name '*.body' \) -mmin +360 -delete
  docker builder prune -af >/dev/null
  docker image prune -af >/dev/null
  for e in sql.gz sql.gz.enc; do trim "trlive-*-pre-*.$e" 2; done
  for e in sql.gz sql.gz.enc; do trim "trlive-????-??-??.$e" 3; done
  [ "$(free_kb)" -ge "$CRITICAL" ] || rm -f "$RESERVE"
  # Aynı uyarı 5 dakikada bir güncelleme kaydını doldurmasın.
  if enough || [ -z "$(find "$STATE" -name disk-low -mmin -360)" ]; then
    note "Disk azdı ($((BEFORE / 1024)) MB boş): temizlendi, şimdi $(($(free_kb) / 1024)) MB boş"
  fi
  if enough; then rm -f "$STATE/disk-low"; else touch "$STATE/disk-low"; fi
elif [ $# = 0 ] && [ ! -e "$RESERVE" ] && [ "$(free_kb)" -ge $((6 * GB)) ]; then
  fallocate -l "${TRLIVE_RESERVE_SIZE:-1G}" "$RESERVE" || rm -f "$RESERVE"
fi
# Disk dolunca duran servisi Docker yeniden başlatmayı bırakabilir: yer varsa her turda duranlar başlatılır. LiveKit hariçtir
# (ayrı medya sunucusu kullanılıyorsa bilerek durdurulur); eski veritabanı aktarımı sürerken de uygulama bilerek durur.
if [ $# = 0 ] && [ "$(free_kb)" -ge "$CRITICAL" ] && flock -n "$STATE/import.lock" true; then
  for s in $(docker ps -a --filter status=exited --filter status=created --format '{{.Names}}' | grep '^trlive-' | grep -v livekit); do
    docker start "$s" >/dev/null && note "Duran servis yeniden başlatıldı: $s"
  done
fi
[ "$(free_kb)" -ge "$NEED" ]
