import fs from 'node:fs/promises';
import path from 'node:path';
import { run, withTemp, ffmpegAvailable, heavy, jobShare, probeFull, iconFromRects } from './media_tools.service.js';
import { vapcJson, writeVapc } from './media.service.js';
import { matteVideo } from './media_matte.service.js';
import { maskFollowsBrightness } from './media_matte.rules.js';

// Şeffaf video (hediye, giriş efekti, çerçeve) için TEK standart biçim: Tencent VAP düzeni.
//
//   +----------------+----+--------+
//   | renk  (w x h)  | 4  | maske  |    renk = asıl renk x şeffaflık (ön-çarpımlı, siyah üstünde)
//   |                | px | (alfa) |    maske: kare bütçesine sığan en büyük boy (en az yarım)
//   +----------------+----+--------+
//
// Neden böyle: telefondaki oynatıcı ekrana "renk + (1 - alfa) x zemin" çizer. Renk düz (çarpılmamış) gelirse yarı saydam yerler
// parlar, kenarda beyaz hale çıkar. Kare toplamı 1080p'yi (8160 blok) aşarsa ucuz telefonların video çözücüsü dosyayı açamaz;
// uzun efektlerde bu yüzden maske küçültülür (satıcıların VAP dosyaları da böyledir).
//
// Renk standardı dosyaya yazılır (BT.709, sınırlı aralık): yazılmazsa telefon tahmin eder ve renkler kayar.

export const GAP = 4;
/** Telefonların çoğunun çözebildiği en büyük kare (16x16 blok): 1920x1088. */
export const FRAME_BLOCKS = 8160;
const BLOCKS_PER_SEC = 244800; // 1080p, 30 kare
/** Bakım yönteminin sürümü: yöntem değişince artırılır, kayıtlı bütün videolar yeniden gözden geçirilir. */
export const CARE_VERSION = 1;
/** Bunun üstündeki bit hızında gelen dosya (kbit/sn) yeniden sıkıştırılır: gözle fark yok, dosya yarıya iner. */
const HEAVY_KBPS = 3500;
/** Boyut sınırındaki pay: 752 ya da 768 piksellik dosyayı 750'ye indirmek için baştan sıkıştırmak kazandırmaz, bozar. */
export const SLACK = 1.1;

const even = (n) => Math.max(2, Math.round(n / 2) * 2);
const up16 = (n) => Math.ceil(n / 16) * 16;

/**
 * Görüntü boyu ve kare hızı için dosya düzeni. Maske, kare bütçesine sığan en büyük boyda tutulur (kenar keskinliği maskeden gelir):
 * 750x1334'te renkle aynı boy, 750x1624'te %70. Döner: { w, h, aw, ah, ax, vw, vh, blocks }.
 */
export function planLayout(w, h, fps = 30) {
  const rows = up16(h) / 16;
  const cols = Math.floor(Math.min(FRAME_BLOCKS, BLOCKS_PER_SEC / Math.max(1, fps)) / rows);
  const k = Math.max(0.5, Math.min(1, (cols * 16 - w - GAP) / w));
  const aw = Math.max(2, Math.floor((w * k) / 2) * 2); const ah = Math.max(2, Math.floor((h * k) / 2) * 2);
  const vw = up16(w + GAP + aw); const vh = up16(h);
  return { w, h, aw, ah, ax: w + GAP, vw, vh, blocks: (vw / 16) * (vh / 16) };
}

/** Oranı bozmadan sınıra sığdırır; büyütmez. Sınırı en çok %10 aşan görüntü olduğu gibi kalır (az küçültme yalnız bulanıklaştırır). */
export function fitSize(w, h, maxW, maxH) {
  const k = Math.min(1, maxW / w, maxH / h);
  return k > 1 / SLACK - 0.001 ? [even(w), even(h)] : [even(w * k), even(h * k)];
}

/** Dosyanın kendi yazdığı renk standardı; yazmıyorsa hangi araçla üretildiğine göre. */
function matrixOf(info, paired) {
  if (info.space === 'bt709') return 'bt709';
  if (['smpte170m', 'bt470bg', 'fcc'].includes(info.space)) return 'bt601';
  if (info.space && info.space.startsWith('bt2020')) return 'bt2020';
  // Etiketsiz yan yana dosyalar (VapTool, After Effects çıktıları) ffmpeg'in varsayılanı BT.601 ile üretilir: ölçüldü (aynı
  // efektin görsel sürümüyle karşılaştırıldı). Etiketsiz sıradan HD video ise BT.709'dur.
  return paired ? 'bt601' : info.h >= 720 ? 'bt709' : 'bt601';
}

// ---------------------------------------------------------------- düzeni tanıma

