#!/usr/bin/env bash
# CI (emülatör): sonda APK'sını izinleri vererek kurar, çalıştırır, "TRLIVE_PROBE done" satırını bekler.
# Kullanım: ci_run_probe.sh <apk> <çıktı_günlüğü>
set -uo pipefail
APK="$1"; OUT="$2"; PKG=com.trlive.trlive_voice_probe
adb wait-for-device
adb shell getprop ro.build.version.release
adb install -r -g "$APK" || exit 1
# Yerel LiveKit geliştirme sunucusu: sinyal (7880) ve ICE/TCP (7881) emülatörün 127.0.0.1'ine bağlanır.
adb reverse tcp:7880 tcp:7880 && adb reverse tcp:7881 tcp:7881 || exit 1
adb logcat -c
adb shell am start -n "$PKG/.MainActivity" || exit 1
for i in $(seq 1 240); do
  adb logcat -d -s flutter:I > "$OUT" 2>/dev/null
  grep -q "TRLIVE_PROBE done" "$OUT" && break
  sleep 1
done
adb logcat -d > "${OUT%.log}_full.log" 2>/dev/null || true
grep "TRLIVE_PROBE" "$OUT" | sed 's/^.*TRLIVE_PROBE /TRLIVE_PROBE /'
grep -q 'TRLIVE_PROBE done {"result":"PASS"' "$OUT" && { echo "SONDA: PASS (EMÜLATÖR)"; exit 0; }
echo "SONDA: FAIL veya zaman aşımı"
grep -E "trlive|TrliveVoice|AndroidRuntime|FATAL|ICE|Ice" "${OUT%.log}_full.log" | tail -n 60
echo "--- LiveKit sunucu günlüğü (son 60 satır)"
docker logs lk 2>&1 | tail -n 60 || true
exit 1
