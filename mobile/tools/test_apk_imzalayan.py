"""apk_imzalayan.py birim testleri: imza bloğu bayt düzeyinde kurulur (anahtar gerekmez).

Gerçek imzalı APK ile karşılaştırma (apksig + keytool) bu testlerin dışında, bir kez elle yapıldı; bkz.
docs/EKSIK_TAMAMLAMA_2_178.md bölüm 13.
"""
import hashlib
import io
import os
import struct
import subprocess
import sys
import tempfile
import unittest
import zipfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import apk_imzalayan as ai  # noqa: E402

V2, V3 = 0x7109871A, 0xF05368C0


def lp(b):
    return struct.pack("<I", len(b)) + b


def imzalayan(sertifikalar, v3=False):
    imzali = lp(lp(b"\x01\x02" * 4)) + lp(b"".join(lp(c) for c in sertifikalar))
    if v3:
        imzali += struct.pack("<II", 24, 0x7FFFFFFF) + lp(b"")
    govde = lp(imzali)
    if v3:
        govde += struct.pack("<II", 24, 0x7FFFFFFF)
    govde += lp(lp(b"imza")) + lp(b"acik-anahtar")
    return lp(govde)


def blok(ciftler):
    govde = b"".join(struct.pack("<QI", len(d) + 4, k) + d for k, d in ciftler)
    boyut = len(govde) + 8 + 16
    return struct.pack("<Q", boyut) + govde + struct.pack("<Q", boyut) + ai.SIHIR


def apk(ciftler=None):
    tampon = io.BytesIO()
    with zipfile.ZipFile(tampon, "w") as z:
        z.writestr("AndroidManifest.xml", b"x" * 100)
        z.writestr("classes.dex", b"y" * 300)
    veri = tampon.getvalue()
    if ciftler is None:
        return veri
    eocd = veri.rfind(ai.EOCD_IMZA)
    (cd,) = struct.unpack_from("<I", veri, eocd + 16)
    b = blok(ciftler)
    yeni = bytearray(veri[:cd] + b + veri[cd:])
    struct.pack_into("<I", yeni, eocd + len(b) + 16, cd + len(b))
    return bytes(yeni)


def ozet(b):
    return hashlib.sha256(b).hexdigest().upper()


class Testler(unittest.TestCase):
    def test_tek_v2_imzalayan(self):
        c = b"sertifika-bir"
        self.assertEqual(ai.imzalayanlar(apk([(V2, lp(imzalayan([c])))])), [("v2", 1, ozet(c))])

    def test_ilk_sertifika_imzalayandir(self):
        c1, c2 = b"imzalayan", b"ara-sertifika"
        self.assertEqual(ai.imzalayanlar(apk([(V2, lp(imzalayan([c1, c2])))])), [("v2", 1, ozet(c1))])

    def test_v2_ve_v3_ayni_sertifika(self):
        c = b"sertifika-bir"
        s = ai.imzalayanlar(apk([(V2, lp(imzalayan([c]))), (V3, lp(imzalayan([c], v3=True)))]))
        self.assertEqual(s, [("v2", 1, ozet(c)), ("v3", 1, ozet(c))])

    def test_iki_imzalayan(self):
        c1, c2 = b"bir", b"iki"
        s = ai.imzalayanlar(apk([(V2, lp(imzalayan([c1]) + imzalayan([c2])))]))
        self.assertEqual(s, [("v2", 1, ozet(c1)), ("v2", 2, ozet(c2))])

    def test_bilinmeyen_blok_atlanir(self):
        c = b"bir"
        s = ai.imzalayanlar(apk([(0x42726577, b"\x00" * 64), (V2, lp(imzalayan([c])))]))
        self.assertEqual(s, [("v2", 1, ozet(c))])

    def test_imza_blogu_yok(self):
        with self.assertRaisesRegex(ai.ImzaHatasi, "imza bloğu yok"):
            ai.imzalayanlar(apk())

    def test_zip_degil(self):
        with self.assertRaisesRegex(ai.ImzaHatasi, "EOCD"):
            ai.imzalayanlar(b"bu bir apk degil" * 10)

    def test_tutarsiz_boyut(self):
        v = bytearray(apk([(V2, lp(imzalayan([b"bir"])))]))
        i = v.find(ai.SIHIR) - 8
        struct.pack_into("<Q", v, i, struct.unpack_from("<Q", v, i)[0] + 1)
        with self.assertRaises(ai.ImzaHatasi):
            ai.imzalayanlar(bytes(v))

    def test_kesik_imzalayan(self):
        with self.assertRaises(ai.ImzaHatasi):
            ai.imzalayanlar(apk([(V2, lp(b"\xff\xff\x00\x00kesik"))]))

    def test_sertifikasiz_imzalayan(self):
        with self.assertRaisesRegex(ai.ImzaHatasi, "sertifika yok"):
            ai.imzalayanlar(apk([(V2, lp(imzalayan([])))]))

    def test_komut_satiri(self):
        c = b"bir"
        with tempfile.TemporaryDirectory() as d:
            iyi, kotu = os.path.join(d, "a.apk"), os.path.join(d, "b.apk")
            with open(iyi, "wb") as f:
                f.write(apk([(V2, lp(imzalayan([c])))]))
            with open(kotu, "wb") as f:
                f.write(apk())
            arac = os.path.join(os.path.dirname(os.path.abspath(__file__)), "apk_imzalayan.py")
            r = subprocess.run([sys.executable, arac, iyi], capture_output=True, text=True)
            self.assertEqual((r.returncode, r.stdout.strip()), (0, f"v2 1 {ozet(c)}"))
            r = subprocess.run([sys.executable, arac, kotu], capture_output=True, text=True)
            self.assertEqual(r.returncode, 2)
            self.assertEqual(r.stdout, "")


if __name__ == "__main__":
    unittest.main()
