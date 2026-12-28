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
   * Lo tienen todas las categorías (escenas de la guía).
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
  // Bodegones (escenas L): la utilería va en los bordes y el centro queda libre,
  // así que el producto va centrado y más pequeño. Medido 2026-12-28: con el
  // layout de catálogo (0.66 de alto) el frasco se veía gigante junto a la vela.
  stillCatalog: { x: 0.5, supportY: 0.82, maxW: 0.38, maxH: 0.5, shadow: 'soft', anchor: 'detect' },
  stillHero: { x: 0.5, supportY: 0.82, maxW: 0.42, maxH: 0.55, shadow: 'soft', anchor: 'detect' },
  stillVertical: { x: 0.5, supportY: 0.8, maxW: 0.44, maxH: 0.4, shadow: 'soft', anchor: 'detect' },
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

// Encuadre de mesa en primer plano. Medido 2026-12-28: con "front-view luxury
// studio" Flux dibujaba un cuarto entero (techo, ventanas) y el producto se
// veía gigante dentro; con mesa a la altura del ojo la escala es creíble.
const SET_PREFIX =
  'Empty close-up tabletop at eye level, the surface fills the lower half down to the bottom edge of the frame, soft-focus wall close behind, ';

export const PERFUME_SCENES: Record<PerfumeSceneId, PerfumeScene> = {
  P01: {
    id: 'P01',
    name: 'Signature Travertine',
    palette: ['#FAF8F5', '#E6DED8', '#DDD4CB'],
    bestFor: 'Frascos rojos, rosados o de color intenso',
    prompt:
      SET_PREFIX + 'ivory limestone, low broad travertine platform, softly textured plaster wall, large diffused window light from the upper left, neutral fill from the right, realistic materials' + SCENE_SUFFIX,
  },
  P02: {
    id: 'P02',
    name: 'Noir Gold',
    palette: ['#1A1A1A', '#3A3F45', '#C5A55A'],
    bestFor: 'Frascos ámbar, claros o transparentes',
    prompt:
      SET_PREFIX + 'matte charcoal backdrop, dark basalt tabletop, restrained champagne gold edge highlight, soft directional rim light from the left with gentle front fill, realistic materials' + SCENE_SUFFIX,
  },
  P03: {
    // "tabletop" (medido 2026-12-28: con "floor" salía un cuarto con el frasco
    // en el piso) en vez de la "ledge" de la guía: con "ledge" Flux dibujó una
    // repisa flotante angosta detrás del frasco y la base se apoyó en ella
    // (medido 2026-12-22, hero 4:5). Un piso ancho da un solo horizonte claro.
    id: 'P03',
    name: 'Caribbean Emerald',
    palette: ['#1B4D4F', '#F3EDE6', '#C5A55A'],
    bestFor: 'Envases rosados, ámbar o crema; campaña de marca',
    prompt:
      SET_PREFIX + 'deep teal plaster wall directly behind a warm cream limestone tabletop, small brushed gold detail at the far edge, soft upper-left daylight, balanced neutral fill, realistic materials' + SCENE_SUFFIX,
  },
  P04: {
    id: 'P04',
    name: 'Champagne Silk',
    palette: ['#FAF8F5', '#F3EDE6', '#EDD9A3'],
    bestFor: 'Envases perlados, rosa pálido y cajas de lujo',
    prompt:
      SET_PREFIX + 'warm cream tabletop, softly draped champagne linen far in the background, smooth sand backdrop, large softbox from the upper right, gentle falloff, realistic materials' + SCENE_SUFFIX,
  },
  P05: {
    id: 'P05',
    name: 'Island Light',
    palette: ['#FAF8F5', '#DDD4CB', '#24635F'],
    bestFor: 'Fragancias frescas y de verano',
    prompt:
      SET_PREFIX + 'ivory plaster wall, warm limestone tabletop, soft ocean teal palm leaf shadow at the side, controlled morning sunlight from the right, soft bounce from the left, realistic materials' + SCENE_SUFFIX,
  },
  P06: {
    id: 'P06',
    name: 'Sculptural Gallery',
    palette: ['#E6DED8', '#F3EDE6', '#6B6560'],
    bestFor: 'Frascos cuadrados o escultóricos',
    prompt:
      SET_PREFIX + 'taupe plaster arches, low rectangular stone plinth with a clear central opening, diffused upper-left window light with a broad geometric shadow, realistic materials' + SCENE_SUFFIX,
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

// ---------------------------------------------------------------------------
// Escenas de la guía para el resto de belleza (pp. 12–41): cremas (B), facial
// (F), bloqueador (S), desodorantes (D) y maquillaje (M). Mismo criterio que
// perfumes: la escena la define la TIENDA, no el fabricante. Cambios frente al
// texto de la guía, por lo medido con perfumes: "counter/floor/platform" en vez
// de "ledge/plinth" (Flux dibujaba una repisa flotante), "linen" en vez de
// "satin", sin "no text" y sin hex.
// ---------------------------------------------------------------------------

export type BeautySceneId =
  | 'B01' | 'B02' | 'B03' | 'B04' | 'B05' | 'B06'
  | 'F01' | 'F02' | 'F03' | 'F04' | 'F05' | 'F06'
  | 'S01' | 'S02' | 'S03' | 'S04' | 'S05' | 'S06'
  | 'D01' | 'D02' | 'D03' | 'D04' | 'D05' | 'D06'
  | 'M01' | 'M02' | 'M03' | 'M04' | 'M05' | 'M06';

/** Bodegones de lujo: valen para cualquier tipo de producto. */
export type StillLifeSceneId = 'L01' | 'L02' | 'L03' | 'L04' | 'L05' | 'L06' | 'L07';

export type GuideSceneId = PerfumeSceneId | BeautySceneId | StillLifeSceneId;

/** Misma forma que PerfumeScene, para cualquier categoría de la guía. */
export interface GuideScene extends Omit<PerfumeScene, 'id'> {
  id: GuideSceneId;
}

function beautyScene(
  id: BeautySceneId,
  name: string,
  palette: readonly string[],
  bestFor: string,
  set: string,
): GuideScene {
  return {
    id,
    name,
    palette,
    bestFor,
    prompt: SET_PREFIX + `${set}, realistic materials` + SCENE_SUFFIX,
  };
}

const IVORY = ['#FAF8F5', '#F3EDE6', '#E6DED8'] as const;
const NOIR = ['#1A1A1A', '#3A3F45', '#C5A55A'] as const;

export const BEAUTY_SCENES: Record<BeautySceneId, GuideScene> = {
  // --- Cremas y lociones ---
  B01: beautyScene('B01', 'Linen Ritual', ['#FAF8F5', '#F3EDE6', '#DDD4CB'], 'Envases neutros, pastel o de color',
    'warm cream limestone counter, fine ivory linen folded far to the side, diffused window light from the upper left, very soft fill'),
  B02: beautyScene('B02', 'Sand & Soapstone', ['#F3EDE6', '#E6DED8', '#9B9490'], 'Potes anchos y envases blancos',
    'sand plaster wall, broad low oval soapstone platform with understated mineral grain, large softbox from the right, slight fill'),
  B03: beautyScene('B03', 'Noir Body Care', NOIR, 'Envases blancos o claros; campaña premium',
    'matte charcoal wall with a restrained muted gold line at the far edge, dark slate tabletop, broad frontal-left light with a soft rim'),
  B04: beautyScene('B04', 'Tropical Mineral', ['#FAF8F5', '#DDD4CB', '#1B4D4F'], 'Cuidado corporal de verano',
    'warm limestone counter and pale plaster wall with light leaf shadow silhouettes, sunlight from the upper right, diffused front fill'),
  B05: beautyScene('B05', 'Spa Counter', ['#E6DED8', '#F3EDE6', '#DDD4CB'], 'Lociones y cremas de uso diario',
    'smooth taupe stone counter, folded ivory towel far in the background, subtle cream wall, diffused side window light, neutral white balance'),
  B06: beautyScene('B06', 'Ivory Sculptures', IVORY, 'Envases altos y minimalistas',
    'ivory sculptural arches, broad low matte cream platform with a crescent shadow, soft directional window light from the upper left'),
  // --- Cuidado facial ---
  F01: beautyScene('F01', 'Clinical Ivory', IVORY, 'Sérums y tubos de color; catálogo limpio',
    'warm white seamless studio, frosted glass surface with a subtle horizon, large neutral diffused light, frontal fill'),
  F02: beautyScene('F02', 'Microcement Calm', ['#E6DED8', '#DDD4CB', '#6B6560'], 'Envases blancos o esmerilados',
    'soft taupe microcement counter, matte warm grey plaster wall, soft daylight from the left with a broad gradient'),
  F03: beautyScene('F03', 'Teal Porcelain', ['#1B4D4F', '#FAF8F5', '#C5A55A'], 'Envases claros; campaña de marca',
    'deep muted teal plaster wall, broad low ivory porcelain block, diffused neutral key light from the upper left, gentle bounce'),
  F04: beautyScene('F04', 'Travertine Ritual', ['#F3EDE6', '#DDD4CB', '#FAF8F5'], 'Limpiadores y potes de cuidado',
    'broad cream travertine counter, natural ivory linen at the far side edge, large side window light from the left, soft shadow'),
  F05: beautyScene('F05', 'Charcoal Glass', ['#1A1A1A', '#3A3F45', '#9B9490'], 'Sérums blancos o claros',
    'dark charcoal studio, dark glass slab with a low diffuse sheen, soft side key light, neutral frontal fill'),
  F06: beautyScene('F06', 'Waterlight', ['#FAF8F5', '#F3EDE6', '#24635F'], 'Limpiadores y sérums frescos',
    'pale dry limestone counter, gentle water caustic light reflections on the plaster wall behind, soft sunlight from the left, diffuse ambient fill'),
  // --- Bloqueador solar ---
  S01: beautyScene('S01', 'Curacao Terrace', ['#FAF8F5', '#DDD4CB', '#1B4D4F'], 'Tubos de color vivo y envases con bomba',
    'warm dry limestone tabletop, ivory plaster wall, palm leaf shadow at the edge, sunlight from the upper right, soft front bounce'),
  S02: beautyScene('S02', 'Sand & Sea', ['#F3EDE6', '#DDD4CB', '#24635F'], 'Envases blancos, naranjas o azules',
    'cream sand-toned microcement counter, distant muted ocean teal wall, warm side daylight, neutral fill'),
  S03: beautyScene('S03', 'Sun Studio', ['#FAF8F5', '#EDD9A3', '#F3EDE6'], 'Bloqueador de catálogo, uso diario',
    'ivory seamless matte studio, warm pale gold light gradient on the far wall, large diffused softbox from the upper right'),
  S04: beautyScene('S04', 'Poolside Teal', ['#1B4D4F', '#FAF8F5', '#24635F'], 'Envases claros; campaña de verano',
    'muted teal resort wall, broad dry ivory stone platform, subtle rippling pool light on the distant wall, controlled morning light from the left'),
  S05: beautyScene('S05', 'Shadow Geometry', ['#E6DED8', '#DDD4CB', '#6B6560'], 'Tubos rectos y cajas rectangulares',
    'broad taupe stone platform, warm plaster wall with gentle striped window shadows, diffused daylight from the upper left'),
  S06: beautyScene('S06', 'Resort Essentials', ['#FAF8F5', '#F3EDE6', '#DDD4CB'], 'Bloqueador multiuso',
    'cream stone bathroom counter, folded ivory towel far in the background, warm neutral wall, diffused morning window light'),
  // --- Desodorantes y talco ---
  D01: beautyScene('D01', 'Clean Warm Studio', IVORY, 'Todos los colores; envases oscuros y latas altas',
    'warm white seamless tabletop and wall with a gentle natural gradient, large diffuse light from the front left'),
  D02: beautyScene('D02', 'Soft Stone', ['#E6DED8', '#DDD4CB', '#6B6560'], 'Aerosoles de color intenso, roll-on pastel',
    'broad taupe microcement platform, matte plaster wall, subtle mineral grain, diffuse light from the upper right, soft left fill'),
  D03: beautyScene('D03', 'Teal Contrast', ['#1B4D4F', '#F3EDE6', '#FAF8F5'], 'Latas y envases blancos o claros',
    'deep teal plaster wall directly behind a pale limestone tabletop, minimal geometry, neutral key light from the upper left'),
  D04: beautyScene('D04', 'Terrazzo Minimal', ['#F3EDE6', '#DDD4CB', '#9B9490'], 'Roll-on y desodorantes de diario',
    'warm sand terrazzo counter with very fine neutral aggregate, cream wall, soft daylight from the left'),
  D05: beautyScene('D05', 'Slate Edge Light', NOIR, 'Envases claros',
    'charcoal matte slate tabletop, graphite wall, one bright controlled edge highlight, broad side key light from the left, subtle front fill'),
  D06: beautyScene('D06', 'Everyday Counter', ['#FAF8F5', '#F3EDE6', '#DDD4CB'], 'Catálogo de cuidado personal',
    'minimal cream stone counter, distant softly textured warm white wall, large diffused daylight from the upper right'),
  // --- Maquillaje ---
  M01: beautyScene('M01', 'Sculptural Taupe', ['#E6DED8', '#F3EDE6', '#6B6560'], 'Labiales, polvos y bases de cualquier tono',
    'taupe geometric studio blocks at the sides, one broad low matte platform in the centre, directional softbox from the upper left'),
  M02: beautyScene('M02', 'Noir Cosmetics', NOIR, 'Envases claros o con detalle dorado',
    'charcoal honed stone tabletop, dark wall, one small muted gold highlight at the far edge, controlled side light, neutral front key'),
  M03: beautyScene('M03', 'Ivory Arch', ['#FAF8F5', '#F3EDE6', '#DDD4CB'], 'Envases de color y bases claras',
    'broad cream travertine platform, warm plaster arch with an open centre, soft daylight from the upper left, gentle falloff'),
  M04: beautyScene('M04', 'Emerald Accent', ['#1B4D4F', '#FAF8F5', '#C5A55A'], 'Envases dorados, rosados y cálidos',
    'deep muted teal matte backdrop, broad pale stone display counter, broad neutral side lighting'),
  M05: beautyScene('M05', 'Ivory Satin', ['#FAF8F5', '#E6DED8', '#EDD9A3'], 'Labiales y brillos de lujo',
    'flat taupe tabletop, softly draped ivory linen far in the background, warm white wall, large diffused key light from the right'),
  M06: beautyScene('M06', 'Curved Forms', ['#F3EDE6', '#DDD4CB', '#E6DED8'], 'Polvos compactos y tubos altos',
    'broad low warm beige cylindrical platform, cream wall, soft curved shadow, soft directional light from the upper left'),
};

// ---------------------------------------------------------------------------
// Bodegones de lujo (L). La dueña rechazó el set vacío ("no veo el lujo",
// 2026-12-28): el lujo lo da la utilería con luz cálida lateral, no una mesa
// sola. L01–L03 son neutros (estilo "old money"); L04–L07 siguen el carácter
// del producto (floral, cítrico, amaderado, fresco). Aquí SÍ hay objetos, pero
// en los bordes ("far left/right edge") y con el centro libre para el producto.
// Ver ADR-0019 y providers.md §3.12.
// ---------------------------------------------------------------------------

const STILL_PREFIX = 'Close-up still life at eye level, ';
const STILL_SUFFIX = ', wide empty centre, photorealistic editorial still life photography, sharp focus';

function stillLife(
  id: StillLifeSceneId,
  name: string,
  palette: readonly string[],
  bestFor: string,
  set: string,
): GuideScene {
  return { id, name, palette, bestFor, prompt: STILL_PREFIX + set + STILL_SUFFIX };
}

const TABLETOP = 'tabletop filling the lower half down to the bottom edge of the frame';

export const STILL_LIFE_SCENES: Record<StillLifeSceneId, GuideScene> = {
  L01: stillLife('L01', 'Walnut Library', ['#3B2A1E', '#5A4A32', '#C5A55A'], 'Envases claros o de color; look clásico',
    `dark walnut ${TABLETOP}, deep olive-brown painted backdrop softly out of focus, stacked antique leather books and a brass candlestick at the far left edge, one lit candle glowing at the far right edge, warm low-key side light, rich soft shadows`),
  L02: stillLife('L02', 'Ivory Marble Salon', ['#F3EDE6', '#FAF8F5', '#C5A55A'], 'Cualquier envase; el más seguro para oscuros',
    `honed ivory marble ${TABLETOP}, cream panelled wall softly out of focus with warm afternoon window light, small brass tray and fresh white flowers at the far left edge, folded silk ribbon at the far right edge, soft golden side light, gentle shadows`),
  L03: stillLife('L03', 'Black Marble & Gold', ['#1A1A1A', '#3A3F45', '#C5A55A'], 'Envases claros o dorados; campaña',
    `polished black marble ${TABLETOP} with fine gold veins, matte charcoal backdrop softly out of focus, one brushed gold pedestal dish at the far left edge, warm candle glow at the far right edge, dramatic warm side light with soft rim`),
  L04: stillLife('L04', 'Floral', ['#F3E3E1', '#FAF8F5', '#E6B8B7'], 'Aromas o fórmulas florales',
    `honed ivory marble ${TABLETOP}, soft blush plaster wall out of focus, fresh pink peonies and loose petals at the far left edge, a few petals at the far right edge, soft morning window light`),
  L05: stillLife('L05', 'Cítrico', ['#F3EDE6', '#EDD9A3', '#E8962E'], 'Aromas cítricos, vitamina C, verano',
    `pale limestone ${TABLETOP}, warm cream wall out of focus, whole tangerines with green leaves at the far left edge, one cut orange slice at the far right edge, bright warm sunlight with crisp leaf shadows`),
  L06: stillLife('L06', 'Amaderado', ['#3B2A1E', '#6B4A2E', '#C5A55A'], 'Aromas amaderados, ámbar, especias',
    `dark walnut ${TABLETOP}, deep brown backdrop out of focus, cedar wood pieces and cinnamon sticks at the far left edge, a small brass dish with amber resin at the far right edge, warm low-key side light`),
  L07: stillLife('L07', 'Fresco marino', ['#E6EEF0', '#A9C7D1', '#24635F'], 'Aromas frescos o acuáticos, limpieza',
    `wet pale stone ${TABLETOP}, soft sea-blue wall out of focus, white sea shells and coarse sea salt at the far left edge, green eucalyptus sprig at the far right edge, clear cool daylight with water light reflections`),
};

export const STILL_LIFE_IDS = Object.keys(STILL_LIFE_SCENES) as StillLifeSceneId[];

export function isStillLifeId(v: unknown): v is StillLifeSceneId {
  return typeof v === 'string' && v in STILL_LIFE_SCENES;
}

/**
 * Bodegón automático según el tono del envase. Sólo los tres neutros: el
 * carácter (floral, cítrico…) no se puede leer de la foto, lo elige la dueña.
 * Envase oscuro → siempre mármol marfil (en nogal o mármol negro se funde).
 */
export const STILL_LIFE_BY_TONE: Record<ProductTone, Record<StaticFormatKey, StillLifeSceneId>> = {
  dark: { adaptive: 'L02', hero: 'L02', vertical: 'L02' },
  light: { adaptive: 'L01', hero: 'L03', vertical: 'L01' },
  mid: { adaptive: 'L02', hero: 'L01', vertical: 'L03' },
};

/** Todas las escenas, por ID. */
export const GUIDE_SCENES: Record<GuideSceneId, GuideScene> = {
  ...STILL_LIFE_SCENES,
  ...PERFUME_SCENES,
  ...BEAUTY_SCENES,
};

/** Escenas de cada tipo: primero los 7 bodegones (comunes), luego las 6 de la guía. */
export const GUIDE_SCENE_IDS_BY_TYPE: Record<StaticProductType, readonly GuideSceneId[]> = {
  perfume: [...STILL_LIFE_IDS, 'P01', 'P02', 'P03', 'P04', 'P05', 'P06'],
  cream: [...STILL_LIFE_IDS, 'B01', 'B02', 'B03', 'B04', 'B05', 'B06'],
  facial: [...STILL_LIFE_IDS, 'F01', 'F02', 'F03', 'F04', 'F05', 'F06'],
  sunscreen: [...STILL_LIFE_IDS, 'S01', 'S02', 'S03', 'S04', 'S05', 'S06'],
  deodorant: [...STILL_LIFE_IDS, 'D01', 'D02', 'D03', 'D04', 'D05', 'D06'],
  makeup: [...STILL_LIFE_IDS, 'M01', 'M02', 'M03', 'M04', 'M05', 'M06'],
};

// ---------------------------------------------------------------------------
// Recomendación por producto. La dueña no es técnica: en vez de elegir entre
// 13 escenas, la app propone UNA y dice por qué. El carácter sale del nombre
// del archivo (las fichas oficiales nombran las notas; ver research 2026-12-28).
// Sin palabra reconocida → bodegón neutro por tono, como antes.
// ---------------------------------------------------------------------------

export type SceneCharacter = 'floral' | 'citrus' | 'fresh' | 'woody';

const CHARACTER_SCENE: Record<SceneCharacter, StillLifeSceneId> = {
  floral: 'L04',
  citrus: 'L05',
  fresh: 'L07',
  woody: 'L06',
};

// Orden = prioridad. "Blue for Him" es fresco antes que amaderado.
const CHARACTER_WORDS: [SceneCharacter, string[], string[]][] = [
  ['floral', ['rose', 'rosa', 'flor', 'fleur', 'lila'], ['floral', 'bloom', 'violet', 'orqu', 'jazm', 'peon', 'amelie']],
  ['citrus', ['uva', 'pera', 'mora'], ['citr', 'naranj', 'mandarin', 'limon', 'maracuy', 'berry', 'frambues', 'sandia', 'lichi', 'fruit', 'frut']],
  ['fresh', ['aqua', 'agua', 'blue', 'bleu', 'azul', 'air', 'cool'], ['ocean', 'cielo', 'sport', 'brisa', 'fresh', 'marin']],
  ['woody', ['men', 'him', 'homme', 'noir', 'black', 'ohm', 'miel'], ['hombre', 'vanill', 'vainill', 'ambar', 'amber', 'wood', 'mader', 'magnat', 'nitro', 'dorsay', 'zentro']],
];

export interface ShootRecommendation {
  /** Escena propuesta; null = bodegón neutro según el tono del envase. */
  sceneId: StillLifeSceneId | null;
  character: SceneCharacter | null;
  /** Palabra del nombre que decidió la escena (se le muestra a la dueña). */
  matched: string | null;
}

export function recommendShoot(name: string, tone?: ProductTone): ShootRecommendation {
  const tokens = name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\.[a-z0-9]+$/, '')
    .split(/[^a-z]+/)
    .filter(Boolean);
  for (const [character, exact, stems] of CHARACTER_WORDS) {
    const hit = tokens.find((t) => exact.includes(t) || stems.some((s) => t.startsWith(s)));
    if (!hit) continue;
    const sceneId = CHARACTER_SCENE[character];
    // Envase oscuro sobre nogal oscuro se funde (ADR-0019): vuelve al neutro.
    if (tone === 'dark' && sceneId === 'L06') return { sceneId: null, character, matched: hit };
    return { sceneId, character, matched: hit };
  }
  return { sceneId: null, character: null, matched: null };
}

export function isGuideSceneId(v: unknown): v is GuideSceneId {
  return typeof v === 'string' && v in GUIDE_SCENES;
}

/** La escena elegida a mano sólo vale si es de la categoría del producto. */
export function guideSceneFor(productType: StaticProductType, v: unknown): GuideSceneId | null {
  return isGuideSceneId(v) && GUIDE_SCENE_IDS_BY_TYPE[productType].includes(v) ? v : null;
}

/**
 * Escena por formato según el tono del envase, para cada tipo. Misma regla que
 * perfumes (guía p.54): envase oscuro → fondos claros cálidos; envase claro →
 * taupe, carbón o teal para que no se pierda el borde. Cada formato va en una
 * familia de color distinta.
 */
export const GUIDE_SCENES_BY_TONE: Record<
  StaticProductType,
  Record<ProductTone, Record<StaticFormatKey, GuideSceneId>>
> = {
  perfume: PERFUME_SCENES_BY_TONE,
  cream: {
    dark: { adaptive: 'B01', hero: 'B04', vertical: 'B06' },
    light: { adaptive: 'B02', hero: 'B03', vertical: 'B05' },
    mid: { adaptive: 'B01', hero: 'B02', vertical: 'B06' },
  },
  facial: {
    dark: { adaptive: 'F01', hero: 'F04', vertical: 'F06' },
    light: { adaptive: 'F02', hero: 'F05', vertical: 'F03' },
    mid: { adaptive: 'F01', hero: 'F03', vertical: 'F04' },
  },
  sunscreen: {
    dark: { adaptive: 'S03', hero: 'S01', vertical: 'S06' },
    light: { adaptive: 'S05', hero: 'S04', vertical: 'S02' },
    mid: { adaptive: 'S03', hero: 'S02', vertical: 'S01' },
  },
  deodorant: {
    dark: { adaptive: 'D01', hero: 'D04', vertical: 'D06' },
    light: { adaptive: 'D02', hero: 'D05', vertical: 'D03' },
    mid: { adaptive: 'D01', hero: 'D03', vertical: 'D04' },
  },
  makeup: {
    dark: { adaptive: 'M03', hero: 'M06', vertical: 'M05' },
    light: { adaptive: 'M01', hero: 'M02', vertical: 'M04' },
    mid: { adaptive: 'M01', hero: 'M04', vertical: 'M03' },
  },
};

function guideFormat(key: StaticFormatKey, id: GuideSceneId): StaticFormatRecipe {
  const scene = GUIDE_SCENES[id];
  const ratio = key === 'adaptive' ? 'catálogo 1:1' : key === 'hero' ? 'hero 4:5' : 'social 9:16';
  const still = isStillLifeId(id);
  const layout =
    key === 'adaptive'
      ? still ? UNISTYLES_LAYOUTS.stillCatalog : UNISTYLES_LAYOUTS.catalog
      : key === 'hero'
        ? still ? UNISTYLES_LAYOUTS.stillHero : UNISTYLES_LAYOUTS.hero
        : still ? UNISTYLES_LAYOUTS.stillVertical : UNISTYLES_LAYOUTS.vertical;
  return {
    recipeId: `guide-${id.toLowerCase()}.${key}.v1`,
    label: `${id} ${scene.name} (${ratio})`,
    prompt: scene.prompt,
    layout,
  };
}

/**
 * Receta de fondo de un producto estático. Todas las categorías usan las
 * escenas de la guía de Unistyles: la tienda decide el fondo, la marca del
 * fabricante sólo fija el seed (variante estable dentro de la misma escena).
 *
 * Prompts SOLO en positivo, cortos y sin nombrar el producto: Flux Schnell no
 * entiende "no X" (dibuja X), revienta por encima de ~1000 caracteres y pinta
 * un frasco fantasma si lee "bottle/product". El producto real se compone
 * encima, píxel a píxel.
 */
export function getAdaptiveBgConfig(
  productType: StaticProductType,
  brand: StaticBrand,
  /** Tono medido del envase (classifyProductTone). Sin él, recetas por defecto. */
  tone?: ProductTone,
  /** Escena de la guía elegida a mano: manda en los 3 formatos. */
  guideScene?: GuideSceneId | null,
): AdaptiveBgConfig {
  const chosen = guideSceneFor(productType, guideScene);
  // Automático = bodegón por tono (ADR-0019). Las escenas de la guía siguen
  // disponibles a mano; GUIDE_SCENES_BY_TONE queda como referencia de la guía.
  const plan: Record<StaticFormatKey, GuideSceneId> = STILL_LIFE_BY_TONE[tone ?? 'mid'];
  const pick = (key: StaticFormatKey) => chosen ?? plan[key];
  const formats: Record<StaticFormatKey, StaticFormatRecipe> = {
    adaptive: guideFormat('adaptive', pick('adaptive')),
    hero: guideFormat('hero', pick('hero')),
    vertical: guideFormat('vertical', pick('vertical')),
  };
  const names = chosen
    ? `${chosen} ${GUIDE_SCENES[chosen].name}`
    : (['adaptive', 'hero', 'vertical'] as const).map((k) => pick(k)).join(' / ');
  return {
    // `prompt` = el del catálogo 1:1 (es el que muestra y edita el modal "Cambiar").
    prompt: formats.adaptive.prompt,
    shadowType: 'contact',
    bgMode: 'fast',
    label: `Unistyles · ${names}`,
    seed: brandSeed(productType, brand),
    formats,
    whiteLayout: UNISTYLES_LAYOUTS.white,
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
