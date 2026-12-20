#!/usr/bin/env python3
"""Depodaki kalıcı Android klasörünün (mobile/android) beklenen ayarlarda olduğunu DENETLER; hiçbir dosyayı değiştirmez.

v2.178'e kadar android/ klasörü her derlemede `flutter create` ile üretilip apk_build.yml içinde yamalanıyordu. Artık
klasör depodadır; bu betik aynı ayarların (minSdk 24, desugaring, eklentilerde compileSdk 36, izin listesi, ön plan
servisi, giriş dönüş bağlantısı, dikey ekran, simge, uygulama adı, kalıcı imza düzeni) yerinde olduğunu doğrular ve bir
ayar sessizce kaybolursa ya da beklenmeyen bir izin eklenirse derlemeyi durdurur.

Kullanım: android_ayar_denetimi.py [mobile_klasörü]   (varsayılan: bu betiğin bir üst klasörü)
Çıkış kodu: 0 = tamam, 1 = en az bir denetim tutmadı.
"""
from __future__ import annotations

import pathlib
import re
import subprocess
import sys
import xml.etree.ElementTree as ET

PAKET = "com.trlive.tr_live"
A = "{http://schemas.android.com/apk/res/android}"
T = "{http://schemas.android.com/tools}"

# Uygulamanın ana manifest izinleri: TAM liste. Eklemek/çıkarmak için manifest ile birlikte burayı da güncelleyin.
IZINLER = {
    "INTERNET": None,
    "RECORD_AUDIO": None,
    "CAMERA": None,
    "MODIFY_AUDIO_SETTINGS": None,
    "ACCESS_NETWORK_STATE": None,
    "BLUETOOTH_CONNECT": None,
    "WAKE_LOCK": None,
    "POST_NOTIFICATIONS": None,
    "FOREGROUND_SERVICE": None,
    "FOREGROUND_SERVICE_MICROPHONE": None,
    "FOREGROUND_SERVICE_MEDIA_PLAYBACK": None,
    "READ_PHONE_STATE": None,
    "READ_MEDIA_AUDIO": None,
    "READ_EXTERNAL_STORAGE": "32",  # yalnız Android 12 ve altı
    "DETECT_SCREEN_CAPTURE": None,
}

# Depoda ASLA bulunmaması gereken dosyalar (anahtar, şifre, makineye özel yol).
YASAK_DESENLER = [
    re.compile(r"(^|/)key\.properties$"),
    re.compile(r"\.(jks|keystore|p12|pfx)$", re.I),
    re.compile(r"(^|/)local\.properties$"),
]