/** Videodan eşit aralıklı en çok n kare (küçültülmüş, ham RGB). */
async function sampleRgb(file, info, n = 10, maxSide = 360) {
  const k = Math.min(1, maxSide / Math.max(info.w, info.h));
  const w = Math.max(8, Math.round((info.w * k) / 4) * 4); const h = Math.max(8, Math.round((info.h * k) / 4) * 4);
  const step = Math.max(1, Math.floor(info.frames / n));
  const m = matrixOf(info, false);
  const raw = await run('ffmpeg', ['-v', 'error', '-i', file, '-an', '-vf', `select='not(mod(n-${step >> 1}\\,${step}))',scale=${w}:${h}:flags=area:in_color_matrix=${m}`,
    '-fps_mode', 'passthrough', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { timeoutMs: 120000 });
  const size = w * h * 3;
  const frames = [];
  for (let o = 0; o + size <= raw.length; o += size) frames.push(raw.subarray(o, o + size));
  return { w, h, frames };
}

/** Bir yarı "maske", öteki "renk" sayılırsa ne kadar tutarlı? Bütün kareler üzerinden. */
function scoreHalf({ w, frames }, mask, color) {
  const [mx, my] = mask; const [cx, cy, hw, hh] = color;
  let n = 0; let lit = 0; let grey = 0; let sat = 0; let viol = 0; let empty = 0; let cLit = 0; let covered = 0; let both = 0; let ink = 0;
  for (const f of frames) {
    for (let y = 2; y < hh - 2; y++) {
      for (let x = 2; x < hw - 2; x++) {
        const i = ((y + my) * w + x + mx) * 3; const j = ((y + cy) * w + x + cx) * 3;
        const a = Math.max(f[i], f[i + 1], f[i + 2]); const am = Math.min(f[i], f[i + 1], f[i + 2]);
        const c = Math.max(f[j], f[j + 1], f[j + 2]); const cm = Math.min(f[j], f[j + 1], f[j + 2]);
        n++;
        if (a > 24) { lit++; grey += a - am; if (c > 24) both++; } else if (a < 16) empty++;
        if (c > 24) { cLit++; sat += c - cm; if (a > 12) covered++; }
        if (c > a + 28) viol++;
        ink += a;
      }
    }
  }
  return {
    lit: lit / n, grey: lit ? grey / lit : 255, sat: cLit ? sat / cLit : 0, viol: viol / n, empty: empty / n,
    covered: cLit ? covered / cLit : 0, both: lit ? both / lit : 0, ink: ink / n,
  };
}

/**
 * Yan yana / alt alta şeffaf video mu? Birden çok kareye bakar (tek kare yanıltır: açılışta ya da parlamada yarılar benzeşir).
 * Döner: { side: 'left'|'right'|'top'|'bottom', premultiplied } ya da null (düz video).
 */
export function detectLayout(s) {
  const hw = s.w >> 1; const hh = s.h >> 1;
  const cand = {
    left: [[0, 0], [hw, 0, hw, s.h]],
    right: [[hw, 0], [0, 0, hw, s.h]],
    top: [[0, 0], [0, hh, s.w, hh]],
    bottom: [[0, hh], [0, 0, s.w, hh]],
  };
  let best = null;
  for (const [side, [mask, color]] of Object.entries(cand)) {
    const r = scoreHalf(s, mask, color);
    if (r.lit < 0.002 || r.grey > 9) continue; // maske yarısı boş ya da renkli
    // Ön-çarpımlı dosyada renk hiçbir yerde maskeyi aşamaz ve rengin olduğu yerde maske vardır.
    const pre = r.viol < 0.012 && r.covered > 0.97;
    // Çarpılmamış (düz renkli) dosya: maske tamamen renksiz ve boş zeminli, öteki yarı renkli; maskenin dolu olduğu yerde renk de var.
    const straight = !pre && r.grey < 5 && r.sat > 14 && r.empty > 0.1 && r.both > 0.85;
    if (!pre && !straight) continue;
    // Doğru eşleşmede maske, renkten her yerde en az onun kadar parlaktır; ters eşleşme "viol" ile elenir. Kalan eşitlikte
    // (gri efekt) ihlali az, mürekkebi çok olan maske seçilir.
    const score = (pre ? 0 : 10) + r.viol * 100 - r.ink / 255;
    if (!best || score < best.score) best = { side, premultiplied: pre, score };
  }
  return best ? { side: best.side, premultiplied: best.premultiplied } : null;
}

/** Eşit yarılı düzende renk ve maske bölgeleri [x, y, w, h]. */
export function halfRects(w, h, side) {
  const hw = w >> 1; const hh = h >> 1;
  switch (side) {
    case 'right': return { rgb: [0, 0, hw, h], mask: [hw, 0, hw, h] };
    case 'top': return { rgb: [0, hh, w, hh], mask: [0, 0, w, hh] };
    case 'bottom': return { rgb: [0, 0, w, hh], mask: [0, hh, w, hh] };
    default: return { rgb: [hw, 0, hw, h], mask: [0, 0, hw, h] };
  }
}

// ---------------------------------------------------------------- ekrandaki yer bilgisi

/**
 * Efektin tuval içinde nerede çizildiği. Uygulama bununla hediyeyi yerine koyar: kenara taşan sahne ekranı kaplar (kesik çizgi
 * görünmez), ortada duran nesne görüntülü yayında yayıncının yüzünü örtmeyecek yere iner.
 * masks: küçültülmüş gri maske kareleri. Döner: { b: çizimin kutusu [x0,y0,x1,y1] (binde), m: asıl gövdenin kutusu,
 * e: 'ltrb' (taşan kenarlar), c: doluluk (%), top: en dolu kare }.
 */
export function placementOf(masks, w, h) {
  const n = masks.length;
  const peak = new Uint8Array(w * h);
  const total = new Float64Array(w * h);
  const edge = { l: 0, t: 0, r: 0, b: 0 };
  let cover = 0; let top = 0; let topMass = -1;
  for (let k = 0; k < n; k++) {
    const m = masks[k];
    let mass = 0; let solid = 0;
    for (let i = 0; i < m.length; i++) { const v = m[i]; if (v > peak[i]) peak[i] = v; if (v > 40) total[i] += v; mass += v; if (v > 200) solid++; }
    cover = Math.max(cover, solid / m.length);
    // Simge için en dolu kare: açılış ve kapanış hariç.
    if (k >= n * 0.3 && k <= n * 0.85 && mass > topMass) { topMass = mass; top = k; }
    const side = (from, stride, len) => { let c = 0; for (let i = 0; i < len; i++) if (m[from + i * stride] > 96) c++; return c / len; };
    if (side(0, w, h) > 0.08) edge.l++;
    if (side(w - 1, w, h) > 0.08) edge.r++;
    if (side(0, 1, w) > 0.12) edge.t++;
    if (side((h - 1) * w, 1, w) > 0.12) edge.b++;
  }
  // Her kenardan ışığın [skip] kadarı dışarıda bırakılmış kutu (binde).
  const boxOf = (light, skip) => {
    const cols = new Float64Array(w); const rows = new Float64Array(h); let sum = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = light[y * w + x]; if (v > 40) { cols[x] += v; rows[y] += v; sum += v; } }
    const cut = (arr) => {
      const lim = sum * skip; let a = 0; let i = 0; while (i < arr.length - 1 && a + arr[i] <= lim) a += arr[i++];
      let b = 0; let j = arr.length - 1; while (j > i && b + arr[j] <= lim) b += arr[j--];
      return sum ? [i / arr.length, (j + 1) / arr.length] : [0, 1];
    };
    const [x0, x1] = cut(cols); const [y0, y1] = cut(rows);
    return [x0, y0, x1, y1].map((v) => Math.round(v * 1000));
  };
  const often = Math.max(1, n * 0.12); // kenara bir an değen parıltı "taşma" sayılmaz
  const e = ['l', 't', 'r', 'b'].filter((k) => edge[k] >= often).join('');
  return {
    b: boxOf(peak, 0.006), // çizimin bir an bile göründüğü yer (tek tük kıvılcım kutuyu tuvale yaymasın)
    m: boxOf(total, 0.05), // asıl gövde: süre boyunca ışığın %90'ının durduğu yer; uçuşan parçalar ve soluk yazılar dışarıda
    e,
    c: Math.round(cover * 100),
    top: n ? top / n : 0.5,
  };
}

