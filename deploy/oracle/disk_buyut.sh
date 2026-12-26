#!/usr/bin/env bash
# Sunucunun Oracle'daki diskini ücretsiz hak içinde büyütür. Oracle Cloud Shell'de çalıştırılır (SSH anahtarı gerekmez).
# Sunucu kapanmaz, veri silinmez, yalnız yer eklenir; sunucu yeni alanı 5 dakika içinde kendisi kullanır (disk.sh).
# Ücretsiz hak, hesaptaki bütün disklerin toplamı için 200 GB'tır: betik bu toplamı aşmaz. Yeniden çalıştırılabilir.
# Kullanım: bash disk_buyut.sh SUNUCU_IP
set -uo pipefail
export SUPPRESS_LABEL_WARNING=True OCI_CLI_SUPPRESS_FILE_PERMISSIONS_WARNING=True

buyut() {
  local ip=${1:-} hedef=${TRLIVE_DISK_GB:-150} ucretsiz=200 kayit sunucu disk bolme alan simdi diger=0 yeni d tur x
  kayit=$(mktemp)
  o() { oci "$@" 2>>"$kayit"; }
  dur() {
    printf '\nHATA: %s\n' "$*"; grep -E '"(code|message)"|[Ee]rror' "$kayit" | tail -n 4 | cut -c1-300
    printf '\nSunucuya ve verilere dokunulmadı. Bu ekranın görüntüsünü gönder.\n'; exit 1
  }
  sayi() { case ${1:-} in ''|*[!0-9]*) return 1;; esac; }
  ara() { o search resource structured-search --limit 200 --query-text "query $1 resources" --query "join(' ', data.items[].identifier)" --raw-output; }
  bul() {
    local i
    for i in $(ara instance); do
      [ "$(o compute instance list-vnics --instance-id "$i" --query "data[?\"public-ip\"=='$ip'].\"public-ip\" | [0]" --raw-output)" = "$ip" ] && { echo "$i"; return 0; }
    done
    return 1
  }
  [ -n "$ip" ] || { echo "Kullanım: bash disk_buyut.sh SUNUCU_IP"; exit 2; }
  echo "Sunucu aranıyor ($ip)"
  sunucu=$(bul) || { export OCI_CLI_REGION=eu-frankfurt-1; sunucu=$(bul); } || dur "$ip adresli sunucu bu Oracle hesabında bulunamadı."
  read -r bolme alan < <(o compute instance get --instance-id "$sunucu" --query "data.join(' ', [\"compartment-id\", \"availability-domain\"])" --raw-output)
  disk=$(o compute boot-volume-attachment list -c "$bolme" --availability-domain "$alan" --instance-id "$sunucu" --query "data[?\"lifecycle-state\"=='ATTACHED'].\"boot-volume-id\" | [0]" --raw-output)
  [[ $disk == ocid1.bootvolume.* ]] || dur "Sunucunun diski bulunamadı."
  simdi=$(o bv boot-volume get --boot-volume-id "$disk" --query 'data."size-in-gbs"' --raw-output)
  sayi "$simdi" || dur "Diskin boyutu okunamadı."

  # Hesaptaki diğer diskler de ücretsiz haktan yer. Silinmiş disk aramada bir süre daha görünür: sayılmaz.
  x="$(ara bootvolume) $(ara volume)"
  [[ $x == *"$disk"* ]] || dur "Hesaptaki diskler okunamadı."
  for d in $x; do
    [ "$d" != "$disk" ] || continue
    tur=volume; [[ $d != ocid1.bootvolume.* ]] || tur=boot-volume
    : > "$kayit"
    if ! x=$(o bv "$tur" get "--$tur-id" "$d" --query "data | [\"size-in-gbs\", \"lifecycle-state\"] | join(' ', [to_string([0]), [1]])" --raw-output); then
      grep -q 'NotAuthorizedOrNotFound' "$kayit" && continue
      dur "Hesaptaki diğer disklerin boyutu okunamadı."
    fi
    [[ $x != *' TERMINAT'* ]] || continue
    sayi "${x% *}" || dur "Hesaptaki diğer disklerin boyutu okunamadı."
    diger=$((diger + ${x% *}))
  done
  [ $((hedef + diger)) -le $ucretsiz ] || hedef=$((ucretsiz - diger))
  echo "Disk şu an $simdi GB, hesaptaki diğer diskler $diger GB (ücretsiz hak toplam $ucretsiz GB)."
  if [ "$simdi" -lt "$hedef" ] && [ "$hedef" -ge 100 ]; then
    echo "Disk $hedef GB yapılıyor, sunucu çalışmaya devam eder"
    o bv boot-volume update --boot-volume-id "$disk" --size-in-gbs "$hedef" --force --wait-for-state AVAILABLE --max-wait-seconds 600 >/dev/null
    yeni=$(o bv boot-volume get --boot-volume-id "$disk" --query 'data."size-in-gbs"' --raw-output)
    [ "$yeni" = "$hedef" ] || dur "Oracle diski büyütmedi (şu an ${yeni:-?} GB)."
    simdi=$yeni
  elif [ "$simdi" -lt 100 ]; then dur "Hesaptaki diğer diskler ücretsiz hakkın çoğunu kullanıyor, bu disk büyütülemedi."
  fi
  printf '\nTAMAM. Disk %s GB. Sunucu yeni alanı kendisi kullanır: 2.192.0 kuruluysa 5 dakika içinde, değilse o sürüm kurulunca.\nSunucu panelindeki Disk satırında görünür.\n' "$simdi"
}
buyut "$@"
