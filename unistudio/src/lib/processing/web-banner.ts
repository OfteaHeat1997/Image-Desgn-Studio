// =============================================================================
// Web Banner Processing Module - UniStudio
// =============================================================================
// Turns a finished photo (usually portrait, straight out of a pipeline) into the
// exact file a slot of the Unistyles storefront needs. First slot: the homepage
// carousel, measured on 2026-12-28 (docs/research/auditoria-web-unistyles-2026-12-28.md):
// the web shows ONE file in a 1432x810 box on desktop and a ~375x690 box on
// mobile, both `object-fit: cover`, centred.
//
// WHY THIS IS NOT AN AI CALL
// --------------------------
// The subject of the photo (model + garment, or the product) is already
// approved. Sending it through a generative model again to "make it wide" risks
// redrawing it. So the photo is only RESAMPLED, and the canvas around it is
// filled by continuing the photo's own edge pixels, blurred. That is exact for
// a seamless studio backdrop, which is what the pipelines produce. When the
// edges are not a plain backdrop the result is flagged instead of faked
// (ADR-0011: deterministic before AI).
//
// Cost: $0 (pure sharp, runs on the Node.js runtime).
// =============================================================================

import sharp from 'sharp';
import { urlToBuffer } from '@/lib/utils/image';

export type WebSlot = 'hero';

export interface WebSlotSpec {
  /** Output file size in pixels. */
  width: number;
  height: number;
  /** Box the storefront crops the file into on a phone (CSS px), centred. */
  mobileBox: { width: number; height: number };
}

export const WEB_SLOTS: Record<WebSlot, WebSlotSpec> = {
  // 16:9 file. Desktop box 1432x810 shows all of it; the phone box 375x690
  // shows only the centre ~30% of the width, so the subject must sit centred.
  hero: { width: 1920, height: 1080, mobileBox: { width: 375, height: 690 } },
};

/** `extend` keeps the whole photo and grows the backdrop; `crop` fills the slot by cutting. */
export type WebBannerFill = 'extend' | 'crop';

export interface WebBannerOptions {
  slot?: WebSlot;
  fill?: WebBannerFill;
}

export interface WebBannerResult {
  buffer: Buffer;
  dataUrl: string;
  width: number;
  height: number;
  /** What was actually done. `crop` is also used when the photo is already wide enough. */
  fill: WebBannerFill;
  /** Source size after EXIF rotation. */
  source: { width: number; height: number };
  /**
   * How uneven each side edge of the photo is (0 = one flat colour). Only set
   * for `extend`. Above EDGE_UNEVEN_LIMIT the continued backdrop shows streaks.
   */
  edgeUnevenness?: { left: number; right: number };
  /** True when a side edge is not a plain backdrop and the extension is likely visible. */
  edgeWarning: boolean;
  /** True when the photo had to be enlarged to reach the slot height. */
  upscaled: boolean;
}

/** Mean per-channel standard deviation above which an edge is not a plain backdrop. */
export const EDGE_UNEVEN_LIMIT = 14;

/** Width of the strip sampled on each side, as a share of the photo's width. */
const EDGE_STRIP = 0.03;

/** Soft seam between the real photo and the continued backdrop, as a share of the slot width. */
const FEATHER = 0.03;

async function edgeUnevenness(photo: Buffer, w: number, h: number, side: 'left' | 'right'): Promise<number> {
  const strip = Math.max(2, Math.round(w * EDGE_STRIP));
  // One averaged pixel per row of the strip.
  const { data, info } = await sharp(photo)
    .extract({ left: side === 'left' ? 0 : w - strip, top: 0, width: strip, height: h })
    .resize(1, h, { fit: 'fill' })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const ch = info.channels;

  // A studio backdrop changes SMOOTHLY down the edge (a light falloff), and that
  // continues sideways cleanly. What breaks the extension is an abrupt change:
  // an arm, hair or furniture touching the edge. So compare each row against the
  // local average around it and measure what is left.
  const half = Math.max(2, Math.round(h / 12));
  let sum = 0;
  for (let c = 0; c < 3; c++) {
    const prefix = new Float64Array(h + 1);
    for (let y = 0; y < h; y++) prefix[y + 1] = prefix[y] + data[y * ch + c];
    for (let y = 0; y < h; y++) {
      const a = Math.max(0, y - half);
      const b = Math.min(h, y + half + 1);
      const d = data[y * ch + c] - (prefix[b] - prefix[a]) / (b - a);
      sum += d * d;
    }
  }
  return Math.sqrt(sum / (h * 3));
}

