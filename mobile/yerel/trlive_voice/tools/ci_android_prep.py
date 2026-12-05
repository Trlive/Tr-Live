#!/usr/bin/env python3
"""CI: `flutter create` ile üretilen android/ klasörüne derleme için gereken en az ayarları uygular.

Uygulama için apk_build.yml'deki derleme ayarlarının aynısı (minSdk 24, core library desugaring, eklentilerde
compileSdk 36). İmza, sunucu adresi, simge gibi dağıtım ayarlarına dokunmaz. `--probe`: sonda uygulaması için ayrıca
mikrofon/ağ izinleri ve yerel geliştirme sunucusuna (ws://10.0.2.2) düz metin bağlantı izni.
Kullanım: ci_android_prep.py <android_klasörü> [--probe]
"""
import pathlib
import re
import sys

root = pathlib.Path(sys.argv[1])
probe = "--probe" in sys.argv[2:]

app = next((p for p in (root / "app/build.gradle.kts", root / "app/build.gradle") if p.exists()), None)
if app is None:
    sys.exit("HATA: app/build.gradle(.kts) yok")
kts = app.suffix == ".kts"
g = app.read_text()
g, n = re.subn(r"(minSdk(?:Version)?)(\s*=?\s*)flutter\.minSdkVersion", r"\g<1>\g<2>24", g)
print(f"{app}: minSdk 24 ({n})")
if "desugar_jdk_libs" not in g:
    flag = "        isCoreLibraryDesugaringEnabled = true\n" if kts else "        coreLibraryDesugaringEnabled true\n"
    g = g.replace("compileOptions {", "compileOptions {\n" + flag, 1)
    dep = ('    coreLibraryDesugaring("com.android.tools:desugar_jdk_libs:2.1.4")\n' if kts
           else "    coreLibraryDesugaring 'com.android.tools:desugar_jdk_libs:2.1.4'\n")
    g = g.rstrip() + "\n\ndependencies {\n" + dep + "}\n"
app.write_text(g)

top = next((p for p in (root / "build.gradle.kts", root / "build.gradle") if p.exists()), None)
if top is not None and "TRLIVE_COMPILE_SDK" not in top.read_text():
    if top.suffix == ".kts":
        block = ("// TRLIVE_COMPILE_SDK\nsubprojects {\n"
                 "    val trliveFix: Project.() -> Unit = {\n"
                 "        extensions.findByName(\"android\")?.withGroovyBuilder { \"compileSdkVersion\"(36) }\n"
                 "    }\n"
                 "    if (state.executed) trliveFix() else afterEvaluate { trliveFix() }\n}\n\n")
    else:
        block = ("// TRLIVE_COMPILE_SDK\nsubprojects {\n"
                 "    def trliveFix = { Project pr -> if (pr.hasProperty('android')) { pr.android.compileSdkVersion 36 } }\n"
                 "    if (project.state.executed) { trliveFix(project) } else { project.afterEvaluate { trliveFix(it) } }\n}\n\n")
    top.write_text(block + top.read_text())
    print(f"{top}: eklentilerde compileSdk 36")

if probe:
    mf = root / "app/src/main/AndroidManifest.xml"
    s = mf.read_text()
    perms = ["INTERNET", "RECORD_AUDIO", "MODIFY_AUDIO_SETTINGS", "ACCESS_NETWORK_STATE"]
    add = "".join(f'    <uses-permission android:name="android.permission.{p}"/>\n' for p in perms
                  if f'android.permission.{p}"' not in s)
    s = re.sub(r"(<manifest[^>]*>\n)", r"\g<1>" + add, s, count=1)
    if "usesCleartextTraffic" not in s:
        s = s.replace("<application", '<application android:usesCleartextTraffic="true"', 1)
    mf.write_text(s)
    print(f"{mf}: sonda izinleri")