async function measurePlacement(file, info, mask) {
  const k = Math.min(1, 200 / Math.max(mask[2], mask[3]));
  const w = Math.max(8, Math.round(mask[2] * k)); const h = Math.max(8, Math.round(mask[3] * k));
  const step = Math.max(1, Math.floor(info.frames / 60));
  const raw = await run('ffmpeg', ['-v', 'error', '-i', file, '-an', '-vf',
    `select='not(mod(n\\,${step}))',crop=${mask[2]}:${mask[3]}:${mask[0]}:${mask[1]},scale=${w}:${h}:flags=area:out_range=full,format=gray`,
    '-fps_mode', 'passthrough', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { timeoutMs: 120000 });
  const frames = [];
  for (let o = 0; o + w * h <= raw.length; o += w * h) frames.push(raw.subarray(o, o + w * h));
  return placementOf(frames, w, h);
}

// ---------------------------------------------------------------- kodlama

// slow + animation: aynı kalitede "veryfast"ten yaklaşık üçte bir küçük dosya (ölçüm: docs/HEDIYE_MEDYA.md).
const x264 = (crf) => ['-c:v', 'libx264', '-preset', 'slow', '-tune', 'animation', '-threads', String(jobShare().threads), '-crf', String(crf), '-maxrate', '6000k', '-bufsize', '9000k',
  '-profile:v', 'high', '-level', '4.1', '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv'];
// Sıkıştırmanın siyah zeminde bıraktığı 1-4 birimlik kirlilik ekranda hafif bir perde gibi görünür: tam sıfıra çekilir.
const CLEAN = "'if(lt(val,5),0,val)'";

/**
 * Kaynağı standart düzene çevirir. src:
 *  - { rgb, mask, premultiplied }: renk ve maskesi ayrı bölgelerde duran video (VAP / yan yana / alt alta)
 *  - { alpha: true }: alfası kendi içinde olan dosya (WebM, APNG)
 *  - { soft: true, fade }: kendi arka planı olan sahne (opak, kenarları yumuşak; siyah açılış ve kapanışta saydam)
 */
async function encode(file, dir, info, src, [w, h], fps, crf) {
  const p = planLayout(w, h, fps);
  const m = matrixOf(info, !!src.rgb);
  const rate = fps < info.fps - 0.5 ? `fps=${fps},` : '';
  const toRgb = `scale=in_color_matrix=${m}:in_range=${info.range === 'pc' ? 'full' : 'limited'},format=gbrp`;
  const size = (cw, ch, tw, th, how) => (cw === tw && ch === th ? '' : `scale=${tw}:${th}:flags=${how},`);
  const colorClean = `lutrgb=r=${CLEAN}:g=${CLEAN}:b=${CLEAN}`;
  let graph;
  if (src.rgb) {
    const [rx, ry, rw, rh] = src.rgb; const [ax, ay, aw, ah] = src.mask;
    graph = `[0:v]${rate}${toRgb},split[i1][i2];[i1]crop=${rw}:${rh}:${rx}:${ry},${size(rw, rh, w, h, 'lanczos')}${colorClean}[c0];`
      + `[i2]crop=${aw}:${ah}:${ax}:${ay},lutrgb=r=${CLEAN}:g=${CLEAN}:b=${CLEAN}`;
    graph += src.premultiplied
      ? `,${size(aw, ah, p.aw, p.ah, 'bicubic')}format=gbrp[m];[c0]null[c];`
      : `,split[m1][m2];[m1]${size(aw, ah, w, h, 'bicubic')}format=gbrp[mf];[c0][mf]blend=all_mode=multiply[c];[m2]${size(aw, ah, p.aw, p.ah, 'bicubic')}format=gbrp[m];`;
  } else if (src.alpha) {
    // Küçültme ön-çarpımlı renkte yapılır: saydam piksellerin rengi kenara bulaşmasın (koyu/açık halka).
    graph = `[0:v]${rate}format=gbrap,premultiply=inplace=1,${size(info.w, info.h, w, h, 'lanczos')}split[i1][i2];[i1]format=gbrp,${colorClean}[c];`
      + `[i2]alphaextract,${size(w, h, p.aw, p.ah, 'bicubic')}lut=c0=${CLEAN},format=gbrp[m];`;
  } else {
    // Sahne: içerik opak, dış kenar yumuşak geçişli (renk de kenarda aynı oranda söner).
    const r = Math.max(4, Math.round(Math.min(w, h) * 0.035));
    const span = (t, f) => (f ? `fade=t=${t}:st=${(f[0] / info.fps).toFixed(3)}:d=${(Math.max(1, f[1] - f[0]) / info.fps).toFixed(3)},` : '');
    const fade = span('in', src.fade?.in) + span('out', src.fade?.out);
    graph = `[0:v]${rate}${toRgb},${size(info.w, info.h, w, h, 'lanczos')}split[s1][s2];`
      + `[s2]format=gray,lut=c0=255,crop=${w - 2 * r}:${h - 2 * r}:0:0,pad=${w}:${h}:${r}:${r}:black,boxblur=${r >> 1}:2,format=gbrp,split[a1][a2];`
      + `[s1][a1]blend=all_mode=multiply[c];[a2]${size(w, h, p.aw, p.ah, 'bicubic')}${fade}format=gbrp[m];`;
  }
  graph += `[c]pad=${p.vw}:${p.vh}:0:0:black[base];[base][m]overlay=${p.ax}:0:format=gbrp,scale=out_color_matrix=bt709:out_range=limited,format=yuv420p,setsar=1[v]`;
  const out = path.join(dir, `v_${w}x${h}_${crf}.mp4`);
  await run('ffmpeg', ['-v', 'error', '-y', ...(src.decoder ? ['-c:v', src.decoder] : []), '-i', file, '-filter_complex', graph, '-map', '[v]', '-map', '0:a:0?',
    ...x264(crf), ...(info.audio === 'aac' ? ['-c:a', 'copy'] : ['-c:a', 'aac', '-b:a', '128k']), '-movflags', '+faststart', out], { timeoutMs: 240000 });
  return { out, plan: p };
}

const vapcOf = (p, frames, fps, extra = {}) => ({
  info: { v: 2, f: frames, w: p.w, h: p.h, fps: Math.max(1, Math.round(fps)), videoW: p.vw, videoH: p.vh, aFrame: [p.ax, 0, p.aw, p.ah], rgbFrame: [0, 0, p.w, p.h], isVapx: 0, orien: 0 },
  ...extra,
});

/** Üretilen dosya gerçekten açılıyor mu, boyu ve süresi doğru mu: bozuk çıktı asla kaydedilmez. */
async function verify(out, plan, info) {
  const o = await probeFull(out);
  if (o.w !== plan.vw || o.h !== plan.vh) throw new Error('çıktı boyutu beklenenden farklı');
  if (info.duration > 0 && Math.abs(o.duration - info.duration) > Math.max(0.35, info.duration * 0.06)) throw new Error('çıktı süresi farklı');
  await run('ffmpeg', ['-v', 'error', '-xerror', '-i', out, '-f', 'null', '-'], { timeoutMs: 120000 });
  return o;
}

/**
 * Kaynağı sınırlara uyan standart VAP dosyasına çevirir. Boyut sınırı aşılırsa önce sıkıştırma artırılır, sonra görüntü küçültülür.
 * Döner: { buf, plan, fps, frames, place }.
 */
async function produce(file, dir, info, src, lim) {
  const sw = src.rgb ? src.rgb[2] : info.w; const sh = src.rgb ? src.rgb[3] : info.h;
  const fps = Math.min(info.fps, lim.fps);
  // İlk deneme hedef kalitede. Sığmazsa gereken sıkıştırma ilk sonuçtan kestirilir (her +6 crf dosyayı yaklaşık yarıya indirir):
  // en çok 3 deneme, yükleyen kişi dakikalarca beklemez.
  let best = null; let k = 1; let crf = lim.crf ?? 20;
  for (let i = 0; i < 3; i++) {
    let [w, h] = fitSize(sw, sh, lim.w * k, lim.h * k);
    while (planLayout(w, h, fps).blocks > FRAME_BLOCKS) [w, h] = [even(w * 0.96), even(h * 0.96)]; // telefonun çözebileceği en büyük kare
    const { out, plan } = await encode(file, dir, info, src, [w, h], fps, crf);
    const o = await verify(out, plan, info);
    const data = await fs.readFile(out);
    if (!best || data.length < best.data.length) best = { data, plan, o, out };
    if (data.length <= lim.bytes) break;
    crf += Math.max(2, Math.ceil(6 * Math.log2(data.length / lim.bytes)) + 1);
    if (crf > 27) { k *= Math.max(0.6, 0.93 ** (crf - 27)); crf = 27; }
  }
  const { plan, o } = best;
  const { top, ...tr } = await measurePlacement(best.out, o, [plan.ax, 0, plan.aw, plan.ah]);
  if (src.made) tr.v = CARE_VERSION; // maskesi bu yöntemle çıkarıldı: bakım bir daha uğraşmaz
  return { buf: writeVapc(best.data, vapcOf(plan, o.frames, o.fps, { tr })), plan, fps: o.fps, frames: o.frames, place: tr, top };
}

/** Aynı düzende yeniden sıkıştırma: ölçüler, kare sayısı ve kare hızı birebir kalır (içine ad / fotoğraf yazılan dosyalar için). */
async function recompress(file, dir, info, lim) {
  const m = matrixOf(info, true);
  const out = path.join(dir, 'same.mp4');
  await run('ffmpeg', ['-v', 'error', '-y', '-i', file, '-vf', `scale=in_color_matrix=${m}:out_color_matrix=bt709:in_range=${info.range === 'pc' ? 'full' : 'limited'}:out_range=limited,format=yuv420p`,
    '-map', '0:v:0', '-map', '0:a:0?', '-fps_mode', 'passthrough', ...x264(20), ...(info.audio === 'aac' ? ['-c:a', 'copy'] : ['-c:a', 'aac', '-b:a', '128k']), '-movflags', '+faststart', out], { timeoutMs: 240000 });
  const o = await verify(out, { vw: info.w, vh: info.h }, info);
  if (o.frames !== info.frames) throw new Error('kare sayısı değişti');
  const data = await fs.readFile(out);
  // Yalnız ağır (sınırı aşmayan) dosyada kazanç belirgin değilse eskisi kalır: her sıkıştırma biraz kalite kaybettirir.
  return (info.bytes > lim.bytes && data.length <= lim.bytes) || data.length < info.bytes * 0.85 ? data : null;
}

/** Görüntü verisini değiştirmeden renk etiketi yazar (BT.601: etiketsiz VAP araçlarının gerçek çıktısı). Olmazsa dosya aynen kalır. */
async function tagColor(buf, file, dir, info) {
  if (info.space || info.codec !== 'h264') return buf;
  try {
    const out = path.join(dir, 'tag.mp4');
    await run('ffmpeg', ['-v', 'error', '-y', '-i', file, '-map', '0:v:0', '-map', '0:a:0?', '-c', 'copy',
      '-bsf:v', 'h264_metadata=video_full_range_flag=0:colour_primaries=6:transfer_characteristics=6:matrix_coefficients=6', '-movflags', '+faststart', out], { timeoutMs: 60000 });
    const o = await probeFull(out);
    return o.w === info.w && o.h === info.h && o.frames === info.frames ? await fs.readFile(out) : buf;
  } catch { return buf; }
}

/**
 * Renk ve maske bölgeleri belli olan, ön-çarpımlı dosya (VAP ya da yan yana). Telefonların açabileceği boydaysa ve ağır değilse
 * GÖRÜNTÜSÜNE DOKUNULMAZ (her yeniden sıkıştırma kalite kaybettirir): yalnız eksik renk etiketi, ayar kutusu ve ekrandaki yer
 * bilgisi yazılır. Ağırsa standart biçime çevrilir.
 */
async function normalizeVap(buf, file, dir, info, json, lim) {
  const { rgbFrame: rgb, aFrame: mask } = json.info;
  const fusion = json.info.isVapx === 1; // içine kullanıcı adı / fotoğrafı yazılan dosya: yerler piksel piksel yazılı, ölçü değişemez
  const blocks = Math.ceil(info.w / 16) * Math.ceil(info.h / 16);
  const kbps = info.duration > 0 ? (buf.length * 8) / 1000 / info.duration : 0;
  const heavyFile = buf.length > lim.bytes || kbps > HEAVY_KBPS;
  const tooBig = rgb[2] > lim.w * SLACK || rgb[3] > lim.h * SLACK || info.fps > lim.fps + 0.5 || buf.length > lim.bytes || blocks > FRAME_BLOCKS;
  let base = buf; let changed = false;
  if (!fusion && (tooBig || heavyFile)) {
    const r = await produce(file, dir, info, { rgb, mask, premultiplied: true, made: json.tr?.v >= CARE_VERSION }, lim);
    if (tooBig || r.buf.length < buf.length * 0.85) return { ...r, changed: true };
  } else if (fusion && heavyFile) {
    const small = await recompress(file, dir, { ...info, bytes: buf.length }, lim).catch(() => null);
    if (small) { base = small; changed = true; }
  }
  if (changed) return { ...await placed(base, file, info, json), changed: true, tooBig };
  return { ...await placed(await tagColor(buf, file, dir, info), file, info, json), changed: false, tooBig };
}

/** Ekrandaki yer bilgisini dosyaya yazar (görüntü verisi aynı kalır). */
async function placed(buf, file, info, json) {
  const { rgbFrame: rgb, aFrame: mask } = json.info;
  const { top, ...tr } = await measurePlacement(file, info, mask);
  if (json.tr?.v) tr.v = json.tr.v;
  return { buf: writeVapc(buf, { ...json, tr }), plan: { w: rgb[2], h: rgb[3], vw: info.w, vh: info.h }, fps: info.fps, frames: info.frames, place: tr, top };
}

const LIMITS = { w: 750, h: 1624, fps: 30, bytes: 6 * 1024 * 1024 };

/**
 * Yüklenen videoyu (mp4 / webm / apng) uygulamanın standart şeffaf video biçimine getirir.
 * alpha: 'auto' | 'left' | 'right' | 'top' | 'bottom' | 'none' (maske yerini elle söyleme; 'none' = düz video).
 * Döner: { buf, kind: 'vap'|'pair'|'alpha'|'matte'|'scene', icon, w, h, fps, place, changed, note } — ffmpeg yoksa null.
 */
export function prepareVideo(buf, ext, { alpha = 'auto', limits = LIMITS } = {}) {
  return heavy(() => prepare(buf, ext, alpha, limits));
}

async function prepare(buf, ext, alpha, lim) {
  if (!(await ffmpegAvailable())) return null;
  return withTemp(buf, ext, async (file, dir) => {
    const info = await probeFull(file);
    if (!info.w || !info.h || !info.frames) throw new Error('video okunamadı');
    const json = ext === 'mp4' ? vapcJson(buf) : null;
    let r; let kind;
    if (json) {
      kind = 'vap';
      r = await normalizeVap(buf, file, dir, info, json, lim);
    } else if (info.alpha) {
      kind = 'alpha';
      r = { ...await produce(file, dir, info, { alpha: true, decoder: info.decoder, made: true }, lim), changed: true };
    } else {
      const found = alpha === 'auto' ? detectLayout(await sampleRgb(file, info)) : alpha === 'none' ? null : { side: alpha, premultiplied: null };
      if (found) {
        kind = 'pair';
        const rects = halfRects(info.w, info.h, found.side);
        const pre = found.premultiplied ?? await isPremultiplied(file, info, found.side);
        r = pre && ext === 'mp4' && info.codec === 'h264'
          ? await normalizeVap(buf, file, dir, info, { info: { v: 2, f: info.frames, w: rects.rgb[2], h: rects.rgb[3], fps: Math.max(1, Math.round(info.fps)), videoW: info.w, videoH: info.h, aFrame: rects.mask, rgbFrame: rects.rgb, isVapx: 0, orien: 0 } }, lim)
          : { ...await produce(file, dir, info, { ...rects, premultiplied: pre }, lim), changed: true };
      } else {
        const plain = await matteVideo(file, dir, info, matrixOf(info, false), { w: lim.w, h: lim.h, fps: lim.fps });
        kind = plain.scene ? 'scene' : 'matte';
        r = plain.scene
          ? await produce(file, dir, info, { soft: true, fade: plain.fade, made: true }, lim)
          : await produce(plain.file, dir, plain.info, { ...plain.rects, premultiplied: true, made: true }, lim);
        r.changed = true;
      }
    }
    let icon = null;
    try {
      icon = await withTemp(r.buf, 'mp4', async (f2) => {
        const v = vapcJson(r.buf).info;
        return iconFromRects(f2, { duration: info.duration }, v.rgbFrame, v.aFrame, r.top);
      });
    } catch { icon = null; }
    return { buf: r.buf, kind, icon, w: r.plan.w, h: r.plan.h, fps: r.fps, place: r.place, changed: r.changed, tooBig: r.tooBig === true };
  });
}

/** Kayıtlı VAP dosyasını verilen sınırlara indirir (medya bütçesi). Çağıran zaten `heavy` sırasındadır. Değişmediyse null. */
export function shrinkVap(buf, limits) {
  return withTemp(buf, 'mp4', async (file, dir) => {
    const json = vapcJson(buf);
    const info = await probeFull(file);
    if (!json || !info.w) throw new Error('VAP ayarı okunamadı');
    const r = await normalizeVap(buf, file, dir, info, json, limits);
    return r.changed ? r.buf : null;
  });
}

/** Renk ve maske bölgesinden küçük, yan yana örnek kareler (solda renk, sağda maske). */
async function samplePairs(file, info, rgb, mask, n = 12) {
  const w = 180; const h = Math.max(8, Math.round((rgb[3] * w) / rgb[2])); const step = Math.max(1, Math.floor(info.frames / n));
  const cut = ([x, y, cw, ch]) => `crop=${cw}:${ch}:${x}:${y},scale=${w}:${h}:flags=area`;
  const raw = await run('ffmpeg', ['-v', 'error', '-i', file, '-an', '-filter_complex',
    `[0:v]select='not(mod(n-${step >> 1}\\,${step}))',scale=in_color_matrix=${matrixOf(info, true)}:in_range=${info.range === 'pc' ? 'full' : 'limited'},format=gbrp,split[a][b];[a]${cut(rgb)}[c];[b]${cut(mask)}[m];[c][m]hstack[v]`,
    '-map', '[v]', '-fps_mode', 'passthrough', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { timeoutMs: 120000 });
  const size = w * h * 6; const frames = [];
  for (let o = 0; o + size <= raw.length; o += size) frames.push(raw.subarray(o, o + size));
  return { w, h, frames };
}

/** "Renk" denilen yarı renksiz, "maske" denilen yarı renkliyse dosyaya yerleri ters yazılmıştır. */
export function halvesSwapped({ w, h, frames }) {
  const sat = [0, 0]; const lit = [0, 0];
  for (const f of frames) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < 2 * w; x++) {
        const i = (y * 2 * w + x) * 3; const hi = Math.max(f[i], f[i + 1], f[i + 2]);
        if (hi > 24) { const s = x < w ? 0 : 1; lit[s]++; sat[s] += hi - Math.min(f[i], f[i + 1], f[i + 2]); }
      }
    }
  }
  if (!lit[0] || !lit[1]) return false;
  const color = sat[0] / lit[0]; const mask = sat[1] / lit[1];
  return color < 9 && mask > Math.max(14, color * 2.5);
}

