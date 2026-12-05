#!/usr/bin/env bash
# TR Live — RNNoise GERÇEK CİHAZ ölçüm kiti (tek komut).
#
# USB (veya adb tcpip) ile bağlı bir Android telefonda sonda uygulamasını çalıştırır ve şunları ölçer:
#   - CPU (süreç, /proc/<pid>/stat), RAM (VmRSS + dumpsys meminfo PSS), ısı (dumpsys thermalservice + pil sıcaklığı),
#     pil (seviye, akım), RNNoise çerçeve işlem süresi (ortalama/en uzun), süre aşımı, uzun süreli oda kararlılığı;
#   - RNNoise KAPALI temel faz ile AÇIK faz karşılaştırması (aynı oda, aynı mikrofon);
#   - --routes ile hoparlör / kablolu kulaklık / Bluetooth yollarında kancanın gördüğü biçim ve durum.
# Ses KAYDEDİLMEZ, hiçbir yere gönderilmez: oda bu bilgisayarda çalışan yerel bir LiveKit geliştirme sunucusudur.
#
# Cihaz yoksa ölçüm yapmaz, sonuç dosyası üretmez, "BLOKE" yazar ve 2 ile çıkar. Emülatörü reddeder (--allow-emulator
# ile çalışır ama rapor "EMÜLATÖR — gerçek cihaz değildir" diye etiketlenir).
#
# Kullanım (depo kökünden):
#   bash mobile/yerel/trlive_voice/tools/device_measure.sh [seçenekler]
# Seçenekler:
#   --serial S          birden çok cihaz varsa hangisi
#   --baseline-sec N    RNNoise kapalı temel faz (varsayılan 120)
#   --soak-sec N        RNNoise açık uzun süreli oda (varsayılan 900 = 15 dk)
#   --rate 48000        WebRTC ses aygıtını 48 kHz'e zorla (varsayılan: cihazın kendi hızı = uygulamadaki gibi)
#   --routes            hoparlör / kablolu kulaklık / Bluetooth adımlarını etkileşimli sor (her biri 90 s)
#   --lk-url URL        hazır bir LiveKit geliştirme sunucusu (verilmezse docker ile yerel sunucu başlatılır)
#   --lk-key K --lk-secret S   --lk-url ile birlikte: o sunucunun anahtarı
#   --apk PATH          önceden derlenmiş sonda APK'sı (verilmezse derlenir; flutter gerekir)
#   --out DIR           sonuç klasörü (varsayılan: device_results/<model>_<tarih>)
#   --allow-emulator    emülatörde de çalış (gerçek cihaz sonucu SAYILMAZ)
# Gerekenler: adb, python3; APK derlenecekse flutter; --lk-url yoksa docker.
set -uo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
PLUGIN="$(cd "$HERE/.." && pwd)"
PKG=com.trlive.trlive_voice_probe
SERIAL=""; BASELINE=120; SOAK=900; RATE=0; ROUTES=0; LK_URL=""; LK_KEY=probekey
LK_SECRET=trlive-device-probe-secret-0123456789abcdef; APK=""; OUT=""; ALLOW_EMU=0
while [ $# -gt 0 ]; do
  case "$1" in
    --serial) SERIAL="$2"; shift 2 ;;
    --baseline-sec) BASELINE="$2"; shift 2 ;;
    --soak-sec) SOAK="$2"; shift 2 ;;
    --rate) RATE="$2"; shift 2 ;;
    --routes) ROUTES=1; shift ;;
    --lk-url) LK_URL="$2"; shift 2 ;;
    --lk-key) LK_KEY="$2"; shift 2 ;;
    --lk-secret) LK_SECRET="$2"; shift 2 ;;
    --apk) APK="$2"; shift 2 ;;
    --out) OUT="$2"; shift 2 ;;
    --allow-emulator) ALLOW_EMU=1; shift ;;
    -h|--help) sed -n '2,30p' "$0"; exit 0 ;;
    *) echo "bilinmeyen seçenek: $1"; exit 64 ;;
  esac
done

blocked() { echo "BLOKE: $1"; echo "Ölçüm YAPILMADI; sonuç dosyası üretilmedi."; exit 2; }
command -v adb >/dev/null || blocked "adb bulunamadı (Android platform-tools kurun)."
command -v python3 >/dev/null || blocked "python3 bulunamadı."

