/**
 * Banner para la web (carrusel de Unistyles). La web muestra UN archivo en una
 * caja 16:9 en computador y en una caja vertical en celular, centrado — medido
 * el 2026-12-28. La foto de origen casi siempre es vertical.
 */
import sharp from 'sharp';
import { composeWebBanner, EDGE_UNEVEN_LIMIT } from '@/lib/processing/web-banner';

const BACKDROP = { r: 200, g: 196, b: 190 };

/** Portrait "studio" photo: flat backdrop with a dark subject in the middle. */
async function studioPhoto(w: number, h: number, subjectTouchesEdge = false): Promise<string> {
  const subject = subjectTouchesEdge
    ? `<rect x="0" y="${h * 0.3}" width="${w * 0.6}" height="${h * 0.2}" fill="#3a2a20"/>`
    : `<rect x="${w * 0.35}" y="${h * 0.2}" width="${w * 0.3}" height="${h * 0.6}" fill="#3a2a20"/>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
    <rect width="100%" height="100%" fill="rgb(${BACKDROP.r},${BACKDROP.g},${BACKDROP.b})"/>${subject}</svg>`;
  const png = await sharp(Buffer.from(svg)).png().toBuffer();
  return `data:image/png;base64,${png.toString('base64')}`;
}

async function pixel(buf: Buffer, x: number, y: number) {
  const { data } = await sharp(buf)
    .extract({ left: x, top: y, width: 1, height: 1 })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { r: data[0], g: data[1], b: data[2] };
}

describe('composeWebBanner', () => {
  it('entrega 1920x1080 y continúa el fondo liso a los lados sin tocar el centro', async () => {
    const r = await composeWebBanner(await studioPhoto(1200, 1500));
    const meta = await sharp(r.buffer).metadata();
    expect([meta.width, meta.height, meta.format]).toEqual([1920, 1080, 'jpeg']);
    expect(r.fill).toBe('extend');
    expect(r.edgeWarning).toBe(false);
    expect(r.upscaled).toBe(false);

    // Far left and far right are the continued backdrop.
    for (const x of [20, 1900]) {
      const p = await pixel(r.buffer, x, 540);
      expect(Math.abs(p.r - BACKDROP.r)).toBeLessThan(6);
      expect(Math.abs(p.b - BACKDROP.b)).toBeLessThan(6);
    }
    // The subject is still in the centre, dark.
    expect((await pixel(r.buffer, 960, 540)).r).toBeLessThan(90);
  });

  it('avisa cuando el borde de la foto no es fondo liso', async () => {
    const r = await composeWebBanner(await studioPhoto(1200, 1500, true));
    expect(r.edgeUnevenness?.left ?? 0).toBeGreaterThan(EDGE_UNEVEN_LIMIT);
    expect(r.edgeUnevenness?.right ?? 99).toBeLessThan(EDGE_UNEVEN_LIMIT);
    expect(r.edgeWarning).toBe(true);
  });

  it('no avisa por un degradado vertical de estudio', async () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1500">
      <defs><linearGradient id="g" x1="0" x2="0" y1="0" y2="1">
        <stop offset="0" stop-color="#e8e4de"/><stop offset="1" stop-color="#8f8a84"/></linearGradient></defs>
      <rect width="100%" height="100%" fill="url(#g)"/></svg>`;
    const png = await sharp(Buffer.from(svg)).png().toBuffer();
    const r = await composeWebBanner(`data:image/png;base64,${png.toString('base64')}`);
    expect(r.edgeWarning).toBe(false);
  });

  it('recorta en vez de extender cuando se pide o la foto ya es horizontal', async () => {
    const asked = await composeWebBanner(await studioPhoto(1200, 1500), { fill: 'crop' });
    expect(asked.fill).toBe('crop');
    expect(asked.edgeUnevenness).toBeUndefined();

    const wide = await composeWebBanner(await studioPhoto(2400, 1200));
    expect(wide.fill).toBe('crop');
    const meta = await sharp(wide.buffer).metadata();
    expect([meta.width, meta.height]).toEqual([1920, 1080]);
  });

  it('marca la foto pequeña como ampliada', async () => {
    const r = await composeWebBanner(await studioPhoto(481, 600));
    expect(r.upscaled).toBe(true);
  });
});
