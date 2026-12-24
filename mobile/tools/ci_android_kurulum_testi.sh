#!/usr/bin/env bash
# CI (emülatör): kalıcı imzalı release APK'nın kurulum / güncelleme davranışını sınar.
#  1) Temiz kurulum başarılı olmalı.
#  2) Uygulama açılmalı ve ~20 s sonra süreç hâlâ yaşıyor olmalı (Flutter/Dart çökmesi, yerel çökme yok).
#  3) AYNI anahtarla imzalı APK'nın üzerine kurulumu (adb install -r = güncelleme) başarılı olmalı.
#  4) FARKLI anahtarla imzalı aynı paket INSTALL_FAILED_UPDATE_INCOMPATIBLE ile REDDEDİLMELİ.
#     (Her derlemede yeni debug anahtarı üretildiğinde kullanıcıların yaşadığı sorun budur; 3 ve 4 birlikte
#      "aynı anahtar → güncellenir, başka anahtar → güncellenmez" sözleşmesini kanıtlar.)
# Kullanım: ci_android_kurulum_testi.sh <apk_A> <apk_A_ayni_anahtar_kopya> <apk_B_baska_anahtar> <çıktı_klasörü>
# Bu betik gerçek telefonu temsil ETMEZ: emülatör (x86_64) üzerinde yalnız paket yöneticisi davranışını ve açılışı sınar.
set -uo pipefail
APK_A="$1"; APK_A2="$2"; APK_B="$3"; OUT="${4:-kurulum_testi}"
PKG=com.trlive.tr_live
mkdir -p "$OUT"
HATA=0
adim() { echo; echo "=== $*"; }
kotu() { echo "BAŞARISIZ: $*"; HATA=1; }
# Emülatör kapanırsa adb sonsuza kadar bekler; süre sınırı olmazsa hata, iş 75 dakikada iptal olana dek görünmez.
adb() { timeout 120 adb "$@"; }

adb wait-for-device
echo "Android: $(adb shell getprop ro.build.version.release | tr -d '\r') · ABI: $(adb shell getprop ro.product.cpu.abi | tr -d '\r')"
adb uninstall "$PKG" >/dev/null 2>&1 || true

adim "1) Temiz kurulum"
if adb install "$APK_A" 2>&1 | tee "$OUT/1_kurulum.txt" | grep -q '^Success'; then echo "Tamam"; else kotu "ilk kurulum"; fi

adim "2) Açılış ve 20 s yaşam"
adb logcat -c
timeout 600 adb logcat > "$OUT/2_logcat.txt" 2>/dev/null & # canlı kayıt: emülatör kapansa da son satırlar kalır
KAYIT=$!
adb shell am start -W -n "$PKG/.MainActivity" 2>&1 | tee "$OUT/2_acilis.txt"
CANLI=0
for i in $(seq 1 20); do
  sleep 1
  PID="$(timeout 10 adb shell pidof "$PKG" 2>/dev/null | tr -d '\r')"
  [ -n "$PID" ] && CANLI=$((CANLI + 1))
done
kill "$KAYIT" 2>/dev/null; wait "$KAYIT" 2>/dev/null
if ! timeout 20 adb shell true >/dev/null 2>&1; then
  kotu "uygulama açıldıktan sonra emülatör kapandı ya da yanıt vermiyor (${CANLI}/20 örnekte canlıydı)"
  if pgrep -f qemu-system >/dev/null; then echo "Emülatör işlemi duruyor."; else echo "Emülatör işlemi yok (çöktü)."; fi
  echo "--- son kayıtlar"; tail -n 40 "$OUT/2_logcat.txt"
  echo; echo "KURULUM TESTİ: BAŞARISIZ"; exit 1
