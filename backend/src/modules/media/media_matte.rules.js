// Siyah zeminli (saydamlığı olmayan) videodan şeffaflık maskesi çıkarma: saf hesap, dosya ve süreç yok.
//
// Eski yöntem "ne kadar parlaksa o kadar opak" idi. Işık ve kıvılcımda doğru, ama nesnenin gövdesinde yanlış: koyu mor bir kutu
// %40 opak kalıyor, arkasındaki sohbet içinden görünüyordu. Burada iki şey ayrılır:
//   - NESNE: keskin kenarlarla çevrili bölge → tam opak (içi koyu da olsa).
//   - IŞIK : kenarı olmayan, siyaha yumuşakça sönen bölge → parlaklığı kadar saydam.
//
// Ayırma: dış çerçeveden içeri "su" yürütülür. Su, yumuşak geçişlerden (ışıma) geçer, keskin kenarda durur. Suyun ulaşamadığı
// yer nesnedir. Kenardaki küçük kopukluklardan sızmasın diye su bir "top" gibi yürür (top, çapından dar aralıktan geçemez).

/** RGB kareden en parlak kanal (h x w), [k] kat küçültülmüş kutu ortalaması. */
export function lumaMax(rgb, w, h, k) {
  const W = Math.floor(w / k); const H = Math.floor(h / k); const out = new Float32Array(W * H); const area = k * k;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let s = 0;
      for (let j = 0; j < k; j++) {
        let i = ((y * k + j) * w + x * k) * 3;
        for (let t = 0; t < k; t++, i += 3) { const r = rgb[i]; const g = rgb[i + 1]; const b = rgb[i + 2]; s += r > g ? (r > b ? r : b) : g > b ? g : b; }
      }
      out[y * W + x] = s / area;
    }
  }
  return { m: out, W, H };
}

/** Kare içinde yarıçapı r olan kutu ile en büyük değer (genişletme). İki geçiş: satır, sütun. */
function dilate(src, W, H, r) {
  const a = new Uint8Array(W * H); const b = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    let run = 0; const o = y * W;
    for (let x = 0; x < W; x++) { run = src[o + x] ? r + 1 : run - 1; if (run > 0) a[o + x] = 1; }
    run = 0;
    for (let x = W - 1; x >= 0; x--) { run = src[o + x] ? r + 1 : run - 1; if (run > 0) a[o + x] = 1; }
  }
  for (let x = 0; x < W; x++) {
    let run = 0;
    for (let y = 0; y < H; y++) { run = a[y * W + x] ? r + 1 : run - 1; if (run > 0) b[y * W + x] = 1; }
    run = 0;
    for (let y = H - 1; y >= 0; y--) { run = a[y * W + x] ? r + 1 : run - 1; if (run > 0) b[y * W + x] = 1; }
  }
  return b;
}

/** Dış çerçeveden başlayarak open=1 olan komşu bölgeleri işaretler (4 yön). */
function flood(open, W, H) {
  const out = new Uint8Array(W * H); const q = new Int32Array(W * H); let n = 0;
  const push = (i) => { if (open[i] && !out[i]) { out[i] = 1; q[n++] = i; } };
  for (let x = 0; x < W; x++) { push(x); push((H - 1) * W + x); }
  for (let y = 0; y < H; y++) { push(y * W); push(y * W + W - 1); }
  for (let k = 0; k < n; k++) {
    const i = q[k]; const x = i % W;
    if (x > 0) push(i - 1); if (x < W - 1) push(i + 1); if (i >= W) push(i - W); if (i < W * (H - 1)) push(i + W);
  }
  return out;
}

/**
 * İki harita (küçük boy, 0 / 255). m: lumaMax çıktısı; bg: videonun siyah düzeyi.
 *  inside: keskin kenarla çevrili alan. Burada PARLAK piksel nesnedir (opak); koyu piksel yine kendi parlaklığında kalır.
 *  filled: parlak gövdenin içinde kapalı kalan DÜZGÜN koyu parça (lastik, plak, cam). Koyu olsa da opaktır.
 *
 * Neden iki ayrı kural: tüy, duman, ışık izi gibi yarı saydam şeylerin de kenarı keskindir. Gerçek maskeli 6 efektte ölçüldü:
 * kenarla çevrili alanda opak piksellerin %98'i 84'ten parlak, yarı saydam (alfa < 110) piksellerin tamamı 112'den koyu. Koyu ama
 * opak olan tek şey gövdenin içindeki düzgün yüzeyler; aradaki boşluklar ise tam siyahtır ya da sert değişir.
 */
