/**
 * Pipeline Estáticos — matriz de fondo adaptativo
 *
 * Productos estáticos (perfumes, cremas, bloqueadores, desodorantes, limpieza
 * facial, maquillaje) no van sobre fondo blanco siempre. El fondo se decide
 * según categoría + marca, para imitar cómo e-commerce reales (Sephora, Ulta,
 * Nivea, La Mer) presentan productos similares.
 *
 * Esta función es pura (sin side effects, sin fetch) — se llama desde el
 * cliente para decidir qué prompt mandar a /api/bg-generate.
 *
 * Doc: docs/pipelines/static-product.md
 */

import type { ProductLayout } from '@/lib/processing/bg-generate';

export type StaticProductType =
  | 'perfume'
  | 'cream'
  | 'sunscreen'
  | 'deodorant'
  | 'facial'
  | 'makeup';

export type StaticBrand =
  | 'esika'
  | 'yanbal'
  | 'lbel'
  | 'cyzone'
  | 'avon'
  | 'salome'
  | 'other';

export interface AdaptiveBgConfig {
  /** Prompt para /api/bg-generate */
  prompt: string;
  /** Tipo de sombra para /api/shadows */
  shadowType: 'contact' | 'drop' | 'reflection';
  /** Modo de bg-generate — precise usa Flux Pro ($0.05), fast usa Flux Schnell ($0.003) */
  bgMode: 'fast' | 'precise';
  /** Etiqueta humana del look elegido, solo para mostrar en UI */
  label: string;
  /**
   * Seed determinista por (productType, brand). Mismo valor → Flux genera el
   * mismo fondo para todos los SKUs del mismo tipo+marca → catálogo cohesivo
   * (los 20 perfumes Yanbal comparten mármol idéntico, no 20 mármoles distintos).
   * Range: 1..999_999. Estable entre runs.
   */
  seed: number;
  /**
   * Escena propia por formato (recetas de marca Unistyles). Si existe, cada
   * output usa SU prompt + SU layout en vez de recortar el mismo fondo en tres
   * proporciones (síntoma "los outputs se ven iguales" del dossier).
   * Hoy sólo perfumes lo tienen.
   */
  formats?: Partial<Record<StaticFormatKey, StaticFormatRecipe>>;
  /** Layout del blanco e-commerce (#FFFFFF exacto, sin IA). */
  whiteLayout?: ProductLayout;
}

export type StaticFormatKey = 'adaptive' | 'hero' | 'vertical';

export interface StaticFormatRecipe {
  /** ID versionado de la receta — si cambia el prompt, sube la versión. */
  recipeId: string;
  prompt: string;
  label: string;
  layout: ProductLayout;
}

/**
 * Paleta de marca Unistyles — PROVISIONAL. Viene del dossier
 * (docs: unistudio-dossier-unistyles, 2026-12), que a su vez la tomó de un
 * brief; NO está verificada contra la web oficial. Reemplazar cuando se
 * confirme la guía de marca y subir BRAND_PROFILE_VERSION.
 * Se usa sólo para dirigir FONDOS: nunca recolorea el producto.
 */
export const UNISTYLES_BRAND_PROFILE = {
  // Verificada 2026-12-21 contra la web de Unistyles (repo Unistyles-Website,
  // rama fix/auditoria-oct2026, services/frontend/src/styles/main.css :root —
  // el dorado tiene 82 usos). Reemplaza la paleta provisional del dossier
  // (#0B0B0B / #C9A24D / #F5F1EA), que era casi idéntica.
  version: 'unistyles-web-v2-2026-12',
  ink: '#1A1A1A', // --charcoal: titulares
  champagne: '#C5A55A', // --gold: acento de marca, nunca dominante
  ivory: '#FAF8F5', // --bg-page: blanco cálido
  sand: '#F3EDE6', // --bg-section: crema arena
  navy: '#1F3347', // --navy: footer/overlays
  white: '#FFFFFF', // blanco e-commerce exacto (salida blanca)
} as const;

/**
 * Layouts por formato (dossier, "Output specifications"). Normalizados desde
 * arriba-izquierda. supportY = línea donde apoya la base real del producto.
 */
