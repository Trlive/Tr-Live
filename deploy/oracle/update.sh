#!/usr/bin/env bash
# GitHub'daki main dalında yeni sürüm varsa indirir ve yeniden başlatır. Panelden gelen istekte (--from-panel)
# ayarları her durumda uygular. Aynı anda iki kez çalışmaz.
set -uo pipefail
export HOME=${HOME:-/root}
ROOT=${TRLIVE_ROOT:-/opt/trlive}
SRC=$ROOT/src
STATE=$ROOT/state
BRANCH=${TRLIVE_BRANCH:-main}
note() { echo "$(date '+%F %H:%M:%S') $*" >> "$STATE/update.log"; }

exec 9>"$STATE/update.lock"
if [ "${1:-}" = --from-panel ]; then
  flock -w 1800 9 || { note "HATA: başka bir işlem bitmedi"; exit 1; }
else
  flock -n 9 || exit 0
fi

changed=false
free_kb() { df -Pk "$ROOT" | awk 'NR==2{print $4}'; }
# Git, disk doluyken yarım kalan indirmeyi (tmp_*), yarım açılan sürümün dosyalarını ve eski sürümleri kendisi silmez. Kilit bizde
# olduğundan süren bir indirme yoktur. Sıkıştırma geçici bir kopya yazar; o da diski dolduramasın diye boyutu sınırlıdır.
drop_partial() { find "$SRC/.git/objects" -type f \( -name 'tmp_*' -o -name '.tmp-*' \) -delete 2>/dev/null || true; }
git_tidy() {
  local room
  git -C "$SRC" reflog expire --expire=now --all >/dev/null 2>&1 || true
  room=$(( $(free_kb) - 524288 ))
  if [ "$room" -gt 0 ]; then ( ulimit -c 0; ulimit -f "$room"; git -C "$SRC" gc -q --prune=now ) >/dev/null 2>&1 || true; fi
  drop_partial
}
drop_partial
if [ "$(free_kb)" -lt 3145728 ]; then git -C "$SRC" clean -fdq 2>/dev/null || true; git_tidy; fi
bash "$SRC/deploy/oracle/disk.sh" >/dev/null 2>&1 || true
# Depo gizliyse: uygulamadaki yönetim sayfasından girilen GitHub erişim anahtarı (yalnızca okuma) kullanılır.
# Anahtar komut satırında görünmesin diye git ayarı ortam değişkeniyle verilir.
[ -e "$STATE/git-token" ] || install -m 622 /dev/null "$STATE/git-token" 2>/dev/null || true
chmod 622 "$STATE/git-token" 2>/dev/null || true
export GIT_TERMINAL_PROMPT=0
GH_TOKEN_VALUE="$(tr -d ' \r\n' 2>/dev/null < "$STATE/git-token" || true)"
CI_TOKEN=$GH_TOKEN_VALUE
if [ -n "$GH_TOKEN_VALUE" ]; then
  export GIT_CONFIG_COUNT=1
  export GIT_CONFIG_KEY_0="http.https://github.com/.extraheader"
  GIT_CONFIG_VALUE_0="AUTHORIZATION: basic $(printf 'x-access-token:%s' "$GH_TOKEN_VALUE" | base64 | tr -d '\n')"
  export GIT_CONFIG_VALUE_0