/** Eski ve yeni maske karşılaştırması. lack: yeni maskenin dolu dediği yerde eskisi ortalama ne kadar eksik (0-255); solid / gain: dolu ve yeni dolan alanın efekte oranı. */
function maskGain(before, after) {
  let lit = 0; let solid = 0; let lack = 0; let gain = 0; const { w, h } = before;
  for (let k = 0; k < Math.min(before.frames.length, after.frames.length); k++) {
    const p = before.frames[k]; const q = after.frames[k];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const j = (y * 2 * w + x + w) * 3;
        if (p[j] > 24 || q[j] > 24) lit++;
        if (q[j] > 245) { solid++; lack += Math.max(0, 255 - p[j]); }
        if (q[j] > 200 && p[j] < 150) gain++;
      }
    }
  }
  return { lack: solid ? lack / solid : 0, solid: lit ? solid / lit : 0, gain: lit ? gain / lit : 0 };
}

/**
 * Eski dönüştürücünün "ne kadar parlaksa o kadar dolu" maskesini onarır: nesnenin gövdesi cam gibi görünüyordu. Bu dosyaların renk
 * yarısı siyah zeminli videonun kendisidir; maske ondan yeni yöntemle baştan çıkarılır. Kaynak video gerekmez, renkler değişmez.
 * Maske gerçekse ya da onarılacak gövde yoksa null.
 */