export const UNISTYLES_LAYOUTS = {
  white: { x: 0.5, supportY: 0.87, maxW: 0.82, maxH: 0.82, shadow: 'none' },
  // anchor 'detect': la base se apoya en el piso que Flux dibujó de verdad;
  // supportY es sólo el respaldo si el fondo no tiene una línea de piso clara
  // (guía de fondos 2026-12, p.57: "ground the cutout on the surface").
  catalog: { x: 0.5, supportY: 0.8, maxW: 0.76, maxH: 0.66, shadow: 'soft', anchor: 'detect' },
  // Hero 4:5: producto a la derecha, x 0.08–0.40 queda libre para texto.
  hero: { x: 0.64, supportY: 0.82, maxW: 0.46, maxH: 0.58, shadow: 'soft', anchor: 'detect' },
  // 9:16: centrado; arriba queda aire para la UI de Stories.
  vertical: { x: 0.5, supportY: 0.8, maxW: 0.63, maxH: 0.42, shadow: 'soft', anchor: 'detect' },
} as const satisfies Record<string, ProductLayout>;

/**
 * Seed determinista por (productType, brand). Calculada con hash simple
 * basado en el orden de PRODUCT_TYPE_LABELS × BRAND_LABELS, para que un SKU
 * procesado hoy use el mismo seed que otro SKU del mismo tipo+marca procesado
 * el mes pasado. No usamos Math.random ni Date.now: la estabilidad es el punto.
 */
function brandSeed(productType: StaticProductType, brand: StaticBrand): number {
  const typeOrder: StaticProductType[] = ['perfume', 'cream', 'sunscreen', 'deodorant', 'facial', 'makeup'];
  const brandOrder: StaticBrand[] = ['esika', 'yanbal', 'lbel', 'cyzone', 'avon', 'salome', 'other'];
  const ti = typeOrder.indexOf(productType);
  const bi = brandOrder.indexOf(brand);
  // 10000 + type×1000 + brand×100 → rangos 10000..16699 bien separados entre grupos
  return 10000 + ti * 1000 + bi * 100;
}

export const PRODUCT_TYPE_LABELS: Record<StaticProductType, string> = {
  perfume: 'Perfume / Colonia',
  cream: 'Crema / Hidratante',
  sunscreen: 'Bloqueador solar',
  deodorant: 'Desodorante / Talco',
  facial: 'Limpieza Facial',
  makeup: 'Maquillaje',
};

export const BRAND_LABELS: Record<StaticBrand, string> = {
  esika: 'Esika',
  yanbal: 'Yanbal',
  lbel: "L'Bel",
  cyzone: 'Cyzone',
  avon: 'Avon',
  salome: 'Salome',
  other: 'Otra marca',
};

// ---------------------------------------------------------------------------
// Tono del envase → escena de contraste (dossier: "use a dark counterpart when
// pale packaging loses edge definition"). Determinista, sin IA (ADR-0011).
// ---------------------------------------------------------------------------

/** 'dark' = envase mayormente oscuro (frasco negro), 'light' = claro/transparente. */
export type ProductTone = 'dark' | 'light' | 'mid';

/** Umbrales medidos sobre luminancia relativa 0..1 de los píxeles opacos. */
const TONE_DARK_L = 0.25;
const TONE_LIGHT_L = 0.75;
/** Proporción mínima de píxeles opacos en un extremo para declararlo. */
const TONE_MAJORITY = 0.55;

/**
 * Clasifica el tono de un producto recortado a partir de sus píxeles RGBA.
 * Cuenta sólo píxeles opacos (alfa > 128) y mira qué proporción cae en cada
 * extremo de luminancia — más robusto que el promedio: un frasco negro con
 * collar dorado y tapa transparente sigue siendo "dark" porque el cuerpo
 * domina. Devuelve 'mid' si ningún extremo alcanza la mayoría o si casi no
 * hay píxeles opacos.
 */
export function classifyProductTone(rgba: ArrayLike<number>, channels = 4): ProductTone {
  let opaque = 0;
  let dark = 0;
  let light = 0;
  for (let i = 0; i + channels - 1 < rgba.length; i += channels) {
    if (rgba[i + channels - 1] <= 128) continue;
    opaque++;
    // Luminancia Rec.709 sobre sRGB (aproximación suficiente para elegir escena).
    const l = (0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2]) / 255;
    if (l < TONE_DARK_L) dark++;
    else if (l > TONE_LIGHT_L) light++;
  }
  if (opaque < 50) return 'mid';
  if (dark / opaque >= TONE_MAJORITY) return 'dark';
  if (light / opaque >= TONE_MAJORITY) return 'light';
  return 'mid';
}

