#!/usr/bin/env bash
# CI (emülatör): sonda APK'sını izinleri vererek kurar, çalıştırır, "TRLIVE_PROBE done" satırını bekler.
# Kullanım: ci_run_probe.sh <apk> <çıktı_günlüğü> [zaman_aşımı_s=300]
set -uo pipefail
APK="$1"; OUT="$2"; WAIT="${3:-300}"; PKG=com.trlive.trlive_voice_probe
adb wait-for-device
adb shell getprop ro.build.version.release
# LiveKit bağlanmadan önce Android'in etkin ağı olup olmadığına bakar ("no internet connection"); trafik adb reverse ile
# gitse de emülatör açılışından hemen sonra Wi-Fi henüz etkin değildir. Etkin varsayılan ağı en çok 120 s bekle.
for i in $(seq 1 60); do
  adb shell dumpsys connectivity 2>/dev/null | grep -qE "Active default network: [0-9]+" && { echo "ağ hazır (${i}. deneme)"; break; }
  [ "$i" = 60 ] && echo "UYARI: etkin varsayılan ağ görülmedi; sonda yine de çalıştırılıyor"
  sleep 2
done
# Farklı imzalı önceki sonda (ör. aynı işte derlenen ikinci APK) INSTALL_FAILED_UPDATE_INCOMPATIBLE verir: önce kaldır.
adb uninstall "$PKG" >/dev/null 2>&1 || true
adb install -g "$APK" || exit 1
# Yerel LiveKit geliştirme sunucusu: sinyal (7880) ve ICE/TCP (7881) emülatörün 127.0.0.1'ine bağlanır.
adb reverse tcp:7880 tcp:7880 && adb reverse tcp:7881 tcp:7881 || exit 1
adb shell am force-stop "$PKG" 2>/dev/null || true
adb logcat -c
adb shell am start -n "$PKG/.MainActivity" || exit 1
for i in $(seq 1 "$WAIT"); do
  adb logcat -d -s flutter:I > "$OUT" 2>/dev/null
  grep -q "TRLIVE_PROBE done" "$OUT" && break
  sleep 1
done
adb logcat -d > "${OUT%.log}_full.log" 2>/dev/null || true
grep "TRLIVE_PROBE" "$OUT" | sed 's/^.*TRLIVE_PROBE /TRLIVE_PROBE /'
grep -q 'TRLIVE_PROBE done {"result":"PASS"' "$OUT" && { echo "SONDA: PASS (EMÜLATÖR)"; exit 0; }
echo "SONDA: FAIL veya zaman aşımı"
PID="$(adb shell pidof "$PKG" | tr -d '\r')"
echo "--- süreç: ${PID:-ÖLÜ (çalışmıyor)}"
echo "--- çökme tamponu"
adb logcat -d -b crash 2>/dev/null | tail -n 80
if [ -n "$PID" ]; then
  echo "--- uygulama süreci günlüğü (son 120 satır, flutter hariç)"
  grep -E "^[0-9-]+ [0-9:.]+ +$PID " "${OUT%.log}_full.log" | grep -v " flutter " | tail -n 120
  echo "--- tüm iş parçacıklarının yığını (debuggerd -b, root)"
  adb root >/dev/null 2>&1; sleep 3; adb wait-for-device
  adb shell debuggerd -b "$PID" 2>&1 | grep -vE "^\s*$" | grep -E '^"|^  (native: )?#|at |- waiting|- locked|trlive|sysTid' | head -n 400
fi
echo "--- LiveKit sunucu günlüğü (son 60 satır)"
docker logs lk 2>&1 | tail -n 60 || true
exit 1