fi
unset GH_TOKEN_VALUE
# Test kapısı: bir sürüm ancak TAM O commit'in GitHub testlerinin hepsi başarılıysa kurulur (ci_kapisi.py). Sonuç alınamazsa da kurulmaz;
# çalışan sürüm sürer ve 5 dakikada bir yeniden bakılır. Geçen commit "ci-ok"a, bekleme nedeni "ci-bekliyor"a yazılır (panel gösterir).
ci_gate() {   # $1 = commit
  local why rc=0 repo
  [ "$1" = "$(cat "$STATE/ci-ok" 2>/dev/null)" ] && return 0
  repo=$(git -C "$SRC" remote get-url origin 2>/dev/null | sed -E 's#^https://([^@/]*@)?github\.com/##; s#\.git$##')
  why=$(CI_TOKEN=$CI_TOKEN python3 "${TRLIVE_CI_GATE:-$SRC/deploy/oracle/ci_kapisi.py}" "$1" "${TRLIVE_CI_REPO:-$repo}" "$BRANCH" 2>/dev/null) || rc=$?
  [ "$rc" != 0 ] || [ "$why" = 'bütün testler başarılı' ] || rc=13   # boş / yarım kalmış kapı dosyası 0 ile çıkabilir: izin sayılmaz
  if [ "$rc" = 0 ]; then echo "$1" > "$STATE/ci-ok"; rm -f "$STATE/ci-bekliyor"; note "testler geçti: sürüm $(echo "$1" | cut -c1-7)"; return 0; fi
  why="$1 $rc ${why:-test sonucu denetlenemedi (python3 çalışmadı, kod $rc)}"
  # Aynı neden 5 dakikada bir yazılmasın.
  if [ "$why" != "$(cat "$STATE/ci-bekliyor" 2>/dev/null)" ]; then
    echo "$why" > "$STATE/ci-bekliyor"; chmod 644 "$STATE/ci-bekliyor" 2>/dev/null || true
    note "$([ "$rc" = 10 ] && echo bekleniyor || echo HATA): GitHub'daki sürüm ($(echo "$1" | cut -c1-7)) KURULMADI — $(echo "$why" | cut -d' ' -f3-). Çalışan sürüm sürüyor."
  fi
  return 1
}
# İndirme diski dolduramaz: tek dosya olarak iner (unpackLimit=1) ve boyutu sınırlıdır. Kod klasörü ve git'in geçici kopyası da yer
# tuttuğundan sınır, 3 GB ayrıldıktan sonra kalan boş alanın üçte biridir (en az 100 MB: küçük düzeltme hep inebilsin).
tip() { git -C "$SRC" ls-remote origin "refs/heads/$BRANCH" 2>/dev/null | cut -f1; }
fetch_main() {
  local limit err got
  limit=$(( ($(free_kb) - 3145728) / 3 )); [ "$limit" -ge 102400 ] || limit=102400
  limit=${TRLIVE_FETCH_MAX_KB:-$limit}
  err=$(ulimit -c 0; ulimit -f "$limit"
        git -C "$SRC" -c fetch.unpackLimit=1 -c http.lowSpeedLimit=1000 -c http.lowSpeedTime=120 fetch -q --depth 1 origin "$BRANCH" 2>&1) && return 0
  printf '%s\n' "$err" >> "$STATE/update.log"
  # Git sınıra takıldığını yazmaz; yarım kalan dosyanın sınıra dayanmış olması gösterir.
  got=$(find "$SRC/.git/objects" -type f -name 'tmp_*' -size +$((limit * 9 / 10))k -print -quit 2>/dev/null)
  drop_partial
  if [ -n "$got" ] || [[ $err == *'No space left'* ]]; then
    tip > "$STATE/too-big"
    note "HATA: GitHub'daki yeni sürüm diske sığmayacak kadar büyük; indirilmedi, çalışan sürüm sürüyor."
  fi
  return 1
}
# Sığmayan sürüm 5 dakikada bir baştan indirilmesin: yeni bir yükleme gelene kadar (en çok 6 saat) beklenir.
too_big() { [ -s "$STATE/too-big" ] && [ -z "$(find "$STATE/too-big" -mmin +360)" ] && [ "$(tip)" = "$(cat "$STATE/too-big")" ]; }
# Anahtarla indirilemezse (süresi dolmuş / silinmiş) anahtarsız da denenir (depo açıksa yine güncellenir).
if too_big; then :
elif rm -f "$STATE/too-big"; fetch_main \
   || { [ -n "${GIT_CONFIG_COUNT:-}" ] && [ ! -e "$STATE/too-big" ] && note "anahtarla indirilemedi (süresi dolmuş olabilir); anahtarsız deneniyor" \
        && unset GIT_CONFIG_COUNT GIT_CONFIG_KEY_0 GIT_CONFIG_VALUE_0 \
        && fetch_main; }; then
  ORIGIN="$(git -C "$SRC" rev-parse "origin/$BRANCH" 2>/dev/null || echo yok)"
  # İndirme / derleme hatası geçici olabilir (ağ, paket deposu): aynı sürüm 3 saat sonra yeniden denenir. Açılıp sağlıksız çıkan sürüm denenmez.
  if [ -n "$(find "$STATE/bad-commit.gecici" -mmin +180 2>/dev/null)" ]; then rm -f "$STATE/bad-commit" "$STATE/bad-commit.gecici"; fi
  BADC="$(cat "$STATE/bad-commit" 2>/dev/null || true)"
  if [ "$(git -C "$SRC" rev-parse HEAD)" != "$ORIGIN" ]; then
    if [ -n "$BADC" ] && [ "$ORIGIN" = "$BADC" ]; then
      # Bu sürüm önceki denemede açıldıktan sonra sağlık kontrolünü geçememişti: tekrar kurup çökertme. Yeni bir yükleme bekle.
      note "GitHub'daki sürüm ($(echo "$ORIGIN" | cut -c1-7)) önceki denemede SAĞLIKSIZ çıkmıştı; atlanıyor. Önceki çalışan sürümde devam ediliyor (düzeltilmiş yeni bir yükleme gelince denenecek)."
    elif ci_gate "$ORIGIN"; then
      # Yeni sürüme geçmeden ÖNCE, o an çalışan (sağlıklı) commit'i bir referansla işaretle: sağlık kontrolü başarısız olursa
      # buraya dönülür. Referans olduğu için gc bu commit'i silmez.
      # HEAD değil "applied": yarım kalan bir denemeden sonra HEAD hiç çalışmamış bir sürümü gösterebilir.
      GOOD="$(cat "$STATE/applied" 2>/dev/null || true)"
      git -C "$SRC" cat-file -e "${GOOD:-yok}^{commit}" 2>/dev/null || GOOD=HEAD
      git -C "$SRC" branch -f trlive-last-good "$GOOD" 2>/dev/null || true
      git -C "$SRC" reset -q --hard "$ORIGIN" && changed=true   # dal değil, testleri geçen commit'in kendisi
      rm -f "$STATE/bad-commit" "$STATE/bad-commit.gecici"
      # Eski sürümlerin dosyaları diskte birikmesin (disk dolarsa kurulum yapılamaz). trlive-last-good referansı korunur.
      git_tidy
    fi
  fi
