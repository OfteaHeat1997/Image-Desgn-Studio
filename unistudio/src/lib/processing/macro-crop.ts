// =============================================================================
// Macro Crop Processing Module - UniStudio
// =============================================================================
// Produces the "detail shot" of a product: a tight zoom on the most substantial
// part of the piece (the pendant of a necklace, the stone of a ring, the links
// of a chain), rendered over a presentation background.
//
// WHY THIS IS NOT AN AI CALL
// --------------------------
// A detail shot exists to prove to the buyer that the clasp, the links and the
// stone setting are really like that. An AI-generated macro invents that detail
// — which is the single worst failure mode for jewelry, because it is the one
// shot the customer zooms into before paying. So this module crops REAL pixels
// out of the isolated product with sharp, and only resamples them.
//
// Cost: $0 (pure sharp, runs on the Node.js runtime).
// =============================================================================

import sharp from 'sharp';
import { urlToBuffer } from '@/lib/utils/image';

export type MacroBackground = 'velvet-black' | 'soft-white' | 'warm-gray' | 'transparent';

export interface MacroCropOptions {
  /** How tight the crop is. 2 = the crop covers half the piece in each axis. */
  zoom?: number;
  /** Output aspect ratio. */
  aspectRatio?: '1:1' | '4:5' | '3:2';
  /** Presentation background composited behind the crop. */
  background?: MacroBackground;
  /** Longest output edge in pixels. */
  outputSize?: number;
  /**
   * Región a acercar, normalizada 0-1 sobre la imagen recibida. Cuando viene,
   * MANDA sobre la heurística de densidad.
   *
   * La heurística solo sabe dónde hay más masa de píxeles, no qué parte de ESTA
   * pieza vale la pena mostrar: por eso el zoom salía raro. Claude Vision mira
   * el producto y decide (el engaste, el cierre, la medalla, la unión de
   * eslabones), y esa decisión llega acá como coordenadas.
   */
  region?: { x: number; y: number; w: number; h: number };
}

const ASPECT: Record<NonNullable<MacroCropOptions['aspectRatio']>, [number, number]> = {
  '1:1': [1, 1],
  '4:5': [4, 5],
  '3:2': [3, 2],
};

/**
 * Alpha-density grid used to locate the crop. 64x64 is coarse enough to be
 * essentially free and fine enough to tell a pendant from an empty chain span.
 */
const GRID = 64;

/**
 * Finds the window of the alpha map with the most opaque pixels — i.e. the
 * densest, most substantial part of the piece. For a necklace shot flat this
 * reliably lands on the pendant rather than on a thin run of chain.
 *
 * TIE-BREAKING MATTERS. A piece smaller than the window makes every window that
 * fully contains it score identically, so a naive scan returns the top-left one
 * and the piece ends up shoved into a corner of the detail shot. Ties are
 * therefore broken toward the window whose centre sits closest to the centre of
 * mass of the subject, which is what actually centres the piece.
 *
 * Returns fractional coordinates (0..1) of the window's top-left corner.
 */
function densestWindow(
  alpha: Uint8Array,
  gridW: number,
  gridH: number,
  winW: number,
  winH: number,
): { x: number; y: number } {
  // Integral image so every candidate window is an O(1) lookup. Without it a
  // 64x64 grid with a 32x32 window is ~1M adds per call, which is wasteful for
  // something that runs on every piece.
  const integral = new Float64Array((gridW + 1) * (gridH + 1));
  for (let y = 0; y < gridH; y++) {
    let rowSum = 0;
    for (let x = 0; x < gridW; x++) {
      rowSum += alpha[y * gridW + x];
      integral[(y + 1) * (gridW + 1) + (x + 1)] =
        integral[y * (gridW + 1) + (x + 1)] + rowSum;
    }
  }

  const windowSum = (x: number, y: number): number =>
    integral[(y + winH) * (gridW + 1) + (x + winW)] -
    integral[y * (gridW + 1) + (x + winW)] -
    integral[(y + winH) * (gridW + 1) + x] +
    integral[y * (gridW + 1) + x];

  // Centre of mass of the subject, used only to break ties.
  let massX = 0;
  let massY = 0;
  let mass = 0;
  for (let y = 0; y < gridH; y++) {
    for (let x = 0; x < gridW; x++) {
      const a = alpha[y * gridW + x];
      if (a === 0) continue;
      massX += x * a;
      massY += y * a;
      mass += a;
    }
  }
  const centroidX = mass > 0 ? massX / mass : gridW / 2;
  const centroidY = mass > 0 ? massY / mass : gridH / 2;

  let bestX = Math.round((gridW - winW) / 2);
  let bestY = Math.round((gridH - winH) / 2);
  let best = -1;
  let bestDist = Infinity;
  for (let y = 0; y + winH <= gridH; y++) {
    for (let x = 0; x + winW <= gridW; x++) {
      const sum = windowSum(x, y);
      if (sum < best) continue;
      const dx = x + winW / 2 - centroidX;
      const dy = y + winH / 2 - centroidY;
      const dist = dx * dx + dy * dy;
      if (sum > best || dist < bestDist) {
        best = sum;
        bestDist = dist;
        bestX = x;
        bestY = y;
      }
    }
  }

  return { x: bestX / gridW, y: bestY / gridH };
}

