#!/usr/bin/env bash
# CI (emülatör): şifreli hediye, çerçeve ve efekt dosyaları gerçek Android'de oynuyor mu (tools/sifreli_oynatma.dart).
# Kullanım: ci_sifreli_oynatma.sh <deneme_apk> <çıktı_klasörü>
set -uo pipefail
APK="$1"; OUT="${2:-kurulum_testi}"; PKG=com.trlive.tr_live
mkdir -p "$OUT"
adb() { timeout 120 adb "$@"; }
bitti() { echo "ŞİFRELİ OYNATMA: $*"; [ "$1" = GEÇTİ ]; exit $?; }

# Önceki denemenin güncellemesinden kalan sistem bildirimi (MY_PACKAGE_REPLACED) henüz dağıtılmamış olabilir. Şimdi kaldırılırsa
# Android onu silinmiş kuruluma iletir ve o süreç, uygulama kodu başlamadan çöker. Önce bildirim kuyruğu boşalsın.
adb shell am wait-for-broadcast-idle >/dev/null 2>&1 || true
adb uninstall "$PKG" >/dev/null 2>&1 || true
KURULUM="$(adb install "$APK" 2>&1)"
case "$KURULUM" in *Success*) ;; *) echo "$KURULUM"; bitti "KALDI (kurulamadı)" ;; esac
adb logcat -c
echo "başlatma: $(date -u +%T)"; adb shell am start -W -n "$PKG/.MainActivity" 2>&1 | tr -d '\r'
for _ in $(seq 1 75); do
  sleep 2
  adb logcat -d -s flutter > "$OUT/6_sifreli.txt" 2>/dev/null
  grep -q "SIFRELI OYNATMA:" "$OUT/6_sifreli.txt" && break
done
adb exec-out screencap -p > "$OUT/6_ekran.png" 2>/dev/null || true
adb logcat -d -b crash > "$OUT/6_crash.txt" 2>/dev/null || true
sed -n 's/^.*SIFRELI/SIFRELI/p' "$OUT/6_sifreli.txt"
if grep -q "$PKG" "$OUT/6_crash.txt"; then
  head -60 "$OUT/6_crash.txt"
  # Hangi işlem çöktü, onu kim ne için başlattı: denemeyi koşan işlemin kimliği ve sistemin paketle ilgili satırları.
  echo "--- denemeyi koşan işlem"; grep -m3 "SIFRELI" "$OUT/6_sifreli.txt"
  echo "--- sistem kaydı"; adb logcat -d -v time 2>/dev/null | grep -E "ActivityManager|ActivityTaskManager|PackageManager|PackageInstaller|installd|Zygote" | grep -E "$PKG|trlive" | head -80
  bitti "KALDI (çökme)"
fi
# Şifreli dosya açılamayınca uygulama düz kopyayla oynatır; burada bu, denemenin kalmasıdır.
if grep -n "şifreli açılamadı" -A3 "$OUT/6_sifreli.txt"; then bitti "KALDI (düz kopyaya düşüldü)"; fi
grep -q "SIFRELI OYNATMA: GEÇTİ" "$OUT/6_sifreli.txt" || { tail -n 40 "$OUT/6_sifreli.txt"; bitti KALDI; }
bitti GEÇTİ
