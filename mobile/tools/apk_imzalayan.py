#!/usr/bin/env python3
"""APK imza bloğundaki imzalayan sertifikaları okur (yalnız okuma; imzayı DOĞRULAMAZ).

İmzanın kriptografik doğrulaması `apksigner verify` ile yapılır. Bu araç, apksigner'ın sürüme göre değişebilen
metin çıktısına bağlı kalmadan, imza bloğunda kayıtlı imzalayanları ve sertifikalarının SHA-256 özetini verir.
Biçim: https://source.android.com/docs/security/features/apksigning/v2 (v3 ve v3.1 aynı yerleşimi kullanır).

Çıktı (her satır): <şema> <imzalayan_sırası> <sertifika_sha256_büyük_harf>
Çıkış kodu: 0 = okundu, 2 = imza bloğu yok / bozuk.
"""
import hashlib
import struct
import sys

SEMALAR = {0x7109871A: "v2", 0xF05368C0: "v3", 0x1B93AD61: "v3.1"}
SIHIR = b"APK Sig Block 42"
EOCD_IMZA = b"PK\x05\x06"


class ImzaHatasi(Exception):
    pass


def _parcalar(veri):
    """uint32 uzunluk önekli dizinin öğelerini verir."""
    i = 0
    while i < len(veri):
        if i + 4 > len(veri):
            raise ImzaHatasi("uzunluk öneki kesik")
        (n,) = struct.unpack_from("<I", veri, i)
        i += 4
        if i + n > len(veri):
            raise ImzaHatasi("öğe sınır dışında")
        yield veri[i:i + n]
        i += n


def _tek_parca(veri, i):
    if i + 4 > len(veri):
        raise ImzaHatasi("uzunluk öneki kesik")
    (n,) = struct.unpack_from("<I", veri, i)
    if i + 4 + n > len(veri):
        raise ImzaHatasi("öğe sınır dışında")
    return veri[i + 4:i + 4 + n], i + 4 + n


def imza_blogu(apk):
    """(şema_kimliği, değer) çiftlerini döndürür."""
    son = apk[-(65535 + 22):]
    k = son.rfind(EOCD_IMZA)
    if k < 0:
        raise ImzaHatasi("ZIP dizin sonu (EOCD) bulunamadı")
    eocd = len(apk) - len(son) + k
    if eocd + 22 > len(apk):
        raise ImzaHatasi("EOCD kesik")
    (cd,) = struct.unpack_from("<I", apk, eocd + 16)
    if cd == 0xFFFFFFFF:
        raise ImzaHatasi("ZIP64 desteklenmiyor")
    if cd < 32 or cd > eocd or apk[cd - 16:cd] != SIHIR:
        raise ImzaHatasi("APK imza bloğu yok (v2+ imzası yok)")
    (boyut,) = struct.unpack_from("<Q", apk, cd - 24)
    bas = cd - boyut - 8
    if bas < 0 or struct.unpack_from("<Q", apk, bas)[0] != boyut:
        raise ImzaHatasi("imza bloğu boyutları tutarsız")
    i, bitis, ciftler = bas + 8, cd - 24, []
    while i < bitis:
        if i + 12 > bitis:
            raise ImzaHatasi("imza bloğu çifti kesik")
        (n,) = struct.unpack_from("<Q", apk, i)
        (kimlik,) = struct.unpack_from("<I", apk, i + 8)
        if n < 4 or i + 8 + n > bitis:
            raise ImzaHatasi("imza bloğu çifti sınır dışında")
        ciftler.append((kimlik, apk[i + 12:i + 8 + n]))
        i += 8 + n
    return ciftler


def imzalayanlar(apk):
    """[(şema, sıra, sertifika_sha256)] — her imzalayanın ilk (imzalayan) sertifikası."""
    sonuc = []
    for kimlik, deger in imza_blogu(apk):
        sema = SEMALAR.get(kimlik)
        if not sema:
            continue
        (imzalayan_dizisi, _) = _tek_parca(deger, 0)
        for sira, imzalayan in enumerate(_parcalar(imzalayan_dizisi), 1):
            imzali_veri, _ = _tek_parca(imzalayan, 0)
            _ozetler, j = _tek_parca(imzali_veri, 0)
            sertifikalar, _ = _tek_parca(imzali_veri, j)
            ilk = next(iter(_parcalar(sertifikalar)), None)
            if not ilk:
                raise ImzaHatasi(f"{sema} imzalayan {sira}: sertifika yok")
            sonuc.append((sema, sira, hashlib.sha256(ilk).hexdigest().upper()))
    return sonuc


def main(argv):
    if len(argv) != 2:
        print("kullanım: apk_imzalayan.py <apk>", file=sys.stderr)
        return 2
    try:
        with open(argv[1], "rb") as f:
            veri = f.read()
        satirlar = imzalayanlar(veri)
    except (OSError, ImzaHatasi, struct.error) as e:
        print(f"apk_imzalayan: {e}", file=sys.stderr)
        return 2
    for sema, sira, ozet in satirlar:
        print(f"{sema} {sira} {ozet}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
