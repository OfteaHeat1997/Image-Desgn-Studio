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
  catalog: { x: 0.5, supportY: 0.82, maxW: 0.76, maxH: 0.68, shadow: 'soft' },
  // Hero 4:5: producto a la derecha, x 0.08–0.40 queda libre para texto.
  hero: { x: 0.64, supportY: 0.82, maxW: 0.46, maxH: 0.58, shadow: 'soft' },
  // 9:16: arriba (y<0.17) y abajo (y>0.80) quedan libres para la UI de Stories.
  vertical: { x: 0.47, supportY: 0.73, maxW: 0.63, maxH: 0.42, shadow: 'soft' },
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

export function getAdaptiveBgConfig(
  productType: StaticProductType,
  brand: StaticBrand,
  /** Tono medido del envase (classifyProductTone). Sin él, recetas por defecto. */
  tone?: ProductTone,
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
    const formats: Record<StaticFormatKey, StaticFormatRecipe> = {
      // Catálogo 1:1 — "Catalog adaptive": barrido marfil mate, grilla coherente.
      adaptive: {
        recipeId: 'ivory-sweep.catalog.v1',
        label: 'Unistyles · Marfil (catálogo 1:1)',
        prompt:
          'seamless warm ivory matte mineral studio sweep, level smooth floor curving into the backdrop, broad soft light from the upper left, gentle fill from the right, faint champagne gold glow at the far left edge, calm tonal gradient, quiet luxury' + HD + NO_DUP,
        layout: UNISTYLES_LAYOUTS.catalog,
      },
      // Hero 4:5 — "Nocturne": piedra negra mate, roce champán, producto a la derecha.
      hero: {
        recipeId: 'nocturne.hero.v1',
        label: 'Unistyles · Nocturne (hero 4:5)',
        prompt:
          'luxury campaign studio set, level honed near-black matte stone floor leading into a seamless deep black backdrop, broad diffused light from the far upper left with a faint champagne gold graze, restrained soft neutral fill from the right, deep tonal depth, fine subtle texture, calm dark left side' + HD + NO_DUP,
        layout: UNISTYLES_LAYOUTS.hero,
      },
      // Social 9:16 — "Island Arch": yeso marfil con nicho en arco al borde.
      vertical: {
        recipeId: 'ivory-alcove.social.v1',
        label: 'Unistyles · Nicho marfil (social 9:16)',
        prompt:
          'tall soft ivory lime plaster studio wall with a single shallow arched recess cropped at the far right edge, continuous honed ivory stone floor, broad diffused daylight from the upper left, soft bounce from the right, muted champagne warmth inside the recess, straight verticals, quiet luxury boutique' + HD + NO_DUP,
        layout: UNISTYLES_LAYOUTS.vertical,
      },
    };
    // Contraste: un frasco NEGRO sobre Nocturne (piedra negra) pierde el borde
    // → el hero pasa a piedra marfil cálida con el mismo roce champán. Un
    // envase CLARO/transparente sobre el marfil del catálogo pierde el borde
    // → el catálogo pasa a la contraparte pizarra del dossier.
    if (tone === 'dark') {
      formats.hero = {
        recipeId: 'ivory-stone.hero.v1',
        label: 'Unistyles · Piedra marfil (hero 4:5, envase oscuro)',
        prompt:
          'luxury campaign studio set, level honed warm ivory limestone floor leading into a seamless soft ivory backdrop, broad diffused light from the far upper left with a faint champagne gold graze, gentle neutral fill from the right, calm tonal gradient, fine subtle texture, quiet open left side' + HD + NO_DUP,
        layout: UNISTYLES_LAYOUTS.hero,
      };
    } else if (tone === 'light') {
      formats.adaptive = {
        recipeId: 'slate-sweep.catalog.v1',
        label: 'Unistyles · Pizarra (catálogo 1:1, envase claro)',
        prompt:
          'seamless deep charcoal slate matte mineral studio sweep, level smooth floor curving into the backdrop, soft gentle light pooling on the center of the floor, broad soft key from the upper left, faint champagne gold glow at the far left edge, calm tonal gradient, quiet luxury' + HD + NO_DUP,
        layout: UNISTYLES_LAYOUTS.catalog,
      };
    }
    return {
      // `prompt` = el del catálogo 1:1 (es el que muestra y edita el modal "Cambiar").
      prompt: formats.adaptive.prompt,
      shadowType: 'contact',
      bgMode: 'fast',
      label: `Unistyles · ${formats.adaptive.label.split(' · ')[1].split(' (')[0]} / ${formats.hero.label.split(' · ')[1].split(' (')[0]} / Nicho`,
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
