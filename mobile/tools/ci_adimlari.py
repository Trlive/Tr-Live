#!/usr/bin/env python3
"""CI: apk_build.yml'deki derleme hazırlık adımlarını AYNEN (aynı sırayla) çalıştırır.

apk_imzali.yml (resmî imzalı indirme APK'sı) ve android_derleme.yml (kalıcı Android klasörünün derleme/kurulum denemesi)
canlı APK ile aynı hazırlığı kullansın diye. Adımın adı değişir, bulunamaz ya da içinde GitHub ifadesi (dolar + çift süslü
parantez) varsa DURUR: iş akışları sessizce ayrışmaz. Adımlar arası GITHUB_ENV değişkenleri taşınır.

Kullanım: ci_adimlari.py <iş_akışı.yml> <iş_kimliği> "<adım adı>" ["<adım adı>" ...]
"""
import os
import pathlib
import subprocess
import sys
import tempfile

import yaml

OPEN = "$" + "{" + "{"  # GitHub ifade başlangıcı; düz yazılırsa GitHub bu dosyayı ifade sanmaz ama tutarlılık için böyle


def load_env(envf: str) -> None:
    for line in pathlib.Path(envf).read_text(encoding="utf-8").splitlines():
        if "<<" in line:
            sys.exit("HATA: GITHUB_ENV çok satırlı biçim desteklenmiyor: " + line.split("<<")[0])
        if "=" in line:
            k, v = line.split("=", 1)
            os.environ[k] = v


def main() -> None:
    if len(sys.argv) < 4:
        sys.exit(__doc__)
    wf_path, job, names = sys.argv[1], sys.argv[2], sys.argv[3:]
    wf = yaml.safe_load(open(wf_path, encoding="utf-8"))
    steps = {s.get("name"): s for s in wf["jobs"][job]["steps"]}
    ws = os.environ["GITHUB_WORKSPACE"]
    envf = os.environ["GITHUB_ENV"]
    # Gizli değerler (env'inde "secrets." geçen adlar) YALNIZ onları apk_build.yml'de kendi env'inde tanımlayan adıma verilir.
    gizli = {k for s in steps.values() for k, v in (s.get("env") or {}).items() if "secrets." in str(v)}
    for n in names:
        s = steps.get(n)
        if s is None or "run" not in s:
            sys.exit(f"HATA: {wf_path} içinde adım bulunamadı: {n}")
        if OPEN in s["run"]:
            sys.exit(f"HATA: adım GitHub ifadesi içeriyor, aynen çalıştırılamaz: {n}")
        wd = s.get("working-directory")
        if wd is None:
            cwd = ws
        elif wd == OPEN + " env.APP_DIR }}":
            cwd = os.environ["APP_DIR"]
        else:
            sys.exit(f"HATA: beklenmeyen çalışma klasörü: {wd}")
        print(f"::group::{n}", flush=True)
        with tempfile.NamedTemporaryFile("w", suffix=".sh", delete=False, encoding="utf-8") as f:
            f.write(s["run"])
        izinli = {k for k, v in (s.get("env") or {}).items() if "secrets." in str(v)}
        env = {k: v for k, v in os.environ.items() if k not in gizli or k in izinli}
        r = subprocess.run(["bash", "--noprofile", "--norc", "-eo", "pipefail", f.name], cwd=cwd, env=env)
        print("::endgroup::", flush=True)
        if r.returncode != 0:
            sys.exit(f"HATA: adım başarısız ({r.returncode}): {n}")
        load_env(envf)


if __name__ == "__main__":
    main()