// ---------------------------------------------------------------------------
// Escenas de perfume de la guía "Branded product photography — AI Background
// Guide" (UniStudio, 2026-12, pp. 6–11). Seis escenas con los colores de
// Unistyles: no todo marfil — verde azulado (teal), dorado champán y carbón.
// El prompt es el "FLUX SCHNELL / BACKGROUND ONLY" de la guía, con dos cambios:
// sin "no text" (Schnell dibuja lo que se niega) y sin hex (no los respeta).
// ---------------------------------------------------------------------------

export type PerfumeSceneId = 'P01' | 'P02' | 'P03' | 'P04' | 'P05' | 'P06';

export interface PerfumeScene {
  id: PerfumeSceneId;
  /** Nombre de la guía (se muestra tal cual en la UI). */
  name: string;
  /** Paleta de la guía, sólo informativa (la UI la pinta como muestras). */
  palette: readonly string[];
  /** Para qué envases la recomienda la guía (texto para la UI). */
  bestFor: string;
  prompt: string;
}

const SCENE_SUFFIX = ', photorealistic, sharp focus, editorial restraint, calm empty set, wide open negative space';

export const PERFUME_SCENES: Record<PerfumeSceneId, PerfumeScene> = {
  P01: {
    id: 'P01',
    name: 'Signature Travertine',
    palette: ['#FAF8F5', '#E6DED8', '#DDD4CB'],
    bestFor: 'Frascos rojos, rosados o de color intenso',
    prompt:
      'Empty front-view luxury studio, ivory limestone, low broad travertine platform, softly textured plaster wall, large diffused window light from the upper left, neutral fill from the right, clear empty placement zone, realistic materials' + SCENE_SUFFIX,
  },
  P02: {
    id: 'P02',
    name: 'Noir Gold',
    palette: ['#1A1A1A', '#3A3F45', '#C5A55A'],
    bestFor: 'Frascos ámbar, claros o transparentes',
    prompt:
      'Empty front-view luxury studio, matte charcoal backdrop, dark basalt tabletop, restrained champagne gold edge highlight, soft directional rim light from the left with gentle front fill, clear empty placement zone, realistic materials' + SCENE_SUFFIX,
  },
  P03: {
    // "floor" en vez de la "ledge" de la guía: con "ledge" Flux dibujó una
    // repisa flotante angosta detrás del frasco y la base se apoyó en ella
    // (medido 2026-12-22, hero 4:5). Un piso ancho da un solo horizonte claro.
    id: 'P03',
    name: 'Caribbean Emerald',
    palette: ['#1B4D4F', '#F3EDE6', '#C5A55A'],
    bestFor: 'Envases rosados, ámbar o crema; campaña de marca',
    prompt:
      'Empty front-view luxury studio, deep teal plaster wall meeting a broad warm cream limestone floor, small brushed gold detail at the far edge, soft upper-left daylight, balanced neutral fill, clear empty placement zone, realistic materials' + SCENE_SUFFIX,
  },
  P04: {
    id: 'P04',
    name: 'Champagne Silk',
    palette: ['#FAF8F5', '#F3EDE6', '#EDD9A3'],
    bestFor: 'Envases perlados, rosa pálido y cajas de lujo',
    prompt:
      'Empty front-view luxury studio, warm cream tabletop, softly draped champagne linen far in the background, smooth sand backdrop, large softbox from the upper right, gentle falloff, clear empty placement zone, realistic materials' + SCENE_SUFFIX,
  },
  P05: {
    id: 'P05',
    name: 'Island Light',
    palette: ['#FAF8F5', '#DDD4CB', '#24635F'],
    bestFor: 'Fragancias frescas y de verano',
    prompt:
      'Empty front-view luxury terrace studio, ivory plaster wall, warm limestone ledge, soft ocean teal palm leaf shadow at the side, controlled morning sunlight from the right, soft bounce from the left, clear empty placement zone, realistic materials' + SCENE_SUFFIX,
  },
  P06: {
    id: 'P06',
    name: 'Sculptural Gallery',
    palette: ['#E6DED8', '#F3EDE6', '#6B6560'],
    bestFor: 'Frascos cuadrados o escultóricos',
    prompt:
      'Empty front-view gallery studio, taupe plaster arches, low rectangular stone plinth with a clear central opening, diffused upper-left window light with a broad geometric shadow, clear empty placement zone, realistic materials' + SCENE_SUFFIX,
  },
};