async function repairMask(file, dir, info, json, lim, before) {
  if (!maskFollowsBrightness(before.frames, before.w, before.h)) return null;
  const plain = await matteVideo(file, dir, info, matrixOf(info, true), { w: lim.w, h: lim.h, fps: lim.fps }, json.info.rgbFrame);
  if (plain.scene) return null;
  // Kaynak zaten sıkıştırılmış: 20 ile kodlamak yalnız onun kusurlarını saklamaya yer harcar (dosya %70 büyür, ölçülen fark yok).
  const r = await produce(plain.file, dir, plain.info, { ...plain.rects, premultiplied: true, made: true }, { ...lim, crf: 23 });
  const out = path.join(dir, 'fixed.mp4');
  await fs.writeFile(out, r.buf);
  const v = vapcJson(r.buf).info;
  const g = maskGain(before, await samplePairs(out, await probeFull(out), v.rgbFrame, v.aFrame));
  // Dokunmanın yalnız kaybettirdiği iki durum (12 dosyada gerçek maskeyle karşılaştırıldı, docs/HEDIYE_MEDYA.md): gövde zaten parlak, eski
  // maske doğruya yakın; ya da efekt çoğunlukla ışık ve yarı saydam parçalardan oluşuyor, dolacak gövde yok denecek kadar az.
  if (g.lack < 15 || (g.gain < 0.018 && g.solid < 0.4)) return null;
  return { ...r, lack: g.lack };
}