elif [ ! -e "$STATE/too-big" ]; then
  note "GitHub'a ulaşılamadı (depo gizliyse uygulamadan GitHub erişim anahtarı girin); mevcut sürümle devam ediliyor"
fi
unset GIT_CONFIG_COUNT GIT_CONFIG_KEY_0 GIT_CONFIG_VALUE_0

HEADNOW="$(git -C "$SRC" rev-parse HEAD 2>/dev/null || echo yok)"
APPLIED="$(cat "$STATE/applied" 2>/dev/null || true)"
# Klasördeki sürüm ne çalışan, ne "son çalışan", ne de testleri geçmiş bir commit'se (yarım kalmış ya da elle yapılmış geçiş) kurulmaz.
blocked=false
if [ "$HEADNOW" != "$APPLIED" ] && [ "$HEADNOW" != "$(git -C "$SRC" rev-parse -q --verify trlive-last-good 2>/dev/null)" ] && ! ci_gate "$HEADNOW"; then
  if git -C "$SRC" cat-file -e "${APPLIED:-yok}^{commit}" 2>/dev/null && git -C "$SRC" reset -q --hard "$APPLIED"; then HEADNOW=$APPLIED; changed=false; else blocked=true; fi
fi
unset CI_TOKEN
# Son uygulama başarısız olduysa (ya da hiç kaydı yoksa) 20 dakikada bir yeniden denenir; eskiden yeni bir yükleme
# gelene kadar sunucu eski sürümde kalıyordu.
retry=false
if [ "$changed" = false ] && [ "$APPLIED" != "$HEADNOW" ]; then
  if [ ! -f "$STATE/apply-attempt" ] || [ -n "$(find "$STATE/apply-attempt" -mmin +20 2>/dev/null)" ]; then retry=true; fi
fi

# Sağlık kontrolü: backend açıldıktan sonra veritabanıyla birlikte yanıt veriyor mu (en çok 90 sn). /health DB'ye SELECT 1 atar;
# çöken ya da DB'ye bağlanamayan backend'i yakalar. TRLIVE_HEALTH_CMD testte bu kontrolü taklit etmek için kullanılır.
wait_health() {
  local i
  for i in $(seq 1 18); do
    if [ -n "${TRLIVE_HEALTH_CMD:-}" ]; then eval "$TRLIVE_HEALTH_CMD" && return 0; else
      curl -fsS -m 5 http://127.0.0.1:3000/health >/dev/null 2>&1 && return 0; fi
    sleep "${TRLIVE_HEALTH_SLEEP:-5}"
  done
  return 1
}
apply_once() { TRLIVE_FROM_PANEL=$1 bash "$SRC/deploy/oracle/install.sh" --apply; }

