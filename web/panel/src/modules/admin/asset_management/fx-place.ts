// Efektin telefondaki yeri. Uygulamadaki kuralın aynısıdır (mobile/lib/services/fx_place.dart → FxPlace.place); biri
// değişirse öteki de değişmeli. İkisi aynı örneklerle sınanır: mobile/test/fixtures/fx_place_cases.json.

/** Sunucunun ölçtüğü yer (binde). b: çizimin göründüğü kutu, m: asıl gövde, e: tuval kenarında kesilen yanlar. */
type Place = { b?: number[]; m?: number[]; e?: string };
export type Fx = Place & { w: number; h: number };

/** Şeffaf videonun kendi ayar kutusu ("vapc"): renk ve maske bölgeleri, fotoğraf / ad yerleri, çizimin yeri. */
export type Vapc = {
  info?: { w: number; h: number; videoW: number; videoH: number; aFrame: number[]; rgbFrame: number[] };
  src?: unknown[];
  tr?: Place;
};

export const fxOf = (v: Vapc | null): Fx | null => (v?.info ? { ...v.tr, w: v.info.w, h: v.info.h } : null);

/** Oynadığı ekran (dp). keepTop: görüntülü yayında açık kalacak üst kısım (yüz); 0 ise sesli oda. */
export type Stage = { entrance?: boolean; keepTop?: number; keepBottom?: number };

/** Tuvalin ekrandaki yeri (dp). Ekranı dolduran sahnede kenarlardan taşar. */
export type Spot = { x: number; y: number; w: number; h: number };

const MAX_ZOOM = 1.35;
const MIN_SCALE = 0.8;
const STRIP_RATIO = 0.6;

export function placeFx(w: number, h: number, fx: Fx | null | undefined, stage: Stage = {}): Spot | null {
  if (!fx || !(fx.w > 0) || !(fx.h > 0)) return null; // ölçüsü bilinmeyen dosya: areaOf içine sığar
  const keepTop = stage.keepTop ?? 0;
  const keepBottom = stage.keepBottom ?? 0;
  const live = keepTop > 0;
  const ratio = fx.h / fx.w;
  if (stage.entrance && ratio < STRIP_RATIO) {
    const sh = w * ratio;
    return { x: 0, y: Math.min(h * 0.5, h - keepBottom - sh), w, h: sh };
  }
  const known = Array.isArray(fx.b) && fx.b.length === 4;
  const box = known ? fx.b!.map((v) => v / 1000) : [0, 0, 1, 1];
  const body = fx.m?.length === 4 ? fx.m.map((v) => v / 1000) : box;
  const e = known ? fx.e ?? "" : "";
  const [left, top, right, bottom] = ["l", "t", "r", "b"].map((k) => e.includes(k));

  const contain = Math.min(w / fx.w, h / fx.h);
  let full = contain;
  if (left && right) full = Math.max(full, w / fx.w);
  if (top && bottom) full = Math.max(full, h / fx.h);
  if (full > contain * 1.001 && full <= contain * MAX_ZOOM) {
    const k = Math.max(w / fx.w, h / fx.h);
    return { x: (w - fx.w * k) / 2, y: (h - fx.h * k) / 2, w: fx.w * k, h: fx.h * k };
  }

  let ch = fx.h * contain;
  const low = known ? bottom && !top : live && ratio >= 1.5;
  let y = low ? h - ch : top && !bottom ? 0 : (h - ch) / 2;
  if (live && !(known ? top : low)) {
    const end = h - 8;
    const space = end - keepTop;
    const part = (box[3] - box[1]) * ch <= space ? box : body;
    const down = keepTop - (y + part[1] * ch);
    const tall = (part[3] - part[1]) * ch;
    if (down > 0 && y + down + part[3] * ch <= end) y += down;
    else if (down > 0 && tall * MIN_SCALE <= space) {
      ch *= Math.min(1, space / tall);
      y = end - part[3] * ch;
    }
  }
  return { x: (w - ch / ratio) / 2, y, w: ch / ratio, h: ch };
}

/** Ölçüsü bilinmeyen dosyanın (resim, gif) sığdığı alan. */
export function areaOf(w: number, h: number, stage: Stage = {}): Spot {
  const top = stage.keepTop ?? 0;
  return top > 0 ? { x: 0, y: top, w, h: Math.max(1, h - (stage.keepBottom ?? 0) - top) } : { x: 0, y: 0, w, h };
}