export const PERFUME_SCENE_IDS = Object.keys(PERFUME_SCENES) as PerfumeSceneId[];

export function isPerfumeSceneId(v: unknown): v is PerfumeSceneId {
  return typeof v === 'string' && v in PERFUME_SCENES;
}

/**
 * Qué escena va en cada formato, según el tono del envase. Regla de la guía
 * (p.54): oscuro → fondos claros cálidos; claro → carbón o teal. Cada formato
 * lleva una FAMILIA DE COLOR distinta, para que los tres no salgan iguales, y
 * el teal de la marca está siempre en uno de ellos.
 */
export const PERFUME_SCENES_BY_TONE: Record<ProductTone, Record<StaticFormatKey, PerfumeSceneId>> = {
  // Frasco oscuro (ej. Vibranza): nunca Noir Gold, el frasco se fundiría.
  dark: { adaptive: 'P01', hero: 'P03', vertical: 'P05' },
  // Frasco claro/transparente: la guía pide contraste oscuro.
  light: { adaptive: 'P01', hero: 'P02', vertical: 'P03' },
  mid: { adaptive: 'P01', hero: 'P03', vertical: 'P06' },
};

function perfumeFormat(key: StaticFormatKey, id: PerfumeSceneId): StaticFormatRecipe {
  const scene = PERFUME_SCENES[id];
  const ratio = key === 'adaptive' ? 'catálogo 1:1' : key === 'hero' ? 'hero 4:5' : 'social 9:16';
  const layout =
    key === 'adaptive' ? UNISTYLES_LAYOUTS.catalog : key === 'hero' ? UNISTYLES_LAYOUTS.hero : UNISTYLES_LAYOUTS.vertical;
  return {
    recipeId: `guide-${id.toLowerCase()}.${key}.v1`,
    label: `${id} ${scene.name} (${ratio})`,
    prompt: scene.prompt,
    layout,
  };
}