fi
PID="$(adb shell pidof "$PKG" 2>/dev/null | tr -d '\r')"
adb logcat -d -b crash > "$OUT/2_crash.txt" 2>/dev/null || true
adb exec-out screencap -p > "$OUT/2_ekran.png" 2>/dev/null || true
echo "Çizim motoru: $(grep -om1 "Impeller rendering backend ([^)]*)" "$OUT/2_logcat.txt" || echo "Skia") · ekran görüntüsü: $(wc -c < "$OUT/2_ekran.png") bayt"
if [ -z "$PID" ]; then kotu "uygulama süreci 20 s sonunda yaşamıyor"; else echo "Süreç yaşıyor (pid $PID; ${CANLI}/20 örnekte canlı)"; fi
# Çökme: Java "FATAL EXCEPTION ... Process: <paket>", yerel çökme ">>> <paket> <<<" ya da çökme tamponunda paket adı.
if grep -A2 "FATAL EXCEPTION" "$OUT/2_logcat.txt" | grep -q "Process: $PKG"; then kotu "Java çökmesi (FATAL EXCEPTION) bu pakette"; fi
if grep -q ">>> $PKG <<<" "$OUT/2_logcat.txt"; then kotu "yerel çökme (tombstone) bu pakette"; fi
if grep -q "$PKG" "$OUT/2_crash.txt" 2>/dev/null; then kotu "çökme tamponunda bu paket var"; fi
# Yakalanmamış Dart hataları süreci düşürmez (emülatörde sunucuya ulaşılamaması gibi); sayılır ve gösterilir, hata sayılmaz.
DART_HATA="$(grep -c "Unhandled Exception" "$OUT/2_logcat.txt" 2>/dev/null || true)"
echo "Yakalanmamış Dart hatası satırı: ${DART_HATA:-0} (bilgi)"
[ "${DART_HATA:-0}" != 0 ] && grep -n "Unhandled Exception" -A3 "$OUT/2_logcat.txt" | head -n 30

adim "3) Aynı anahtarla güncelleme (adb install -r)"
ILK1="$(adb shell dumpsys package "$PKG" 2>/dev/null | grep -m1 firstInstallTime | tr -d '\r ')"
if adb install -r "$APK_A2" 2>&1 | tee "$OUT/3_guncelleme.txt" | grep -q '^Success'; then
  ILK2="$(adb shell dumpsys package "$PKG" 2>/dev/null | grep -m1 firstInstallTime | tr -d '\r ')"
  # firstInstallTime değişmediyse paket kaldırılıp yeniden kurulmamış, GÜNCELLENMİŞTİR (uygulama verisi silinmez).
  if [ -n "$ILK1" ] && [ "$ILK1" = "$ILK2" ]; then echo "Tamam: kaldırmadan üzerine kuruldu ($ILK2)"; else kotu "güncelleme yerine yeniden kurulum ($ILK1 → $ILK2)"; fi
else
  kotu "aynı anahtarla güncelleme reddedildi"
fi

adim "4) Başka anahtarla imzalı aynı paket REDDEDİLMELİ"
adb install -r "$APK_B" > "$OUT/4_baska_anahtar.txt" 2>&1
cat "$OUT/4_baska_anahtar.txt"
if grep -q "INSTALL_FAILED_UPDATE_INCOMPATIBLE" "$OUT/4_baska_anahtar.txt"; then
  echo "Tamam: imza uyuşmazlığı beklendiği gibi reddedildi"
else
  kotu "başka anahtarla imzalı paket reddedilmedi (ya da farklı bir hata verdi)"
fi

adim "5) Kurulu paketin imzası hâlâ A anahtarı"
adb shell dumpsys package "$PKG" 2>/dev/null | grep -E "versionName|versionCode|signatures|apkSigningVersion" | head -n 8 | tee "$OUT/5_paket.txt"

echo
if [ "$HATA" = 0 ]; then echo "KURULUM TESTİ: GEÇTİ (EMÜLATÖR — gerçek cihaz değil)"; exit 0; fi
echo "KURULUM TESTİ: BAŞARISIZ"; exit 1