if [ "$blocked" = false ] && { [ "$changed" = true ] || [ "$retry" = true ] || [ "${1:-}" = --from-panel ]; }; then
  note "uygulanıyor (yeni sürüm: $changed, yeniden deneme: $retry)"
  touch "$STATE/apply-attempt"
  FROM_PANEL=0; [ "${1:-}" = --from-panel ] && FROM_PANEL=1
  # Yeni sürüm (migration'lar) uygulanmadan ÖNCE veritabanı yedeği alınır. Yedek alınamazsa sürüm UYGULANMAZ (eski sürüm
  # çalışmaya devam eder; 20 dakika sonra yeniden denenir). Yalnız ayar değişikliğinde (sürüm aynı) ve ilk kurulumda
  # (henüz uygulanmış sürüm yok, veritabanı da yok) yedek beklenmez.
  if [ -n "$APPLIED" ] && [ "$APPLIED" != "$HEADNOW" ] && [ -z "${TRLIVE_SKIP_PRE_BACKUP:-}" ]; then
    if BACKUP_STAMP="$(date +%F)-pre-$(echo "$HEADNOW" | cut -c1-7)" bash "${TRLIVE_BACKUP_SH:-$SRC/deploy/oracle/backup.sh}" >> "$STATE/update.log" 2>&1 \
       || [ $? = 3 ]; then
      note "güncelleme öncesi yedek alındı"
    else
      note "HATA: güncelleme öncesi yedek alınamadı; yeni sürüm UYGULANMADI (20 dk sonra yeniden denenecek)."
      exit 1
    fi
  fi
  # Derleme hatasında compose eski konteynerleri DEĞİŞTİRMEZ: install.sh hata döner, eski sürüm çalışmaya devam eder.
  built=false; apply_once "$FROM_PANEL" && built=true
  if [ "$built" = true ] && wait_health; then
    echo "$HEADNOW" > "$STATE/applied"
    git -C "$SRC" branch -f trlive-last-good HEAD 2>/dev/null || true   # bu sürüm artık "son çalışan"
    note "tamam · sürüm $(git -C "$SRC" rev-parse --short HEAD)"
  else
    note "HATA: yeni sürüm kurulamadı ya da 90 sn içinde sağlık kontrolünü geçemedi. Kurulum kaydının son satırları:"
    sleep 1
    tail -n 15 "$STATE/install.log" 2>/dev/null | sed 's/^/    /' >> "$STATE/update.log"
    LASTGOOD="$(git -C "$SRC" rev-parse trlive-last-good 2>/dev/null || true)"
    if [ "$APPLIED" != "$HEADNOW" ] && [ -n "$LASTGOOD" ] && [ "$LASTGOOD" != "$HEADNOW" ]; then
      # Sürüm yükseltmesi sağlıksız: otomatik olarak önceki çalışan sürüme dön. Bu commit'i "sağlıksız" işaretle ki
      # 5 dakika sonra aynı bozuk sürüm tekrar kurulmasın (düzeltilmiş yeni bir yükleme gelene kadar).
      echo "$HEADNOW" > "$STATE/bad-commit"
      if [ "$built" = true ]; then rm -f "$STATE/bad-commit.gecici"; else touch "$STATE/bad-commit.gecici"; fi
      note "Otomatik geri dönüş: önceki çalışan sürüme ($(echo "$LASTGOOD" | cut -c1-7)) dönülüyor…"
      git -C "$SRC" reset -q --hard trlive-last-good
      if apply_once 0 && wait_health; then
        echo "$LASTGOOD" > "$STATE/applied"
        note "Geri dönüldü: önceki sürüm ($(echo "$LASTGOOD" | cut -c1-7)) çalışıyor. GitHub'daki yeni sürüm sağlıksızdı; düzeltilince tekrar denenecek."
      else
        rm -f "$STATE/applied"   # hiçbir sürüm çalışmıyor: geri dönüş 20 dakikada bir yeniden denensin
        note "KRİTİK: hem yeni sürüm hem geri dönüş sağlık kontrolünü geçemedi; 20 dakikada bir yeniden denenecek. Elle bakın: docker compose -p trlive ps / logs backend."
      fi
    else
      note "Otomatik geri dönüş yapılmadı (sürüm değişmedi ya da önceki çalışan sürüm referansı yok). Mevcut durumda bırakıldı; panelden gelen ayar değişikliğiyse ayarı geri alın."
    fi
  fi
fi
# Uygulama içindeki yönetim sayfası (süper yönetici) güncelleme isteği yazabilsin ve kayıtları okuyabilsin.
# Yalnızca izni yanlışsa dokunulur (her dokunuş "panel isteği" sayılıp sunucuyu yeniden başlatırdı).
[ "$(stat -c %a "$STATE/update" 2>/dev/null)" = 666 ] || { systemctl stop trlive-apply.path 2>/dev/null; touch "$STATE/update" && chmod 666 "$STATE/update"; systemctl start trlive-apply.path 2>/dev/null; } || true
chmod 644 "$STATE/update.log" "$STATE/install.log" 2>/dev/null || true
# Ses sunucusu testi (panelde "Ses sunucusu testi" bölümünde görünür).
bash "$SRC/deploy/oracle/diag.sh" >/dev/null 2>&1 || true
# Mali işlem sahipleri (finance_owners) OWNER_USER_IDS ile her turda (5 dk) eşitlenir: owner hesabı ayardan sonra
# açılsa da en geç 5 dakikada tanınır. Betik veritabanı hazır değilse / tablo yoksa sessizce çıkar.
bash "$SRC/deploy/oracle/finance_owners.sh" >/dev/null 2>&1 || true
tail -n 200 "$STATE/update.log" > "$STATE/update.log.tmp" 2>/dev/null && mv "$STATE/update.log.tmp" "$STATE/update.log"
tail -n 2000 "$STATE/install.log" > "$STATE/install.log.tmp" 2>/dev/null && mv "$STATE/install.log.tmp" "$STATE/install.log"
exit 0