# ---- cihaz seçimi ----
mapfile -t DEVS < <(adb devices | awk 'NR>1 && $2=="device" {print $1}')
if [ -n "$SERIAL" ]; then
  printf '%s\n' "${DEVS[@]}" | grep -qx "$SERIAL" || blocked "cihaz '$SERIAL' bağlı değil ya da yetkilendirilmemiş (adb devices)."
elif [ "${#DEVS[@]}" -eq 0 ]; then
  blocked "USB/ADB ile bağlı (yetkilendirilmiş) Android cihaz yok. Telefonda USB hata ayıklamayı açıp 'adb devices' ile doğrulayın."
elif [ "${#DEVS[@]}" -gt 1 ]; then
  blocked "birden çok cihaz bağlı: ${DEVS[*]} — --serial ile seçin."
else
  SERIAL="${DEVS[0]}"
fi
A() { adb -s "$SERIAL" "$@"; }
SH() { adb -s "$SERIAL" shell "$@" 2>/dev/null | tr -d '\r'; }

QEMU="$(SH getprop ro.kernel.qemu)"; HW="$(SH getprop ro.hardware)"
IS_EMU=0; { [ "$QEMU" = "1" ] || [[ "$HW" =~ ^(goldfish|ranchu)$ ]]; } && IS_EMU=1
if [ "$IS_EMU" = 1 ] && [ "$ALLOW_EMU" = 0 ]; then
  blocked "bağlı cihaz bir EMÜLATÖR ($HW). Emülatör gerçek cihaz yerine geçmez (--allow-emulator ile yalnız deneme yapılabilir)."
fi

# LiveKit istemcisi bağlanmadan önce Android'in etkin ağına bakar; trafik adb reverse ile gitse de Wi-Fi/mobil veri açık
# olmalıdır, yoksa sonda "no internet connection" ile düşer. En çok 60 s beklenir.
NET=0; for _ in $(seq 1 30); do SH dumpsys connectivity | grep -qE "Active default network: [0-9]+" && { NET=1; break; }; sleep 2; done
[ "$NET" = 1 ] || echo "UYARI: cihazda etkin ağ görülmedi. Wi-Fi ya da mobil veriyi açın (LiveKit bağlantı denetimi için gerekli; ölçüm trafiği USB'den gider). Sonda \"no internet connection\" ile düşerse neden budur."

MODEL="$(SH getprop ro.product.model)"; MAN="$(SH getprop ro.product.manufacturer)"
REL="$(SH getprop ro.build.version.release)"; SDK="$(SH getprop ro.build.version.sdk)"
ABI="$(SH getprop ro.product.cpu.abi)"
STAMP="$(date +%Y%m%d_%H%M%S)"
[ -n "$OUT" ] || OUT="device_results/$(echo "${MAN}_${MODEL}" | tr -c 'A-Za-z0-9_-' '_')_${STAMP}"
mkdir -p "$OUT"
echo "Cihaz: $MAN $MODEL · Android $REL (API $SDK) · $ABI · seri $SERIAL $( [ "$IS_EMU" = 1 ] && echo '· EMÜLATÖR')"

python3 - "$OUT/device.json" <<EOF
import json, sys
json.dump({"serial_suffix": "${SERIAL: -4}", "manufacturer": "$MAN", "model": "$MODEL", "android": "$REL", "sdk": "$SDK",
           "abi": "$ABI", "soc": "$(SH getprop ro.soc.manufacturer) $(SH getprop ro.soc.model)",
           "board": "$(SH getprop ro.board.platform)", "emulator": bool($IS_EMU),
           "mem_total_kb": "$(SH cat /proc/meminfo | awk '/MemTotal/ {print $2}')",
           "baseline_sec": $BASELINE, "soak_sec": $SOAK, "rate": $RATE, "routes": bool($ROUTES), "date": "$STAMP"},
          open(sys.argv[1], "w"), ensure_ascii=False, indent=1)
EOF
SH dumpsys media.audio_flinger > "$OUT/audio_flinger_before.txt" || true