export function solidMap(m, W, H, bg, { edge = 22, ball = 3 } = {}) {
  const N = W * H;
  const wall = new Uint8Array(N); const free = new Uint8Array(N); const dark = new Uint8Array(N); const body = new Uint8Array(N);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (x > 0 && x < W - 1 && y > 0 && y < H - 1) {
        const gx = Math.abs(m[i + 1] - m[i - 1]); const gy = Math.abs(m[i + W] - m[i - W]);
        if ((gx > gy ? gx : gy) > edge) wall[i] = 1;
      }
      free[i] = 1 - wall[i]; dark[i] = m[i] < bg + 14 ? 1 : 0; body[i] = m[i] > bg + 110 ? 1 : 0;
    }
  }
  // Top: duvarlar r kadar kalınlaştırılır, su kalan boşlukta yürür, sonra r kadar geri genişler (duvara dayanır).
  const thick = dilate(wall, W, H, ball);
  const open = new Uint8Array(N); for (let i = 0; i < N; i++) open[i] = 1 - thick[i];
  let water = flood(open, W, H);
  for (let s = 0; s < ball; s++) water = grow(water, free, W, H);
  for (let s = 0; s < ball + 1; s++) water = grow(water, dark, W, H);
  const inside = new Uint8Array(N); for (let i = 0; i < N; i++) inside[i] = water[i] ? 0 : 255;
  return { inside, filled: enclosed(m, body, W, H, bg) };
}

const RIM = 5;
/** Parlak gövdenin içinde kapalı kalan koyu parçalardan nesneye ait olanlar. */
function enclosed(m, body, W, H, bg) {
  const N = W * H; const out = new Uint8Array(N);
  const open = new Uint8Array(N); for (let i = 0; i < N; i++) open[i] = 1 - body[i];
  const outer = flood(open, W, H);
  const seen = new Uint8Array(N); const q = new Int32Array(N);
  for (let s = 0; s < N; s++) {
    if (seen[s] || body[s] || outer[s]) continue;
    let n = 0; let black = 0; let sum = 0; let vary = 0; let rim = 0; let thick = 0; q[n++] = s; seen[s] = 1;
    // Çevreleyen gövde kalın mı: sınırdan RIM piksel dışarıda da gövde var mı? İnce telin (bıyık, halat) içi boşluktur, dolmaz.
    const wall = (x, y, dx, dy) => { if (!body[(y + dy) * W + x + dx]) return; rim++; const a = x + dx * RIM; const b = y + dy * RIM; if (a >= 0 && a < W && b >= 0 && b < H && body[b * W + a]) thick++; };
    for (let k = 0; k < n; k++) {
      const i = q[k]; const x = i % W; const y = (i - x) / W; const v = m[i] - bg;
      sum += v; if (v < 4) black++;
      if (x < W - 1) vary += Math.abs(m[i + 1] - m[i]);
      const go = (j) => { if (!seen[j] && !body[j] && !outer[j]) { seen[j] = 1; q[n++] = j; } };
      if (x > 0) { go(i - 1); wall(x, y, -1, 0); } if (x < W - 1) { go(i + 1); wall(x, y, 1, 0); }
      if (y > 0) { go(i - W); wall(x, y, 0, -1); } if (y < H - 1) { go(i + W); wall(x, y, 0, 1); }
    }
    // Ölçüm: gerçek gövde parçalarında değişim/parlaklık 0,02-0,21, boşluklarda 0,22-1,8 (docs/HEDIYE_MEDYA.md).
    if (black > n * 0.02 || sum < n * 36 || vary > sum * 0.2 || thick < rim * 0.6) continue;
    for (let k = 0; k < n; k++) out[q[k]] = 255;
  }
  return out;
}

function grow(src, allowed, W, H) {
  const out = Uint8Array.from(src);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (out[i] || !allowed[i]) continue;
      if ((x > 0 && src[i - 1]) || (x < W - 1 && src[i + 1]) || (y > 0 && src[i - W]) || (y < H - 1 && src[i + W])) out[i] = 1;
    }
  }
  return out;
}

/**
 * Üst üste karelerin nesne haritalarından bu karenin haritası (0-1): tek karelik kopukluk titreme yapmasın. mid: bu karenin sırası.
 * Nesne bu karede burada değilse yalnız çoğunluk onu ekler; hızlı giden parça komşu karelerdeki yerinde gölge bırakmaz.
 */
export function vote(maps, mid = maps.length >> 1) {
  const n = maps[0].length; const out = new Float32Array(n); const cur = maps[mid];
  for (const m of maps) for (let i = 0; i < n; i++) out[i] += m[i];
  for (let i = 0; i < n; i++) {
    const v = out[i] / (maps.length * 255);
    const w = cur[i] ? 0.5 + v * 0.85 : (v - 0.4) * 2.5;
    out[i] = w < 0 ? 0 : w > 1 ? 1 : w;
  }
  return out;
}