export function getAdaptiveBgConfig(
  productType: StaticProductType,
  brand: StaticBrand,
  /** Tono medido del envase (classifyProductTone). Sin él, recetas por defecto. */
  tone?: ProductTone,
  /** Escena de la guía elegida a mano: manda en los 3 formatos. */
  perfumeScene?: PerfumeSceneId | null,
): AdaptiveBgConfig {
  // Suffijos CORTOS. Antes eran de ~400 chars combinados y hacían que el prompt
  // total superara ~1000 chars — Flux Schnell se atragantaba y devolvía un output
  // que reventaba extractOutputUrl con "Unable to extract URL". Verificado:
  // prompt de 258 chars funciona, el de 1047 falla. Mantener esto CORTO.
  const HD = ', high resolution, sharp focus, photo-realistic, soft studio lighting';
  // ANTI-DUP: NUNCA nombrar "bottle/product/perfume" ni con "no" — Flux Schnell
  // no soporta negativos y al ver esas palabras las DIBUJA (efecto "no pienses en
  // un elefante rosa"). Bug: salían frascos fantasma detrás. Ahora SOLO lenguaje
  // positivo de escena vacía, sin nombrar ningún objeto. El producto real se
  // compone encima (pixel-perfect), así que el fondo va limpio.
  const NO_DUP = ', pure abstract studio backdrop only, empty minimalist set design, plain uncluttered wallpaper aesthetic, wide open negative space, backdrop wall and floor only';
  const seed = brandSeed(productType, brand);

  // --- Perfumes — identidad de tienda Unistyles (dossier 2026-12) ---
  // La escena la define la TIENDA, no el fabricante: todas las marcas de
  // perfume comparten las mismas recetas (negro / champán / marfil). El seed
  // por marca sigue dando una variante estable dentro de cada receta.
  // Prompts SOLO en positivo y sin hex: Schnell no entiende "no X" (dibuja X)
  // y no respeta códigos hex; se describen los tonos con palabras.
  if (productType === 'perfume') {
    const plan = PERFUME_SCENES_BY_TONE[tone ?? 'mid'];
    const pick = (key: StaticFormatKey) => (perfumeScene ? perfumeScene : plan[key]);
    const formats: Record<StaticFormatKey, StaticFormatRecipe> = {
      adaptive: perfumeFormat('adaptive', pick('adaptive')),
      hero: perfumeFormat('hero', pick('hero')),
      vertical: perfumeFormat('vertical', pick('vertical')),
    };
    const names = perfumeScene
      ? `${perfumeScene} ${PERFUME_SCENES[perfumeScene].name}`
      : (['adaptive', 'hero', 'vertical'] as const).map((k) => pick(k)).join(' / ');
    return {
      // `prompt` = el del catálogo 1:1 (es el que muestra y edita el modal "Cambiar").
      prompt: formats.adaptive.prompt,
      shadowType: 'contact',
      bgMode: 'fast',
      label: `Unistyles · ${names}`,
      seed,
      formats,
      whiteLayout: UNISTYLES_LAYOUTS.white,
    };
  }

  // --- Creams ---
  if (productType === 'cream') {
    if (brand === 'yanbal' || brand === 'lbel') {
      return {
        prompt:
          'pristine flat white Carrara marble surface in a clean photo studio, subtle gray veining, soft reflection, diffused daylight from left, minimalist spa aesthetic, white seamless backdrop, flat empty surface' + HD + NO_DUP,
        shadowType: 'reflection',
        bgMode: 'precise',
        label: 'Mármol blanco premium (estilo La Mer)',
        seed,
      };
    }
    if (brand === 'esika' || brand === 'cyzone') {
      return {
        prompt:
          'warm beige linen texture background with visible fabric weave, soft diffused lighting from above-left, cozy spa aesthetic, soft natural lighting, natural and organic feel' + HD + NO_DUP,
        shadowType: 'contact',
        bgMode: 'precise',
        label: 'Beige cálido tipo spa',
        seed,
      };
    }
    return {
      prompt:
        'neutral warm cream background with subtle linen texture, soft studio lighting, clean soft studio lighting, elegant minimalism' + HD + NO_DUP,
      shadowType: 'contact',
      bgMode: 'precise',
      label: 'Crema neutro',
      seed,
    };
  }

  // --- Sunscreen ---
  if (productType === 'sunscreen') {
    return {
      prompt:
        'defocused warm sandy beach with golden-hour sun flare, soft turquoise ocean blur in the distance, shallow depth of field, bright airy summer atmosphere, clean and vibrant' + HD + NO_DUP,
      shadowType: 'drop',
      bgMode: 'precise',
      label: 'Playa desenfocada (estilo Coppertone)',
      seed,
    };
  }

  // --- Deodorant ---
  if (productType === 'deodorant') {
    return {
      prompt:
        'smooth cool gray-to-silver gradient background with soft top lighting, subtle studio vignette, clean soft studio lighting, modern minimal aesthetic' + HD + NO_DUP,
      shadowType: 'contact',
      bgMode: 'precise',
      label: 'Degradado gris neutro',
      seed,
    };
  }

  // --- Facial cleansing ---
  if (productType === 'facial') {
    return {
      prompt:
        'clean white-to-pale-blue spa background with suggestion of water droplets and subtle reflections, fresh clinical skincare aesthetic, clean clinical lighting, luminous and pure' + HD + NO_DUP,
      shadowType: 'reflection',
      bgMode: 'precise',
      label: 'Spa azul/blanco',
      seed,
    };
  }

  // --- Makeup ---
  if (productType === 'makeup') {
    return {
      prompt:
        'dramatic matte black seamless studio floor and backdrop, soft rim lighting from the side, rich shadow falloff, high contrast minimal, flat empty surface' + HD + NO_DUP,
      shadowType: 'drop',
      bgMode: 'precise',
      label: 'Negro mate dramático (estilo MAC)',
      seed,
    };
  }

  // Fallback
  return {
    prompt: 'clean pure white studio background with subtle gradient, soft studio lighting, soft studio lighting' + HD + NO_DUP,
    shadowType: 'contact',
    bgMode: 'precise',
    label: 'Fondo blanco simple',
    seed,
  };
}

/**
 * Resize + center preset for /api/enhance to normalize the canvas before bg-generate.
 * All static product outputs should share the same 2000x2000 1:1 frame so the
 * generated catalog looks cohesive.
 */
export const STATIC_PRODUCT_ENHANCE_NORMALIZE = {
  preset: 'product-normalize' as const,
  canvas: { width: 2000, height: 2000 },
  aspectRatio: '1:1' as const,
};
