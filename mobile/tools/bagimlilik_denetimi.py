#!/usr/bin/env python3
"""Flutter (pub) bağımlılıklarının bilinen güvenlik açıklarını OSV veritabanında arar (yalnız okuma).

Kullanım: bagimlilik_denetimi.py <pubspec.lock>
Çıkış: 0 = yüksek/kritik açık yok; 1 = yüksek/kritik (ya da seviyesi bilinmeyen) açık var; 2 = sorgu yapılamadı.

Kural, backend'deki "npm audit" adımıyla aynıdır: yüksek ve kritik seviye derlemeyi durdurur; düşük/orta yalnız
uyarı olarak yazılır. Seviyesi bildirilmeyen kayıt yüksek sayılır (bilinmeyen açık sessizce geçmesin).
Ağ hatası "geçti" sayılmaz (çıkış 2): tarama yapılamadıysa sonuç bilinmiyor demektir.

Yalnız pub.dev'den gelen (source: hosted) paketler sorgulanır; depodaki yerel eklentiler (source: path) ve
Flutter SDK paketleri (source: sdk) OSV'de yoktur. Yeni bağımlılık yoktur: yalnız Python standart kütüphanesi.
"""
from __future__ import annotations

import json
import os
import sys
import time
import urllib.error
import urllib.request

OSV = "https://api.osv.dev/v1"
FAIL_LEVELS = {"HIGH", "CRITICAL"}
WARN_LEVELS = {"LOW", "MODERATE", "MEDIUM"}


def parse_lock(text: str) -> list[tuple[str, str]]:
    """pubspec.lock → [(paket, sürüm)] (yalnız source: hosted). Biçim pub'ın ürettiği sabit YAML'dır."""
    out: list[tuple[str, str]] = []
    in_packages = False
    name = source = version = None

    def flush():
        if name and source == "hosted" and version:
            out.append((name, version))

    for raw in text.splitlines():
        if not raw.strip() or raw.lstrip().startswith("#"):
            continue
        indent = len(raw) - len(raw.lstrip(" "))
        line = raw.strip()
        if indent == 0:
            if in_packages:
                flush()
                name = source = version = None
            in_packages = line == "packages:"
            continue
        if not in_packages:
            continue
        if indent == 2 and line.endswith(":"):
            flush()
            name, source, version = line[:-1].strip().strip('"'), None, None
        elif indent == 4 and line.startswith("source:"):
            source = line.split(":", 1)[1].strip().strip('"')
        elif indent == 4 and line.startswith("version:"):
            version = line.split(":", 1)[1].strip().strip('"')
    if in_packages:
        flush()
    return out


def _http(method: str, url: str, body: dict | None = None, opener=None, tries: int = 3) -> dict:
    data = json.dumps(body).encode() if body is not None else None
    last = None
    for i in range(tries):
        req = urllib.request.Request(url, data=data, method=method, headers={"Content-Type": "application/json"})
        try:
            with (opener or urllib.request.urlopen)(req, timeout=30) as r:
                return json.loads(r.read().decode())
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, OSError) as e:
            last = e
            time.sleep(min(4, 1 + i * 2))
    raise RuntimeError(f"OSV sorgusu yapılamadı: {last}")


def severity_of(vuln: dict) -> str:
    """GHSA kayıtları seviyeyi database_specific.severity'de verir; yoksa bilinmiyor."""
    s = (vuln.get("database_specific") or {}).get("severity")
    if isinstance(s, str) and s.strip():
        return s.strip().upper()
    for a in vuln.get("affected") or []:
        s = (a.get("database_specific") or {}).get("severity") or (a.get("ecosystem_specific") or {}).get("severity")
        if isinstance(s, str) and s.strip():
            return s.strip().upper()
    return "UNKNOWN"


def scan(packages: list[tuple[str, str]], http=_http) -> list[dict]:
    """[(paket, sürüm)] → [{paket, sürüm, id, seviye, özet}] (açık yoksa boş)."""
    found: list[dict] = []
    for start in range(0, len(packages), 500):
        chunk = packages[start:start + 500]
        res = http("POST", f"{OSV}/querybatch", {
            "queries": [{"package": {"name": n, "ecosystem": "Pub"}, "version": v} for n, v in chunk],
        })
        results = res.get("results")
        if not isinstance(results, list) or len(results) != len(chunk):
            raise RuntimeError("OSV yanıtı beklenen biçimde değil")
        for (n, v), r in zip(chunk, results):
            for item in (r or {}).get("vulns") or []:
                vid = item.get("id")
                if not vid:
                    continue
                detail = http("GET", f"{OSV}/vulns/{vid}")
                found.append({"paket": n, "surum": v, "id": vid, "seviye": severity_of(detail),
                              "ozet": str(detail.get("summary") or "")[:160]})
    return found


def decide(found: list[dict]) -> tuple[int, list[dict], list[dict]]:
    bad = [f for f in found if f["seviye"] in FAIL_LEVELS or f["seviye"] not in WARN_LEVELS]
    meh = [f for f in found if f not in bad]
    return (1 if bad else 0), bad, meh


def main(argv: list[str]) -> int:
    if len(argv) != 2:
        print("kullanım: bagimlilik_denetimi.py <pubspec.lock>", file=sys.stderr)
        return 2
    with open(argv[1], encoding="utf-8") as f:
        pkgs = parse_lock(f.read())
    if not pkgs:
        print("::error::pubspec.lock içinde pub.dev paketi bulunamadı (dosya biçimi değişmiş olabilir)")
        return 2
    try:
        found = scan(pkgs)
    except RuntimeError as e:
        print(f"::error::{e}")
        return 2
    code, bad, meh = decide(found)
    print(f"{len(pkgs)} pub.dev paketi tarandı · yüksek/kritik/bilinmeyen {len(bad)} · düşük/orta {len(meh)}")
    for f in bad:
        print(f"::error::{f['paket']} {f['surum']}: {f['id']} ({f['seviye']}) {f['ozet']}")
    for f in meh:
        print(f"::warning::{f['paket']} {f['surum']}: {f['id']} ({f['seviye']}) {f['ozet']}")
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as s:
            s.write(f"### Flutter bağımlılık taraması (OSV)\n{len(pkgs)} paket · yüksek/kritik {len(bad)} · düşük/orta {len(meh)}\n")
    return code


if __name__ == "__main__":
    sys.exit(main(sys.argv))
