/**
 * Layout explícito del compositor (pipeline Estáticos, recetas Unistyles).
 * Verifica las invariantes del dossier que se pueden medir sin IA:
 *  - el padding transparente NO cuenta como base (producto flotando),
 *  - la base real cae en la línea supportY,
 *  - el blanco sigue siendo #FFFFFF exacto fuera del producto,
 *  - los píxeles del producto no cambian de color.
 */
import sharp from 'sharp';

jest.mock('@/lib/api/replicate', () => ({ runModel: jest.fn(), extractOutputUrl: jest.fn() }));
jest.mock('@/lib/processing/bg-remove', () => ({ removeBgReplicate: jest.fn() }));
jest.mock('@/lib/api/blob', () => ({ uploadToBlob: jest.fn(async () => null) }));

import { compositeOnSolidColor, findSupportLine, parseProductLayout } from '@/lib/processing/bg-generate';

/** "Frasco" rojo 200x400 dentro de un PNG 600x900 con mucho padding transparente. */
async function paddedProductDataUrl(): Promise<string> {
  const bottle = await sharp({
    create: { width: 200, height: 400, channels: 4, background: { r: 200, g: 20, b: 40, alpha: 1 } },
  })
    .png()
    .toBuffer();
  const padded = await sharp({
    create: { width: 600, height: 900, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
  })
    // base del frasco a 300px del borde inferior → antes esto hacía flotar el producto
    .composite([{ input: bottle, left: 200, top: 200 }])
    .png()
    .toBuffer();
  return `data:image/png;base64,${padded.toString('base64')}`;
}

async function decode(dataUrl: string) {
  const buf = Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64');
  return sharp(buf).removeAlpha().raw().toBuffer({ resolveWithObject: true });
}

describe('parseProductLayout', () => {
  it('acepta un layout válido y normaliza shadow', () => {
    expect(parseProductLayout({ x: 0.5, supportY: 0.87, maxW: 0.82, maxH: 0.82 })).toEqual({
      x: 0.5,
      supportY: 0.87,
      maxW: 0.82,
      maxH: 0.82,
      shadow: 'none',
    });
  });

  it('rechaza valores fuera de 0..1 o ausentes', () => {
    expect(parseProductLayout({ x: 1.5, supportY: 0.8, maxW: 0.5, maxH: 0.5 })).toBeUndefined();
    expect(parseProductLayout({ x: 0.5, supportY: 0.8 })).toBeUndefined();
    expect(parseProductLayout(null)).toBeUndefined();
    expect(parseProductLayout('x')).toBeUndefined();
  });
});

describe('compositeOnSolidColor con layout', () => {
  it('apoya la base real en supportY, centra la huella y deja #FFFFFF exacto alrededor', async () => {
    const url = await compositeOnSolidColor(
      await paddedProductDataUrl(),
      '#FFFFFF',
      '1:1',
      1000,
      { x: 0.5, supportY: 0.87, maxW: 0.82, maxH: 0.82, shadow: 'none' },
    );
    const { data, info } = await decode(url);
    expect(info.width).toBe(1000);
    expect(info.height).toBe(1000);

    const px = (x: number, y: number) => {
      const i = (y * info.width + x) * info.channels;
      return [data[i], data[i + 1], data[i + 2]];
    };
    let minY = info.height;
    let maxY = -1;
    let minX = info.width;
    let maxX = -1;
    for (let y = 0; y < info.height; y++) {
      for (let x = 0; x < info.width; x++) {
        const [r, g, b] = px(x, y);
        if (!(r === 255 && g === 255 && b === 255)) {
          minY = Math.min(minY, y);
          maxY = Math.max(maxY, y);
          minX = Math.min(minX, x);
          maxX = Math.max(maxX, x);
        }
      }
    }
    // Base del producto exactamente en la línea del piso (870), no 300px más arriba.
    expect(maxY + 1).toBe(870);
    // Escala uniforme limitada por la altura: 820px de alto, 410 de ancho (ratio 1:2).
    expect(maxY - minY + 1).toBe(820);
    expect(Math.abs((minX + maxX) / 2 - 500)).toBeLessThanOrEqual(1);
    // Producto intacto en su centro; esquinas blanco exacto.
    expect(px(500, 500)).toEqual([200, 20, 40]);
    expect(px(5, 5)).toEqual([255, 255, 255]);
    expect(px(995, 995)).toEqual([255, 255, 255]);
  });

  it('con shadow soft oscurece el piso junto a la base pero no toca el producto', async () => {
    const url = await compositeOnSolidColor(
      await paddedProductDataUrl(),
      '#F5F1EA',
      '1:1',
      1000,
      { x: 0.5, supportY: 0.82, maxW: 0.76, maxH: 0.68, shadow: 'soft' },
    );
    const { data, info } = await decode(url);
    const px = (x: number, y: number) => {
      const i = (y * info.width + x) * info.channels;
      return [data[i], data[i + 1], data[i + 2]];
    };
    // Justo debajo de la base (y=820): más oscuro que el marfil.
    const [r] = px(500, 824);
    expect(r).toBeLessThan(0xf5);
    // Lejos del producto: marfil intacto.
    expect(px(20, 20)).toEqual([0xf5, 0xf1, 0xea]);
    // Producto intacto.
    expect(px(500, 600)).toEqual([200, 20, 40]);
  });
});

import {
  classifyProductTone,
  getAdaptiveBgConfig,
  guideSceneFor,
  GUIDE_SCENES,
  BEAUTY_SCENES,
  STILL_LIFE_SCENES,
  STILL_LIFE_BY_TONE,
  GUIDE_SCENE_IDS_BY_TYPE,
  GUIDE_SCENES_BY_TONE,
  PERFUME_SCENES,
} from '@/lib/pipelines/static-product';

describe('classifyProductTone + recetas de contraste', () => {
  /** n píxeles RGBA opacos de un color + m transparentes. */
  const px = (rgb: [number, number, number], n: number, transparent = 0) => {
    const out: number[] = [];
    for (let i = 0; i < n; i++) out.push(...rgb, 255);
    for (let i = 0; i < transparent; i++) out.push(255, 255, 255, 0);
    return out;
  };

  it('frasco negro con collar dorado y tapa clara sigue siendo dark', () => {
    const data = [...px([30, 30, 32], 700), ...px([190, 150, 130], 150), ...px([235, 235, 235], 150), ...px([0, 0, 0], 0, 5000)];
    expect(classifyProductTone(data)).toBe('dark');
  });

  it('envase claro/transparente es light; medio es mid; ignora lo transparente', () => {
    expect(classifyProductTone([...px([240, 238, 230], 800), ...px([20, 20, 20], 0, 9000)])).toBe('light');
    expect(classifyProductTone(px([120, 110, 100], 800))).toBe('mid');
    expect(classifyProductTone(px([10, 10, 10], 10))).toBe('mid'); // casi sin píxeles
  });

  it('automático: bodegón por tono para todos los tipos; envase oscuro siempre en mármol marfil', () => {
    for (const type of ['perfume', 'cream', 'facial', 'sunscreen', 'deodorant', 'makeup'] as const) {
      const dark = getAdaptiveBgConfig(type, 'esika', 'dark');
      const darkIds = [dark.formats?.adaptive, dark.formats?.hero, dark.formats?.vertical].map((f) => f?.recipeId);
      expect(darkIds).toEqual(['guide-l02.adaptive.v1', 'guide-l02.hero.v1', 'guide-l02.vertical.v1']);
      const light = getAdaptiveBgConfig(type, 'esika', 'light');
      expect(light.formats?.hero?.recipeId).toBe('guide-l03.hero.v1');
      expect(light.prompt).toBe(light.formats?.adaptive?.prompt);
      expect(getAdaptiveBgConfig(type, 'esika').formats?.adaptive?.recipeId).toBe('guide-l02.adaptive.v1');
    }
    // sólo los tres neutros: el carácter (L04–L07) lo elige la dueña
    for (const tone of ['dark', 'light', 'mid'] as const) {
      for (const id of Object.values(STILL_LIFE_BY_TONE[tone])) expect(['L01', 'L02', 'L03']).toContain(id);
    }
    for (const id of Object.values(STILL_LIFE_BY_TONE.dark)) {
      expect(STILL_LIFE_SCENES[id].palette[0]).not.toMatch(/^#(1A|3B)/);
    }
  });

  it('bodegón: producto centrado y más pequeño que en el catálogo vacío; a mano vale en cualquier tipo', () => {
    const cfg = getAdaptiveBgConfig('deodorant', 'yanbal', 'mid', 'L06');
    expect(cfg.formats?.adaptive?.prompt).toBe(STILL_LIFE_SCENES.L06.prompt);
    expect(cfg.formats?.hero?.layout.x).toBe(0.5);
    expect(cfg.formats?.adaptive?.layout.maxH).toBeLessThan(0.66);
    expect(guideSceneFor('makeup', 'L04')).toBe('L04');
    for (const scene of Object.values(STILL_LIFE_SCENES)) {
      // 479 caracteres corrieron bien en Flux Schnell (ronda 5, 2026-12-28).
      expect(scene.prompt.length).toBeLessThan(480);
      expect(scene.prompt).toContain('wide empty centre');
      expect(scene.prompt).toMatch(/far left edge.*far right edge/);
    }
  });

  it('belleza: cada tipo tiene sus 6 escenas de la guía y 3 distintas por formato', () => {
    for (const type of ['cream', 'facial', 'sunscreen', 'deodorant', 'makeup'] as const) {
      expect(GUIDE_SCENE_IDS_BY_TYPE[type]).toHaveLength(13);
      for (const tone of ['dark', 'light', 'mid'] as const) {
        const plan = GUIDE_SCENES_BY_TONE[type][tone];
        const ids = [plan.adaptive, plan.hero, plan.vertical];
        expect(new Set(ids).size).toBe(3);
        for (const id of ids) expect(GUIDE_SCENE_IDS_BY_TYPE[type]).toContain(id);
        const cfg = getAdaptiveBgConfig(type, 'yanbal', tone, plan.adaptive);
        expect(cfg.bgMode).toBe('fast');
        expect(cfg.formats?.adaptive?.recipeId).toBe(`guide-${plan.adaptive.toLowerCase()}.adaptive.v1`);
      }
    }
  });

  it('belleza: la tienda decide el fondo, no el fabricante; envase oscuro nunca va en escena oscura', () => {
    expect(getAdaptiveBgConfig('cream', 'yanbal').prompt).toBe(getAdaptiveBgConfig('cream', 'esika').prompt);
    expect(getAdaptiveBgConfig('cream', 'yanbal').seed).not.toBe(getAdaptiveBgConfig('cream', 'esika').seed);
    for (const type of ['cream', 'facial', 'sunscreen', 'deodorant', 'makeup'] as const) {
      const plan = GUIDE_SCENES_BY_TONE[type].dark;
      for (const id of [plan.adaptive, plan.hero, plan.vertical]) {
        expect(GUIDE_SCENES[id].palette[0]).not.toBe('#1A1A1A');
      }
    }
  });

  it('una escena de otra categoría no se acepta como elección manual', () => {
    expect(guideSceneFor('cream', 'B03')).toBe('B03');
    expect(guideSceneFor('cream', 'P02')).toBeNull();
    expect(guideSceneFor('cream', 'mesa-elegante')).toBeNull();
    const cfg = getAdaptiveBgConfig('cream', 'other', 'mid', 'P02');
    expect(cfg.formats?.adaptive?.recipeId).toBe('guide-l02.adaptive.v1');
  });

  it('escena elegida a mano manda en los 3 formatos, con layout propio de cada uno', () => {
    const cfg = getAdaptiveBgConfig('perfume', 'yanbal', 'dark', 'P02');
    expect(cfg.formats?.adaptive?.prompt).toBe(PERFUME_SCENES.P02.prompt);
    expect(cfg.formats?.vertical?.prompt).toBe(PERFUME_SCENES.P02.prompt);
    expect(cfg.formats?.hero?.layout.x).toBeGreaterThan(0.5);
    expect(cfg.formats?.vertical?.layout.anchor).toBe('detect');
  });

  it('prompts de la guía: cortos, sin hex y sin nombrar el producto (Schnell lo dibujaría)', () => {
    for (const scene of Object.values(GUIDE_SCENES)) {
      expect(scene.prompt).not.toMatch(/#[0-9a-f]{6}/i);
      expect(scene.prompt).not.toMatch(/\b(bottle|perfume|product|no )\b/i);
    }
    for (const scene of [...Object.values(PERFUME_SCENES), ...Object.values(BEAUTY_SCENES)]) {
      // 414 + sufijo de la página corrió bien en 5 de 5 (2026-12-28).
      expect(scene.prompt.length).toBeLessThan(420);
      expect(scene.prompt).not.toMatch(/#[0-9a-f]{6}/i);
      expect(scene.prompt).not.toMatch(/\b(bottle|perfume|product|no )\b/i);
    }
  });
});

describe('findSupportLine — apoyar el producto en el piso que dibujó Flux', () => {
  /** Fondo gris: pared clara hasta `floorAt`, piso más oscuro debajo, + ruido de textura. */
  const scene = (w: number, h: number, floorAt: number | null, ledgeFront?: number) => {
    const g = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let v = 220;
        if (floorAt !== null && y >= h * floorAt) v = 180;
        if (ledgeFront !== undefined && y >= h * ledgeFront) v = 120;
        g[y * w + x] = v + ((x * 7 + y * 13) % 5) - 2; // textura de ±2
      }
    }
    return g;
  };

  it('horizonte claro más abajo de lo previsto → la base baja hasta el piso (el bug del 9:16)', () => {
    const y = findSupportLine(scene(96, 171, 0.88), 96, 171, { x: 0.5, supportY: 0.8 });
    expect(y).not.toBeNull();
    expect(y!).toBeGreaterThan(0.88);
    expect(y!).toBeLessThan(0.94);
  });

  it('repisa con canto trasero y delantero → la base queda sobre la superficie', () => {
    const y = findSupportLine(scene(96, 120, 0.72, 0.86), 96, 120, { x: 0.5, supportY: 0.8 });
    expect(y!).toBeGreaterThan(0.72);
    expect(y!).toBeLessThan(0.86);
  });

  it('barrido continuo sin horizonte → null (se usa supportY fijo)', () => {
    expect(findSupportLine(scene(96, 96, null), 96, 96, { x: 0.5, supportY: 0.8 })).toBeNull();
  });

  it('parseProductLayout conserva anchor detect', () => {
    expect(parseProductLayout({ x: 0.5, supportY: 0.8, maxW: 0.5, maxH: 0.5, anchor: 'detect' })?.anchor).toBe('detect');
    expect(parseProductLayout({ x: 0.5, supportY: 0.8, maxW: 0.5, maxH: 0.5 })?.anchor).toBeUndefined();
  });
});

describe('recommendShoot: una escena por nombre de producto', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { recommendShoot } = require('@/lib/pipelines/static-product');
  it.each([
    ['vanilla para hombre.jpg', 'L06'],
    ['Temptation Hombre.png', 'L06'],
    ['Rose D Amelie yanbal.jpg', 'L04'],
    ['Maracuya Passion.jpg', 'L05'],
    ['Coconut Ocean esika.jpg', 'L07'],
    ['Blue Blue For Him.jpg', 'L07'],
    ['Ainnara.jpg', null],
    ['Women Elements.jpg', null],
  ])('%s → %s', (name, scene) => {
    expect(recommendShoot(name).sceneId).toBe(scene);
  });
  it('envase oscuro nunca va al nogal oscuro', () => {
    expect(recommendShoot('Magnat Select.jpg', 'dark').sceneId).toBeNull();
    expect(recommendShoot('Magnat Select.jpg', 'light').sceneId).toBe('L06');
  });
});
