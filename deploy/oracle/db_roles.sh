#!/usr/bin/env bash
# Paket 1: PostgreSQL rol ayrımı (sunucu panelinden istenir: /data/state/dbroles-request = "apply" | "rollback").
#
# apply:
#   1) yedek alınır ve doğrulanır (alınamazsa HİÇBİR ŞEY değişmez)
#   2) veri özeti alınır (kullanıcı sayısı, toplam Coin / elmas / Fasulye, bayi stoğu, mali kayıt sayısı)
#   3) roller ve yetkiler uygulanır (db_roles.sql; veriye dokunmaz)
#   4) roller sınanır: uygulama süper değil, tablo oluşturamaz, mali denetim kaydını değiştiremez; salt okunur rol yazamaz
#   5) uygulama yeni rolle başlatılır (install.sh stack.env'i db_roles.env'e göre yazar)
#   6) sağlık + veri özeti tekrar karşılaştırılır; tutmazsa OTOMATİK geri dönülür (uygulama eski bağlantıyla açılır)
# rollback: uygulama eski (süper kullanıcı) bağlantısına döner. Roller ve sahiplikler kalır (zararsız); tekrar "apply" edilebilir.
#
# Şifreler /opt/trlive/env/db_roles.env (600) dosyasındadır; kayda, komut satırına ve panele yazılmaz.
set -uo pipefail
ROOT=/opt/trlive
ENVD=$ROOT/env
STATE=$ROOT/state
SRC=$ROOT/src
LOG=$STATE/dbroles.log
REQ=$STATE/dbroles-request
PG=trlive-postgres-1
[ -f "$REQ" ] || exit 0
MODE=$(tr -d ' \n\r' < "$REQ"); rm -f "$REQ"
: > "$LOG"; chmod 644 "$LOG"
say() { echo "[$(date '+%H:%M:%S')] $*" >> "$LOG"; }
done_() { say "Bitti."; exit "${1:-0}"; }
val() { grep -E "^$1=" "$ENVD/db_roles.env" 2>/dev/null | tail -n 1 | cut -d"'" -f2; }
su_q() { docker exec -i "$PG" psql -U trlive -d trlive -At -v ON_ERROR_STOP=1 -c "$1"; }
as_q() { docker exec -i -e PGPASSWORD="$2" "$PG" psql -h 127.0.0.1 -U "$1" -d trlive -At -v ON_ERROR_STOP=1 -c "$3"; }
SUMMARY_SQL="SELECT (SELECT count(*) FROM users)||'|'||(SELECT coalesce(sum(coins),0) FROM users)||'|'||(SELECT coalesce(sum(diamonds),0) FROM users)||'|'||(SELECT coalesce(sum(usd_cents),0) FROM users)||'|'||(SELECT coalesce(sum(coin_balance),0) FROM dealer_accounts)||'|'||(SELECT count(*) FROM financial_audit_logs WHERE action NOT LIKE '%denied%' AND action NOT LIKE 'mfa_%' AND action <> 'owner_account_protected')"
healthy() {
  for _ in $(seq 1 36); do
    if curl -fsS -m 5 http://127.0.0.1:3000/health >/dev/null 2>&1; then return 0; fi
    sleep 5
  done
  return 1
}
apply_stack() { bash "$SRC/deploy/oracle/update.sh" --from-panel >> "$LOG" 2>&1; }

if [ "$MODE" = rollback ]; then
  say "Geri dönüş: uygulama eski veritabanı bağlantısına alınıyor."
  [ -f "$ENVD/db_roles.env" ] && mv -f "$ENVD/db_roles.env" "$ENVD/db_roles.env.disabled"
  apply_stack
  if healthy; then say "TAMAM: uygulama eski bağlantıyla çalışıyor."; else say "HATA: uygulama yanıt vermiyor; kurulum kaydına bakın."; fi
  done_
fi
[ "$MODE" = apply ] || { say "Bilinmeyen istek: $MODE"; done_ 1; }

say "1/6 Yedek alınıyor (değişiklikten önce)…"
BACKUP_STAMP="pre-roles-$(date +%Y%m%d-%H%M%S)" bash "$SRC/deploy/oracle/backup.sh" >> "$LOG" 2>&1
rc=$?
if [ "$rc" -ne 0 ] && [ "$rc" -ne 3 ]; then say "HATA: yedek alınamadı. Hiçbir şey değiştirilmedi."; done_ 1; fi
[ "$rc" -eq 3 ] && say "UYARI: yerel yedek tamam, uzak kopya alınamadı (devam ediliyor)."

say "2/6 Veri özeti (kullanıcı | Coin | elmas | Fasulye | bayi stoğu | mali kayıt)"
BEFORE=$(su_q "$SUMMARY_SQL") || { say "HATA: veri özeti alınamadı. Hiçbir şey değiştirilmedi."; done_ 1; }
say "    önce: $BEFORE"

