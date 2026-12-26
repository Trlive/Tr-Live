#!/usr/bin/env bash
# Disk güvencesi. Disk dolarsa PostgreSQL yazamaz ve durur (uygulamada 503), güncelleme de inemez: sunucu kendi kendine
# toparlanamaz. update.sh her turda (5 dk), backup.sh her yedekten önce çalıştırır.
# Kullanım: disk.sh [gereken KB]   Çıkış: 0 = gereken yer var, 1 = temizlikten sonra da yok. install.sh da ayarları yazmadan önce sorar.
# Sayı verilmezse (update.sh'nin turu) acil alan ayrılır ve duran servisler başlatılır.
# Yer azken sırayla: yarım yedek artıkları → kullanılmayan Docker kalıpları → eski sistem kayıtları → en eski yedekler → acil alan.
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

# Oracle'da disk büyütülünce (disk_buyut.sh) yeni alan kendiliğinden kullanılmaz: bölüm, LVM ve dosya sistemi sırayla uzatılır.
# Sunucu çalışırken olur, yalnız ekler; yarım kalırsa sonraki tur kaldığı adımdan sürer. Disk ağzına kadar doluyken de çalışsın diye
# geçici dosyalar /run'a (bellek) yazılır ve LVM diske kendi yedeğini almaz. Kök dosya sistemi tek diskli LVM değilse dokunulmaz.
root_gb() { echo $(($(df -Pk / | awk 'NR==2{print $2}') / GB)); }
grow() {
  local sys=${TRLIVE_SYSFS:-/sys/class/block} quiet='--config=backup{archive=0 backup=0}' root vg pv part disk was end dev size
  root=$(findmnt -nro SOURCE /); [ "$(lsblk -dnro TYPE "$root")" = lvm ] || return 0
  vg=$(lvs --noheadings -o vg_name "$root" | tr -d ' ')
  pv=$(pvs --noheadings -o pv_name -S "vg_name=$vg" | tr -d ' ')
  part=$sys/${pv##*/}
  [ "$(printf '%s\n' "$pv" | wc -l)" = 1 ] && [ -e "$part/partition" ] || return 0
  disk=$(lsblk -dnro PKNAME "$pv"); was=$(root_gb)
  dd iflag=direct if="/dev/$disk" of=/dev/null count=1; echo 1 > "$sys/$disk/device/rescan"   # diskin yeni boyutunu öğren
  end=$(($(cat "$part/start") + $(cat "$part/size")))   # 512 baytlık birimle
  if [ $(($(cat "$sys/$disk/size") - end)) -gt $((GB * 2)) ]; then
    command -v growpart || dnf -y -q install cloud-utils-growpart
    TMPDIR=/run growpart "/dev/$disk" "$(cat "$part/partition")"   # disk doluyken bölümü büyütüp LVM adımında hata döner: sonuca bakılır
    [ $(($(cat "$part/start") + $(cat "$part/size"))) -gt "$end" ] || return 1
  fi
  read -r dev size < <(pvs --noheadings --units k --nosuffix -o dev_size,pv_size "$pv" | sed 's/\.[0-9]*//g')
  if [ $((dev - size)) -gt $GB ]; then pvresize "$quiet" "$pv" || return 1; fi
  if [ "$(vgs --noheadings --units k --nosuffix -o vg_free "$vg" | sed 's/\..*//')" -gt $GB ]; then
    lvextend "$quiet" -r -l +100%FREE "$root" || return 1
    note "Disk büyütüldü: $was GB → $(root_gb) GB"
  fi
}
if [ $# = 0 ]; then
  if (grow) >/dev/null 2>&1 9>&-; then rm -f "$STATE/disk-grow"
  elif [ ! -e "$STATE/disk-grow" ]; then touch "$STATE/disk-grow"; note "Oracle'da büyütülen disk henüz kullanılamadı; 5 dakikada bir yeniden denenecek."; fi
fi

BEFORE=$(free_kb)
if ! enough; then
  find "$ROOT/backups" -maxdepth 1 -type f \( -name '*.tmp' -o -name '*.body' \) -mmin +360 -delete
  docker builder prune -af >/dev/null
  docker image prune -af >/dev/null
  journalctl -q --vacuum-size=300M >/dev/null 2>&1
  timeout 60 dnf -q clean all >/dev/null 2>&1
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
