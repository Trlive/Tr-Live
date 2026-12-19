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
# Depo gizliyse: uygulamadaki yönetim sayfasından girilen GitHub erişim anahtarı (yalnızca okuma) kullanılır.
# Anahtar komut satırında görünmesin diye git ayarı ortam değişkeniyle verilir.
[ -e "$STATE/git-token" ] || install -m 622 /dev/null "$STATE/git-token" 2>/dev/null || true
chmod 622 "$STATE/git-token" 2>/dev/null || true
export GIT_TERMINAL_PROMPT=0
GH_TOKEN_VALUE="$(tr -d ' \r\n' 2>/dev/null < "$STATE/git-token" || true)"
if [ -n "$GH_TOKEN_VALUE" ]; then
  export GIT_CONFIG_COUNT=1
  export GIT_CONFIG_KEY_0="http.https://github.com/.extraheader"
  GIT_CONFIG_VALUE_0="AUTHORIZATION: basic $(printf 'x-access-token:%s' "$GH_TOKEN_VALUE" | base64 | tr -d '\n')"
  export GIT_CONFIG_VALUE_0
fi
unset GH_TOKEN_VALUE
# Anahtarla indirilemezse (süresi dolmuş / silinmiş) anahtarsız da denenir (depo açıksa yine güncellenir).
if git -C "$SRC" fetch -q --depth 1 origin "$BRANCH" 2>>"$STATE/update.log" \
   || { [ -n "${GIT_CONFIG_COUNT:-}" ] && note "anahtarla indirilemedi (süresi dolmuş olabilir); anahtarsız deneniyor" \
        && unset GIT_CONFIG_COUNT GIT_CONFIG_KEY_0 GIT_CONFIG_VALUE_0 \
        && git -C "$SRC" fetch -q --depth 1 origin "$BRANCH" 2>>"$STATE/update.log"; }; then
  ORIGIN="$(git -C "$SRC" rev-parse "origin/$BRANCH" 2>/dev/null || echo yok)"
  BADC="$(cat "$STATE/bad-commit" 2>/dev/null || true)"
  if [ "$(git -C "$SRC" rev-parse HEAD)" != "$ORIGIN" ]; then
    if [ -n "$BADC" ] && [ "$ORIGIN" = "$BADC" ]; then
      # Bu sürüm önceki denemede açıldıktan sonra sağlık kontrolünü geçememişti: tekrar kurup çökertme. Yeni bir yükleme bekle.
      note "GitHub'daki sürüm ($(echo "$ORIGIN" | cut -c1-7)) önceki denemede SAĞLIKSIZ çıkmıştı; atlanıyor. Önceki çalışan sürümde devam ediliyor (düzeltilmiş yeni bir yükleme gelince denenecek)."
    else
      # Yeni sürüme geçmeden ÖNCE, o an çalışan (sağlıklı) commit'i bir referansla işaretle: sağlık kontrolü başarısız olursa
      # buraya dönülür. Referans olduğu için gc bu commit'i silmez.
      git -C "$SRC" branch -f trlive-last-good HEAD 2>/dev/null || true
      git -C "$SRC" reset -q --hard "origin/$BRANCH" && changed=true
      rm -f "$STATE/bad-commit"
      # Eski sürümlerin dosyaları diskte birikmesin (disk dolarsa kurulum yapılamaz). trlive-last-good referansı korunur.
      git -C "$SRC" reflog expire --expire=now --all >/dev/null 2>&1 || true
      git -C "$SRC" gc -q --prune=now >/dev/null 2>&1 || true
    fi
  fi
else
  note "GitHub'a ulaşılamadı (depo gizliyse uygulamadan GitHub erişim anahtarı girin); mevcut sürümle devam ediliyor"
fi
unset GIT_CONFIG_COUNT GIT_CONFIG_KEY_0 GIT_CONFIG_VALUE_0

HEADNOW="$(git -C "$SRC" rev-parse HEAD 2>/dev/null || echo yok)"
APPLIED="$(cat "$STATE/applied" 2>/dev/null || true)"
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

