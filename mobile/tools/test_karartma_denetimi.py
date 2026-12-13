"""karartma_denetimi.py birim testleri: geçerli harita geçer; boş/bozuk/eksik harita ve karartılmamış uygulama sınıfları yakalanır."""
import json
import pathlib
import sys
import tempfile
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import karartma_denetimi as k  # noqa: E402


class KarartmaDenetimiTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.d = pathlib.Path(self.tmp.name)
        lib = self.d / "lib"
        lib.mkdir()
        siniflar = ["_RoomScreenState"] + [f"Sinif{i}" for i in range(40)]
        (lib / "a.dart").write_text("".join(f"class {c} {{}}\n" for c in siniflar))
        (lib / "b.g.dart").write_text("class UretilmisSinif {}\n")
        self.lib = str(lib)
        self.siniflar = siniflar

    def tearDown(self):
        self.tmp.cleanup()

    def harita(self, ciftler):
        p = self.d / "harita.json"
        p.write_text(json.dumps([x for c in ciftler for x in c]))
        return str(p)

    def gecerli_ciftler(self):
        ciftler = [(f"sdk{i}", f"x{i}") for i in range(600)]
        ciftler += [(c, f"k{i}") for i, c in enumerate(self.siniflar)]
        ciftler += [("", ""), ("ayni", "ayni")]
        return ciftler

    def test_gecerli_harita_gecer(self):
        sorunlar, ozet = k.denetle(self.harita(self.gecerli_ciftler()), self.lib)
        self.assertEqual(sorunlar, [])
        self.assertEqual(ozet["karartilan_uygulama_sinifi"], 41)
        self.assertEqual(ozet["uygulama_sinifi"], 41)  # .g.dart sayılmaz

    def test_dosya_yok(self):
        sorunlar, _ = k.denetle(str(self.d / "yok.json"), self.lib)
        self.assertTrue(any("okunamadı" in s for s in sorunlar))

    def test_bozuk_json_ve_tek_sayi(self):
        p = self.d / "bozuk.json"
        p.write_text("{")
        self.assertTrue(k.denetle(str(p), self.lib)[0])
        p.write_text(json.dumps(["a", "b", "c"]))
        self.assertTrue(any("biçim" in s for s in k.denetle(str(p), self.lib)[0]))

    def test_kimlik_esleme_karartma_sayilmaz(self):
        ciftler = [(c, c) for c in self.siniflar] + [(f"sdk{i}", f"sdk{i}") for i in range(600)]
        sorunlar, ozet = k.denetle(self.harita(ciftler), self.lib)
        self.assertEqual(ozet["yeniden_adlandirma"], 0)
        self.assertGreaterEqual(len(sorunlar), 3)

    def test_oda_ekrani_karartilmamissa_hata(self):
        ciftler = [c for c in self.gecerli_ciftler() if c[0] != "_RoomScreenState"]
        sorunlar, _ = k.denetle(self.harita(ciftler), self.lib)
        self.assertTrue(any("_RoomScreenState" in s for s in sorunlar))

    def test_az_uygulama_sinifi_hata(self):
        ciftler = [(f"sdk{i}", f"x{i}") for i in range(600)] + [("_RoomScreenState", "a")]
        sorunlar, _ = k.denetle(self.harita(ciftler), self.lib)
        self.assertTrue(any("uygulama sınıflarından" in s for s in sorunlar))

    def test_main_cikis_kodu(self):
        self.assertEqual(k.main(["x", self.harita(self.gecerli_ciftler()), self.lib]), 0)
        self.assertEqual(k.main(["x", str(self.d / "yok.json"), self.lib]), 1)


if __name__ == "__main__":
    unittest.main()