/** Flat presentation backgrounds. Kept subtle so the metal stays the subject. */
const BACKGROUNDS: Record<Exclude<MacroBackground, 'transparent'>, { r: number; g: number; b: number }> = {
  'velvet-black': { r: 18, g: 17, b: 20 },
  'soft-white': { r: 246, g: 245, b: 243 },
  'warm-gray': { r: 58, g: 54, b: 50 },
};

export interface MacroCropResult {
  /** PNG data URL of the finished detail shot. */
  dataUrl: string;
  /** Crop rectangle actually used, in source pixels — surfaced for debugging. */
  crop: { left: number; top: number; width: number; height: number };
}

/**
 * Never enlarge real pixels more than this. The step used to blow a ~200px crop
 * up to 1400px (7x) and the "detail" shot came out as a staircase of pixels
 * (2026-12-22, curb chain). Past ~2.5x lanczos only invents blur, so the crop is
 * widened instead — a less tight macro that is sharp beats a tight one that is
 * mush, because this shot exists to prove the real detail.
 */
const MAX_UPSCALE = 2.5;

/** Longest side of the analysis mask. Enough to see a chain strand, cheap to scan. */
const MASK_SIDE = 1024;

/** Minimum share of product pixels inside Vision's box to accept it. */
const MIN_CONTENT = 0.06;

interface ProductMask {
  data: Uint8Array;
  width: number;
  height: number;
  /** mask px per source px */
  scale: number;
}

/**
 * Which pixels are product. Works for BOTH inputs the step receives:
 *  - a real cutout with alpha → alpha channel;
 *  - a cutout that arrived flattened (the proxy re-encodes and drops alpha) →
 *    distance from the background colour sampled at the corners.
 * The old code only understood alpha: a flattened piece made the content gate
 * pass on any box (stdev) and the fallback cropped the empty centre of a chain.
 */
async function productMask(source: Buffer, srcW: number, srcH: number): Promise<ProductMask> {
  const scale = Math.min(1, MASK_SIDE / Math.max(srcW, srcH));
  const width = Math.max(1, Math.round(srcW * scale));
  const height = Math.max(1, Math.round(srcH * scale));
  const small = sharp(source).resize(width, height, { fit: 'fill' });
  const meta = await sharp(source).metadata();
  const out = new Uint8Array(width * height);

  if (meta.hasAlpha) {
    const a = await small.clone().ensureAlpha().extractChannel('alpha').raw().toBuffer();
    let transparent = 0;
    for (let i = 0; i < a.length; i++) if (a[i] < 250) transparent++;
    // An alpha channel that is fully opaque carries no information.
    if (transparent > a.length * 0.02) {
      for (let i = 0; i < a.length; i++) out[i] = a[i] > 40 ? 255 : 0;
      return { data: out, width, height, scale };
    }
  }

  const { data, info } = await small
    .clone()
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const ch = info.channels;
  const px = (x: number, y: number) => {
    const o = (y * width + x) * ch;
    return [data[o], data[o + 1] ?? data[o], data[o + 2] ?? data[o]];
  };
  // Background = per-channel median of the four corners.
  const corners = [px(0, 0), px(width - 1, 0), px(0, height - 1), px(width - 1, height - 1)];
  const bg = [0, 1, 2].map((c) => {
    const v = corners.map((p) => p[c]).sort((x, y) => x - y);
    return (v[1] + v[2]) / 2;
  });
  for (let i = 0, o = 0; i < width * height; i++, o += ch) {
    const d = Math.max(
      Math.abs(data[o] - bg[0]),
      Math.abs((data[o + 1] ?? data[o]) - bg[1]),
      Math.abs((data[o + 2] ?? data[o]) - bg[2]),
    );
    out[i] = d > 30 ? 255 : 0;
  }
  return { data: out, width, height, scale };
}