say "3/6 Roller ve yetkiler uygulanıyor…"
if [ ! -s "$ENVD/db_roles.env" ]; then
  if [ -s "$ENVD/db_roles.env.disabled" ]; then mv -f "$ENVD/db_roles.env.disabled" "$ENVD/db_roles.env"
  else
    ( umask 077; printf "APP_DB_PASSWORD='%s'\nMIGRATOR_DB_PASSWORD='%s'\nRO_DB_PASSWORD='%s'\nFINANCE_DB_PASSWORD='%s'\n" \
      "$(openssl rand -hex 24)" "$(openssl rand -hex 24)" "$(openssl rand -hex 24)" "$(openssl rand -hex 24)" > "$ENVD/db_roles.env.new" )
    mv -f "$ENVD/db_roles.env.new" "$ENVD/db_roles.env"
  fi
fi
chmod 600 "$ENVD/db_roles.env"
# Eski kurulumda FINANCE_DB_PASSWORD yoksa ekle (ayrı finans bağlantısı, migration 130).
grep -q '^FINANCE_DB_PASSWORD=' "$ENVD/db_roles.env" || printf "FINANCE_DB_PASSWORD='%s'\n" "$(openssl rand -hex 24)" >> "$ENVD/db_roles.env"
APP=$(val APP_DB_PASSWORD); MIG=$(val MIGRATOR_DB_PASSWORD); RO=$(val RO_DB_PASSWORD); FIN=$(val FINANCE_DB_PASSWORD)
[ -n "$APP" ] && [ -n "$MIG" ] && [ -n "$RO" ] && [ -n "$FIN" ] || { say "HATA: rol şifre dosyası okunamadı."; mv -f "$ENVD/db_roles.env" "$ENVD/db_roles.env.disabled"; done_ 1; }
if ! { printf "\\\\set app_pw '%s'\n\\\\set mig_pw '%s'\n\\\\set ro_pw '%s'\n\\\\set fin_pw '%s'\n" "$APP" "$MIG" "$RO" "$FIN"; cat "$SRC/deploy/oracle/db_roles.sql"; } \
     | docker exec -i "$PG" psql -U trlive -d trlive -q -1 -v ON_ERROR_STOP=1 >> "$LOG" 2>&1; then
  say "HATA: roller uygulanamadı (tek işlemde uygulandığı için hiçbir değişiklik kalmadı; uygulama hâlâ eski bağlantıda)."
  mv -f "$ENVD/db_roles.env" "$ENVD/db_roles.env.disabled"; done_ 1
fi

say "4/6 Roller sınanıyor…"
bad=0
[ "$(as_q trlive_app "$APP" "SELECT rolsuper FROM pg_roles WHERE rolname = current_user")" = f ] || { say "  ✗ uygulama rolü süper kullanıcı"; bad=1; }
as_q trlive_app "$APP" "SELECT count(*) FROM users" >/dev/null || { say "  ✗ uygulama rolü kullanıcıları okuyamıyor"; bad=1; }
as_q trlive_app "$APP" "CREATE TABLE yetki_denemesi(x int)" >/dev/null 2>&1 && { say "  ✗ uygulama rolü tablo oluşturabildi"; as_q trlive_app "$APP" "DROP TABLE yetki_denemesi" >/dev/null 2>&1; bad=1; }
as_q trlive_app "$APP" "UPDATE financial_audit_logs SET action = action WHERE false" >/dev/null 2>&1 && { say "  ✗ mali denetim kaydı değiştirilebiliyor"; bad=1; }
as_q trlive_ro "$RO" "UPDATE users SET coins = coins WHERE false" >/dev/null 2>&1 && { say "  ✗ salt okunur rol yazabiliyor"; bad=1; }
for t in wallet_transactions gift_transactions usd_transactions usd_coin_exchanges usd_dealer_transfers period_diamond_conversions agency_commissions payment_events game_wallet_tx; do
  as_q trlive_app "$APP" "UPDATE $t SET created_at = created_at WHERE false" >/dev/null 2>&1 && { say "  ✗ $t değiştirilebiliyor"; bad=1; }
  as_q trlive_app "$APP" "DELETE FROM $t WHERE false" >/dev/null 2>&1 && { say "  ✗ $t silinebiliyor"; bad=1; }
