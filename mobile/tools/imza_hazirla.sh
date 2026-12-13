#!/usr/bin/env bash
# CI: kalıcı imza anahtarını YALNIZ bu derleme için hazırlar. Şifre hiçbir yere yazdırılmaz.
#
# Kalıcı anahtar = depodaki şifreli .github/signing/upload.jks.enc + GitHub gizli değeri KEYSTORE_PASSWORD ("İmza anahtarı
# oluştur" iş akışı bir kez üretir). Biri eksikse APK ÜRETİLMEZ: debug ya da geçici anahtara düşülmez; eksikler ve tek
# seferlik adımlar iş özetine yazılır.
#
# Ortam: KEYSTORE_PASSWORD, GITHUB_WORKSPACE, GITHUB_ENV, GITHUB_STEP_SUMMARY, RUNNER_TEMP; isteğe bağlı VARSAYILAN
#        (varsayılan dal, öntanımlı main: anahtar dosyası derlenen dalda yoksa oradan okunur).
# Çalışma klasörü: Flutter projesi (mobile/).
# Çıktı: android/app/upload-keystore.jks ve android/key.properties (ikisi de android/.gitignore'da; iş sonunda silinir),
#        GITHUB_ENV: TRLIVE_IMZA_ZORUNLU=1 (Gradle anahtarsız derlemeyi reddeder), IMZA_SERTIFIKA_SHA256=<büyük harf hex>.
set -euo pipefail

: "${GITHUB_WORKSPACE:?}" "${GITHUB_ENV:?}" "${RUNNER_TEMP:?}"
OZET="${GITHUB_STEP_SUMMARY:-/dev/null}"
VARSAYILAN="${VARSAYILAN:-main}"
ENC="$GITHUB_WORKSPACE/.github/signing/upload.jks.enc"
PIN="$GITHUB_WORKSPACE/.github/signing/upload.cert.sha256"

if [ ! -f "$ENC" ] && git -C "$GITHUB_WORKSPACE" fetch -q --depth=1 origin "$VARSAYILAN" 2>/dev/null \
   && git -C "$GITHUB_WORKSPACE" cat-file -e "FETCH_HEAD:.github/signing/upload.jks.enc" 2>/dev/null; then
  ENC="$RUNNER_TEMP/upload.jks.enc"
  git -C "$GITHUB_WORKSPACE" show "FETCH_HEAD:.github/signing/upload.jks.enc" > "$ENC"
  if git -C "$GITHUB_WORKSPACE" cat-file -e "FETCH_HEAD:.github/signing/upload.cert.sha256" 2>/dev/null; then
    PIN="$RUNNER_TEMP/upload.cert.sha256"
    git -C "$GITHUB_WORKSPACE" show "FETCH_HEAD:.github/signing/upload.cert.sha256" > "$PIN"
  fi
  echo "Anahtar dosyası '$VARSAYILAN' dalından okundu."
fi

DOSYA=hayir; [ -f "$ENC" ] && DOSYA=evet
SIFRE=hayir; [ -n "${KEYSTORE_PASSWORD:-}" ] && SIFRE=evet
if [ "$DOSYA" != evet ] || [ "$SIFRE" != evet ]; then
  {
    echo "### APK üretilmedi: kalıcı imza anahtarı yok"
    echo "- \`KEYSTORE_PASSWORD\` gizli değeri: **$SIFRE**"
    echo "- Şifreli anahtar dosyası \`.github/signing/upload.jks.enc\`: **$DOSYA**"
    echo ""
    echo "Debug ya da geçici bir anahtarla APK üretilmez (her derlemede imza değişir, telefona güncelleme olarak kurulamaz)."
    echo "Bir kez yapılacaklar:"
    echo "1. Settings → Secrets and variables → Actions → New repository secret. Ad: \`KEYSTORE_PASSWORD\`."
    echo "   Değer: parola yöneticisiyle üretilmiş, en az 16 karakterli rastgele şifre. Şifreyi parola yöneticisine ve kâğıda yazın."
    echo "2. Actions → \"İmza anahtarı oluştur\" → Run workflow (main dalı)."
    echo "3. Actions → \"Build Android APK\" → Run workflow."
  } >> "$OZET"
  echo "::error::Kalıcı imza anahtarı yok (KEYSTORE_PASSWORD: $SIFRE, şifreli dosya: $DOSYA). APK üretilmedi; debug anahtarı kullanılmaz."
  exit 1
fi

KS="android/app/upload-keystore.jks"
if ! openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -in "$ENC" -out "$KS" -pass env:KEYSTORE_PASSWORD 2>/dev/null \
   || ! keytool -list -keystore "$KS" -alias upload -storepass:env KEYSTORE_PASSWORD >/dev/null 2>&1; then
  rm -f "$KS"
  echo "::error::Anahtar dosyası açılamadı: KEYSTORE_PASSWORD, anahtar oluşturulurken kullanılan şifreyle aynı değil."
  echo "- Anahtar açılamadı: \`KEYSTORE_PASSWORD\` anahtarı oluşturan şifreyle aynı değil (\"İmza anahtarı oluştur\" doğrulama modu ile denetleyin)." >> "$OZET"
  exit 1
fi
CERT="$(keytool -list -v -keystore "$KS" -alias upload -storepass:env KEYSTORE_PASSWORD \
  | grep -m1 'SHA256:' | sed 's/.*SHA256: //' | tr -d ': \r' | tr 'a-f' 'A-F')"
[ -n "$CERT" ] || { echo "::error::Sertifika parmak izi okunamadı"; exit 1; }
if [ -f "$PIN" ]; then
  BEKLENEN="$(tr -d ': \r\n' < "$PIN" | tr 'a-f' 'A-F')"
  if [ "$BEKLENEN" != "$CERT" ]; then
    rm -f "$KS"
    echo "::error::Anahtar, sabitlenmiş parmak iziyle (.github/signing/upload.cert.sha256) aynı değil. Anahtar dosyası değiştirilmiş olabilir; APK üretilmedi."
    exit 1
  fi
  echo "Anahtar parmak izi sabitlenmiş değerle aynı."
else
  echo "::warning::.github/signing/upload.cert.sha256 yok: parmak izi sabitlenmemiş (\"İmza anahtarı oluştur\" doğrulama modu ekler)."
fi

# key.properties: Java .properties biçiminde \ kaçış karakteridir; baştaki boşluk korunmalı.
python3 - <<'PY'
import os, pathlib
pw = os.environ["KEYSTORE_PASSWORD"].replace("\\", "\\\\")
if pw[:1] in (" ", "\t"):
    pw = "\\" + pw
pathlib.Path("android/key.properties").write_text(
    f"storeFile=upload-keystore.jks\nstorePassword={pw}\nkeyAlias=upload\nkeyPassword={pw}\n", encoding="utf-8")
os.chmod("android/key.properties", 0o600)
PY
chmod 600 "$KS"
{
  echo "TRLIVE_IMZA_ZORUNLU=1"
  echo "IMZA_SERTIFIKA_SHA256=$CERT"
} >> "$GITHUB_ENV"
echo "Kalıcı anahtar hazır (sertifika SHA-256: $CERT)."