/** 3x3 yumuşatma (nesne haritasının basamaklı kenarı için). */
export function soften(src, W, H) {
  const t = new Float32Array(W * H); const o = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = y * W + x; t[i] = (src[x > 0 ? i - 1 : i] + 2 * src[i] + src[x < W - 1 ? i + 1 : i]) / 4; }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = y * W + x; o[i] = (t[y > 0 ? i - W : i] + 2 * t[i] + t[y < H - 1 ? i + W : i]) / 4; }
  return o;
}

/**
 * Tam boy karenin maskesi: alfa = parlaklık, nesne bölgesinde opağa çekilmiş. Renk ön-çarpımlı kalır (siyah üstündeki görüntünün
 * kendisi). inside / filled: 0-1 arası, küçük boy (W x H). lo-hi: nesne içinde opaklığa geçişin parlaklık aralığı.
 * out: yan yana RGB (2w x h) — solda renk, sağda maske.
 */
export function composePair(rgb, w, h, inside, filled, W, H, k, bg, out, { lo = 80, hi = 170 } = {}) {
  const gain = 255 / (255 - bg);
  for (let y = 0; y < h; y++) {
    const fy = Math.min(H - 1, Math.max(0, (y + 0.5) / k - 0.5)); const y0 = fy | 0; const y1 = Math.min(H - 1, y0 + 1); const wy = fy - y0;
    const r0 = y0 * W; const r9 = y1 * W;
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 3; const o = (y * 2 * w + x) * 3; const q = o + w * 3;
      const r = rgb[i] - bg; const g = rgb[i + 1] - bg; const b = rgb[i + 2] - bg;
      const r1 = r > 0 ? r * gain : 0; const g1 = g > 0 ? g * gain : 0; const b1 = b > 0 ? b * gain : 0;
      const key = r1 > g1 ? (r1 > b1 ? r1 : b1) : g1 > b1 ? g1 : b1;
      out[o] = r1; out[o + 1] = g1; out[o + 2] = b1;
      const fx = Math.min(W - 1, Math.max(0, (x + 0.5) / k - 0.5)); const x0 = fx | 0; const x1 = Math.min(W - 1, x0 + 1); const wx = fx - x0;
      const at = (s) => (s[r0 + x0] * (1 - wx) + s[r0 + x1] * wx) * (1 - wy) + (s[r9 + x0] * (1 - wx) + s[r9 + x1] * wx) * wy;
      let v = (key - lo) / (hi - lo); v = v < 0 ? 0 : v > 1 ? 1 : v;
      let f = v > 0 ? v * v * (3 - 2 * v) * at(inside) : 0;
      // Gövde içi parça yalnız ortasında opak: kenarında yumuşar, dışarı taşmaz.
      const c = (at(filled) - 0.5) * 2;
      if (c > f) f = c;
      const a = key + (255 - key) * f;
      out[q] = out[q + 1] = out[q + 2] = a > 255 ? 255 : a;
    }
  }
  return out;
}

/**
 * Düz videonun türü (karelerin çoğuna bakılır; tek parlama sonucu değiştirmez):
 *  'effect' : siyah zeminde nesne / ışık → zemin saydam.
 *  'skyline': bina, manzara, bayrak; gökyüzü ya da şeritleri siyah → siyah yerler saydam, manzaranın kendisi dolu.
 *  'scene'  : karenin bütünü dolu → şeffaf yapılamaz, kenarı yumuşatılır.
 * Eşikler 105 gerçek hediye videosunda ölçüldü (docs/HEDIYE_MEDYA.md).
 */
export function plainKind(frames, w, h) {
  const b = Math.max(2, Math.round(Math.min(w, h) * 0.06)); let busy = 0; let full = 0; let ground = 0;
  for (const f of frames) {
    const border = []; let black = 0; let low = 0; let sides = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 3; const m = Math.max(f[i], f[i + 1], f[i + 2]); const lit = m > 30 ? 1 : 0;
        if (m < 20) black++;
        if (y >= h - b) low += lit; else if (x < b || x >= w - b) sides += lit;
        if (y < b || y >= h - b || x < b || x >= w - b) border.push(m);
      }
    }
    border.sort((p, q) => p - q); black /= w * h;
    if ((border[border.length >> 1] ?? 0) > 30 || black < 0.25) busy++;
    if (black < 0.12 && border[Math.floor(border.length * 0.3)] > 30) full++;
    // Altta kenardan kenara zemin, yanlarda da dolu: siyah zeminde duran nesne değil, manzara.
    if (low > w * b * 0.9 && sides > 2 * b * (h - b) * 0.3) ground++;
  }
  if (full * 2 > frames.length) return 'scene';
  return busy * 2 > frames.length || ground * 2 > frames.length ? 'skyline' : 'effect';
}