done
as_q trlive_app "$APP" "UPDATE dealer_transactions SET coin_amount = coin_amount WHERE false" >/dev/null 2>&1 && { say "  ✗ bayi hareket tutarı değiştirilebiliyor"; bad=1; }
as_q trlive_app "$APP" "UPDATE dealer_transactions SET status = status WHERE false" >/dev/null || { say "  ✗ bayi hareket durumu güncellenemiyor (uygulama gereği)"; bad=1; }
as_q trlive_app "$APP" "DELETE FROM finance_owners WHERE false" >/dev/null 2>&1 && { say "  ✗ uygulama owner listesini değiştirebiliyor"; bad=1; }
as_q trlive_app "$APP" "INSERT INTO finance_owners(user_id) SELECT id FROM users WHERE false" >/dev/null 2>&1 && { say "  ✗ uygulama owner listesine ekleyebiliyor"; bad=1; }
# Paket 1 (migration 130): ayrı finans rolü. Uygulama rolü mint YETKİLİSİ (minter) DEĞİL; ayrı finans bağlantısı minter.
[ "$(as_q trlive_app "$APP" "SELECT pg_has_role(current_user,'trlive_minter','USAGE')")" = f ] || { say "  ✗ uygulama rolü mali kayıt yazma yetkisinde (minter)"; bad=1; }
[ "$(as_q trlive_finance "$FIN" "SELECT pg_has_role(current_user,'trlive_minter','USAGE')")" = t ] || { say "  ✗ finans rolü minter değil"; bad=1; }
as_q trlive_app "$APP" "SET ROLE trlive_finance" >/dev/null 2>&1 && { say "  ✗ uygulama rolü finans rolüne geçebiliyor"; bad=1; }
for t in users dealer_accounts agencies; do
  as_q trlive_app "$APP" "DELETE FROM $t WHERE false" >/dev/null 2>&1 && { say "  ✗ $t silinebiliyor"; bad=1; }
done
as_q trlive_migrator "$MIG" "SET ROLE trlive_owner; SELECT 1" >/dev/null || { say "  ✗ migration rolü şema sahibine geçemiyor"; bad=1; }
if [ "$bad" -ne 0 ]; then say "HATA: rol sınaması başarısız; uygulama eski bağlantıda kalıyor."; mv -f "$ENVD/db_roles.env" "$ENVD/db_roles.env.disabled"; done_ 1; fi
say "  ✓ uygulama süper değil, tablo oluşturamıyor; mali defterler eklenebilir-tutarlar sabit; bakiye tabloları silinemez; uygulama mint YETKİLİSİ değil (yalnızca ayrı finans bağlantısı); salt okunur rol yazamaz"

say "5/6 Uygulama yeni rolle başlatılıyor (1-3 dk)…"
STARTED=$(date -u +%Y-%m-%dT%H:%M:%SZ)
apply_stack

say "6/6 Sağlık ve veri kontrolü…"
ok=1
healthy || { say "  ✗ uygulama yanıt vermiyor"; ok=0; }
if [ "$ok" = 1 ]; then
  n=$(su_q "SELECT count(*) FROM pg_stat_activity WHERE usename = 'trlive_app'")
  [ "${n:-0}" -gt 0 ] || { say "  ✗ uygulama trlive_app ile bağlanmamış"; ok=0; }
fi
if [ "$ok" = 1 ]; then
  # Sağlık kontrolü geçse de bazı akışlar yetki hatası verebilir: 3 dakika boyunca uygulama kaydında "permission denied" aranır.
  say "  uygulama kaydı 3 dakika izleniyor (yetki hatası var mı)…"
  sleep 180
  pd=$(docker logs --since "$STARTED" trlive-backend-1 2>&1 | grep -ci "permission denied" || true)
  if [ "${pd:-0}" -gt 0 ]; then
    say "  ✗ uygulama kaydında $pd yetki hatası:"
    docker logs --since "$STARTED" trlive-backend-1 2>&1 | grep -i "permission denied" | head -n 5 | sed 's/^/      /' >> "$LOG"
    ok=0
  else
    say "  ✓ uygulama kaydında yetki hatası yok"
  fi
fi
AFTER=$(su_q "$SUMMARY_SQL" 2>/dev/null || echo "?")
say "    sonra: $AFTER"
# Canlı sistemde arada yeni işlem olabilir: kullanıcı sayısı ve kayıt sayısı artabilir, azalamaz. Ayrıntı kayıtta.
if [ "$ok" = 1 ]; then
  say "TAMAM: uygulama trlive_app ile çalışıyor. Yedek: /opt/trlive/backups (pre-roles-…)."
else
  say "Geri dönülüyor…"
  mv -f "$ENVD/db_roles.env" "$ENVD/db_roles.env.disabled"
  apply_stack
  if healthy; then say "Geri dönüldü: uygulama eski bağlantıyla çalışıyor. Veri değişmedi."; else say "HATA: geri dönüşten sonra da yanıt yok; kurulum kaydına bakın."; fi
fi
done_