if [ "$changed" = true ] || [ "$retry" = true ] || [ "${1:-}" = --from-panel ]; then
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
  if apply_once "$FROM_PANEL" && wait_health; then
    echo "$HEADNOW" > "$STATE/applied"
    git -C "$SRC" branch -f trlive-last-good HEAD 2>/dev/null || true   # bu sürüm artık "son çalışan"
    rm -f "$STATE/bad-commit"
    note "tamam · sürüm $(git -C "$SRC" rev-parse --short HEAD)"
  else
    note "HATA: yeni sürüm kurulamadı ya da 90 sn içinde sağlık kontrolünü geçemedi. Kurulum kaydının son satırları:"
    sleep 1
    tail -n 15 "$STATE/install.log" 2>/dev/null | sed 's/^/    /' >> "$STATE/update.log"
    LASTGOOD="$(git -C "$SRC" rev-parse trlive-last-good 2>/dev/null || true)"
    if [ "$changed" = true ] && [ -n "$LASTGOOD" ] && [ "$LASTGOOD" != "$HEADNOW" ]; then
      # Sürüm yükseltmesi sağlıksız: otomatik olarak önceki çalışan sürüme dön. Bu commit'i "sağlıksız" işaretle ki
      # 5 dakika sonra aynı bozuk sürüm tekrar kurulmasın (düzeltilmiş yeni bir yükleme gelene kadar).
      echo "$HEADNOW" > "$STATE/bad-commit"
      note "Otomatik geri dönüş: önceki çalışan sürüme ($(echo "$LASTGOOD" | cut -c1-7)) dönülüyor…"
      git -C "$SRC" reset -q --hard trlive-last-good
      if apply_once 0 && wait_health; then
        echo "$LASTGOOD" > "$STATE/applied"
        note "Geri dönüldü: önceki sürüm ($(echo "$LASTGOOD" | cut -c1-7)) çalışıyor. GitHub'daki yeni sürüm sağlıksızdı; düzeltilince tekrar denenecek."
      else
        note "KRİTİK: hem yeni sürüm hem geri dönüş sağlık kontrolünü geçemedi. Elle bakın: docker compose -p trlive ps / logs backend."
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
# TURN sertifikası yenilendiyse ses sunucusu yeni sertifikayı yüklesin. install.sh bunu yalnızca bir güncelleme
# uygulanırken yapar; uzun süre güncelleme gelmezse LiveKit eski sertifikayı bellekte tutar (Caddy yaklaşık 60. günde
# yeniler, eskisi 90. günde biter ve TURN sessizce bozulur). Yeniden başlatma açık odalarda sesi birkaç saniye keser:
# bu yüzden yalnızca gece 04:00-04:59 arasında yapılır (5 dakikalık zamanlayıcı bu saatte birkaç kez bakar, bir kez uygular).
if [ "$(date +%H)" = 04 ] && [ -s "$STATE/turn-cert.md5" ] && [ -s "$STATE/turn-cert.host" ]; then
  TURN_NEW_MD5=$(md5sum "$(cat "$STATE/turn-cert.host")" 2>/dev/null | cut -d' ' -f1 || true)
  if [ -n "$TURN_NEW_MD5" ] && [ "$TURN_NEW_MD5" != "$(cat "$STATE/turn-cert.md5")" ]; then
    if docker compose -p trlive -f "$SRC/deploy/oracle/compose.yml" --env-file "$ROOT/env/compose.env" restart livekit >/dev/null 2>&1; then
      echo "$TURN_NEW_MD5" > "$STATE/turn-cert.md5"
      note "TURN sertifikası yenilenmiş; ses sunucusu yeniden başlatıldı"
    else
      note "UYARI: TURN sertifikası yenilendi ama ses sunucusu yeniden başlatılamadı"
    fi
  fi
fi
# Ses sunucusu testi (panelde "Ses sunucusu testi" bölümünde görünür).
bash "$SRC/deploy/oracle/diag.sh" >/dev/null 2>&1 || true
# Mali işlem sahipleri (finance_owners) OWNER_USER_IDS ile her turda (5 dk) eşitlenir: owner hesabı ayardan sonra
# açılsa da en geç 5 dakikada tanınır. Betik veritabanı hazır değilse / tablo yoksa sessizce çıkar.
bash "$SRC/deploy/oracle/finance_owners.sh" >/dev/null 2>&1 || true
tail -n 200 "$STATE/update.log" > "$STATE/update.log.tmp" 2>/dev/null && mv "$STATE/update.log.tmp" "$STATE/update.log"
tail -n 2000 "$STATE/install.log" > "$STATE/install.log.tmp" 2>/dev/null && mv "$STATE/install.log.tmp" "$STATE/install.log"
exit 0
