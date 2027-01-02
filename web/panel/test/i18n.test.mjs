// Uygulama içi sayfaların çevirisi: t("…") ile yazılan her metnin üç sözlükte de (en, ar, hi) karşılığı olmalı; yer tutucular
// ({n}, {d}…) korunmalı. Karşılığı olmayan metin yabancı kullanıcıya Türkçe görünür.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), "../src");
const DICT = path.join(SRC, "shared/utils/i18n");
const LANGS = ["en", "ar", "hi"];
const dict = Object.fromEntries(LANGS.map((l) => [l, JSON.parse(fs.readFileSync(path.join(DICT, `${l}.json`), "utf8"))]));

const files = fs.readdirSync(SRC, { recursive: true }).map(String).filter((f) => /\.tsx?$/.test(f));
const used = new Map(); // metin → ilk geçtiği dosya
for (const f of files) {
  const s = fs.readFileSync(path.join(SRC, f), "utf8");
  for (const m of s.matchAll(/\bt\(\s*("(?:[^"\\\n]|\\.)*")/g)) used.set(JSON.parse(m[1]), f);
  for (const m of s.matchAll(/\bt\(\s*'((?:[^'\\\n]|\\.)*)'/g)) used.set(m[1].replace(/\\(.)/g, "$1"), f);
}

const holders = (s) => (s.match(/\{\w+\}/g) ?? []).sort().join();

test("yazılan her metnin üç dilde karşılığı var", () => {
  assert.ok(used.size > 400, `taranan metin sayısı: ${used.size}`);
  for (const l of LANGS) assert.deepEqual([...used].filter(([k]) => !dict[l][k]).map(([k, f]) => `${f}: ${k}`), [], l);
});

test("sözlükler aynı metinleri içerir, yer tutucular korunur", () => {
  const keys = Object.keys(dict.en).sort();
  for (const l of LANGS) {
    assert.deepEqual(Object.keys(dict[l]).sort(), keys, l);
    assert.deepEqual(keys.filter((k) => holders(k) !== holders(dict[l][k])), [], `${l}: yer tutucu`);
  }
});

// Değişkenle çevrilen etiketler (durum, tür, başlık listeleri): t(MAP[x]) biçiminde kullanılan sabit dizilerin elemanları.
test("durum ve tür listelerindeki etiketler sözlükte", () => {
  const LABELS = ["Yanıt bekliyor", "Yayıncı katıldı", "Yayıncı onaylama", "Reddedildi", "Süresi doldu", "Geri alındı", "Ayrıldı", "Katıldı", "Kaldırıldı",
    "Ajansa katılma", "Ajans değiştirme", "Ajanstan ayrılma", "Ajanstan çıkarılma", "Ajans onayı bekliyor", "TR Live inceliyor", "Onaylandı", "İptal",
    "Bu ay yeni yayıncı", "Bugün yayın yapan yayıncı", "Maaş seviyesine ulaşan yayıncı", "İnceleniyor", "Aktif", "Askıda", "Ödendi", "Bekliyor",
    "Kullanıcıya yükleme", "Stok alımı", "TR Live yüklemesi", "Fasulye ile gelen", "Ek Coin", "Alt bayiye aktarım", "Ana bayiden gelen", "İade / itiraz düzeltmesi",
    "Coin borcu düşümü", "Tamamlandı", "Hesaba geçecek", "İptal edildi", "Kart (Visa / Mastercard / Troy)", "Havale / EFT"];
  for (const l of LANGS) assert.deepEqual(LABELS.filter((k) => !dict[l][k]), [], l);
});

test("İngilizcede sayı 1 ise ad tekil yazılır", () => {
  const src = fs.readFileSync(path.join(SRC, "shared/utils/i18n.ts"), "utf8");
  const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
  const load = (search) => {
    const box = { exports: {} };
    const window = { location: { search }, sessionStorage: { getItem: () => null, setItem: () => {} } };
    new Function("require", "exports", "module", "window", js)((f) => dict[path.basename(f, ".json")], box.exports, box, window);
    return box.exports.t;
  };
  const en = load("?lang=en");
  assert.equal(en("{n} yayıncı", { n: 1 }), "1 host");
  assert.equal(en("{n} yayıncı", { n: 21 }), "21 hosts");
  assert.equal(en("{n} sipariş", { n: "1" }), "1 order");
  assert.equal(load("?lang=tr")("{n} yayıncı", { n: 1 }), "1 yayıncı");
  assert.equal(load("?lang=de")("{n} yayıncı", { n: 2 }), "2 hosts", "çevirisi olmayan dil: İngilizce");
});