/**
 * Builds the file for a storefront slot from one photo.
 * Accepts an http(s) URL or a data URL.
 */
export async function composeWebBanner(
  imageUrl: string,
  options: WebBannerOptions = {},
): Promise<WebBannerResult> {
  const slot = WEB_SLOTS[options.slot ?? 'hero'];
  if (!slot) throw new Error(`Espacio web desconocido: "${options.slot}".`);
  const { width: W, height: H } = slot;

  const input = imageUrl.startsWith('data:')
    ? Buffer.from(imageUrl.slice(imageUrl.indexOf(',') + 1), 'base64')
    : await urlToBuffer(imageUrl);

  // Normalise once: apply EXIF rotation and drop transparency onto white.
  const upright = await sharp(input).rotate().flatten({ background: '#ffffff' }).png().toBuffer();
  const meta = await sharp(upright).metadata();
  const srcW = meta.width ?? 0;
  const srcH = meta.height ?? 0;
  if (!srcW || !srcH) throw new Error('No se pudieron leer las dimensiones de la foto.');

  const wideEnough = srcW / srcH >= (W / H) * 0.98;
  const fill: WebBannerFill = wideEnough ? 'crop' : (options.fill ?? 'extend');

  let out: sharp.Sharp;
  let unevenness: WebBannerResult['edgeUnevenness'];
  let upscaled: boolean;

  if (fill === 'crop') {
    upscaled = srcW < W || srcH < H;
    out = sharp(upright).resize(W, H, { fit: 'cover', position: 'centre' });
  } else {
    // Whole photo at full slot height, centred; backdrop continued to both sides.
    upscaled = srcH < H;
    const photoW = Math.min(W, Math.round((srcW * H) / srcH));
    const photo = await sharp(upright).resize(photoW, H, { fit: 'fill' }).png().toBuffer();
    const left = Math.floor((W - photoW) / 2);
    const right = W - photoW - left;

    unevenness = {
      left: await edgeUnevenness(photo, photoW, H, 'left'),
      right: await edgeUnevenness(photo, photoW, H, 'right'),
    };

    const backdrop = await sharp(photo)
      .extend({ left, right, top: 0, bottom: 0, extendWith: 'copy' })
      .blur(28)
      .png()
      .toBuffer();

    // Fade the photo's side edges into the backdrop so there is no hard seam.
    const feather = Math.max(1, Math.min(Math.round(W * FEATHER), Math.floor(photoW / 4)));
    const f = (feather / photoW).toFixed(4);
    const mask = Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${photoW}" height="${H}">
        <defs><linearGradient id="g" x1="0" x2="1" y1="0" y2="0">
          <stop offset="0" stop-color="#fff" stop-opacity="0"/>
          <stop offset="${f}" stop-color="#fff" stop-opacity="1"/>
          <stop offset="${(1 - Number(f)).toFixed(4)}" stop-color="#fff" stop-opacity="1"/>
          <stop offset="1" stop-color="#fff" stop-opacity="0"/>
        </linearGradient></defs>
        <rect width="100%" height="100%" fill="url(#g)"/>
      </svg>`,
    );
    const feathered = await sharp(photo)
      .ensureAlpha()
      .composite([{ input: mask, blend: 'dest-in' }])
      .png()
      .toBuffer();

    out = sharp(backdrop).composite([{ input: feathered, left, top: 0 }]);
  }

  const buffer = await out.jpeg({ quality: 90, mozjpeg: true }).toBuffer();
  const edgeWarning =
    !!unevenness && (unevenness.left > EDGE_UNEVEN_LIMIT || unevenness.right > EDGE_UNEVEN_LIMIT);

  return {
    buffer,
    dataUrl: `data:image/jpeg;base64,${buffer.toString('base64')}`,
    width: W,
    height: H,
    fill,
    source: { width: srcW, height: srcH },
    edgeUnevenness: unevenness,
    edgeWarning,
    upscaled,
  };
}
