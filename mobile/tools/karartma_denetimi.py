#!/usr/bin/env python3
"""Dart karartmasının (flutter build ... --obfuscate) gerçekten uygulandığını karartma haritasından doğrular.

Harita: --extra-gen-snapshot-options=--save-obfuscation-map=<dosya> ile gen_snapshot'ın yazdığı JSON; düz bir liste,
[asıl_ad, karartılmış_ad, asıl_ad, karartılmış_ad, ...]. Derlenmiş kitaplıkta (libapp.so) sınıf adı aramak güvenilir
değildir (karartılmamış derlemede de kullanılmayan adlar atılır); harita ise gen_snapshot'ın yaptığı yeniden adlandırmanın
kendisidir.

Denetim:
  1. Harita okunur, çift sayıda öğe içerir ve en az 500 yeniden adlandırma vardır.
  2. Uygulamanın kendi sınıflarından (lib/ altındaki "class X") en az 25'i haritada başka bir ada çevrilmiştir.
  3. Oda ekranının durum sınıfı (_RoomScreenState) karartılmıştır.
Kullanım: karartma_denetimi.py <harita.json> [lib_klasörü=lib]
Çıkış kodu: 0 geçti, 1 başarısız.
"""
import json
import os
import re
import sys

ZORUNLU = ("_RoomScreenState",)
EN_AZ_YENIDEN_AD = 500
EN_AZ_UYGULAMA_SINIFI = 25


def uygulama_siniflari(lib):
    adlar = set()
    for kok, _, dosyalar in os.walk(lib):
        for d in dosyalar:
            if not d.endswith(".dart") or d.endswith(".g.dart"):
                continue
            with open(os.path.join(kok, d), encoding="utf-8", errors="replace") as f:
                for m in re.finditer(r"^\s*(?:abstract\s+|final\s+|base\s+|sealed\s+)*class\s+(\w+)", f.read(), re.M):
                    adlar.add(m.group(1))
    return adlar


def denetle(harita_yolu, lib="lib"):
    sorunlar = []
    try:
        with open(harita_yolu, encoding="utf-8") as f:
            veri = json.load(f)
    except (OSError, ValueError) as e:
        return [f"karartma haritası okunamadı: {e}"], {}
    if not isinstance(veri, list) or len(veri) % 2:
        return ["karartma haritası beklenen biçimde değil (çift sayıda öğeli düz liste)"], {}
    eslesme = {}
    for i in range(0, len(veri), 2):
        asil, kara = veri[i], veri[i + 1]
        if isinstance(asil, str) and isinstance(kara, str) and asil and kara and asil != kara:
            eslesme.setdefault(asil, kara)
    if len(eslesme) < EN_AZ_YENIDEN_AD:
        sorunlar.append(f"yalnız {len(eslesme)} yeniden adlandırma var (en az {EN_AZ_YENIDEN_AD} beklenir): karartma uygulanmamış olabilir")
    siniflar = uygulama_siniflari(lib) if os.path.isdir(lib) else set()
    karartilan = sorted(a for a in siniflar if a in eslesme)
    if siniflar and len(karartilan) < EN_AZ_UYGULAMA_SINIFI:
        sorunlar.append(f"uygulama sınıflarından yalnız {len(karartilan)} tanesi karartılmış (en az {EN_AZ_UYGULAMA_SINIFI})")
    for ad in ZORUNLU:
        if ad not in eslesme:
            sorunlar.append(f"{ad} karartma haritasında yeniden adlandırılmamış")
    ozet = {"yeniden_adlandirma": len(eslesme), "uygulama_sinifi": len(siniflar), "karartilan_uygulama_sinifi": len(karartilan)}
    return sorunlar, ozet


def main(argv):
    if len(argv) < 2:
        print(__doc__)
        return 2
    sorunlar, ozet = denetle(argv[1], argv[2] if len(argv) > 2 else "lib")
    print("Karartma denetimi:", ", ".join(f"{k}={v}" for k, v in ozet.items()) or "-")
    for s in sorunlar:
        print(f"::error::Karartma: {s}")
    if sorunlar:
        return 1
    print("Karartma denetimi: GEÇTİ")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