/**
 * Kayıtlı şeffaf videonun bakımı. Döner: { buf, action, place, w, h, fps } ya da null (yapılacak bir şey yok). action:
 *  - 'vap' : VAP ayarı olmayan (uygulamada oynamayan) dosya baştan çevrildi
 *  - 'mask': maskesi parlaklıktan üretilmiş dosyanın maskesi yeniden çıkarıldı
 *  - 'size': sınırı aşan ya da gereksiz ağır dosya hafifletildi
 *  - 'tag' : görüntü verisi aynı; yalnız ekrandaki yer bilgisi (ve eksikse renk etiketi) yazıldı
 *  - 'none': eksiği yok (buf: null)
 * Renk ile maskenin yeri ters yazılmışsa önce o düzeltilir. tagOnly: görüntüye dokunma.
 */
export function careVap(buf, limits = LIMITS, { tagOnly = false, background = true } = {}) {
  return heavy(() => withTemp(buf, 'mp4', async (file, dir) => {
    let json = vapcJson(buf);
    if (!json) return tagOnly ? null : { ...await prepare(buf, 'mp4', 'auto', limits), action: 'vap' };
    const info = await probeFull(file);
    if (!info.w || !info.h || !info.frames) throw new Error('video okunamadı');
    const equal = json.info.rgbFrame[2] === json.info.aFrame[2] && json.info.rgbFrame[3] === json.info.aFrame[3];
    const plain = json.info.isVapx !== 1; // içine ad / fotoğraf yazılan dosyanın yerleri elle hazırlanmıştır
    let pairs = plain ? await samplePairs(file, info, json.info.rgbFrame, json.info.aFrame) : null;
    const swapped = plain && equal && halvesSwapped(pairs);
    if (swapped) {
      json = { ...json, info: { ...json.info, rgbFrame: json.info.aFrame, aFrame: json.info.rgbFrame } };
      pairs = await samplePairs(file, info, json.info.rgbFrame, json.info.aFrame);
    }
    const done = (r, action) => ({ buf: r.buf, action, swapped, place: r.place, w: r.plan.w, h: r.plan.h, fps: r.fps, lack: r.lack });
    const complete = !swapped && json.tr && info.space; // yer bilgisi ve renk etiketi zaten yazılı
    if (tagOnly) {
      return complete ? { buf: null, action: 'none', swapped, place: json.tr, w: json.info.rgbFrame[2], h: json.info.rgbFrame[3], fps: info.fps }
        : done(await placed(await tagColor(buf, file, dir, info), file, info, json), 'tag');
    }
    const fixed = plain && !(json.tr?.v >= CARE_VERSION) ? await repairMask(file, dir, info, json, limits, pairs) : null;
    if (fixed) return done(fixed, 'mask');
    const r = await normalizeVap(buf, file, dir, info, json, limits);
    if (r.changed) return done(r, 'size');
    return complete ? { ...done(r, 'none'), buf: null } : done(r, 'tag');
  }), { background });
}

/** Kayıtlı şeffaf videodan ikon (256x256 PNG). VAP değilse ya da ffmpeg yoksa null. */
export async function vapIcon(buf, opt) {
  const json = vapcJson(buf);
  if (!json || !(await ffmpegAvailable())) return null;
  return heavy(() => withTemp(buf, 'mp4', async (file) => {
    const info = await probeFull(file);
    const { top } = await measurePlacement(file, info, json.info.aFrame);
    return iconFromRects(file, info, json.info.rgbFrame, json.info.aFrame, top);
  }), opt);
}

/** Maske yeri elle verildiyse rengin çarpılmış olup olmadığı yine ölçülür (yanlışı parlak hale yapar). */
async function isPremultiplied(file, info, side) {
  const s = await sampleRgb(file, info, 6);
  const { rgb, mask } = halfRects(s.w, s.h, side);
  const r = scoreHalf(s, [mask[0], mask[1]], rgb);
  return r.viol < 0.03;
}