type Box = { left: number; top: number; width: number; height: number };

/** Share of product pixels inside a source-space box, plus their centroid. */
function boxContent(m: ProductMask, b: Box): { fraction: number; cx: number; cy: number } {
  const x0 = Math.max(0, Math.floor(b.left * m.scale));
  const y0 = Math.max(0, Math.floor(b.top * m.scale));
  const x1 = Math.min(m.width, Math.ceil((b.left + b.width) * m.scale));
  const y1 = Math.min(m.height, Math.ceil((b.top + b.height) * m.scale));
  let n = 0;
  let sx = 0;
  let sy = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      if (m.data[y * m.width + x]) {
        n++;
        sx += x;
        sy += y;
      }
    }
  }
  const area = Math.max(1, (x1 - x0) * (y1 - y0));
  return {
    fraction: n / area,
    cx: n ? sx / n / m.scale : b.left + b.width / 2,
    cy: n ? sy / n / m.scale : b.top + b.height / 2,
  };
}

/** Bounding box of the product, in source px. Whole image if nothing found. */
function contentBounds(m: ProductMask, srcW: number, srcH: number): Box {
  let minX = m.width;
  let minY = m.height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < m.height; y++) {
    for (let x = 0; x < m.width; x++) {
      if (!m.data[y * m.width + x]) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < 0) return { left: 0, top: 0, width: srcW, height: srcH };
  const left = Math.floor(minX / m.scale);
  const top = Math.floor(minY / m.scale);
  return {
    left,
    top,
    width: Math.min(srcW - left, Math.ceil((maxX - minX + 1) / m.scale)),
    height: Math.min(srcH - top, Math.ceil((maxY - minY + 1) / m.scale)),
  };
}

/** Box of the given size centred on (cx, cy), slid back inside the image. */
function centredBox(cx: number, cy: number, w: number, h: number, srcW: number, srcH: number): Box {
  const width = Math.round(Math.min(w, srcW));
  const height = Math.round(Math.min(h, srcH));
  const left = Math.round(Math.max(0, Math.min(cx - width / 2, srcW - width)));
  const top = Math.round(Math.max(0, Math.min(cy - height / 2, srcH - height)));
  return { left, top, width, height };
}

/**
 * Crop a tight detail shot out of an isolated product image.
 *
 * Accepts a transparent cutout or a flattened one — `productMask` locates the
 * piece in both cases.
 */
