#!/usr/bin/env python3
"""APK / AAB içindeki işlemci mimarilerini denetler ve boyut dökümünü yazar (CI). Hiçbir dosyayı değiştirmez.

Kullanım: paket_raporu.py <paket.apk|paket.aab> <abi,abi,...>
Hata (çıkış 1): beklenenden başka mimari var, beklenen mimari yok ya da bir mimaride zorunlu kütüphane eksik. Yarım mimari
(ör. WebRTC var, Flutter motoru yok) o telefonda kurulup açılışta çöken paket demektir.
"""
import collections
import os
import re
import sys
import zipfile

ZORUNLU = ("libflutter.so", "libapp.so", "libjingle_peerconnection_so.so", "liblivekit_ffi.so", "libtrlive_voice.so")
YOL = re.compile(r"^(?:base/)?lib/([^/]+)/([^/]+\.so)$")


def denetle(yol: str, beklenen: set[str]) -> tuple[list[str], list[str]]:
    with zipfile.ZipFile(yol) as z:
        girdiler = z.infolist()
    abiler: dict[str, dict[str, zipfile.ZipInfo]] = collections.defaultdict(dict)
    for g in girdiler:
        m = YOL.match(g.filename)
        if m:
            abiler[m[1]][m[2]] = g
    hatalar = [f"istenmeyen mimari: {a}" for a in sorted(set(abiler) - beklenen)]
    hatalar += [f"mimari yok: {a}" for a in sorted(beklenen - set(abiler))]
    for a in sorted(beklenen & set(abiler)):
        hatalar += [f"{a}: {k} yok" for k in ZORUNLU if k not in abiler[a]]
    satirlar = [f"{os.path.basename(yol)}: {os.path.getsize(yol)} bayt · mimariler: {', '.join(sorted(abiler))}"]
    for a in sorted(abiler):
        p = sum(g.compress_size for g in abiler[a].values())
        u = sum(g.file_size for g in abiler[a].values())
        satirlar.append(f"  {a}: {len(abiler[a])} kütüphane, pakette {p} bayt, açılmış {u} bayt")
        satirlar += [f"    {k} {g.compress_size} / {g.file_size}" for k, g in sorted(abiler[a].items())]
    diger = sum(g.compress_size for g in girdiler if not YOL.match(g.filename))
    ust = sum(g.compress_size for g in girdiler if g.filename.startswith("BUNDLE-METADATA/"))
    satirlar.append(f"  yerel kütüphane dışı: {diger} bayt (telefona inmeyen AAB üst verisi: {ust})")
    return hatalar, satirlar


def main() -> None:
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    hatalar, satirlar = denetle(sys.argv[1], set(sys.argv[2].split(",")))
    print("\n".join(satirlar))
    for h in hatalar:
        print(f"::error::{h}")
    sys.exit(1 if hatalar else 0)


if __name__ == "__main__":
    main()