# ---- LiveKit geliştirme sunucusu (yalnız bu bilgisayarda) ----
LK_STARTED=0
cleanup() {
  A shell dumpsys battery reset >/dev/null 2>&1 || true
  A reverse --remove tcp:7880 >/dev/null 2>&1 || true
  A reverse --remove tcp:7881 >/dev/null 2>&1 || true
  [ "$LK_STARTED" = 1 ] && docker rm -f trlive-lk-probe >/dev/null 2>&1 || true
  [ -n "${LOGCAT_PID:-}" ] && kill "$LOGCAT_PID" 2>/dev/null || true
}
trap cleanup EXIT
if [ -z "$LK_URL" ]; then
  command -v docker >/dev/null || blocked "docker yok ve --lk-url verilmedi (yerel LiveKit sunucusu başlatılamıyor)."
  CFG="{\"port\":7880,\"bind_addresses\":[\"127.0.0.1\"],\"rtc\":{\"tcp_port\":7881,\"udp_port\":7882,\"use_external_ip\":false,\"enable_loopback_candidate\":true},\"keys\":{\"$LK_KEY\":\"$LK_SECRET\"}}"
  docker rm -f trlive-lk-probe >/dev/null 2>&1 || true
  docker run -d --name trlive-lk-probe --network host -e LIVEKIT_CONFIG="$CFG" livekit/livekit-server:v1.13.11 >/dev/null \
    || blocked "LiveKit sunucusu başlatılamadı (docker)."
  LK_STARTED=1
  for i in $(seq 1 30); do curl -sf http://127.0.0.1:7880 >/dev/null && break; sleep 1; done
  A reverse tcp:7880 tcp:7880 >/dev/null && A reverse tcp:7881 tcp:7881 >/dev/null || blocked "adb reverse kurulamadı."
  LK_URL=ws://127.0.0.1:7880
fi
TOKEN="$(python3 "$HERE/lk_dev_token.py" "$LK_KEY" "$LK_SECRET" device-probe-room device-probe)"

# ---- sonda APK ----
if [ -z "$APK" ]; then
  command -v flutter >/dev/null || blocked "flutter yok ve --apk verilmedi."
  case "$ABI" in arm64-v8a) TP=android-arm64 ;; armeabi-v7a) TP=android-arm ;; x86_64) TP=android-x64 ;; *) blocked "desteklenmeyen ABI: $ABI" ;; esac
  ( cd "$PLUGIN/example" \
    && { [ -d android ] || flutter create . --platforms=android --project-name trlive_voice_probe --org com.trlive >/dev/null; } \
    && python3 "$HERE/ci_android_prep.py" android --probe >/dev/null \
    && flutter pub get >/dev/null \
    && flutter build apk --release --target-platform "$TP" --dart-define=LK_URL="$LK_URL" --dart-define=LK_TOKEN="$TOKEN" \
         --dart-define=PROBE_BASELINE_SEC="$BASELINE" --dart-define=PROBE_SOAK_SEC="$SOAK" --dart-define=PROBE_RATE="$RATE" \
         2>&1 | tail -n 3 ) || blocked "sonda APK derlenemedi."
  APK="$PLUGIN/example/build/app/outputs/flutter-apk/app-release.apk"
fi
# Yalnız test sondası paketi (uygulamanın kendisi değil) kaldırılır: başka makinede imzalanmış eski sonda kurulumu engellemesin.
A uninstall "$PKG" >/dev/null 2>&1 || true
A install -g "$APK" >/dev/null || blocked "APK kurulamadı."

# ---- çalıştır + örnekle ----
CLK="$(SH getconf CLK_TCK)"; [ -n "$CLK" ] || CLK=100
NCPU="$(SH nproc)"
A shell am force-stop "$PKG" >/dev/null 2>&1
A logcat -c
A shell dumpsys batterystats --reset >/dev/null 2>&1 || true
A logcat -v epoch -s flutter:I > "$OUT/probe_log.txt" 2>/dev/null &
LOGCAT_PID=$!
A shell am start -n "$PKG/.MainActivity" >/dev/null || blocked "sonda başlatılamadı."
echo "Sonda çalışıyor: temel ${BASELINE}s + uzun süreli oda ${SOAK}s (+ ~3 dk kontroller). Telefonu bu sürede kullanmayın."

