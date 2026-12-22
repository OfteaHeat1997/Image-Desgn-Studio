/**
 * Detalle macro (paso 5 de Joyería). Casos medidos el 2026-12-22 con una cadena
 * curb: la pieza llegó APLANADA sobre blanco, Vision eligió una zona casi vacía
 * y el recorte de ~200px se amplió a 1400px (pixelado).
 */
import sharp from 'sharp';
import { macroCrop } from '@/lib/processing/macro-crop';

/** Diagonal "chain" strand, drawn dark on white (no alpha) — the flattened case. */
async function flattenedChain(size: number): Promise<string> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">
    <rect width="100%" height="100%" fill="#ffffff"/>
    <line x1="${size * 0.2}" y1="${size * 0.9}" x2="${size * 0.8}" y2="${size * 0.1}"
      stroke="#8a6a1f" stroke-width="${size * 0.03}"/>
  </svg>`;
  const png = await sharp(Buffer.from(svg)).flatten({ background: '#ffffff' }).png().toBuffer();
  return `data:image/png;base64,${png.toString('base64')}`;
}

/** Strand of the 1600px image runs (320,1440)→(1280,160): the line 4x + 3y = 5600. */
const distToStrand = (x: number, y: number) => Math.abs(4 * x + 3 * y - 5600) / 5;

async function decode(dataUrl: string) {
  const buf = Buffer.from(dataUrl.split(',')[1], 'base64');
  const meta = await sharp(buf).metadata();
  const { data, info } = await sharp(buf).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  let product = 0;
  for (let i = 0; i < data.length; i += info.channels) {
    if (data[i] < 200 || data[i + 2] < 200) product++;
  }
  return { meta, productShare: product / (info.width * info.height) };
}

describe('macroCrop', () => {
  it('centra la pieza aunque Vision elija una zona donde la cadena roza el borde', async () => {
    const img = await flattenedChain(1600);
    // Box on the strand's edge: mostly empty white.
    const r = await macroCrop(img, {
      region: { x: 0.52, y: 0.32, w: 0.3, h: 0.3 },
      background: 'soft-white',
    });
    const { productShare } = await decode(r.dataUrl);
    // Centred on the strand, the product crosses the middle of the frame.
    const cx = r.crop.left + r.crop.width / 2;
    const cy = r.crop.top + r.crop.height / 2;
    expect(distToStrand(cx, cy)).toBeLessThan(60);
    expect(productShare).toBeGreaterThan(0.02);
  });

  it('descarta una región vacía y cae sobre la pieza (fuente aplanada, sin alfa)', async () => {
    const img = await flattenedChain(1600);
    const r = await macroCrop(img, { region: { x: 0.0, y: 0.0, w: 0.15, h: 0.15 } });
    const cx = r.crop.left + r.crop.width / 2;
    const cy = r.crop.top + r.crop.height / 2;
    expect(distToStrand(cx, cy)).toBeLessThan(60);
  });

  it('no amplía más de 2.5x: una fuente chica da una salida chica y nítida', async () => {
    const img = await flattenedChain(300);
    const r = await macroCrop(img, { zoom: 2.2 });
    const { meta } = await decode(r.dataUrl);
    const long = Math.max(meta.width ?? 0, meta.height ?? 0);
    expect(long / Math.max(r.crop.width, r.crop.height)).toBeLessThanOrEqual(2.5 + 1e-6);
  });
});
