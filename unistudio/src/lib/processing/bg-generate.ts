// =============================================================================
// Background Generation Processing Module
// =============================================================================

import { runModel, extractOutputUrl } from '@/lib/api/replicate';
import { removeBgReplicate } from '@/lib/processing/bg-remove';
import { uploadToBlob } from '@/lib/api/blob';
import sharp from 'sharp';

// ---------------------------------------------------------------------------
// Gap 7 del audit — in-memory cache de fondos (bg-only) por (prompt+aspect+seed).
// Keyed por JSON.stringify para simplicidad — Map viva mientras el Next.js
// server está corriendo. En Vercel (Lambda frío), reset por invocación.
// Para persistencia real hay que migrar a Prisma (ver audit Gap 7).
// ---------------------------------------------------------------------------

type BgCacheKey = string;
const bgCache = new Map<BgCacheKey, { url: string; generatedAt: number; hits: number }>();

function makeCacheKey(prompt: string, aspectRatio: string, seed?: number): BgCacheKey {
  // Normalize whitespace en el prompt para tolerar diferencias no significativas
  const normPrompt = prompt.trim().replace(/\s+/g, ' ');
  return `${normPrompt}|${aspectRatio}|${seed ?? 'no-seed'}`;
}

// ---------------------------------------------------------------------------
// Descarga del producto, SIN volver a quitarle el fondo si ya no lo tiene
// ---------------------------------------------------------------------------

/**
 * Devuelve el producto como buffer con fondo transparente.
 *
 * POR QUE EXISTE: el pipeline de estaticos ya corre `/api/bg-remove` (paso 2) y
 * `/api/enhance` (paso 3, normalizar a 2000x2000) ANTES de pedir los outputs.
 * O sea, la imagen que llega aca YA viene recortada sobre transparente. Aun asi,
 * cada uno de los 4 outputs (blanco, adaptativo, hero, vertical) volvia a llamar
 * a `removeBgReplicate` sobre esa misma imagen: 4 llamadas de red extra a
 * Replicate por producto, cada una con su cola y su arranque en frio.
 *
 * Ese era el FUNCTION_INVOCATION_TIMEOUT del output vertical: no fallaba el
 * fondo, fallaba el recorte redundante que corre ANTES del fondo. El arreglo
 * anterior (correr los 4 outputs en secuencia en vez de en paralelo) evito el
 * 429 de Replicate pero dejo intactas las 4 llamadas; por eso volvia a aparecer
 * cuando Replicate estaba lento.
 *
 * COMO SE DETECTA: no alcanza con preguntar si el canal alfa EXISTE. Un PNG
 * puede traer alfa presente y completamente opaco (es lo que devuelve el proxy
 * de imagenes), y con esa mascara "todo opaco" el recorte no sirve de nada. Se
 * mide si el alfa se USA — igual que en el arreglo del recuadro gris de joyeria.
 */
