#!/usr/bin/env bash
# Derlenmiş APK'nın doğrulaması (CI). Biri tutmazsa çıkış kodu 1 ve APK yüklenmez.
#  - APK imzası geçerli (v2), TEK imzalayan var, imzalayan sertifika beklenen kalıcı anahtarınki, debug sertifikası değil
#  - paket kimliği com.trlive.tr_live, sürüm adı/kodu pubspec.yaml ile aynı, APK debuggable değil
#  - istenen ABI'lerin yerel kodu var (TAM_ABI=1 ise başka mimari yok)
#  - hata ayıklama sembolleri, anahtar dosyaları ya da key.properties APK'nın İÇİNDE değil
#
# Kullanım: apk_dogrula.sh <apk> <beklenen_sertifika_sha256> <sürüm_adı> <sürüm_kodu> [abi ...]   (abi öntanımlı: arm64-v8a)
# Ortam: ANDROID_HOME; isteğe bağlı PAKET (öntanımlı com.trlive.tr_live), RAPOR (imza raporu yolu).
set -euo pipefail

hata() { echo "::error::$*"; exit 1; }
[ $# -ge 4 ] || hata "kullanım: apk_dogrula.sh <apk> <sertifika_sha256> <sürüm_adı> <sürüm_kodu> [abi ...]"
APK="$1"; BEKLENEN="$(printf '%s' "$2" | tr -d ': \r\n' | tr 'a-f' 'A-F')"; VNAME="$3"; VCODE="$4"; shift 4
ABILER=("$@"); [ ${#ABILER[@]} -gt 0 ] || ABILER=(arm64-v8a)
PAKET="${PAKET:-com.trlive.tr_live}"
[ -f "$APK" ] || hata "APK yok: $APK"
[ -n "$BEKLENEN" ] || hata "beklenen sertifika parmak izi boş"
BT="$(ls -d "${ANDROID_HOME:?}"/build-tools/* | sort -V | tail -1)"
RAPOR="${RAPOR:-$(dirname "$APK")/imza-dogrulama.txt}"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT

"$BT/apksigner" verify --verbose --print-certs "$APK" > "$RAPOR" || hata "apksigner doğrulaması başarısız"
# Günlüğe yalnız açık imza bilgisi yazılır (doğrulama satırları, sertifika DN ve özetleri; anahtar/şifre değil). Her
# durumda yazılır: apksigner'ın satır biçimi sürüme göre değişirse günlükten görülebilsin.
echo "apksigner $(basename "$BT"):"
grep -E '^(Verifies|Verified using|Number of signers)|certificate (DN|SHA-256 digest):' "$RAPOR" | sed 's/^/  /' || true
grep -q '^Verifies$' "$RAPOR" || hata "APK imzası doğrulanmadı"
grep -q 'Verified using v2 scheme (APK Signature Scheme v2): true' "$RAPOR" || hata "v2 imzası yok"

# İmzalayanlar APK imza bloğundan doğrudan okunur (apk_imzalayan.py): apksigner'ın metin biçimine bağlı kalınmaz.
# Kriptografik doğrulamayı yukarıdaki apksigner yaptı; burada KİMİN imzaladığı denetlenir.
IMZALAYANLAR="$(python3 "$(dirname "$0")/apk_imzalayan.py" "$APK")" || hata "imza bloğu okunamadı"
echo "imza bloğu (şema sıra sertifika-SHA-256):"; printf '%s\n' "$IMZALAYANLAR" | sed 's/^/  /'
V2_SAYI="$(printf '%s\n' "$IMZALAYANLAR" | awk '$1=="v2"' | grep -c . || true)"
OZETLER="$(printf '%s\n' "$IMZALAYANLAR" | awk 'NF==3 {print $3}' | sort -u)"
IMZALAYAN="$(printf '%s\n' "$OZETLER" | grep -c . || true)"
[ "$V2_SAYI" = 1 ] || hata "v2 imza bloğunda tek imzalayan bekleniyordu, bulunan: $V2_SAYI"
[ "$IMZALAYAN" = 1 ] || hata "tek imzalayan sertifika bekleniyordu, bulunan: $IMZALAYAN"
# apksigner'ın kendi sayımı ve özetleri (yazdıysa) imza bloğuyla aynı olmalı.
SAYI_SATIRI="$(sed -n 's/^Number of signers: *\([0-9][0-9]*\).*/\1/p' "$RAPOR" | head -1 || true)"
if [ -n "$SAYI_SATIRI" ] && [ "$SAYI_SATIRI" != 1 ]; then hata "tek imzalayan bekleniyordu, apksigner: $SAYI_SATIRI"; fi
# Satır biçimi sürüme göre: "Signer #1 …", "Signer (minSdkVersion=…) …" ya da (apksigner 37) "V2 Signer: …".
AS_OZET="$(grep -E '^(V[0-9.]+ )?Signer.*certificate SHA-256 digest:' "$RAPOR" | sed 's/.*digest: *//' | tr -d ': \r' | tr 'a-f' 'A-F' | sort -u || true)"
if [ -n "$AS_OZET" ] && [ "$AS_OZET" != "$OZETLER" ]; then hata "apksigner ile imza bloğu farklı imzalayan gösteriyor"; fi
if grep -q 'CN=Android Debug' "$RAPOR"; then hata "APK debug sertifikasıyla imzalanmış"; fi
APK_CERT="$OZETLER"
[ "$APK_CERT" = "$BEKLENEN" ] || hata "imzalayan sertifika beklenen anahtarınki değil (APK: $APK_CERT, beklenen: $BEKLENEN)"

"$BT/aapt2" dump badging "$APK" > "$TMP/badging.txt"
PKG_LINE="$(grep -m1 '^package:' "$TMP/badging.txt" || true)"
[ -n "$PKG_LINE" ] || hata "aapt2 çıktısında paket satırı yok"
case "$PKG_LINE" in *"name='$PAKET'"*) ;; *) hata "paket kimliği $PAKET değil: $PKG_LINE";; esac
case "$PKG_LINE" in *"versionName='$VNAME'"*) ;; *) hata "sürüm adı $VNAME değil: $PKG_LINE";; esac
case "$PKG_LINE" in *"versionCode='$VCODE'"*) ;; *) hata "sürüm kodu $VCODE değil: $PKG_LINE";; esac
if grep -q '^application-debuggable' "$TMP/badging.txt"; then hata "APK debuggable"; fi
NATIVE="$(grep -m1 '^native-code:' "$TMP/badging.txt" || true)"
for abi in "${ABILER[@]}"; do
  case "$NATIVE" in *"'$abi'"*) ;; *) hata "$abi yerel kodu yok ($NATIVE)";; esac
