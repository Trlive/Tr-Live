"""paket_raporu.py: yarım ve fazla mimariler yakalanmalı."""
import pathlib
import sys
import tempfile
import unittest
import zipfile

sys.path.insert(0, str(pathlib.Path(__file__).parent))
import paket_raporu as p  # noqa: E402


class PaketRaporu(unittest.TestCase):
    def paket(self, dosyalar):
        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        yol = f"{d.name}/a.apk"
        with zipfile.ZipFile(yol, "w") as z:
            for f in dosyalar:
                z.writestr(f, b"x")
        return yol

    def test_yalniz_arm64(self):
        yol = self.paket([f"lib/arm64-v8a/{k}" for k in p.ZORUNLU])
        self.assertEqual(p.denetle(yol, {"arm64-v8a"})[0], [])

    def test_fazla_ve_yarim_mimari(self):
        tam = [f"lib/arm64-v8a/{k}" for k in p.ZORUNLU]
        yol = self.paket(tam + ["lib/armeabi-v7a/libjingle_peerconnection_so.so"])
        self.assertEqual(p.denetle(yol, {"arm64-v8a"})[0], ["istenmeyen mimari: armeabi-v7a"])
        self.assertIn("armeabi-v7a: libflutter.so yok", p.denetle(yol, {"arm64-v8a", "armeabi-v7a"})[0])

    def test_aab_yolu_ve_eksik_mimari(self):
        yol = self.paket([f"base/lib/arm64-v8a/{k}" for k in p.ZORUNLU])
        self.assertEqual(p.denetle(yol, {"arm64-v8a", "armeabi-v7a"})[0], ["mimari yok: armeabi-v7a"])


if __name__ == "__main__":
    unittest.main()