echo "t,epoch,pid,cpu_pct_of_one_core,rss_kb,battery_level,battery_temp_c,battery_current_ua,charging,thermal_status" > "$OUT/samples.csv"
: > "$OUT/thermal.txt"; : > "$OUT/meminfo.txt"
T0=$(date +%s); PREV_J=""; PREV_T=""; LIMIT=$((BASELINE + SOAK + 600))
route_prompt() {  # $1 = ad, $2 = talimat
  echo; read -r -p ">>> [$1] $2 — hazır olunca Enter: " _ </dev/tty
  echo "$(date +%s) route_start $1" >> "$OUT/routes.txt"
  SH dumpsys audio | grep -iE "devices|input|sco|a2dp|mode" | head -n 40 > "$OUT/route_$1_dumpsys_audio.txt"
}
ROUTE_STEP=0
while :; do
  NOW=$(date +%s); T=$((NOW - T0))
  grep -q "TRLIVE_PROBE done" "$OUT/probe_log.txt" && break
  [ "$T" -gt "$LIMIT" ] && { echo "zaman aşımı"; break; }
  PID="$(SH pidof "$PKG")"
  J=""; RSS=""
  if [ -n "$PID" ]; then
    J="$(SH cat /proc/"$PID"/stat | awk '{print $14+$15}')"
    RSS="$(SH cat /proc/"$PID"/status | awk '/VmRSS/ {print $2}')"
  fi
  CPU=""
  if [ -n "$J" ] && [ -n "$PREV_J" ] && [ "$T" -gt "$PREV_T" ]; then
    CPU="$(python3 -c "print(round(($J-$PREV_J)/$CLK/($T-$PREV_T)*100,1))")"
  fi
  PREV_J="$J"; PREV_T="$T"
  BAT="$(SH dumpsys battery)"
  LVL="$(echo "$BAT" | awk -F': ' '/^  level/ {print $2}')"
  TMP="$(echo "$BAT" | awk -F': ' '/^  temperature/ {print $2/10}')"
  CHG="$(echo "$BAT" | grep -qE '^  (AC|USB|Wireless) powered: true' && echo evet || echo hayir)"
  CUR="$(SH cat /sys/class/power_supply/battery/current_now)"
  TS="$(SH dumpsys thermalservice | awk -F': ' '/Thermal Status/ {print $2; exit}')"
  echo "$T,$NOW,$PID,$CPU,$RSS,$LVL,$TMP,$CUR,$CHG,$TS" >> "$OUT/samples.csv"
  if [ $((T % 30)) -lt 5 ]; then
    { echo "### t=$T"; SH dumpsys thermalservice | sed -n '1,40p'; } >> "$OUT/thermal.txt"
    [ -n "$PID" ] && { echo "### t=$T"; SH dumpsys meminfo "$PKG" | grep -E "TOTAL|Native Heap|Dalvik Heap"; } >> "$OUT/meminfo.txt"
  fi
  if [ "$ROUTES" = 1 ] && grep -q '"name":"soak_start"' "$OUT/probe_log.txt"; then
    case "$ROUTE_STEP" in
      0) route_prompt hoparlor "Kablolu/Bluetooth kulaklık BAĞLI DEĞİL (telefon hoparlörü + dahili mikrofon)"; ROUTE_STEP=1; RS=$NOW ;;
      1) [ $((NOW - RS)) -ge 90 ] && { route_prompt kablolu "Kablolu kulaklık (mikrofonlu) TAKIN"; ROUTE_STEP=2; RS=$NOW; } ;;
      2) [ $((NOW - RS)) -ge 90 ] && { route_prompt bluetooth "Kablolu kulaklığı ÇIKARIN, Bluetooth kulaklığı BAĞLAYIN"; ROUTE_STEP=3; RS=$NOW; } ;;
      3) [ $((NOW - RS)) -ge 90 ] && { route_prompt bitis "Bluetooth kulaklığı ayırabilirsiniz"; ROUTE_STEP=4; } ;;
    esac
  fi
  sleep 5
done
sleep 2
kill "$LOGCAT_PID" 2>/dev/null; LOGCAT_PID=""
SH dumpsys batterystats "$PKG" > "$OUT/batterystats.txt" || true
SH dumpsys media.audio_flinger > "$OUT/audio_flinger_after.txt" || true

python3 "$HERE/device_report.py" "$OUT"
echo "Sonuçlar: $OUT (report.md, summary.json, samples.csv, probe_log.txt)"