done

unzip -Z1 "$APK" > "$TMP/liste.txt"
# TAM_ABI=1: istenen ABI'lerden BAŞKA yerel kod da olmamalı (yarım mimari = o telefonda açılışta çökme + boş yere boyut).
if [ "${TAM_ABI:-0}" = 1 ]; then
  for abi in $(sed -n 's#^lib/\([^/]*\)/.*#\1#p' "$TMP/liste.txt" | sort -u); do
    case " ${ABILER[*]} " in *" $abi "*) ;; *) hata "istenmeyen mimari APK'da: lib/$abi";; esac
  done
fi
if grep -Eiq '\.symbols$|(^|/)semboller/' "$TMP/liste.txt"; then hata "APK içinde hata ayıklama sembolü var"; fi
if grep -Eiq '\.(jks|keystore|p12)$|(^|/)key\.properties$' "$TMP/liste.txt"; then hata "APK içinde anahtar dosyası var"; fi

# Arayüz görselleri şifreli olmalı (tools/asset_cipher): APK'yı açan biri düz görsel bulmamalı. Her dosya 'TRLA' ile başlar.
GORSEL="$(grep -E '^assets/flutter_assets/assets/(images|figma)/' "$TMP/liste.txt" || true)"
[ -n "$GORSEL" ] || hata "APK'da arayüz görseli bulunamadı (assets/images, assets/figma)"
DUZ=0; SAY=0
while IFS= read -r f; do
  SAY=$((SAY + 1))
  [ "$(unzip -p "$APK" "$f" | head -c 4)" = "TRLA" ] || { echo "  şifresiz: $f"; DUZ=$((DUZ + 1)); }
done <<< "$GORSEL"
[ "$DUZ" = 0 ] || hata "$DUZ arayüz görseli APK'da şifresiz"
echo "arayüz görselleri: $SAY dosyanın tamamı şifreli"
# Hediye / çerçeve / giriş efekti animasyonları APK'ya konmaz: sunucudan oturumla gelir.
if grep -Eiq '\.(svga|vap)$|^assets/flutter_assets/assets/animations/.+\.(mp4|json|webp)$' "$TMP/liste.txt"; then hata "APK içinde animasyon varlığı var (sunucudan gelmeli)"; fi

echo "APK doğrulandı: $PAKET $VNAME ($VCODE) · ABI: ${ABILER[*]} · imzalayan sertifika SHA-256: $APK_CERT"