async function loadTransparentProduct(imageUrl: string): Promise<Buffer> {
  const { replicateHeaders } = await import('@/lib/utils/image');

  const download = async (url: string): Promise<Buffer> => {
    if (url.startsWith('data:')) {
      return Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
    }
    const res = await fetch(url, { headers: replicateHeaders(url) });
    if (!res.ok) throw new Error(`Failed to download product image: ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  };

  const original = await download(imageUrl);

  try {
    const meta = await sharp(original).metadata();
    if (meta.hasAlpha) {
      const stats = await sharp(original).stats();
      const alpha = stats.channels[stats.channels.length - 1];
      // min < 250 => hay pixeles realmente transparentes, no un alfa opaco de adorno.
      if (alpha && alpha.min < 250) {
        console.log('[bg-generate] Producto YA viene recortado — me salto el bg-remove redundante');
        return original;
      }
    }
  } catch (err) {
    // Si sharp no puede leer la imagen, seguimos por el camino seguro (recortar).
    console.warn('[bg-generate] No pude inspeccionar el alfa, recorto igual:', err);
  }

  const transparentUrl = await removeBgReplicate(imageUrl);
  return download(transparentUrl);
}

export function getBgCacheStats() {
  return {
    entries: bgCache.size,
    totalHits: Array.from(bgCache.values()).reduce((s, v) => s + v.hits, 0),
  };
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface BackgroundPreset {
  name: string;
  prompt: string;
  negativePrompt: string;
  category: 'studio' | 'lifestyle' | 'nature' | 'luxury' | 'seasonal' | 'minimalist' | 'beauty';
}

export interface CompositePosition {
  x: number; // 0.0 - 1.0 (fraction of background width)
  y: number; // 0.0 - 1.0 (fraction of background height)
  scale: number; // 0.1 - 2.0 (relative to background)
}

// ---------------------------------------------------------------------------
// Background Presets
// ---------------------------------------------------------------------------

export const BACKGROUND_PRESETS: Record<string, BackgroundPreset> = {
  // ---- Studio ----
  'studio-white': {
    name: 'Studio White',
    prompt: 'clean white studio background, professional product photography lighting, soft shadows, seamless white backdrop, high-key lighting',
    negativePrompt: 'dirty, textured, colored, patterns, objects, distracting elements',
    category: 'studio',
  },
  'studio-gray': {
    name: 'Studio Gray',
    prompt: 'neutral gray studio background, professional photography lighting, gradient gray backdrop, subtle shadows, clean and modern',
    negativePrompt: 'colorful, cluttered, patterns, distracting elements, harsh shadows',
    category: 'studio',
  },
  'studio-black': {
    name: 'Studio Black',
    prompt: 'deep black studio background, dramatic low-key lighting, elegant dark backdrop, professional product photography, moody and luxurious',
    negativePrompt: 'bright, colorful, cluttered, messy, low quality, washed out',
    category: 'studio',
  },
  'studio-gradient': {
    name: 'Studio Gradient',
    prompt: 'smooth gradient studio background, professional lighting, soft transition from light to dark, elegant product photography backdrop',
    negativePrompt: 'harsh lines, patterns, objects, cluttered, textured surface',
    category: 'studio',
  },
  'studio-spotlight': {
    name: 'Spotlight',
    prompt: 'focused spotlight on clean dark background, dramatic pool of light, professional studio spotlight effect, product hero shot, theatrical lighting with vignette',
    negativePrompt: 'bright everywhere, flat lighting, colorful, cluttered, low quality',
    category: 'studio',
  },

  // ---- Nature ----
  'nature-garden': {
    name: 'Garden',
    prompt: 'lush green garden setting, natural sunlight, beautiful flowers and plants, bokeh background, outdoor fresh atmosphere, vibrant colors',
    negativePrompt: 'dead plants, brown, dry, urban, buildings, people, animals',
    category: 'nature',
  },
  'nature-beach': {
    name: 'Beach',
    prompt: 'tropical beach scene, white sand, turquoise ocean, palm trees, golden sunlight, paradise setting, clear blue sky',
    negativePrompt: 'cloudy, stormy, trash, crowded, people, buildings, dark',
    category: 'nature',
  },
  'nature-forest': {
    name: 'Forest',
    prompt: 'serene forest clearing, dappled sunlight through trees, lush green foliage, mossy ground, magical woodland atmosphere, bokeh light',
    negativePrompt: 'dark, scary, dead trees, urban, people, animals, night',
    category: 'nature',
  },
  'nature-sunset': {
    name: 'Sunset',
    prompt: 'golden sunset sky, warm orange and pink clouds, golden hour light, romantic evening atmosphere, beautiful horizon, natural warm glow',
    negativePrompt: 'dark, night, cold, cloudy, gloomy, people, buildings, low quality',
    category: 'nature',
  },

  // ---- Lifestyle / Interior ----
  'lifestyle-living-room': {
    name: 'Living Room',
    prompt: 'modern living room interior, stylish home decor, natural daylight from window, cozy and inviting atmosphere, neutral tones, interior design magazine quality',
    negativePrompt: 'cluttered, messy, dark, low quality, unrealistic, people',
    category: 'lifestyle',
  },
  'lifestyle-bedroom': {
    name: 'Bedroom',
    prompt: 'elegant modern bedroom interior, soft natural light, clean bedding, minimalist nightstand, warm and serene atmosphere, interior photography',
    negativePrompt: 'cluttered, messy, dark, low quality, unrealistic, people',
    category: 'lifestyle',
  },
  'lifestyle-bathroom': {
    name: 'Bathroom',
    prompt: 'luxury modern bathroom, marble countertop, clean white tiles, natural light, spa-like atmosphere, premium interior design',
    negativePrompt: 'dirty, cluttered, old, low quality, unrealistic, people',
    category: 'lifestyle',
  },
  'lifestyle-kitchen': {
    name: 'Kitchen',
    prompt: 'modern bright kitchen interior, clean marble countertop, natural daylight, minimalist design, professional interior photography, warm and inviting',
    negativePrompt: 'dirty, cluttered, messy, dark, low quality, people, food',
    category: 'lifestyle',
  },
  'lifestyle-cafe': {
    name: 'Cafe',
    prompt: 'cozy modern cafe interior, warm ambient lighting, wooden tables, coffee shop atmosphere, soft bokeh background, lifestyle photography',
    negativePrompt: 'dirty, crowded, dark, messy, low quality, people, text',
    category: 'lifestyle',
  },
  'lifestyle-office': {
    name: 'Office',
    prompt: 'modern minimalist office space, clean desk setup, natural window light, professional workspace, contemporary interior design, productivity aesthetic',
    negativePrompt: 'cluttered, messy, dark, old, low quality, people, papers',
    category: 'lifestyle',
  },

  // ---- Luxury ----
  'luxury-marble': {
    name: 'Marble Surface',
    prompt: 'elegant white marble surface, luxury product display, subtle gold veining, premium photography, clean and sophisticated, high-end',
    negativePrompt: 'cheap, dirty, cracked, cluttered, low quality, colorful',
    category: 'luxury',
  },
  'luxury-velvet': {
    name: 'Velvet',
    prompt: 'rich velvet fabric background, deep jewel tones, luxurious texture, dramatic lighting, premium product display, high-end fashion photography',
    negativePrompt: 'cheap, wrinkled, dirty, faded, low quality, bright',
    category: 'luxury',
  },
  'luxury-gold': {
    name: 'Gold Luxury',
    prompt: 'opulent gold and champagne tones, luxury backdrop, metallic accents, premium product photography, elegant and rich, warm golden lighting',
    negativePrompt: 'cheap, plastic, cluttered, low quality, dull, cold tones',
    category: 'luxury',
  },

  // ---- Abstract ----
  'abstract-bokeh': {
    name: 'Bokeh',
    prompt: 'beautiful soft bokeh light background, out of focus colorful circles of light, dreamy atmosphere, professional photography, warm tones, magical ambiance',
    negativePrompt: 'sharp, in focus, cluttered, text, low quality, dark, harsh',
    category: 'minimalist',
  },
  'abstract-smoke': {
    name: 'Smoke',
    prompt: 'ethereal smoke and mist background, flowing wisps of smoke, dramatic moody atmosphere, dark background with soft light, artistic and elegant',
    negativePrompt: 'bright, colorful, cluttered, text, low quality, harsh, fire',
    category: 'minimalist',
  },
  'abstract-neon': {
    name: 'Neon',
    prompt: 'vibrant neon lights background, glowing pink blue purple neon, cyberpunk atmosphere, dark background with colorful reflections, urban night aesthetic',
    negativePrompt: 'bright daylight, natural, cluttered, text, low quality, people',
    category: 'minimalist',
  },

  // ---- Minimalist ----
  'minimalist-clean': {
    name: 'Minimalist Clean',
    prompt: 'ultra minimalist clean background, single solid color surface, geometric simplicity, modern design, ample negative space, scandinavian aesthetic',
    negativePrompt: 'cluttered, busy, textured, patterns, objects, colorful, ornate',
    category: 'minimalist',
  },
  'minimalist-pastel': {
    name: 'Minimalist Pastel',
    prompt: 'soft pastel background, gentle gradient, light pink lavender mint tones, dreamy and airy, clean product photography, modern aesthetic',
    negativePrompt: 'dark, harsh, saturated, busy, cluttered, patterns, objects',
    category: 'minimalist',
  },

  // ---- Beauty ----
  'beauty-spa': {
    name: 'Spa',
    prompt: 'serene spa environment, zen stones, bamboo, soft towels, candles, water droplets, calming atmosphere, wellness and relaxation, natural materials',
    negativePrompt: 'cluttered, dirty, dark, industrial, urban, people, low quality',
    category: 'beauty',
  },
  'beauty-vanity': {
    name: 'Vanity',
    prompt: 'elegant vanity table setup, mirror with soft lighting, makeup brushes, luxurious beauty setting, feminine and glamorous, pink and gold tones',
    negativePrompt: 'messy, cluttered, dark, masculine, low quality, unrealistic',
    category: 'beauty',
  },
  'beauty-floral': {
    name: 'Floral',
    prompt: 'beautiful floral arrangement background, fresh flowers, roses peonies and eucalyptus, soft natural light, romantic and elegant, botanical setting',
    negativePrompt: 'dead flowers, wilted, dark, ugly, cluttered, low quality',
    category: 'beauty',
  },

  // ---- Seasonal ----
  'seasonal-christmas': {
    name: 'Christmas',
    prompt: 'festive Christmas setting, twinkling lights, pine branches, red and gold ornaments, warm cozy atmosphere, holiday photography, bokeh lights',
    negativePrompt: 'summer, beach, low quality, unrealistic, cluttered text',
    category: 'seasonal',
  },
  'seasonal-summer': {
    name: 'Summer',
    prompt: 'bright summer scene, sunshine, vibrant colors, tropical elements, fresh and energetic, poolside or outdoor setting, clear blue sky',
    negativePrompt: 'winter, snow, dark, cold, gloomy, people, low quality',
    category: 'seasonal',
  },
  'seasonal-valentines': {
    name: "Valentine's Day",
    prompt: "romantic Valentine's Day setting, soft pink and red tones, rose petals, hearts, gentle lighting, love and romance atmosphere, elegant",
    negativePrompt: 'dark, scary, cold tones, cluttered, low quality, text',
    category: 'seasonal',
  },

  // ---- Lingerie ----
  'lingerie-boudoir': {
    name: 'Boudoir',
    prompt: 'elegant boudoir bedroom setting, soft silk sheets, romantic warm golden lighting, rose petals, luxury intimate atmosphere, high-end fashion photography, soft diffused light',
    negativePrompt: 'harsh light, dirty, cluttered, explicit, low quality, people',
    category: 'lifestyle',
  },
  'lingerie-silk': {
    name: 'Seda & Flores',
    prompt: 'flowing soft silk fabric background, delicate flower petals, gentle diffused light, pastel blush and ivory tones, feminine and elegant, luxury product photography',
    negativePrompt: 'harsh, dark, cluttered, low quality, explicit, people',
    category: 'lifestyle',
  },
  'lingerie-coastal': {
    name: 'Costera',
    prompt: 'tropical Caribbean coastal setting, warm golden hour light, soft white sand and azure ocean bokeh, resort luxury feel, lifestyle photography, warm and sensual atmosphere',
    negativePrompt: 'cold, dark, urban, cluttered, low quality, people',
    category: 'nature',
  },

  // ---- Fragancias ----
  'fragrance-crystal': {
    name: 'Crystal',
    prompt: 'crystal clear glass surface with sparkling water droplets, highly reflective luxury surface, macro photography, pristine and clean, high-end fragrance display, dramatic moody lighting',
    negativePrompt: 'dirty, cluttered, dull, low quality, warm earthy tones',
    category: 'luxury',
  },
  'fragrance-dark': {
    name: 'Lujo Oscuro',
    prompt: 'dramatic deep black background with warm golden bokeh lights, rich black and gold atmosphere, luxury perfume editorial photography, moody and sophisticated, opulent feel',
    negativePrompt: 'bright, colorful, cluttered, cheap, low quality',
    category: 'luxury',
  },
  'fragrance-garden': {
    name: 'Botanico',
    prompt: 'lush botanical garden with exotic tropical flowers, vibrant fresh colors, dappled natural sunlight, romantic and sensual atmosphere, editorial fragrance photography',
    negativePrompt: 'dead flowers, dark, urban, people, low quality',
    category: 'beauty',
  },

  // ---- Joyeria ----
  'jewelry-velvet': {
    name: 'Terciopelo',
    prompt: 'rich deep navy velvet jewelry display cushion, dramatic side lighting, luxury jewelry store atmosphere, macro detail photography, elegant and premium, dark background',
    negativePrompt: 'cheap, dirty, bright background, low quality, cluttered',
    category: 'luxury',
  },
  'jewelry-marble': {
    name: 'Marmol Lujo',
    prompt: 'polished white Carrara marble surface with subtle gold veining, premium jewelry photography, clean and sophisticated, luxury brand aesthetic, high-key lighting with soft shadows',
    negativePrompt: 'dirty, cracked, colored, cluttered, low quality',
    category: 'luxury',
  },
  'jewelry-dark': {
    name: 'Elegancia Oscura',
    prompt: 'deep black background with dramatic single spotlight, fine jewelry against darkness, high contrast luxury photography, editorial style, gemstone sparkle enhanced, reflection on surface',
    negativePrompt: 'bright, colorful, cluttered, cheap, low quality',
    category: 'luxury',
  },

  // ---- Skincare ----
  'skincare-spa': {
    name: 'Ritual Spa',
    prompt: 'serene spa environment, smooth zen stones, fresh green bamboo, soft white towels, floating flower petals on water, calming natural elements, clean and pure wellness aesthetic',
    negativePrompt: 'cluttered, dirty, industrial, dark, urban, people, low quality',
    category: 'beauty',
  },
  'skincare-botanical': {
    name: 'Botanico Natural',
    prompt: 'natural botanical setting, fresh green aloe vera leaves, natural clay textures, herbal ingredients, bright clean natural daylight, organic and pure, clean beauty brand aesthetic',
    negativePrompt: 'artificial, dark, cluttered, synthetic, low quality, people',
    category: 'beauty',
  },
};

// ---------------------------------------------------------------------------
// Precise mode: Flux Kontext Pro with fallback to bg-remove + composite
// ---------------------------------------------------------------------------

/**
 * Generate a new background while keeping the product/subject exactly the same.
 * Uses Flux Kontext Pro first. If it gets flagged by NSFW filters (common with
 * lingerie/swimwear), falls back to bg-remove + solid color or generated background.
 *
 * @param imageUrl      - URL of the original product image.
 * @param stylePreset   - Key from BACKGROUND_PRESETS or a custom preset name.
 * @param customPrompt  - Optional override prompt (used instead of preset prompt).
 * @param aspectRatio   - Target aspect ratio (e.g. '1:1', '16:9'). Defaults to '1:1'.
 * @returns URL of the generated image.
 */
export async function generateBgPrecise(
  imageUrl: string,
  stylePreset: string,
  customPrompt?: string,
  aspectRatio: string = '1:1',
  seed?: number,
): Promise<string> {
  const preset = BACKGROUND_PRESETS[stylePreset];
  const bgPrompt = customPrompt || preset?.prompt || stylePreset;

  // Try Flux Kontext Pro first
  try {
    const fullPrompt = `CRITICAL PRODUCT PRESERVATION: Keep this EXACT product completely unchanged. Do NOT modify, redesign, replace, alter, or reimagine the product in any way. Every detail — shape, colors, labels, text, packaging, logo, texture — must remain pixel-perfect identical to the input image. The product is the ONLY element that must be preserved exactly as-is. ONLY change the background/environment around the product to: ${bgPrompt}. Do NOT alter the product shape, color, label, packaging, or any detail whatsoever.`;

    const kontextInput: Record<string, unknown> = {
      input_image: imageUrl,
      prompt: fullPrompt,
      aspect_ratio: aspectRatio,
    };
    if (typeof seed === 'number') kontextInput.seed = seed;
    const output = await runModel('black-forest-labs/flux-kontext-pro', kontextInput);

    return await extractOutputUrl(output);
  } catch (error) {
    const msg = error instanceof Error ? error.message : '';
    const isFlagged = msg.includes('flagged as sensitive') || msg.includes('E005');

    if (!isFlagged) throw error;

    // Fallback: remove background with rembg, then composite onto new background
    console.log('[bg-generate] Kontext Pro flagged content, using bg-remove + composite fallback');
    return generateBgPreciseFallback(imageUrl, stylePreset, bgPrompt, aspectRatio, seed);
  }
}

// Map style presets to solid hex colors for simple studio backgrounds
const STUDIO_COLORS: Record<string, string> = {
  'studio-white': '#FFFFFF',
  'studio-gray': '#808080',
  'studio-black': '#1A1A1A',
  'studio-gradient': '#E0E0E0',
  'studio-spotlight': '#0D0D0D',
};

// Parse aspect ratio string (e.g. "1:1", "4:5") into canvas dimensions
function aspectRatioToCanvas(aspectRatio: string, baseSize: number = 1024): { width: number; height: number } {
  const parts = aspectRatio.split(':').map(Number);
  const ratioW = parts[0] || 1;
  const ratioH = parts[1] || 1;

  if (ratioW >= ratioH) {
    return { width: baseSize, height: Math.round(baseSize * (ratioH / ratioW)) };
  }
  return { width: Math.round(baseSize * (ratioW / ratioH)), height: baseSize };
}

// ---------------------------------------------------------------------------
// Layout explícito: anclaje en el piso + sombra (dossier Unistyles, Fase 1)
// ---------------------------------------------------------------------------

/**
 * Dónde y a qué tamaño va el producto en el lienzo final. Todas las
 * coordenadas están normalizadas (0..1) desde la esquina superior izquierda.
 *
 * - `x`: centro horizontal de la huella (footprint) del producto.
 * - `supportY`: línea del piso donde apoya la BASE real del producto (no la
 *   caja con padding transparente — esa era la causa del producto flotando).
 * - `maxW` / `maxH`: el producto escala UNIFORME hasta tocar el primero de
 *   los dos límites.
 * - `shadow`: 'soft' = sombra de contacto ajustada a la base + sombra
 *   proyectada suave hacia la derecha (la luz clave de las recetas viene de
 *   arriba a la izquierda). 'none' = sin sombra.
 */
export interface ProductLayout {
  x: number;
  supportY: number;
  maxW: number;
  maxH: number;
  shadow?: 'none' | 'soft';
  /**
   * 'detect' = buscar en el fondo generado la línea donde el piso/mesa se
   * encuentra con la pared y apoyar ahí la base (supportY queda como respaldo
   * si no hay una línea clara). Flux no respeta una altura de piso fija: con
   * 'fixed' el frasco quedaba flotando (medido 2026-12-21: base en 0.73, piso
   * dibujado en 0.88 del alto en el 9:16).
   */
  anchor?: 'fixed' | 'detect';
}

/** Valida un layout que llega por JSON. Devuelve undefined si no es válido. */
export function parseProductLayout(raw: unknown): ProductLayout | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  const inUnit = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= 1;
  if (!inUnit(r.x) || !inUnit(r.supportY) || !inUnit(r.maxW) || !inUnit(r.maxH)) return undefined;
  return {
    x: r.x,
    supportY: r.supportY,
    maxW: r.maxW,
    maxH: r.maxH,
    shadow: r.shadow === 'soft' ? 'soft' : 'none',
    ...(r.anchor === 'detect' ? { anchor: 'detect' as const } : {}),
  };
}

/**
 * Busca la línea de apoyo (piso/mesa) en un fondo VACÍO, en escala de grises.
 *
 * Mira sólo la franja de columnas donde va a ir el producto (layout.x ± 18%)
 * y promedia por fila la diferencia vertical CON SIGNO: una arista horizontal
 * (pared→piso, canto de una repisa) suma en todas las columnas, mientras que
 * la textura de la piedra se cancela. Busca entre supportY−0.15 y 0.95.
 *
 * - Una arista clara → la base va apenas por debajo (sobre el piso).
 * - Dos aristas (canto trasero y delantero de una repisa) → la base va en
 *   medio de la superficie superior.
 * - Ninguna arista clara (barrido continuo sin horizonte) → null, y se usa
 *   supportY fijo, que en un barrido continuo siempre es "piso".
 *
 * Devuelve la Y normalizada 0..1 de la base, o null.
 */
export function findSupportLine(
  gray: ArrayLike<number>,
  width: number,
  height: number,
  layout: Pick<ProductLayout, 'x' | 'supportY'>,
): number | null {
  if (width < 8 || height < 24) return null;
  const x0 = Math.max(0, Math.round(width * (layout.x - 0.18)));
  const x1 = Math.min(width, Math.round(width * (layout.x + 0.18)));
  if (x1 - x0 < 4) return null;
  const rows = new Float64Array(height);
  for (let y = 0; y < height; y++) {
    let sum = 0;
    for (let x = x0; x < x1; x++) sum += gray[y * width + x];
    rows[y] = sum / (x1 - x0);
  }
  // Diferencia entre filas MUY cercanas: una arista real (pared→piso, canto)
  // cambia de golpe; un degradado de luz o la sombra de la pared cambia poco
  // por fila. Con un paso grande los degradados se confundían con aristas
  // (medido 2026-12-22: el frasco quedó en el degradado sobre el plinto P01).
  const step = Math.max(1, Math.round(height * 0.004));
  const yStart = Math.max(step, Math.floor(height * Math.max(0.4, layout.supportY - 0.15)));
  const yEnd = Math.min(height - step - 1, Math.ceil(height * 0.95));
  const grad: { y: number; g: number }[] = [];
  for (let y = yStart; y <= yEnd; y++) grad.push({ y, g: Math.abs(rows[y + step] - rows[y - step]) });
  // Umbral sobre un sondeo de 256 filas: aristas reales medidas 25–60 niveles;
  // degradados y textura ≤ 5.
  const MIN_EDGE = 10;
  // Agrupar filas fuertes contiguas (una moldura da −27/+24 en filas vecinas).
  const gap = Math.max(2, Math.round(height * 0.02));
  const clusters: { start: number; end: number; peak: number }[] = [];
  for (const { y, g } of grad) {
    if (g < MIN_EDGE) continue;
    const last = clusters[clusters.length - 1];
    if (last && y - last.end <= gap) {
      last.end = y;
      last.peak = Math.max(last.peak, g);
    } else {
      clusters.push({ start: y, end: y, peak: g });
    }
  }
  if (clusters.length === 0) return null;
  // La primera arista "seria" de arriba hacia abajo es el horizonte (canto
  // trasero). No la más fuerte: el canto delantero de una repisa suele tener
  // más contraste (cara frontal en sombra) y apoyar ahí dejaría la base
  // colgando del borde.
  const strongest = Math.max(...clusters.map((c) => c.peak));
  const serious = clusters.filter((c) => c.peak >= strongest * 0.35);
  const first = serious[0];
  const back = first.end + step;
  const front = serious.find((c) => c.start > first.end && c.start - back <= height * 0.2);
  // Con una sola arista (pared→piso) la base va DELANTE del horizonte, no
  // encima de él: apoyada justo en la línea el frasco parece pegado a la pared
  // o flotando (medido 2026-12-22, hero P03: base en el horizonte 0.73).
  // Un tercio del piso visible por debajo del horizonte.
  const baseRow = front
    ? back + (front.start - step - back) * 0.6
    : back + Math.max(height * 0.02, (height - back) * 0.35);
  return Math.min(0.94, Math.max(0.5, baseRow / height));
}

/**
 * Recorta el producto a su contorno VISIBLE (alfa real), ignorando motas
 * sueltas de la máscara: una fila/columna sólo cuenta si tiene al menos
 * `minRun` píxeles opacos. Sin esto, el padding transparente que deja
 * bg-remove se convertía en la "base" y el producto quedaba flotando.
 */
async function cropToVisibleAlpha(buffer: Buffer): Promise<Buffer> {
  const { data, info } = await sharp(buffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width, height, channels } = info;
  const minRun = Math.max(2, Math.round(Math.min(width, height) * 0.002));
  const rowCount = new Uint32Array(height);
  const colCount = new Uint32Array(width);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * channels + channels - 1] > 16) {
        rowCount[y]++;
        colCount[x]++;
      }
    }
  }
  let top = 0;
  while (top < height && rowCount[top] < minRun) top++;
  let bottom = height - 1;
  while (bottom > top && rowCount[bottom] < minRun) bottom--;
  let left = 0;
  while (left < width && colCount[left] < minRun) left++;
  let right = width - 1;
  while (right > left && colCount[right] < minRun) right--;
  if (top >= bottom || left >= right) return buffer; // máscara rara: no tocar
  return sharp(buffer)
    .extract({ left, top, width: right - left + 1, height: bottom - top + 1 })
    .png()
    .toBuffer();
}

/**
 * Mide la huella de la base: el tramo horizontal opaco en la franja inferior
 * del producto ya escalado. Un frasco con tapa ancha y base angosta apoya con
 * la base, no con la tapa — la sombra de contacto debe medir eso.
 */
async function measureFootprint(buffer: Buffer): Promise<{ left: number; right: number }> {
  const { data, info } = await sharp(buffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width, height, channels } = info;
  const band = Math.max(3, Math.round(height * 0.03));
  let minX = width;
  let maxX = -1;
  for (let y = height - band; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * channels + channels - 1] > 128) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
      }
    }
  }
  if (maxX < minX) return { left: 0, right: width };
  return { left: minX, right: maxX + 1 };
}

/**
 * Lee del fondo lo que hace falta para integrar el producto: qué tan clara es
 * la superficie justo debajo de la base y de qué lado viene la luz.
 */
async function readScene(
  bgBuffer: Buffer,
  canvas: { width: number; height: number },
  under: { left: number; top: number; width: number },
): Promise<{ surfaceLuma: number; lightFrom: 'left' | 'right' }> {
  const bg = sharp(bgBuffer).resize(canvas.width, canvas.height, { fit: 'fill' }).removeAlpha();
  const sides = await bg.clone().resize(2, 1, { fit: 'fill' }).greyscale().raw().toBuffer();
  const lightFrom = sides[1] > sides[0] + 6 ? 'right' : 'left';
  const left = Math.min(Math.max(0, Math.round(under.left)), canvas.width - 2);
  const top = Math.min(Math.max(0, Math.round(under.top)), canvas.height - 2);
  const width = Math.max(1, Math.min(Math.round(under.width), canvas.width - left));
  const height = Math.max(1, Math.min(Math.round(canvas.height * 0.04), canvas.height - top));
  const patch = await bg.clone().extract({ left, top, width, height }).greyscale().stats();
  return { surfaceLuma: patch.channels[0].mean, lightFrom };
}

/**
 * Compone el producto (píxeles originales, nunca regenerados) sobre un fondo
 * ya del tamaño del lienzo, siguiendo un layout explícito:
 * fondo → sombra proyectada → sombra de contacto → producto.
 */
async function composeWithLayout(
  bgBuffer: Buffer,
  canvas: { width: number; height: number },
  transparentProduct: Buffer,
  layout: ProductLayout,
): Promise<sharp.Sharp> {
  const cropped = await cropToVisibleAlpha(transparentProduct);
  const resized = await sharp(cropped)
    .resize(Math.round(canvas.width * layout.maxW), Math.round(canvas.height * layout.maxH), {
      fit: 'inside',
      withoutEnlargement: false,
    })
    .png()
    .toBuffer();
  const meta = await sharp(resized).metadata();
  const prodW = meta.width ?? 1;
  const prodH = meta.height ?? 1;
  const foot = await measureFootprint(resized);
  const footW = Math.max(1, foot.right - foot.left);

  // Se centra la HUELLA (no la caja) en x; la base cae en la línea de apoyo:
  // la detectada en el fondo (anchor 'detect') o supportY fijo.
  const footCenterInProduct = (foot.left + foot.right) / 2;
  let left = Math.round(canvas.width * layout.x - footCenterInProduct);
  left = Math.min(Math.max(0, left), Math.max(0, canvas.width - prodW));
  let supportY = layout.supportY;
  if (layout.anchor === 'detect') {
    // 256 filas: suficiente resolución vertical para separar una arista de un
    // degradado; el ancho sigue la proporción del lienzo.
    const { data, info } = await sharp(bgBuffer)
      .resize({ height: 256 })
      .removeAlpha()
      .greyscale()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const detected = findSupportLine(data, info.width, info.height, layout);
    if (detected !== null) supportY = detected;
  }
  const baseY = Math.round(canvas.height * supportY);
  const top = Math.max(0, baseY - prodH);

  const layers: sharp.OverlayOptions[] = [];
  if (layout.shadow === 'soft') {
    const cx = left + footCenterInProduct;
    const by = top + prodH; // base real tras el clamp
    const scene = await readScene(bgBuffer, canvas, {
      left: left + foot.left,
      top: by,
      width: footW,
    });

    // 1) Reflejo: copia volteada de la base que se desvanece hacia abajo. En una
    // superficie oscura la sombra negra no se ve, así que el reflejo es lo que
    // dice "está apoyado". Medido 2026-12-28: sin él, en nogal y mármol negro el
    // producto se leía pegado encima (la dueña: "se ve como flotando").
    const reflH = Math.min(Math.round(prodH * 0.38), canvas.height - by);
    if (reflH > 8) {
      const strength = scene.surfaceLuma < 90 ? 0.34 : scene.surfaceLuma < 170 ? 0.22 : 0.14;
      const fade = Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="${prodW}" height="${reflH}"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#fff" stop-opacity="${strength}"/><stop offset="100%" stop-color="#fff" stop-opacity="0"/></linearGradient></defs><rect width="${prodW}" height="${reflH}" fill="url(#g)"/></svg>`,
      );
      const reflection = await sharp(resized)
        .flip()
        .extract({ left: 0, top: 0, width: prodW, height: reflH })
        .composite([{ input: fade, blend: 'dest-in' }])
        .blur(Math.max(0.6, prodW * 0.004))
        .png()
        .toBuffer();
      layers.push({ input: reflection, left, top: by });
    }

    // 2) Sombras. La proyectada cae del lado contrario a la luz del fondo (antes
    // iba siempre a la derecha, aunque la ventana estuviera a la derecha).
    const dir = scene.lightFrom === 'right' ? -1 : 1;
    const contactRx = footW * 0.56;
    const contactRy = Math.max(6, footW * 0.06);
    const castRx = footW * 0.75;
    const castRy = Math.max(10, footW * 0.12);
    const castCx = cx + dir * castRx * 0.6;
    const castCy = by - castRy * 0.35;
    // Línea de oclusión: banda muy fina y oscura justo donde la base toca la
    // superficie. Es lo que ancla el objeto; la sombra de contacto ancha sola
    // dejaba la base "despegada".
    const occRx = footW * 0.5;
    const occRy = Math.max(3, footW * 0.014);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${canvas.width}" height="${canvas.height}">
  <defs>
    <radialGradient id="contact" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#000" stop-opacity="0.6"/>
      <stop offset="60%" stop-color="#000" stop-opacity="0.26"/>
      <stop offset="100%" stop-color="#000" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="cast" cx="${dir === 1 ? 30 : 70}%" cy="50%" r="70%">
      <stop offset="0%" stop-color="#000" stop-opacity="0.26"/>
      <stop offset="100%" stop-color="#000" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="occ" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#000" stop-opacity="0.85"/>
      <stop offset="75%" stop-color="#000" stop-opacity="0.6"/>
      <stop offset="100%" stop-color="#000" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <ellipse cx="${castCx.toFixed(1)}" cy="${castCy.toFixed(1)}" rx="${castRx.toFixed(1)}" ry="${castRy.toFixed(1)}" fill="url(#cast)"/>
  <ellipse cx="${cx.toFixed(1)}" cy="${by.toFixed(1)}" rx="${contactRx.toFixed(1)}" ry="${contactRy.toFixed(1)}" fill="url(#contact)"/>
  <ellipse cx="${cx.toFixed(1)}" cy="${by.toFixed(1)}" rx="${occRx.toFixed(1)}" ry="${occRy.toFixed(1)}" fill="url(#occ)"/>
</svg>`;
    const shadowPng = await sharp(Buffer.from(svg))
      .blur(Math.max(1, Math.round(footW * 0.012)))
      .png()
      .toBuffer();
    layers.push({ input: shadowPng, left: 0, top: 0 });
  }
  layers.push({ input: resized, left, top });

  return sharp(bgBuffer).composite(layers);
}

/**
 * Fallback for precise mode when Kontext Pro flags the content.
 * Removes the background with rembg, then composites onto a solid color
 * (for studio presets) or a generated background (for other presets).
 * The product is scaled to ~80% of the canvas and centered with padding.
 */
async function generateBgPreciseFallback(
  imageUrl: string,
  stylePreset: string,
  bgPrompt: string,
  aspectRatio: string,
  seed?: number,
): Promise<string> {
  // Step 1: Remove background using rembg (no content filter)
  const transparentUrl = await removeBgReplicate(imageUrl);

  // Step 2: Download the transparent image
  const { replicateHeaders } = await import('@/lib/utils/image');
  const transparentRes = await fetch(transparentUrl, { headers: replicateHeaders(transparentUrl) });
  if (!transparentRes.ok) throw new Error(`Failed to download transparent image: ${transparentRes.status}`);
  const transparentBuffer = Buffer.from(await transparentRes.arrayBuffer());

  // Step 3: Calculate canvas size from aspect ratio
  const canvas = aspectRatioToCanvas(aspectRatio, 1024);

  // Step 4: Resize product to fit ~80% of the canvas (padding on all sides)
  const productMaxW = Math.round(canvas.width * 0.80);
  const productMaxH = Math.round(canvas.height * 0.85);

  const resizedProduct = await sharp(transparentBuffer)
    .resize(productMaxW, productMaxH, { fit: 'inside', withoutEnlargement: false })
    .png()
    .toBuffer();

  // Get actual resized dimensions to center it
  const prodMeta = await sharp(resizedProduct).metadata();
  const prodW = prodMeta.width || productMaxW;
  const prodH = prodMeta.height || productMaxH;
  const left = Math.round((canvas.width - prodW) / 2);
  const top = Math.round((canvas.height - prodH) / 2);

  // Step 5: Determine background
  const solidColor = STUDIO_COLORS[stylePreset];

  if (solidColor) {
    // Simple composite onto solid color
    const r = parseInt(solidColor.slice(1, 3), 16);
    const g = parseInt(solidColor.slice(3, 5), 16);
    const b = parseInt(solidColor.slice(5, 7), 16);

    const resultBuffer = await sharp({
      create: { width: canvas.width, height: canvas.height, channels: 4, background: { r, g, b, alpha: 1 } },
    })
      .composite([{ input: resizedProduct, left, top }])
      .png()
      .toBuffer();

    return `data:image/png;base64,${resultBuffer.toString('base64')}`;
  }

  // For non-studio presets: generate background with Flux Schnell, then composite.
  // Gap 7 — también cacheamos aquí. La misma combinación (prompt+aspect+seed)
  // genera el mismo bg que se reusa entre SKUs del mismo (productType, brand).
  const cacheKey = makeCacheKey(bgPrompt, aspectRatio, seed);
  let bgUrl: string;
  const cached = bgCache.get(cacheKey);
  if (cached) {
    cached.hits += 1;
    bgUrl = cached.url;
    console.log(`[bg-generate fallback] Cache HIT for key: ${cacheKey.slice(0, 60)}...`);
  } else {
    const schnellInput: Record<string, unknown> = {
      prompt: bgPrompt,
      aspect_ratio: aspectRatio,
      num_outputs: 1,
    };
    if (typeof seed === 'number') schnellInput.seed = seed;
    const bgOutput = await runModel('black-forest-labs/flux-schnell', schnellInput);
    bgUrl = await extractOutputUrl(bgOutput);
    bgCache.set(cacheKey, { url: bgUrl, generatedAt: Date.now(), hits: 0 });
    console.log(`[bg-generate fallback] Cache MISS, stored for key: ${cacheKey.slice(0, 60)}...`);
  }

  // Download background and composite
  const bgRes = await fetch(bgUrl, { headers: replicateHeaders(bgUrl) });
  if (!bgRes.ok) throw new Error(`Failed to download generated background: ${bgRes.status}`);
  const bgBuffer = Buffer.from(await bgRes.arrayBuffer());

  // Resize background to match canvas
  const resizedBg = await sharp(bgBuffer).resize(canvas.width, canvas.height, { fit: 'cover' }).png().toBuffer();

  const resultBuffer = await sharp(resizedBg)
    .composite([{ input: resizedProduct, left, top }])
    .png()
    .toBuffer();

  return `data:image/png;base64,${resultBuffer.toString('base64')}`;
}

// ---------------------------------------------------------------------------
// Creative mode: Flux Dev (full prompt-based generation)
// ---------------------------------------------------------------------------

/**
 * Generate a completely new product scene using Flux Dev.
 * Best for creating fully AI-generated product photography with custom styling.
 *
 * @param productDescription - Text description of the product.
 * @param stylePreset        - Key from BACKGROUND_PRESETS.
 * @param customPrompt       - Optional additional prompt instructions.
 * @param aspectRatio        - Target aspect ratio. Defaults to '1:1'.
 * @returns URL of the generated image.
 */
export async function generateBgCreative(
  productDescription: string,
  stylePreset: string,
  customPrompt?: string,
  aspectRatio: string = '1:1',
  seed?: number,
): Promise<string> {
  const preset = BACKGROUND_PRESETS[stylePreset];
  const bgPrompt = customPrompt || preset?.prompt || stylePreset;
  const negativePrompt = preset?.negativePrompt || 'blurry, low quality, distorted, ugly';

  const fullPrompt = `Professional product photography of ${productDescription}. Background: ${bgPrompt}. Studio quality, sharp focus, beautiful lighting, commercial photography, 8k, high resolution.`;

  const creativeInput: Record<string, unknown> = {
    prompt: fullPrompt,
    negative_prompt: negativePrompt,
    aspect_ratio: aspectRatio,
    num_outputs: 1,
  };
  if (typeof seed === 'number') creativeInput.seed = seed;
  const output = await runModel('black-forest-labs/flux-dev', creativeInput);

  return await extractOutputUrl(output);
}

// ---------------------------------------------------------------------------
// Fast mode: Flux Schnell ($0.003 per generation)
// ---------------------------------------------------------------------------

/**
 * Fast background generation using Flux Schnell + composite approach.
 * When an imageUrl is provided, removes the background first, then generates
 * a new background and composites the original product on top to guarantee
 * the product is never altered. Falls back to pure generation if no image.
 *
 * @param prompt      - Full prompt for the background/scene.
 * @param aspectRatio - Target aspect ratio. Defaults to '1:1'.
 * @param imageUrl    - Optional product image URL. When provided, the product is composited onto the new background.
 * @returns URL of the generated image.
 */
export async function generateBgFast(
  prompt: string,
  aspectRatio: string = '1:1',
  imageUrl?: string,
  seed?: number,
  layout?: ProductLayout,
): Promise<string> {
  // Gap 7 cache check — si ya generamos un bg con el mismo (prompt, aspect, seed)
  // devolvemos esa URL y composeamos el producto actual encima (abajo).
  const cacheKey = makeCacheKey(prompt, aspectRatio, seed);
  let bgUrl: string;
  const cached = bgCache.get(cacheKey);
  if (cached) {
    cached.hits += 1;
    bgUrl = cached.url;
    console.log(`[bg-generate] Cache HIT (${cached.hits} hits total) for key: ${cacheKey.slice(0, 60)}...`);
  } else {
    // Generate the background with Flux Schnell. Retry once with a stripped
    // prompt if the first call hits Schnell's soft NSFW filter or 422 token
    // overflow — these surface as the "Adaptativo catálogo" red error in
    // production for premium perfume brands.
    const schnellInput: Record<string, unknown> = {
      prompt,
      aspect_ratio: aspectRatio,
      num_outputs: 1,
    };
    if (typeof seed === 'number') schnellInput.seed = seed;

    try {
      const output = await runModel('black-forest-labs/flux-schnell', schnellInput);
      bgUrl = await extractOutputUrl(output);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      // Incluye "unable to extract url": un prompt demasiado largo hace que
      // Schnell devuelva un output que revienta extractOutputUrl. El reintento
      // con prompt corto (primera parte de la escena) lo recupera en vez de
      // fallar la tarjeta con "Unable to extract URL".
      const isRetryable =
        /flagged|content_policy|sensitive|422|nsfw|content_filter|unable to extract|extract url/i.test(msg);
      if (!isRetryable) throw err;

      // Strip the heaviest words (HD/NO_DUP suffixes are ~50 words). Keep only
      // the first sentence which describes the actual scene.
      const stripped = prompt.split(/[.!?]/)[0].slice(0, 200);
      console.warn(
        `[bg-generate] Schnell rejected prompt (${msg.slice(0, 80)}…), retrying with stripped prompt`,
      );
      // Seed distinto en el reintento: el filtro de Schnell rechaza a veces una
      // combinación concreta prompt+seed+proporción, y con el mismo seed el
      // reintento fallaba igual (medido 2026-12-22: P04 en 9:16 con seed
      // 10000 fallaba siempre; en 1:1, o con otro seed, salía bien).
      const retryInput = {
        ...schnellInput,
        prompt: stripped,
        ...(typeof seed === 'number' ? { seed: ((seed + 7919) % 999_999) + 1 } : {}),
      };
      const output = await runModel('black-forest-labs/flux-schnell', retryInput);
      bgUrl = await extractOutputUrl(output);
    }

    bgCache.set(cacheKey, { url: bgUrl, generatedAt: Date.now(), hits: 0 });
    console.log(`[bg-generate] Cache MISS, stored bg for key: ${cacheKey.slice(0, 60)}...`);
  }

  // If no product image, return background-only (preview mode)
  if (!imageUrl) return bgUrl;

  // Composite approach: remove bg from product, then composite onto new background
  // This guarantees the product is NEVER altered — we use the original product pixels
  try {
    const { replicateHeaders } = await import('@/lib/utils/image');

    // El recorte y la descarga del fondo van EN PARALELO: son independientes, y
    // en serie sumaban su latencia dentro del mismo limite de la funcion.
    const [transparentBuffer, bgBuffer] = await Promise.all([
      loadTransparentProduct(imageUrl),
      (async () => {
        const bgRes = await fetch(bgUrl, { headers: replicateHeaders(bgUrl) });
        if (!bgRes.ok) throw new Error(`Failed to download generated background: ${bgRes.status}`);
        return Buffer.from(await bgRes.arrayBuffer());
      })(),
    ]);

    // Lienzo a 2000px (antes 1024) para que el PRODUCTO salga en HD en el output
    // final — el recorte viene del producto ya restaurado por SUPIR/normalizado a
    // 2000px, así que a 2000 se mantiene nítido en vez de bajar a 1024. El fondo
    // de Flux (~1024 nativo) se estira a 2000 (cover); un fondo un pelín suave no
    // importa, lo que importa es que el PRODUCTO quede nítido.
    const canvas = aspectRatioToCanvas(aspectRatio, 2000);

    // Layout explícito (pipeline Estáticos, recetas Unistyles): base apoyada en
    // su línea de piso + sombra. Sin layout se mantiene el comportamiento previo.
    if (layout) {
      const bg = await sharp(bgBuffer).resize(canvas.width, canvas.height, { fit: 'cover' }).png().toBuffer();
      const composed = await composeWithLayout(bg, canvas, transparentBuffer, layout);
      const out = await composed.jpeg({ quality: 92 }).toBuffer();
      const url = await uploadToBlob(out, 'image/jpeg', 'bg-fast.jpg');
      return url ?? `data:image/jpeg;base64,${out.toString('base64')}`;
    }

    const productMaxW = Math.round(canvas.width * 0.80);
    const productMaxH = Math.round(canvas.height * 0.85);

    const resizedProduct = await sharp(transparentBuffer)
      .resize(productMaxW, productMaxH, { fit: 'inside', withoutEnlargement: false })
      .png()
      .toBuffer();

    const prodMeta = await sharp(resizedProduct).metadata();
    const prodW = prodMeta.width || productMaxW;
    const prodH = prodMeta.height || productMaxH;
    const left = Math.round((canvas.width - prodW) / 2);
    // Anclar el producto ABAJO (apoyado en la superficie), NO centrado vertical.
    // Bug reportado por usuaria: el producto quedaba FLOTANDO DELANTE del fondo
    // en vez de apoyado encima de la superficie. Con ~10% de margen inferior el
    // producto se asienta en el piso del fondo (que va plano, sin pedestal).
    const bottomMargin = Math.round(canvas.height * 0.1);
    const top = Math.max(0, canvas.height - prodH - bottomMargin);

    const resizedBg = await sharp(bgBuffer).resize(canvas.width, canvas.height, { fit: 'cover' }).png().toBuffer();

    // JPEG q92: a 2000px un PNG pesaría ~8MB (revienta localStorage/red). JPEG
    // mantiene la nitidez del producto con ~10x menos peso. El fondo es opaco así
    // que no perdemos transparencia.
    const resultBuffer = await sharp(resizedBg)
      .composite([{ input: resizedProduct, left, top }])
      .jpeg({ quality: 92 })
      .toBuffer();

    // Subir a Blob → devuelve URL CHICA. El data URL de 2000px (base64) es
    // enorme y cuando este output se manda a /api/upscale o /api/shadows revienta
    // el límite de payload de Vercel (FUNCTION_PAYLOAD_TOO_LARGE). Con URL de
    // Blob el body es de bytes. Cae al data URL solo si Blob no está configurado.
    const blobUrl = await uploadToBlob(resultBuffer, 'image/jpeg', 'bg-fast.jpg');
    return blobUrl ?? `data:image/jpeg;base64,${resultBuffer.toString('base64')}`;
  } catch (err) {
    // If composite fails, return background-only rather than crashing
    console.warn('[bg-generate] Fast mode composite failed, returning background only:', err);
    return bgUrl;
  }
}

// ---------------------------------------------------------------------------
// Solid color composite (no Flux call — for marketplace/ecommerce white bg)
// ---------------------------------------------------------------------------

/**
 * Removes the product background and composites it onto a solid hex color.
 * Pure-Sharp pipeline, no generative model — guarantees the product is
 * pixel-perfect AND the background is exact #RRGGBB (Amazon/MercadoLibre/
 * Shopify all require true #FFFFFF for listing photos).
 *
 * @param imageUrl    - URL of the product image (any background; will be removed).
 * @param hexColor    - Background fill, '#RRGGBB' format.
 * @param aspectRatio - Target aspect ratio. Defaults to '1:1'.
 * @param baseSize    - Base canvas size in px. Defaults to 2000 (matches the
 *                      static-product pipeline normalize step at 2000×2000).
 * @returns Data URL of the composited PNG.
 */
export async function compositeOnSolidColor(
  imageUrl: string,
  hexColor: string,
  aspectRatio: string = '1:1',
  baseSize: number = 2000,
  layout?: ProductLayout,
): Promise<string> {
  // Step 1: conseguir el producto sobre transparente. Si la imagen que llega YA
  // viene recortada (es el caso del pipeline de estaticos, que corre bg-remove
  // en el paso 2), no se vuelve a llamar a Replicate. Ver loadTransparentProduct.
  const transparentBuffer = await loadTransparentProduct(imageUrl);

  // Layout explícito: el producto APOYA en su línea de piso (y=0.87 para el
  // blanco e-commerce) en vez de quedar centrado vertical. El fondo sigue
  // siendo el hex exacto, generado en código.
  if (layout) {
    const hexL = hexColor.replace('#', '').trim();
    if (!/^[0-9a-fA-F]{6}$/.test(hexL)) {
      throw new Error(`compositeOnSolidColor: invalid hex color "${hexColor}" — expected #RRGGBB.`);
    }
    const canvasL = aspectRatioToCanvas(aspectRatio, baseSize);
    const solid = await sharp({
      create: {
        width: canvasL.width,
        height: canvasL.height,
        channels: 4,
        background: {
          r: parseInt(hexL.slice(0, 2), 16),
          g: parseInt(hexL.slice(2, 4), 16),
          b: parseInt(hexL.slice(4, 6), 16),
          alpha: 1,
        },
      },
    })
      .png()
      .toBuffer();
    const composed = await composeWithLayout(solid, canvasL, transparentBuffer, layout);
    const out = await composed.png().toBuffer();
    const url = await uploadToBlob(out, 'image/png', 'white-ecommerce.png');
    return url ?? `data:image/png;base64,${out.toString('base64')}`;
  }

  // Step 2: canvas + product sizing (80% width, 85% height — same ratios as
  // existing fallback so all 3 outputs of the static-product pipeline keep the
  // product at a consistent size relative to the frame).
  const canvas = aspectRatioToCanvas(aspectRatio, baseSize);
  // Producto MÁS grande (0.90) para que llene el encuadre — antes salía chico.
  const productMaxW = Math.round(canvas.width * 0.90);
  const productMaxH = Math.round(canvas.height * 0.90);

  // .trim() quita el padding transparente que deja el bg-remove alrededor del
  // producto. Sin esto, el producto real quedaba pequeño dentro de mucho vacío
  // → se veía chico y con la etiqueta ilegible. Con trim, el producto ocupa el
  // encuadre. Defensivo: si trim falla (imagen rara), usamos el buffer original.
  let trimmedBuffer: Buffer = transparentBuffer;
  try {
    trimmedBuffer = await sharp(transparentBuffer).trim({ threshold: 5 }).png().toBuffer();
  } catch {
    trimmedBuffer = transparentBuffer;
  }
  const resizedProduct = await sharp(trimmedBuffer)
    .resize(productMaxW, productMaxH, { fit: 'inside', withoutEnlargement: false })
    .png()
    .toBuffer();
  const prodMeta = await sharp(resizedProduct).metadata();
  const prodW = prodMeta.width || productMaxW;
  const prodH = prodMeta.height || productMaxH;
  const left = Math.round((canvas.width - prodW) / 2);
  const top = Math.round((canvas.height - prodH) / 2);

  // Step 3: parse hex → rgb. Throws on malformed input rather than silently
  // defaulting to black.
  const hex = hexColor.replace('#', '').trim();
  if (!/^[0-9a-fA-F]{6}$/.test(hex)) {
    throw new Error(`compositeOnSolidColor: invalid hex color "${hexColor}" — expected #RRGGBB.`);
  }
  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);

  const resultBuffer = await sharp({
    create: { width: canvas.width, height: canvas.height, channels: 4, background: { r, g, b, alpha: 1 } },
  })
    .composite([{ input: resizedProduct, left, top }])
    .png()
    .toBuffer();

  // Subir a Blob → URL chica. El PNG blanco de 2000px como data URL es enorme y
  // reventaba el payload de Vercel cuando el blanco se manda a /api/shadows
  // (FUNCTION_PAYLOAD_TOO_LARGE). Cae al data URL si Blob no está configurado.
  const blobUrl = await uploadToBlob(resultBuffer, 'image/png', 'white-ecommerce.png');
  return blobUrl ?? `data:image/png;base64,${resultBuffer.toString('base64')}`;
}