def denetle(mobile: pathlib.Path) -> list[str]:
    hatalar: list[str] = []
    android = mobile / "android"

    def oku(rel: str) -> str:
        p = android / rel
        if not p.is_file():
            hatalar.append(f"dosya yok: android/{rel}")
            return ""
        return p.read_text(encoding="utf-8")

    # ---- app/build.gradle.kts ----
    app = oku("app/build.gradle.kts")
    if app:
        for ad, desen in [
            ("namespace", rf'namespace\s*=\s*"{re.escape(PAKET)}"'),
            ("applicationId", rf'applicationId\s*=\s*"{re.escape(PAKET)}"'),
            ("minSdk 24", r"\bminSdk\s*=\s*24\b"),
            ("desugaring açık", r"isCoreLibraryDesugaringEnabled\s*=\s*true"),
            ("desugar_jdk_libs bağımlılığı", r'coreLibraryDesugaring\("com\.android\.tools:desugar_jdk_libs:'),
            ("imza: key.properties okunuyor", r'rootProject\.file\("key\.properties"\)'),
            ("imza: TRLIVE_IMZA_ZORUNLU denetimi", r'System\.getenv\("TRLIVE_IMZA_ZORUNLU"\)\s*==\s*"1"'),
            ("imza: zorunluyken anahtar yoksa derleme durur", r"if\s*\(\s*imzaZorunlu\s*&&\s*!imzaAyarDosyasi\.exists\(\)\s*\)\s*\{\s*throw GradleException"),
            ("imza: release yapılandırması anahtar dosyasından", r'create\("release"\)\s*\{[^}]*storeFile\s*=\s*file\(imzaDegeri\("storeFile"\)\)'),
        ]:
            if not re.search(desen, app, re.S):
                hatalar.append(f"app/build.gradle.kts: '{ad}' bulunamadı")
        # Şifre, anahtar yolu ya da anahtar adı dosyaya düz yazılmamalı.
        for alan in ("storePassword", "keyPassword", "storeFile", "keyAlias"):
            if re.search(rf'{alan}\s*=\s*(file\()?"', app):
                hatalar.append(f"app/build.gradle.kts: {alan} düz metin olarak yazılmış (yalnız key.properties'ten okunmalı)")
        if "flutter.minSdkVersion" in app:
            hatalar.append("app/build.gradle.kts: minSdk Flutter varsayılanına bırakılmış (24 olmalı)")

    # ---- android/build.gradle.kts: eklentilerde compileSdk 36 ----
    top = oku("build.gradle.kts")
    if top and not re.search(r"TRLIVE_COMPILE_SDK[\s\S]*compileSdkVersion\"\(36\)", top):
        hatalar.append("build.gradle.kts: TRLIVE_COMPILE_SDK (eklentilerde compileSdk 36) bloğu yok")

    # ---- Manifest ----
    mf_text = oku("app/src/main/AndroidManifest.xml")
    if mf_text:
        try:
            kok = ET.fromstring(mf_text)
        except ET.ParseError as e:
            hatalar.append(f"AndroidManifest.xml okunamadı: {e}")
            kok = None
        if kok is not None:
            bulunan: dict[str, str | None] = {}
            for up in kok.findall("uses-permission"):
                ad = (up.get(A + "name") or "").removeprefix("android.permission.")
                if ad in bulunan:
                    hatalar.append(f"manifest: izin iki kez yazılmış: {ad}")
                bulunan[ad] = up.get(A + "maxSdkVersion")
            for ad, maxsdk in IZINLER.items():
                if ad not in bulunan:
                    hatalar.append(f"manifest: izin eksik: {ad}")
                elif bulunan[ad] != maxsdk:
                    hatalar.append(f"manifest: {ad} maxSdkVersion {bulunan[ad]!r}, beklenen {maxsdk!r}")
            for ad in sorted(set(bulunan) - set(IZINLER)):
                hatalar.append(f"manifest: beklenmeyen izin: {ad} (eklenecekse tools/android_ayar_denetimi.py listesine de yazın)")
            for etiket in ("uses-permission-sdk-23",):
                if kok.findall(etiket):
                    hatalar.append(f"manifest: {etiket} kullanılmamalı (izinler tek listede)")

            uyg = kok.find("application")
            if uyg is None:
                hatalar.append("manifest: <application> yok")
            else:
                if uyg.get(A + "label") != "TR Live":
                    hatalar.append(f"manifest: uygulama adı 'TR Live' değil ({uyg.get(A + 'label')!r})")
                if uyg.get(A + "icon") != "@mipmap/ic_launcher" or uyg.get(A + "roundIcon") != "@mipmap/ic_launcher_round":
                    hatalar.append("manifest: simge / yuvarlak simge ayarı yok")
                if uyg.get(A + "requestLegacyExternalStorage") != "true":
                    hatalar.append("manifest: requestLegacyExternalStorage=true yok (Android 10 yerel müzik)")
                if uyg.get(A + "usesCleartextTraffic") is not None:
                    hatalar.append("manifest: ana manifestte usesCleartextTraffic olmamalı (http yalnız test katmanında)")
                if uyg.get(A + "allowBackup") != "false":
                    hatalar.append("manifest: android:allowBackup=\"false\" yok (şifreli oturum depolaması yedeğe çıkmamalı)")
                if uyg.get(A + "debuggable") is not None:
                    hatalar.append("manifest: android:debuggable elle yazılmamalı")
                act = next((a for a in uyg.findall("activity") if a.get(A + "name") == ".MainActivity"), None)
                if act is None:
                    hatalar.append("manifest: .MainActivity yok")
                else:
                    if act.get(A + "screenOrientation") != "portrait":
                        hatalar.append("manifest: dikey ekran kilidi (portrait) yok")
                    linkler = [
                        d for f in act.findall("intent-filter") for d in f.findall("data")
                        if d.get(A + "scheme") == "trlive" and d.get(A + "host") == "login"
                    ]
                    if not linkler:
                        hatalar.append("manifest: giriş dönüş bağlantısı (trlive://login) yok")
                    if not any(m.get(A + "name") == "flutter_deeplinking_enabled" and m.get(A + "value") == "true"
                               for m in act.findall("meta-data")):
                        hatalar.append("manifest: flutter_deeplinking_enabled yok")
                servis = next((s for s in uyg.findall("service")
                               if s.get(A + "name") == "com.pravera.flutter_foreground_task.service.ForegroundService"), None)
                if servis is None:
                    hatalar.append("manifest: ön plan servisi (flutter_foreground_task) yok")
                else:
                    if servis.get(A + "foregroundServiceType") != "microphone|mediaPlayback":
                        hatalar.append("manifest: ön plan servis türü microphone|mediaPlayback değil")
                    if servis.get(A + "exported") != "false":
                        hatalar.append("manifest: ön plan servisi dışa açık (exported=false olmalı)")

    # ---- http test katmanı: yalnız usesCleartextTraffic ----
    http = oku("app/src/http_test/AndroidManifest.xml")
    if http:
        k = ET.fromstring(http)
        u = k.find("application")
        if u is None or u.get(A + "usesCleartextTraffic") != "true" or len(list(k)) != 1 or len(list(u)) != 0:
            hatalar.append("http_test/AndroidManifest.xml yalnız usesCleartextTraffic=true içermeli")
    dbg = oku("app/src/debug/AndroidManifest.xml")
    if dbg:
        k = ET.fromstring(dbg)
        izin = {(u.get(A + "name") or "").removeprefix("android.permission.") for u in k.findall("uses-permission")}
        if izin != {"INTERNET"}:
            hatalar.append(f"debug/AndroidManifest.xml yalnız INTERNET izni içermeli ({sorted(izin)})")
    for katman in ("profile",):
        if (android / f"app/src/{katman}/AndroidManifest.xml").is_file():
            k = ET.fromstring((android / f"app/src/{katman}/AndroidManifest.xml").read_text(encoding="utf-8"))
            u = k.find("application")
            if u is not None and u.get(A + "usesCleartextTraffic") is not None:
                hatalar.append(f"{katman}/AndroidManifest.xml: http izni yalnız debug katmanında olabilir")
    if app and 'srcFile("src/http_test/AndroidManifest.xml")' in app:
        if not re.search(r'if\s*\(\s*httpTestIzni\s*\)\s*\{\s*sourceSets\.getByName\("release"\)\.manifest\.srcFile', app):
            hatalar.append("app/build.gradle.kts: http test katmanı koşulsuz eklenmiş")

    # ---- MainActivity ----
    ma = oku(f"app/src/main/kotlin/{PAKET.replace('.', '/')}/MainActivity.kt")
    if ma:
        if not re.search(rf"^package\s+{re.escape(PAKET)}\s*$", ma, re.M):
            hatalar.append(f"MainActivity.kt: paket {PAKET} değil")
        if "FlutterActivity" not in ma or "TelephonyManager" not in ma:
            hatalar.append("MainActivity.kt: TR Live ana ekranı değil (FlutterActivity + arama algılama bekleniyor)")
    if list((android / "app/src/main").rglob("MainActivity.java")):
        hatalar.append("MainActivity.java da var (yalnız Kotlin dosyası olmalı)")

    # ---- Simge ve açılış ekranı ----
    for rel in ("mipmap-anydpi-v26/ic_launcher.xml", "mipmap-anydpi-v26/ic_launcher_round.xml",
                "values/ic_launcher_background.xml", "values-v31/styles.xml",
                *(f"mipmap-{d}/{n}.png" for d in ("mdpi", "hdpi", "xhdpi", "xxhdpi", "xxxhdpi")
                  for n in ("ic_launcher", "ic_launcher_round", "ic_launcher_foreground"))):
        if not (android / "app/src/main/res" / rel).is_file():
            hatalar.append(f"simge/açılış dosyası yok: res/{rel}")

    # ---- Gradle sürümü kaydı ----
    wp = oku("gradle/wrapper/gradle-wrapper.properties")
    if wp and not re.search(r"distributionUrl=.*gradle-\d+(\.\d+)+-(all|bin)\.zip", wp):
        hatalar.append("gradle-wrapper.properties: Gradle sürümü sabit değil")
    st = oku("settings.gradle.kts")
    if st and not re.search(r'id\("com\.android\.application"\)\s+version\s+"\d+(\.\d+)+"', st):
        hatalar.append("settings.gradle.kts: Android Gradle eklentisi sürümü sabit değil")

    # ---- Depoda yasak dosya var mı (git izliyorsa) ----
    try:
        izlenen = subprocess.run(["git", "ls-files", "--", "android"], cwd=mobile, capture_output=True,
                                 text=True, check=True).stdout.split()
    except (OSError, subprocess.CalledProcessError):
        izlenen = []
    for f in izlenen:
        if any(d.search(f) for d in YASAK_DESENLER):
            hatalar.append(f"depoda olmaması gereken dosya izleniyor: mobile/{f}")
    gi = oku(".gitignore")
    for satir in ("key.properties", "**/*.jks", "**/*.keystore", "/local.properties"):
        if gi and satir not in gi.splitlines():
            hatalar.append(f"android/.gitignore: '{satir}' satırı yok")

    return hatalar


def main() -> int:
    mobile = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else pathlib.Path(__file__).resolve().parent.parent
    hatalar = denetle(mobile.resolve())
    if hatalar:
        for h in hatalar:
            print(f"HATA: {h}")
        print(f"Android ayar denetimi: {len(hatalar)} sorun")
        return 1
    print("Android ayar denetimi: tüm denetimler tuttu "
          f"({len(IZINLER)} izin, minSdk 24, desugaring, compileSdk 36, kalıcı imza düzeni, simge, giriş bağlantısı)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
