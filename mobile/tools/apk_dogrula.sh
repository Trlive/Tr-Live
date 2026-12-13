#!/usr/bin/env bash
# Derlenmiş APK'nın doğrulaması (CI). Biri tutmazsa çıkış kodu 1 ve APK yüklenmez.
#  - APK imzası geçerli (v2), TEK imzalayan var, imzalayan sertifika beklenen kalıcı anahtarınki, debug sertifikası değil
#  - paket kimliği com.trlive.tr_live, sürüm adı/kodu pubspec.yaml ile aynı, APK debuggable değil
#  - istenen ABI'lerin yerel kodu var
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
# İmza satırları yalnız açık sertifika bilgisidir (DN, özet); hata ayıklama için günlüğe yazılabilir.
imza_ozeti() { grep -E '^(Verifies|Verified using|Number of signers|Signer)' "$RAPOR" | grep -v 'public key' || true; }
grep -q '^Verifies$' "$RAPOR" || { imza_ozeti; hata "APK imzası doğrulanmadı"; }
grep -q 'Verified using v2 scheme (APK Signature Scheme v2): true' "$RAPOR" || { imza_ozeti; hata "v2 imzası yok"; }
# apksigner sürümüne göre imzalayan satırı "Signer #1 certificate ..." ya da (v3.1 / SDK aralıklı)
# "Signer (minSdkVersion=…, maxSdkVersion=…) certificate ..." biçimindedir. İkisi de okunur; aynı sertifika
# birden çok aralıkta listelenebildiği için FARKLI sertifika özetleri sayılır. Tek imzalayan şartı aynen geçerli.
SAYI_SATIRI="$(sed -n 's/^Number of signers: *\([0-9][0-9]*\).*/\1/p' "$RAPOR" | head -1)"
OZETLER="$(grep -E '^Signer.* certificate SHA-256 digest:' "$RAPOR" | sed 's/.*digest: *//' | tr -d ': \r' | tr 'a-f' 'A-F' | sort -u)"
IMZALAYAN="$(printf '%s\n' "$OZETLER" | grep -c . || true)"
if [ -n "$SAYI_SATIRI" ] && [ "$SAYI_SATIRI" != 1 ]; then imza_ozeti; hata "tek imzalayan bekleniyordu, apksigner: $SAYI_SATIRI"; fi
[ "$IMZALAYAN" = 1 ] || { imza_ozeti; hata "tek imzalayan sertifika bekleniyordu, bulunan: $IMZALAYAN"; }
if grep -q 'CN=Android Debug' "$RAPOR"; then hata "APK debug sertifikasıyla imzalanmış"; fi
APK_CERT="$OZETLER"
[ "$APK_CERT" = "$BEKLENEN" ] || hata "imzalayan sertifika beklenen anahtarınki değil (APK: $APK_CERT, beklenen: $BEKLENEN)"

"$BT/aapt2" dump badging "$APK" > "$TMP/badging.txt"
PKG_LINE="$(grep -m1 '^package:' "$TMP/badging.txt")"
case "$PKG_LINE" in *"name='$PAKET'"*) ;; *) hata "paket kimliği $PAKET değil: $PKG_LINE";; esac
case "$PKG_LINE" in *"versionName='$VNAME'"*) ;; *) hata "sürüm adı $VNAME değil: $PKG_LINE";; esac
case "$PKG_LINE" in *"versionCode='$VCODE'"*) ;; *) hata "sürüm kodu $VCODE değil: $PKG_LINE";; esac
if grep -q '^application-debuggable' "$TMP/badging.txt"; then hata "APK debuggable"; fi
NATIVE="$(grep -m1 '^native-code:' "$TMP/badging.txt" || true)"
for abi in "${ABILER[@]}"; do
  case "$NATIVE" in *"'$abi'"*) ;; *) hata "$abi yerel kodu yok ($NATIVE)";; esac
done

unzip -Z1 "$APK" > "$TMP/liste.txt"
if grep -Eiq '\.symbols$|(^|/)semboller/' "$TMP/liste.txt"; then hata "APK içinde hata ayıklama sembolü var"; fi
if grep -Eiq '\.(jks|keystore|p12)$|(^|/)key\.properties$' "$TMP/liste.txt"; then hata "APK içinde anahtar dosyası var"; fi

echo "APK doğrulandı: $PAKET $VNAME ($VCODE) · ABI: ${ABILER[*]} · imzalayan sertifika SHA-256: $APK_CERT"