// ---------------------------------------------------------------------------
// Composite product onto generated background
// ---------------------------------------------------------------------------

/**
 * Download a product image and a background image, then composite the product
 * on top of the background at a specified position and scale.
 *
 * @param productUrl    - URL of the product image (should have transparent background).
 * @param backgroundUrl - URL of the generated background image.
 * @param position      - Optional positioning: x/y as fraction (0-1), scale relative to background.
 * @returns A Buffer containing the composited PNG.
 */
export async function compositeProductOnBackground(
  productUrl: string,
  backgroundUrl: string,
  position?: CompositePosition,
): Promise<Buffer> {
  // Download both images in parallel
  const [productResponse, backgroundResponse] = await Promise.all([
    fetch(productUrl),
    fetch(backgroundUrl),
  ]);

  if (!productResponse.ok) {
    throw new Error(`Failed to download product image: ${productResponse.status}`);
  }
  if (!backgroundResponse.ok) {
    throw new Error(`Failed to download background image: ${backgroundResponse.status}`);
  }

  const [productArrayBuffer, backgroundArrayBuffer] = await Promise.all([
    productResponse.arrayBuffer(),
    backgroundResponse.arrayBuffer(),
  ]);

  const productBuffer = Buffer.from(productArrayBuffer);
  const backgroundBuffer = Buffer.from(backgroundArrayBuffer);

  // Get background dimensions
  const bgMeta = await sharp(backgroundBuffer).metadata();
  const bgWidth = bgMeta.width || 1024;
  const bgHeight = bgMeta.height || 1024;

  // Default position: centered, scaled to 70% of background
  const pos: CompositePosition = {
    x: position?.x ?? 0.5,
    y: position?.y ?? 0.5,
    scale: position?.scale ?? 0.7,
  };

  // Resize product to fit within the background at the given scale
  const targetProductWidth = Math.round(bgWidth * pos.scale);
  const targetProductHeight = Math.round(bgHeight * pos.scale);

  const resizedProduct = await sharp(productBuffer)
    .resize(targetProductWidth, targetProductHeight, {
      fit: 'inside',
      withoutEnlargement: false,
    })
    .png()
    .toBuffer();

  // Get actual dimensions after resize
  const productMeta = await sharp(resizedProduct).metadata();
  const prodWidth = productMeta.width || targetProductWidth;
  const prodHeight = productMeta.height || targetProductHeight;

  // Calculate top-left corner based on center position
  const left = Math.round(bgWidth * pos.x - prodWidth / 2);
  const top = Math.round(bgHeight * pos.y - prodHeight / 2);

  // Composite product onto background
  return sharp(backgroundBuffer)
    .composite([
      {
        input: resizedProduct,
        left: Math.max(0, left),
        top: Math.max(0, top),
      },
    ])
    .png()
    .toBuffer();
}
