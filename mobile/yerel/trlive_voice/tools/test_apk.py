#!/usr/bin/env python3
"""RNNoise gerçek telefon test APK'sı için yardımcılar (rnnoise_test_apk.yml).

Alt komutlar:
  step <ad_öneki>        apk_build.yml'deki adımın `run` betiğini yazdırır. Test APK'sı üretim APK'sıyla AYNI Android
                         ayarlarını (izinler, MainActivity, ön plan servisi, simge, giriş dönüş bağlantısı) alsın diye
                         adım kopyalanmaz, çalışma anında oradan okunur; apk_build.yml değiştirilmez/tetiklenmez.
  overlay <android_dir>  YALNIZ test paketine özel iki değişiklik: ayrı applicationId (normal uygulamanın yanına kurulur,
                         onun verisine/kurulumuna dokunmaz) ve ana ekranda ayırt edilen ad.
  check <apk> <aapt2>    Derlenen APK'nın paket adı, adı ve içerik sağlayıcı yetkilerinin normal uygulamayla
                         çakışmadığını doğrular (çakışma INSTALL_FAILED_CONFLICTING_PROVIDER verir).
"""
import pathlib
import re
import subprocess
import sys

MAIN_ID = "com.trlive.tr_live"
TEST_ID = "com.trlive.tr_live.rnnoisetest"
TEST_LABEL = "TR Live RNNoise Test"
ROOT = pathlib.Path(__file__).resolve().parents[4]


def step(prefix: str) -> None:
    import yaml  # PyYAML

    wf = yaml.safe_load((ROOT / ".github/workflows/apk_build.yml").read_text())
    hits = [s for s in wf["jobs"]["build-apk"]["steps"] if str(s.get("name", "")).startswith(prefix)]
    if len(hits) != 1 or "run" not in hits[0]:
        sys.exit(f"HATA: apk_build.yml içinde '{prefix}' ile başlayan tek bir run adımı bulunamadı ({len(hits)})")
    sys.stdout.write(hits[0]["run"])


def overlay(android: str) -> None:
    root = pathlib.Path(android)
    app = next((p for p in (root / "app/build.gradle.kts", root / "app/build.gradle") if p.exists()), None)
    if app is None:
        sys.exit("HATA: app/build.gradle(.kts) yok")
    g = app.read_text()
    g, n = re.subn(r'(applicationId\s*=?\s*)"' + re.escape(MAIN_ID) + '"', r'\g<1>"' + TEST_ID + '"', g)
    if n != 1:
        sys.exit(f"HATA: {app} içinde applicationId \"{MAIN_ID}\" tam bir kez bulunamadı ({n})")
    app.write_text(g)
    print(f"{app}: applicationId {MAIN_ID} -> {TEST_ID} (namespace/MainActivity paketi değişmedi)")
    mf = root / "app/src/main/AndroidManifest.xml"
    s = mf.read_text()
    s, n = re.subn(r'(<application[^>]*?android:label=")[^"]*(")', r"\g<1>" + TEST_LABEL + r"\g<2>", s, count=1)
    if n != 1:
        sys.exit("HATA: manifestte <application android:label> bulunamadı")
    mf.write_text(s)
    print(f"{mf}: ad '{TEST_LABEL}'")


def check(apk: str, aapt2: str) -> None:
    badging = subprocess.run([aapt2, "dump", "badging", apk], capture_output=True, text=True, check=True).stdout
    pkg = re.search(r"package: name='([^']+)' versionCode='([^']*)' versionName='([^']*)'", badging)
    label = re.search(r"application-label:'([^']*)'", badging)
    xml = subprocess.run([aapt2, "dump", "xmltree", "--file", "AndroidManifest.xml", apk],
                         capture_output=True, text=True, check=True).stdout
    auths = re.findall(r'android:authorities\([^)]*\)="([^"]+)"', xml)
    problems = []
    if not pkg or pkg.group(1) != TEST_ID:
        problems.append(f"paket adı {pkg.group(1) if pkg else '?'} (beklenen {TEST_ID})")
    if not label or label.group(1) != TEST_LABEL:
        problems.append(f"uygulama adı {label.group(1) if label else '?'} (beklenen {TEST_LABEL})")
    for a in auths:
        for part in a.split(";"):
            if TEST_ID not in part:
                problems.append(f"içerik sağlayıcı yetkisi normal uygulamayla çakışabilir: {part}")
    print(f"- Paket: `{pkg.group(1) if pkg else '?'}` · sürüm {pkg.group(3) if pkg else '?'} (kod {pkg.group(2) if pkg else '?'})")
    print(f"- Ad: {label.group(1) if label else '?'}")
    print(f"- İçerik sağlayıcı yetkileri: {', '.join(auths) or 'yok'}")
    # Her ARM mimarisinde Flutter motoru ve uygulama kodu bulunmalı (yoksa o mimarideki telefonda açılışta çöker).
    import zipfile
    with zipfile.ZipFile(apk) as z:
        names = set(z.namelist())
    for abi in ("arm64-v8a", "armeabi-v7a"):
        for lib in ("libflutter.so", "libapp.so", "libtrlive_voice.so"):
            if f"lib/{abi}/{lib}" not in names:
                problems.append(f"{abi}: {lib} yok")
    print("- ARM mimarileri: arm64-v8a, armeabi-v7a (libflutter/libapp/libtrlive_voice denetlendi)")
    if problems:
        for p in problems:
            print(f"- SORUN: {p}")
        sys.exit(1)
    print(f"- Normal uygulama ({MAIN_ID}) ile yan yana kurulabilir: paket ve sağlayıcı yetkileri ayrı.")


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    if cmd == "step" and len(sys.argv) == 3:
        step(sys.argv[2])
    elif cmd == "overlay" and len(sys.argv) == 3:
        overlay(sys.argv[2])
    elif cmd == "check" and len(sys.argv) == 4:
        check(sys.argv[2], sys.argv[3])
    else:
        sys.exit(__doc__)