export async function macroCrop(
  imageUrl: string,
  options: MacroCropOptions = {},
): Promise<MacroCropResult> {
  const zoom = Math.min(Math.max(options.zoom ?? 2.2, 1.2), 5);
  const [arW, arH] = ASPECT[options.aspectRatio ?? '1:1'];
  const background = options.background ?? 'velvet-black';
  const outputSize = Math.min(Math.max(options.outputSize ?? 1400, 512), 2400);

  const sourceBuffer = await sharp(await urlToBuffer(imageUrl)).png().toBuffer();
  const meta = await sharp(sourceBuffer).metadata();
  const srcW = meta.width ?? 0;
  const srcH = meta.height ?? 0;
  if (srcW === 0 || srcH === 0) {
    throw new Error('No se pudo leer el tamaño de la imagen para el recorte macro.');
  }

  const mask = await productMask(sourceBuffer, srcW, srcH);
  const bounds = contentBounds(mask, srcW, srcH);

  // Box size with the output's aspect. Never smaller than what can be shown at
  // outputSize without enlarging past MAX_UPSCALE.
  const fitAspect = (side: number): [number, number] =>
    arW >= arH ? [side * (arW / arH), side] : [side, side * (arH / arW)];
  const minLong = outputSize / MAX_UPSCALE;
  const ensureMin = ([w, h]: [number, number]): [number, number] => {
    const long = Math.max(w, h);
    const k = long < minLong ? minLong / long : 1;
    // Cannot be bigger than the image itself.
    const fit = Math.min(1, srcW / (w * k), srcH / (h * k));
    return [w * k * fit, h * k * fit];
  };

  let crop: Box | null = null;

  // 1) Vision's region: accepted only if it really holds product, then centred
  //    on the product inside it. Vision often returns the right AREA with the
  //    strand hugging one edge and the rest empty background — re-centring on
  //    the product's centroid fixes exactly that.
  const r = options.region;
  if (r && r.w > 0 && r.h > 0) {
    const rx = Math.max(0, Math.min(r.x, 1));
    const ry = Math.max(0, Math.min(r.y, 1));
    const raw: Box = {
      left: Math.round(rx * srcW),
      top: Math.round(ry * srcH),
      width: Math.max(16, Math.round(Math.max(0.05, Math.min(r.w, 1 - rx)) * srcW)),
      height: Math.max(16, Math.round(Math.max(0.05, Math.min(r.h, 1 - ry)) * srcH)),
    };
    const c = boxContent(mask, raw);
    if (c.fraction >= MIN_CONTENT) {
      const [w, h] = ensureMin(fitAspect(Math.max(raw.width, raw.height) * (arW >= arH ? arH / arW : 1)));
      crop = centredBox(c.cx, c.cy, w, h, srcW, srcH);
    } else {
      console.warn(
        `[macro-crop] región de Vision descartada: ${(c.fraction * 100).toFixed(1)}% de producto`,
      );
    }
  }

  // 2) Fallback: densest window of the product mask (works flattened too).
  if (!crop) {
    const [w, h] = ensureMin(fitAspect(Math.min(bounds.width, bounds.height) / zoom));
    // Block-average the mask down to GRID x GRID by hand: sharp turns a
    // 1-channel raw input into 3 channels on resize, and reading that back as
    // 1 channel scrambled the coordinates (the crop landed beside the chain).
    const small = new Uint8Array(GRID * GRID);
    for (let gy = 0; gy < GRID; gy++) {
      const y0 = Math.floor((gy * mask.height) / GRID);
      const y1 = Math.max(y0 + 1, Math.floor(((gy + 1) * mask.height) / GRID));
      for (let gx = 0; gx < GRID; gx++) {
        const x0 = Math.floor((gx * mask.width) / GRID);
        const x1 = Math.max(x0 + 1, Math.floor(((gx + 1) * mask.width) / GRID));
        let sum = 0;
        for (let y = y0; y < y1; y++) {
          for (let x = x0; x < x1; x++) sum += mask.data[y * mask.width + x];
        }
        small[gy * GRID + gx] = Math.round(sum / ((y1 - y0) * (x1 - x0)));
      }
    }
    const winW = Math.max(1, Math.round((w / srcW) * GRID));
    const winH = Math.max(1, Math.round((h / srcH) * GRID));
    const found = densestWindow(small, GRID, GRID, winW, winH);
    crop = centredBox(
      found.x * srcW + w / 2,
      found.y * srcH + h / 2,
      w,
      h,
      srcW,
      srcH,
    );
  }

  // Output never enlarges past MAX_UPSCALE: a small source gives a smaller,
  // sharp image instead of a big pixelated one.
  const long = Math.min(outputSize, Math.round(Math.max(crop.width, crop.height) * MAX_UPSCALE));
  const outW = arW >= arH ? long : Math.round((long * arW) / arH);
  const outH = arH > arW ? long : Math.round((long * arH) / arW);

  const rendered = await sharp(sourceBuffer)
    .extract(crop)
    .resize(outW, outH, { fit: 'cover', position: 'centre', kernel: 'lanczos3' })
    .sharpen({ sigma: 0.6 })
    .png()
    .toBuffer();

  if (background === 'transparent') {
    return { dataUrl: `data:image/png;base64,${rendered.toString('base64')}`, crop };
  }

  const flattened = await sharp({
    create: { width: outW, height: outH, channels: 3, background: BACKGROUNDS[background] },
  })
    .composite([{ input: rendered, left: 0, top: 0 }])
    .png()
    .toBuffer();

  return { dataUrl: `data:image/png;base64,${flattened.toString('base64')}`, crop };
}
