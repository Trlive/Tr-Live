#!/usr/bin/env python3
"""android_ayar_denetimi.py testleri: depodaki klasör geçer; her bozulma ayrı ayrı yakalanır.

Çalıştırma: python3 -m unittest mobile/tools/test_android_ayar_denetimi.py  (ya da doğrudan bu dosya)
"""
import pathlib
import shutil
import sys
import tempfile
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import android_ayar_denetimi as d  # noqa: E402

MOBILE = pathlib.Path(__file__).resolve().parent.parent


class AndroidAyarDenetimi(unittest.TestCase):
    def setUp(self):
        self.tmp = pathlib.Path(tempfile.mkdtemp())
        shutil.copytree(MOBILE / "android", self.tmp / "android",
                        ignore=shutil.ignore_patterns("build", ".gradle", ".cxx", "local.properties", "key.properties",
                                                      "*.jks", "gradlew", "gradlew.bat", "gradle-wrapper.jar"))

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def degistir(self, rel, eski, yeni):
        p = self.tmp / "android" / rel
        s = p.read_text(encoding="utf-8")
        self.assertIn(eski, s, f"test kurgusu: '{eski}' {rel} içinde yok")
        p.write_text(s.replace(eski, yeni, 1), encoding="utf-8")

    def hata_var(self, parca):
        h = d.denetle(self.tmp)
        self.assertTrue(any(parca in x for x in h), f"'{parca}' beklenen hata yok; çıkan: {h}")

    def test_depodaki_klasor_gecer(self):
        self.assertEqual(d.denetle(MOBILE), [])
        self.assertEqual(d.denetle(self.tmp), [])

    def test_izin_eksik(self):
        self.degistir("app/src/main/AndroidManifest.xml",
                      '<uses-permission android:name="android.permission.RECORD_AUDIO"/>', "")
        self.hata_var("izin eksik: RECORD_AUDIO")

    def test_beklenmeyen_izin(self):
        self.degistir("app/src/main/AndroidManifest.xml", "<application",
                      '<uses-permission android:name="android.permission.SYSTEM_ALERT_WINDOW"/>\n    <application')
        self.hata_var("beklenmeyen izin: SYSTEM_ALERT_WINDOW")

    def test_eski_depolama_izni_sinirsiz(self):
        self.degistir("app/src/main/AndroidManifest.xml", ' android:maxSdkVersion="32"', "")
        self.hata_var("READ_EXTERNAL_STORAGE maxSdkVersion")

    def test_http_ana_manifestte(self):
        self.degistir("app/src/main/AndroidManifest.xml", "<application ",
                      '<application android:usesCleartextTraffic="true" ')
        self.hata_var("usesCleartextTraffic olmamalı")

    def test_yedekleme_acik(self):
        self.degistir("app/src/main/AndroidManifest.xml", 'android:allowBackup="false"', 'android:allowBackup="true"')
        self.hata_var("allowBackup")

    def test_minsdk(self):
        self.degistir("app/build.gradle.kts", "minSdk = 24", "minSdk = flutter.minSdkVersion")
        self.hata_var("minSdk 24")

    def test_desugaring(self):
        self.degistir("app/build.gradle.kts", "isCoreLibraryDesugaringEnabled = true", "")
        self.hata_var("desugaring açık")

    def test_debug_imzasina_dusus_zorunluyken(self):
        self.degistir("app/build.gradle.kts", "if (imzaZorunlu && !imzaAyarDosyasi.exists()) {",
                      "if (false) {")
        self.hata_var("zorunluyken anahtar yoksa derleme durur")

    def test_sifre_duz_metin(self):
        self.degistir("app/build.gradle.kts", 'storePassword = imzaDegeri("storePassword")',
                      'storePassword = "gizli123"')
        self.hata_var("storePassword düz metin")

    def test_compile_sdk_blogu(self):
        self.degistir("build.gradle.kts", "TRLIVE_COMPILE_SDK", "ESKI")
        self.hata_var("TRLIVE_COMPILE_SDK")

    def test_giris_baglantisi(self):
        self.degistir("app/src/main/AndroidManifest.xml", 'android:scheme="trlive"', 'android:scheme="https"')
        self.hata_var("trlive://login")

    def test_dikey_ekran(self):
        self.degistir("app/src/main/AndroidManifest.xml", 'android:screenOrientation="portrait"', "")
        self.hata_var("portrait")

    def test_on_plan_servisi(self):
        self.degistir("app/src/main/AndroidManifest.xml", 'android:foregroundServiceType="microphone|mediaPlayback"',
                      'android:foregroundServiceType="microphone"')
        self.hata_var("microphone|mediaPlayback")

    def test_uygulama_adi(self):
        self.degistir("app/src/main/AndroidManifest.xml", 'android:label="TR Live"', 'android:label="tr_live"')
        self.hata_var("uygulama adı")

    def test_simge_dosyasi(self):
        (self.tmp / "android/app/src/main/res/mipmap-xxhdpi/ic_launcher_round.png").unlink()
        self.hata_var("res/mipmap-xxhdpi/ic_launcher_round.png")

    def test_main_activity_sablon(self):
        p = self.tmp / "android/app/src/main/kotlin/com/trlive/tr_live/MainActivity.kt"
        p.write_text("package com.trlive.tr_live\n\nimport io.flutter.embedding.android.FlutterActivity\n\n"
                     "class MainActivity : FlutterActivity()\n", encoding="utf-8")
        self.hata_var("TR Live ana ekranı değil")

    def test_http_katmani_kosulsuz(self):
        self.degistir("app/build.gradle.kts", "if (httpTestIzni) {", "if (true) {")
        self.hata_var("koşulsuz")

    def test_gitignore_anahtar_satiri(self):
        self.degistir(".gitignore", "key.properties", "# key.properties")
        self.hata_var("'key.properties' satırı yok")


if __name__ == "__main__":
    unittest.main()
