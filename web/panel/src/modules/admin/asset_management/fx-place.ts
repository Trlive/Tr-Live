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

/**
 * Oynadığı ekran (dp). top: üst barın alt kenarı, keepBottom: alt barın yüksekliği (hediye ikisinin arasında oynar),
 * chatTop: sohbet bölümünün üst kenarı (küçük hediyeler burada oynar), keepTop: görüntülü yayında açık kalacak yüz; 0 ise sesli oda.
 */
export type Stage = { entrance?: boolean; top?: number; keepTop?: number; chatTop?: number; keepBottom?: number };

/** Tuvalin ekrandaki yeri (dp). Barların üstüne taşan kısmı oynatıcı keser (alan: top … h - keepBottom). */
export type Spot = { x: number; y: number; w: number; h: number };

const MAX_ZOOM = 1.35;
const MIN_SCALE = 0.8;
const STRIP_RATIO = 0.6;
const SMALL = 0.55;
const MIN_CHAT = 0.38;

export function placeFx(w: number, h: number, fx: Fx | null | undefined, stage: Stage = {}): Spot | null {
  if (!fx || !(fx.w > 0) || !(fx.h > 0)) return null; // ölçüsü bilinmeyen dosya: areaOf içine sığar
  const keepTop = stage.keepTop ?? 0;
  const live = keepTop > 0;
  const a0 = stage.top ?? 0;
  const a1 = Math.max(a0 + 1, h - (stage.keepBottom ?? 0));
  const aH = a1 - a0;
  const ratio = fx.h / fx.w;
  if (stage.entrance && ratio < STRIP_RATIO) {
    const sh = w * ratio;
    return { x: 0, y: Math.min(h * 0.5, h - (stage.keepBottom ?? 0) - sh), w, h: sh };
  }
  const known = Array.isArray(fx.b) && fx.b.length === 4;
  const box = known ? fx.b!.map((v) => v / 1000) : [0, 0, 1, 1];
  const body = fx.m?.length === 4 ? fx.m.map((v) => v / 1000) : box;
  const e = known ? fx.e ?? "" : "";
  const [left, top, right, bottom] = ["l", "t", "r", "b"].map((k) => e.includes(k));

  const contain = Math.min(w / fx.w, aH / fx.h);
  let full = contain;
  if (left && right) full = Math.max(full, w / fx.w);
  if (top && bottom) full = Math.max(full, aH / fx.h);
  if (full > contain * 1.001 && full <= contain * MAX_ZOOM) {
    const k = Math.max(w / fx.w, aH / fx.h);
    return { x: (w - fx.w * k) / 2, y: a0 + (aH - fx.h * k) / 2, w: fx.w * k, h: fx.h * k };
  }

  // Alana sığması gereken, tuvalin boş kenarları değil çizimin kendisidir.
  const art = (box[3] - box[1]) * fx.h;
  const k = Math.min(w / fx.w, aH / art);
  let ch = fx.h * k;
  const chatTop = stage.chatTop ?? 0;
  if (chatTop > 0 && !top && !bottom && art * k <= aH * SMALL) {
    const c0 = Math.max(Math.min(chatTop, a1 - aH * MIN_CHAT), a0, keepTop);
    const fit = Math.min(1, (a1 - c0) / (art * k));
    if (fit === 1 || !(left || right)) {
      ch *= fit;
      return { x: (w - ch / ratio) / 2, y: (c0 + a1) / 2 - ((box[1] + box[3]) / 2) * ch, w: ch / ratio, h: ch };
    }
  }

  const low = known ? bottom && !top : live && ratio >= 1.5;
  let y = low ? a1 - ch : top && !bottom ? a0 : Math.max(a0 - box[1] * ch, Math.min(a1 - box[3] * ch, (a0 + a1 - ch) / 2));
  if (live && !(known ? top : low)) {
    const space = a1 - keepTop;
    const part = (box[3] - box[1]) * ch <= space ? box : body;
    const down = keepTop - (y + part[1] * ch);
    const tall = (part[3] - part[1]) * ch;
    if (down > 0 && y + down + part[3] * ch <= a1) y += down;
    else if (down > 0 && tall * MIN_SCALE <= space) {
      ch *= Math.min(1, space / tall);
      y = a1 - part[3] * ch;
    }
  }
  return { x: (w - ch / ratio) / 2, y, w: ch / ratio, h: ch };
}

/** Ölçüsü bilinmeyen dosyanın (resim, gif) sığdığı alan. */
export function areaOf(w: number, h: number, stage: Stage = {}): Spot {
  const top = stage.keepTop || (stage.top ?? 0);
  return { x: 0, y: top, w, h: Math.max(1, h - (stage.keepBottom ?? 0) - top) };
}