/** Kutu içinde en büyük (sign 1) ya da en küçük (sign -1) değer; iki geçiş. */
function boxExtreme(src, W, H, r, sign) {
  const pick = sign > 0 ? Math.max : Math.min; const t = new Float32Array(W * H); const o = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let v = src[y * W + x]; for (let d = Math.max(0, x - r); d <= Math.min(W - 1, x + r); d++) v = pick(v, src[y * W + d]); t[y * W + x] = v; }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let v = t[y * W + x]; for (let d = Math.max(0, y - r); d <= Math.min(H - 1, y + r); d++) v = pick(v, t[d * W + x]); o[y * W + x] = v; }
  return o;
}

/** Manzaranın dolu bölgesi (0-1): küçük koyu delikler (pencere, taş arası) kapatılır; siyaha yakın yer boş kalır. */
export function skylineMap(m, W, H, bg, { r = 2, lo = 16, hi = 60 } = {}) {
  const c = boxExtreme(boxExtreme(m, W, H, r, 1), W, H, r, -1);
  for (let i = 0; i < c.length; i++) { const v = (c[i] - bg - lo) / (hi - lo); c[i] = v < 0 ? 0 : v > 1 ? 1 : v; }
  return c;
}

/**
 * Baştaki / sondaki siyah kısım. levels: kare başına parlaklık (0-255). Döner: { in, out }, her biri [ilk, son] kare ya da null.
 * Siyahtan açılan ve siyaha sönen sahnede maske de aynı aralıkta açılıp söner; yoksa ekranda siyah kutu görünürdü.
 */
export function fadeSpan(levels, { dark = 16, most = 45 } = {}) {
  const n = levels.length;
  const side = (at) => {
    if (n < 4 || levels[at(0)] >= dark) return null;
    let a = 0; while (a < n && levels[at(a)] < dark) a++;
    if (a >= n) return null;
    let b = a; while (b + 1 < n && b - a < most && levels[at(b + 1)] > levels[at(b)] + 1.5) b++;
    return [a - 1, b];
  };
  const head = side((i) => i); const tail = side((i) => n - 1 - i);
  return { in: head, out: tail && [n - 1 - tail[1], n - 1 - tail[0]] };
}

/** Videonun siyah düzeyi: dış çerçevedeki piksellerin ortancası (0-24 arası). */
export function blackLevel(frames, w, h) {
  const v = [];
  for (const f of frames) {
    for (let x = 0; x < w; x += 3) for (const y of [0, 1, h - 2, h - 1]) { const i = (y * w + x) * 3; v.push(Math.max(f[i], f[i + 1], f[i + 2])); }
    for (let y = 0; y < h; y += 3) for (const x of [0, 1, w - 2, w - 1]) { const i = (y * w + x) * 3; v.push(Math.max(f[i], f[i + 1], f[i + 2])); }
  }
  v.sort((a, b) => a - b);
  return Math.min(24, v[v.length >> 1] ?? 0);
}

/**
 * Maske parlaklıktan mı üretilmiş ("ne kadar parlaksa o kadar dolu": eski dönüştürücünün işi), gerçek mi?
 * pairs: yan yana RGB kareler (solda renk, sağda maske; her yarı w x h). Üretilmiş maskede aynı parlaklıktaki piksellerin maskesi hep
 * aynıdır ve koyu ama dolu piksel hiç yoktur. Ölçüm: üretilmişte sapma 5,9-7,7 ve koyu-dolu %0; 24 gerçek dosyada sapma en az 10,6
 * (docs/HEDIYE_MEDYA.md).
 */
export function maskFollowsBrightness(pairs, w, h) {
  const n = new Float64Array(32); const s = new Float64Array(32); const q = new Float64Array(32); let total = 0; let solidDark = 0;
  for (const f of pairs) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * 2 * w + x) * 3; const j = i + w * 3;
        const c = Math.max(f[i], f[i + 1], f[i + 2]); const a = Math.max(f[j], f[j + 1], f[j + 2]);
        if (c < 6 && a < 6) continue;
        const b = c >> 3; n[b]++; s[b] += a; q[b] += a * a; total++;
        if (a > c + 60) solidDark++;
      }
    }
  }
  if (!total) return false;
  let spread = 0;
  for (let b = 0; b < 32; b++) if (n[b]) spread += q[b] - (s[b] * s[b]) / n[b];
  return Math.sqrt(spread / total) < 9 && solidDark < total * 0.003;
}
