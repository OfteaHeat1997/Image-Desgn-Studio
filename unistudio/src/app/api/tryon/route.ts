// =============================================================================
// Virtual Try-On API Route - UniStudio
// POST: Accepts JSON { modelImage, garmentImage, category, garmentType?, provider? }
// Routes to IDM-VTON, Kolors, or auto-selects the best provider.
// =============================================================================

import { NextRequest, NextResponse } from 'next/server';
import { runModel, extractOutputUrl, ensureHttpUrl } from '@/lib/api/replicate';
import { runFashn, pollFashn } from '@/lib/api/fashn';
import { runFal, ensureFalAccessibleUrl } from '@/lib/api/fal';
import {
  createUwearClothingItem,
  createUwearGeneration,
  pollUwearGeneration,
  UWEAR_MODEL_SLUGS,
} from '@/lib/api/uwear';
import { saveJob } from '@/lib/db/persist';
import { proxyReplicateUrl } from '@/lib/utils/image';
import { toIdmVtonCategory, toFashnCategory } from '@/lib/utils/tryon-categories';
import { flattenToWhite } from '@/lib/processing/image-prep';

// Cost estimates in dollars
const PROVIDER_COSTS: Record<string, number> = {
  'idm-vton': 0.02,
  fashn: 0.05,
  kolors: 0.02,
  seedream: 0.03,
  leffa: 0.04,
  uwear: 0.2,
  'uwear-seedream': 0.2,
};

// Human-readable noun per garment type — used in the SeedDream edit prompt so
// the model knows what it is replacing. Color is intentionally NOT here: prompts
// must stay color-agnostic (products come in any colorway).
const GARMENT_NOUN: Record<string, string> = {
  lingerie: 'lingerie piece',
  bra: 'bra',
  panty: 'panties',
  panties: 'panties',
  shapewear: 'shapewear garment',
  faja: 'shapewear garment',
  fajas: 'shapewear garment',
  bodysuit: 'bodysuit',
  swimwear: 'swimwear piece',
  bikini: 'bikini piece',
  underwear: 'underwear piece',
  intimate: 'intimate garment',
  tops: 'top',
  bottoms: 'bottom garment',
  'one-pieces': 'one-piece garment',
  dresses: 'dress',
};

// Garment types that should prefer IDM-VTON (better for delicate/revealing garments)
const IDM_VTON_PREFERRED_TYPES = new Set([
  'lingerie',
  'swimwear',
  'underwear',
  'bikini',
  'bodysuit',
  'intimate',
  // BUG (jun-2025): faltaban 'bra'/'panty'/'shapewear' acá → smartTryOn los trataba
  // como NO-íntimos y los mandaba a FASHN (avatar genérico, poco natural) en vez de
  // Uwear. El handler sí los reconocía (isIntimateRequest), pero esta lista no →
  // inconsistencia. Ahora coinciden: bra/panty/shapewear van por el camino Uwear.
  'bra',
  'panty',
  'shapewear',
  'faja',
  'fajas',
]);

// ---------------------------------------------------------------------------
// Provider-specific try-on functions
// ---------------------------------------------------------------------------

async function tryOnIdmVton(
  modelImage: string,
  garmentImage: string,
  category: string,
  garmentDescription?: string,
): Promise<string> {
  const garmentDes = garmentDescription || `${category} garment`;
  const output = await runModel(
    'cuuupid/idm-vton:0513734a452173b8173e907e3a59d19a36266e55b48528559432bd21c7d7e985',
    {
      human_img: modelImage,
      garm_img: garmentImage,
      garment_des: garmentDes,
      category: toIdmVtonCategory(category),
      is_checked: true,
      is_checked_crop: false,
      denoise_steps: 30,
      seed: -1,
    },
  );
  return await extractOutputUrl(output);
}

async function tryOnFashn(
  modelImage: string,
  garmentImage: string,
  category: string,
  mode?: 'performance' | 'balanced' | 'quality',
): Promise<string> {
  const id = await runFashn({
    model_image: modelImage,
    garment_image: garmentImage,
    category: toFashnCategory(category),
    mode,
  });
  const result = await pollFashn(id);
  if (result.output && result.output.length > 0) return result.output[0];
  throw new Error('FASHN prediction completed but returned no output');
}

async function tryOnKolors(
  modelImage: string,
  garmentImage: string,
): Promise<string> {
  // Pre-flatten the garment image to a white-background JPEG. Kolors
  // hallucinates a generic mint tank-top when it receives a transparent PNG —
  // the flat JPEG anchors it to the actual garment shape & color. Gated
  // behind LINGERIE_FLATTEN so it can be disabled if it ever causes regression.
  const flattenEnabled = process.env.LINGERIE_FLATTEN !== '0';
  let prepGarment = garmentImage;
  if (flattenEnabled) {
    try {
      prepGarment = await flattenToWhite(garmentImage);
    } catch (err) {
      console.warn('[tryon:kolors] flattenToWhite failed, using original garment URL:', err);
    }
  }

  // Log diagnóstico: capturar URLs antes y después de ensureFalAccessibleUrl.
  // Mantener hasta que confirmemos que no hay más 422 image_load_error en producción.
  console.log('[tryon:kolors] input URLs', {
    modelImage: modelImage.slice(0, 120),
    garmentImage: garmentImage.slice(0, 120),
    modelIsData: modelImage.startsWith('data:'),
    garmentIsData: garmentImage.startsWith('data:'),
    flattened: prepGarment !== garmentImage,
  });
  const humanImageUrl = await ensureFalAccessibleUrl(modelImage);
  const garmentImageUrl = await ensureFalAccessibleUrl(prepGarment);
  console.log('[tryon:kolors] resolved fal URLs', {
    human_image_url: humanImageUrl.slice(0, 120),
    garment_image_url: garmentImageUrl.slice(0, 120),
  });
  try {
    const result = await runFal('fal-ai/kling/v1-5/kolors-virtual-try-on', {
      human_image_url: humanImageUrl,
      garment_image_url: garmentImageUrl,
    });
    return result.image.url;
  } catch (err) {
    console.error('[tryon:kolors] runFal failed', {
      human_image_url: humanImageUrl,
      garment_image_url: garmentImageUrl,
      error: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }
}

/**
 * Virtual try-on using Leffa on fal.ai — `fal-ai/leffa/virtual-tryon`.
 *
 * Leffa (CVPR 2025) learns flow fields in attention to preserve fine garment
 * texture/detail. Unlike SeedDream (a generative editor that re-draws and tends
 * to "normalize" an atypical product into a category prior), Leffa is a true
 * try-on: it WARPS the actual garment pixels onto the person, so it doesn't
 * reinvent the product. Trained on standard apparel (upper/lower/dresses), so a
 * bra maps to garment_type "upper_body" — results on lingerie are hit-or-miss
 * but it's a genuinely different approach to test against SeedDream.
 *
 * Uses the existing FAL_KEY (no new account). No content-filter flag exposed.
 *
 * @param modelImage   - URL of the person/model image.
 * @param garmentImage - URL of the isolated garment image.
 * @param category     - tops | bottoms | dresses | one-pieces (mapped to Leffa).
 * @returns URL of the try-on result image.
 */
async function tryOnLeffa(
  modelImage: string,
  garmentImage: string,
  category: string,
): Promise<string> {
  // Flatten the (often transparent) isolated garment to a white-bg JPEG. Like
  // Kolors, a true VTON model anchors better to a solid garment image than to a
  // transparent PNG. Gated behind LINGERIE_FLATTEN to match Kolors behaviour.
  let prepGarment = garmentImage;
  if (process.env.LINGERIE_FLATTEN !== '0') {
    try {
      prepGarment = await flattenToWhite(garmentImage);
    } catch (err) {
      console.warn('[tryon:leffa] flattenToWhite failed, using original garment URL:', err);
    }
  }

  // Leffa garment_type: upper_body | lower_body | dresses. Bras/tops → upper_body.
  const garmentType =
    category === 'bottoms'
      ? 'lower_body'
      : category === 'one-pieces' || category === 'dresses'
        ? 'dresses'
        : 'upper_body';

  const humanImageUrl = await ensureFalAccessibleUrl(modelImage);
  const garmentImageUrl = await ensureFalAccessibleUrl(prepGarment);

  const result = await runFal('fal-ai/leffa/virtual-tryon', {
    human_image_url: humanImageUrl,
    garment_image_url: garmentImageUrl,
    garment_type: garmentType,
  });

  // fal try-on models vary in output shape — handle both { images:[{url}] } and { image:{url} }.
  const url = result?.images?.[0]?.url ?? result?.image?.url;
  if (!url) throw new Error('Leffa try-on completed but returned no image');
  return url;
}

/**
 * Virtual try-on using Uwear.ai — a dedicated fashion-photography platform.
 *
 * Unlike the fal/Replicate models, Uwear GENERATES its own model (virtual model
 * by default) wearing a "clothing item" we register from the garment image. It
 * explicitly supports lingerie/intimates (no content block like FASHN) via
 * SeedDream 4.5 (default, `seedream-v4-5`) and Qwen Intimate (`qwen-rapid-aio-v23`,
 * needs a verified workspace). Model slug is overridable via UWEAR_MODEL_SLUG.
 *
 * NOTE: Uwear ignores the AI `modelImage` — it casts its own model. For
 * multi-view consistency you would create a Uwear avatar and reuse avatar_id;
 * this first integration uses a virtual model per call. Best fidelity comes from
 * feeding the ORIGINAL product photo as the garment (Uwear does its own bg
 * removal + AI-vision description). Requires UWEAR_API_KEY.
 *
 * @param garmentImage        - URL of the garment (front) image to register.
 * @param category            - tops | bottoms | dresses | one-pieces.
 * @param garmentType         - specific type, used for the prompt noun.
 * @param garmentDescription  - real construction (closure/cups/straps) to anchor fidelity.
 * @returns URL of the generated try-on image.
 */
async function tryOnUwear(
  garmentImage: string,
  category: string,
  garmentType?: string,
  garmentDescription?: string,
  scenePrompt?: string,
  garmentBackUrl?: string,
  // Art Direction de Uwear (preset editorial de luz/escena/color). Opcional: si es
  // null/undefined, Uwear genera sin art direction = comportamiento actual.
  artDirectionId?: number | null,
  /** Tope de espera TOTAL (Qwen + respaldo SeedDream 4.5 dentro de Uwear). */
  pollTimeoutMs = 260_000,
): Promise<{ url: string; model: 'qwen' | 'seedream' }> {
  // Qwen Intimate ('qwen-rapid-aio-v23') por DEFAULT: es el modelo de Uwear
  // ESPECIALISTA en lencería/intimates (mejor fidelidad de satén y cierre). Requiere
  // empresa verificada — la cuenta de Unistyles YA está verificada (jun-2025), así que
  // funciona. Si en algún momento da error de verificación, seteá UWEAR_MODEL_SLUG=
  // nano-banana-2 (Gemini Flash 2, realism 5, sin verificación) para volver al genérico.
  const modelSlug = process.env.UWEAR_MODEL_SLUG?.trim() || UWEAR_MODEL_SLUGS.qwenIntimate;
  const isQwen = modelSlug.startsWith('qwen');
  const noun = GARMENT_NOUN[(garmentType ?? '').toLowerCase()] ?? 'garment';

  // Register the garment as a Uwear clothing item. The garment image must be an
  // http URL Uwear can fetch (ensured by the route before calling).
  // LA FICHA DE CLAUDE VISION SI VA. Antes se omitia a proposito, con el
  // argumento de que Uwear corre su propia vision sobre la foto y que mandarle
  // texto podia sesgarlo. El problema: el pipeline justifica usar Uwear por
  // default diciendo literalmente que "SI recibe garmentDescription" — o sea, la
  // pagina calculaba la ficha con Claude Vision (leyendo frontal + espalda +
  // flat) y la ruta la tiraba. Los detalles que solo se DESCRIBEN —cierre de
  // ganchos vs cremallera, paneles de malla, racerback— son justo los que se
  // perdian producto tras producto.
  // El cliente ya soportaba description/description_back sin que nadie los usara.
  const clothingItemId = await createUwearClothingItem({
    name: `${noun} ${Date.now()}`,
    frontUrl: garmentImage,
    description: garmentDescription?.trim() || undefined,
    // Real back photo of the same REF (if the user tagged one) → Uwear nails the
    // closure, band and racerback from the actual product, not a guess.
    backUrl: garmentBackUrl,
    processingMode: 'remove_background',
  });

  // Prompt describes the MODEL/scene, NOT the garment anatomy (Uwear captures
  // that from the clothing item). Color-agnostic per project rule. We still add
  // a fidelity reminder so it keeps the exact closure/straps.
  const prompt =
    `Photorealistic e-commerce catalog photo of a female model wearing the ${noun}, ` +
    `standing front view, clean white studio background, soft even studio lighting, sharp focus. ` +
    `Keep the ${noun} exactly as provided — same closure, straps, band, cups and construction; do not redesign it. ` +
    // Fidelidad de tela/brillo: preservar el acabado glossy del satén (no mate).
    `Preserve the EXACT fabric finish and sheen: if the ${noun} is glossy/satin/shiny, keep its ` +
    `bright highlights and reflective shine — do NOT make it matte, flat or dull.` +
    // Art direction (look del shoot) inyectado desde el pipeline.
    (scenePrompt?.trim() ? ` Art direction: ${scenePrompt.trim()}` : '');

  // Art Direction efectiva: la que pasa el caller, o un default global vía env
  // UWEAR_ART_DIRECTION_ID (la usuaria elige UNA de sus art directions y la setea en
  // Vercel). Sin nada seteado → null = comportamiento actual. NaN guard por las dudas.
  const envArtDir = process.env.UWEAR_ART_DIRECTION_ID?.trim();
  const envArtDirNum = envArtDir ? Number(envArtDir) : NaN;
  const effectiveArtDir =
    artDirectionId ?? (Number.isFinite(envArtDirNum) ? envArtDirNum : null);

  // Qwen Intimate only supports 768X1024 / 1024X1280 and 1 ref; SeedDream supports 2K + aspect ratios.
  const generate = (slug: string) => {
    const qwen = slug.startsWith('qwen');
    return createUwearGeneration({
    clothingItemId,
    modelSlug: slug,
    prompt,
    numImages: 1,
    camera: 'auto',
    aspectRatio: qwen ? undefined : '3:4',
    resolution: qwen ? '1024X1280' : '2K',
    // AVATAR FIJO = MISMA MODELO EN TODO EL CATALOGO.
    // Uwear no viste la modelo que le pasamos: castea la SUYA a partir de la
    // prenda. Con avatarId:null eso significaba una mujer distinta en cada paso
    // (Foto Frontal con una, Foto Espalda con otra), lo que rompe la coherencia
    // del catalogo — la usuaria lo detecto comparando el antes/despues.
    //
    // La cuenta trae avatares de sistema, cada uno con assets por rol
    // (upper_body_front, full_body_front, full_body_back, full_body_side), asi
    // que un avatar fijo sirve tambien para la foto de espalda. Default 21663
    // ("Demo - Adult Woman - Latina"), acorde al catalogo de Unistyles.
    // Configurable con UWEAR_AVATAR_ID sin tocar codigo.
    avatarId: Number(process.env.UWEAR_AVATAR_ID?.trim() || 21663),
    artDirectionId: effectiveArtDir,
  });
  };

  // QWEN PRIMERO, CON VENTANA CORTA; SI NO ENTREGA, SEEDDREAM 4.5 DENTRO DE UWEAR.
  // 2026-12-22, visto en GET /generations de Uwear: las generaciones de Qwen
  // Intimate quedaban en "Created"/"Queued" mas de 10 min (una espero 4 min
  // solo para entrar a la cola) y la de ayer termino en "Generation provider
  // could not complete the request" a los 24 min. El cuello es el proveedor de
  // Qwen del lado de Uwear, no UniStudio. Sano, Qwen tarda ~30-60s, asi que
  // 75s alcanzan cuando funciona; si no, se pide la misma foto con SeedDream
  // 4.5 en Uwear (mismo clothing item, avatar y ficha) en vez de caer al
  // SeedDream de fal, que redibuja la prenda sin ficha ni avatar.
  const start = Date.now();
  if (isQwen) {
    const qwenWindow = Math.min(75_000, Math.floor(pollTimeoutMs / 2));
    const qwenId = await generate(modelSlug);
    try {
      const url = await pollUwearGeneration(qwenId, { timeoutMs: qwenWindow });
      return { url, model: 'qwen' };
    } catch (err) {
      console.warn('[tryon:uwear] Qwen no entrego, pido SeedDream 4.5 en Uwear:', err instanceof Error ? err.message : err);
    }
    const remaining = pollTimeoutMs - (Date.now() - start);
    if (remaining < 30_000) throw new Error('Uwear: Qwen no entrego y no queda tiempo para el respaldo.');
    const sdId = await generate(UWEAR_MODEL_SLUGS.seedream);
    const url = await pollUwearGeneration(sdId, { timeoutMs: remaining - 5_000 });
    return { url, model: 'seedream' };
  }
  const genId = await generate(modelSlug);
  const url = await pollUwearGeneration(genId, { timeoutMs: pollTimeoutMs });
  return { url, model: modelSlug.startsWith('seedream') ? 'seedream' : 'qwen' };
}

/**
 * Virtual try-on using SeedDream v4 edit on fal.ai.
 *
 * This is NOT a try-on model — it is an instruction-driven multi-image EDITOR.
 * We feed it BOTH the model photo and the isolated garment as references and
 * instruct it to dress the person in that exact garment. Because it edits the
 * existing person instead of synthesizing a garment from a category prior, it
 * preserves the real product (lace, mesh, straps, trim, seams, cut) far better
 * than Kolors/FASHN, which "repaint" a generic look-alike.
 *
 * SeedDream has NO content filter (enable_safety_checker:false), so unlike FASHN
 * (blocks lingerie) and Flux Kontext (E005), it actually runs on bras/panties.
 * Same model already proven in the ghost-mannequin step.
 *
 * @param modelImage   - URL of the person/model image (first reference).
 * @param garmentImage - URL of the isolated garment image (second reference).
 * @param garmentType  - Specific garment type, used to pick the prompt noun.
 * @returns URL of the try-on result image.
 */
async function tryOnSeedDream(
  modelImage: string,
  garmentImage: string,
  garmentType?: string,
  garmentDescription?: string,
  scenePrompt?: string,
): Promise<string> {
  const noun = GARMENT_NOUN[(garmentType ?? '').toLowerCase()] ?? 'garment';

  // Construcción real leída por Claude Vision (cierre, copas, tirantes, etc).
  // Anclar el modelo a ESTO es lo que evita que invente un zipper o costuras.
  const spec = garmentDescription?.trim()
    ? `The real construction of this ${noun} (preserve EXACTLY, do not contradict): ${garmentDescription.trim()}. `
    : '';

  // Order matters: image_urls[0] = person to edit, image_urls[1] = product ref.
  // Prompt stays color-agnostic per project rule — never hardcode a color.
  const prompt =
    `Dress the person in the first image with the exact ${noun} shown in the second image. ` +
    `Keep the person's face, hair, body, skin tone, pose and the background completely unchanged. ` +
    `Replace only their ${noun} with the ${noun} from the second image, matching its exact ` +
    `color, pattern, lace, mesh, straps, trim, seams, cut and construction details precisely. ` +
    // PRODUCTO INVENTADO (reportado 2026-08-08): el prompt pedía "reemplazá solo su
    // bra" pero NUNCA decía qué hacer con la parte de abajo. La modelo base viene con
    // briefs beige lisos, y SeedDream los "combinaba" con el bra — devolvía la modelo
    // con un panty negro de malla que NO existe en el catálogo. Para un catálogo real
    // eso es inaceptable: se estaría publicando un producto que no se vende.
    `The lower-body garment (briefs/panty/bottoms) must stay EXACTLY as it is in the first ` +
    `image — same plain color, same simple shape, same fabric. Do NOT recolor it, do NOT ` +
    `add mesh, lace, panels, straps or any detail to it, and do NOT restyle it to match ` +
    `the ${noun}. It is not part of the product being photographed. ` +
    `Do not redesign, simplify, or recolor the garment. Keep it identical to the reference. ` +
    // FIDELIDAD DE TELA/BRILLO: SeedDream tiende a renderizar el satén MATE. Anclar el
    // acabado y el brillo reales del producto (lo lee de la imagen de la prenda).
    `Preserve the EXACT fabric finish and sheen of the reference ${noun}: if the fabric is ` +
    `glossy, satin or shiny, keep its bright specular highlights and reflective shine and the ` +
    `same light reflections — do NOT render it matte, flat, dull or velvet-like; if it is matte, ` +
    `keep it matte. Match the same material, texture and gloss level exactly. ` +
    spec +
    // Anti-hallucination: el modelo inventa un zipper central y costuras de copa
    // que no existen. Prohibirlo explícitamente y anclar al cierre real.
    `CRITICAL: do NOT add a zipper, hooks, clasps, buttons, panels, or any seam that is ` +
    `not present in the reference ${noun}. Keep the exact closure type shown in the ` +
    `reference (if it has hook-and-eye clasps, keep hook-and-eye — never a zipper) and ` +
    `keep the cups exactly as in the reference with no invented center seam or line. ` +
    // SILUETA (reportado 2026-08-08): mantenía ganchos y malla pero devolvía otra
    // FORMA — escote en V puntiagudo donde el producto real tiene escote recto y
    // cobertura completa. La silueta es lo que hace reconocible al producto en el
    // catálogo, así que la anclamos explícitamente igual que el cierre.
    `Keep the exact SILHOUETTE of the reference ${noun}: the same neckline shape and height, ` +
    `the same coverage area, the same strap width and placement, the same band width, and the ` +
    `same position of any mesh or sheer panels. Do NOT make the neckline deeper, more pointed ` +
    `or more V-shaped than the reference, and do NOT slim, reshape or make the ${noun} more ` +
    `fashionable than it is. ` +
    // FONDO (reportado 2026-08-08): al pasar el encuadre a 4:3 se abrió espacio
    // horizontal y SeedDream lo llenó inventando un trípode y una luz de estudio.
    // "Keep the background unchanged" no alcanza cuando el canvas es más ancho que
    // la imagen de entrada: hay que decirle QUÉ poner en el espacio nuevo.
    `The background must be plain, seamless, pure white studio backdrop across the ENTIRE frame, ` +
    `including any area not covered by the original image. Absolutely NO studio equipment, ` +
    `NO lights, softboxes, lamps, tripods, light stands, cables, reflectors, props, furniture, ` +
    `walls, floor lines or shadows of equipment anywhere in the frame. Empty white background only. ` +
    `Photorealistic fashion e-commerce photography, soft even lighting, sharp focus.` +
    // Art direction (look del shoot) inyectado desde el pipeline. Describe escena/luz,
    // NO la prenda — la prenda ya está anclada arriba al producto real.
    (scenePrompt?.trim() ? ` Art direction: ${scenePrompt.trim()}` : '');

  const humanImageUrl = await ensureFalAccessibleUrl(modelImage);
  const garmentImageUrl = await ensureFalAccessibleUrl(garmentImage);

  const result = await runFal('fal-ai/bytedance/seedream/v4/edit', {
    prompt,
    image_urls: [humanImageUrl, garmentImageUrl],
    // ENCUADRE (reportado 2026-08-08: "frontal, no todo el cuerpo"). model-create
    // genera la modelo en 3:4 (busto/medio cuerpo), pero acá se pedía
    // portrait_16_9 — MUCHO más alto. SeedDream rellenaba ese espacio de más
    // inventando cadera y panty: en un producto que es SOLO un bra, la Foto
    // Frontal terminaba mostrando una prenda inferior que no está en el catálogo.
    // Igualar el aspecto al de la modelo de entrada mantiene el encuadre frontal
    // y elimina el lower body inventado. El cuerpo completo se arma después en
    // photoFullBody con outpaint, que sí extiende el canvas a propósito.
    image_size: 'portrait_4_3',
    num_images: 1,
    enable_safety_checker: false,
  });

  const url = result?.images?.[0]?.url;
  if (!url) throw new Error('SeedDream edit completed but returned no image');
  return url;
}

// Smart routing: picks the best provider based on garment type
/** Espera maxima de Uwear dentro de 'auto', para dejar tiempo al respaldo. */
const UWEAR_AUTO_POLL_MS = 170_000;

async function smartTryOn(
  modelImage: string,
  garmentImage: string,
  category: string,
  garmentType?: string,
  garmentDescription?: string,
  fashnMode?: 'performance' | 'balanced' | 'quality',
  scenePrompt?: string,
  artDirectionId?: number | null,
): Promise<{ url: string; provider: string }> {
  const isIntimate = garmentType ? IDM_VTON_PREFERRED_TYPES.has(garmentType) : false;

  // For intimates: try SeedDream v4 edit FIRST. It is a multi-image instruction
  // editor (person + garment as references) that preserves the real product —
  // lace, mesh, straps, trim, cut — far better than Kolors, which repaints a
  // generic look-alike. SeedDream has no content filter so it actually runs on
  // bras/panties; FASHN blocks lingerie (wasted ~17s before falling back) and
  // Flux Kontext returns E005, so neither is in this path. Fall back to Kolors
  // only when SeedDream fails.
  if (isIntimate) {
    // Uwear (Qwen Intimate) PRIMERO: es el mejor para lencería — preserva el satén,
    // los ganchos y la construcción reales (la usuaria lo confirmó). Casts su propia
    // modelo a partir de la prenda. Si no hay UWEAR_API_KEY o falla auth, cae a
    // SeedDream → Kolors sin romper el pipeline.
    if (process.env.UWEAR_API_KEY?.trim()) {
      try {
        // ESPERA ACOTADA. Sin tope, Uwear esperaba 270s; si no terminaba, el
        // respaldo (SeedDream ~25-40s) arrancaba con la funcion ya en el limite de
        // 300s de Vercel y la respuesta era la pagina de error en texto. Medido
        // 2026-12-21: Uwear agoto los 270s sin terminar. Con 170s queda margen
        // para que SeedDream o Kolors entreguen. Uwear sano tarda ~35s.
        const uw = await tryOnUwear(garmentImage, category, garmentType, garmentDescription, scenePrompt, undefined, artDirectionId, UWEAR_AUTO_POLL_MS);
        return { url: uw.url, provider: uw.model === 'seedream' ? 'uwear-seedream' : 'uwear' };
      } catch (err) {
        console.warn(
          '[tryon] Uwear failed for intimate garment, falling back to SeedDream:',
          err instanceof Error ? err.message : err,
        );
      }
    }
    try {
      const url = await tryOnSeedDream(modelImage, garmentImage, garmentType, garmentDescription, scenePrompt);
      return { url, provider: 'seedream' };
    } catch (err) {
      console.warn(
        '[tryon] SeedDream failed for intimate garment, falling back to Kolors:',
        err instanceof Error ? err.message : err,
      );
    }
    const url = await tryOnKolors(modelImage, garmentImage);
    return { url, provider: 'kolors' };
  }

  // Non-intimates: prefer FASHN when API key is configured (highest quality)
  if (process.env.FASHN_API_KEY) {
    try {
      const url = await tryOnFashn(modelImage, garmentImage, category, fashnMode);
      return { url, provider: 'fashn' };
    } catch (err) {
      console.warn('[tryon] FASHN failed, falling back to IDM-VTON:', err instanceof Error ? err.message : err);
    }
  }

  // Default to IDM-VTON (also fallback if FASHN fails)
  const url = await tryOnIdmVton(modelImage, garmentImage, category, garmentDescription);
  return { url, provider: 'idm-vton' };
}

// ---------------------------------------------------------------------------
// Route handler
// ---------------------------------------------------------------------------

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const {
      modelImage,
      garmentImage,
      category,
      garmentType,
      garmentDescription,
      provider = 'auto',
      forceProvider = false,
      fashnMode,
      scenePrompt,
      garmentBackUrl,
      artDirectionId,
    } = body as {
      modelImage: string;
      garmentImage: string;
      category: string;
      garmentType?: string;
      garmentDescription?: string;
      provider?: 'idm-vton' | 'fashn' | 'kolors' | 'seedream' | 'leffa' | 'uwear' | 'auto';
      // Cuando true, la usuaria eligió el proveedor a mano (para testear) y la
      // ruta lo respeta tal cual — NO aplica el override automático kolors→auto.
      forceProvider?: boolean;
      // P1-3: FASHN v1.6 mode (performance/balanced/quality). Solo aplica a
      // FASHN; Kolors e IDM-VTON lo ignoran silenciosamente.
      fashnMode?: 'performance' | 'balanced' | 'quality';
      // Art direction (look del shoot) inyectado al prompt de SeedDream/Uwear.
      // Otros proveedores (warp-based) lo ignoran.
      scenePrompt?: string;
      // Foto real de espalda del producto. Solo la usa Uwear (clothing_item_back_url).
      garmentBackUrl?: string;
      // Art Direction de Uwear (preset editorial). Solo la usa Uwear. Opcional.
      artDirectionId?: number | null;
    };

    // Uwear NO recibe modelImage: castea su propia modelo a partir de la prenda
    // (mira tryOnUwear — la firma ni siquiera acepta el parametro). Cuando el
    // paso "Crear Modelo IA" se salta porque va a correr Uwear, el cliente no
    // manda modelImage y esta validacion tumbaba el paso con
    // 'Missing required field "modelImage"' ANTES de llamar a nadie: por eso
    // fallaba con cualquier proveedor elegido a mano, sin importar el proveedor.
    // Solo se exime a Uwear explicito: con 'auto' el fallback (SeedDream,
    // Kolors) si necesita la foto de la modelo, asi que ahi sigue siendo
    // obligatoria.
    const uwearCastsOwnModel = provider === 'uwear';
    if (!modelImage && !uwearCastsOwnModel) {
      return NextResponse.json(
        { success: false, error: 'Missing required field "modelImage".' },
        { status: 400 },
      );
    }

    if (!garmentImage) {
      return NextResponse.json(
        { success: false, error: 'Missing required field "garmentImage".' },
        { status: 400 },
      );
    }

    if (!category) {
      return NextResponse.json(
        {
          success: false,
          error: 'Missing required field "category" (e.g. "tops", "bottoms", "dresses", "one-pieces").',
        },
        { status: 400 },
      );
    }

    // Ensure both images are HTTP URLs (IDM-VTON/Kolors can't process data URIs).
    // Con Uwear modelImage puede venir vacio a proposito — no lo subimos.
    const httpModelImage = modelImage ? await ensureHttpUrl(modelImage) : '';
    const httpGarmentImage = await ensureHttpUrl(garmentImage);

    // For intimates with provider="auto", smartTryOn handles FASHN-first +
    // Kolors fallback. Only force Kolors if the user explicitly picked it OR
    // FASHN_API_KEY is missing. This unblocks the "bra changes shape" bug —
    // Kolors alone hallucinates generic tank-tops; FASHN preserves the
    // product silhouette much better.
    const isIntimateRequest =
      garmentType === 'lingerie' ||
      garmentType === 'swimwear' ||
      garmentType === 'bra' ||
      garmentType === 'panty' ||
      garmentType === 'shapewear' ||
      garmentType === 'underwear' ||
      garmentType === 'intimate' ||
      garmentType === 'bikini' ||
      garmentType === 'bodysuit';

    let effectiveProvider: 'idm-vton' | 'fashn' | 'kolors' | 'seedream' | 'leffa' | 'uwear' | 'auto' = provider;
    if (forceProvider && provider !== 'auto') {
      // La usuaria forzó este proveedor a mano (testing) → respetarlo tal cual,
      // sin el override automático de abajo. Así puede comparar SeedDream vs
      // Kolors vs FASHN y leer el badge para saber cuál corrió de verdad.
      effectiveProvider = provider;
    } else if (isIntimateRequest && (provider === 'auto' || provider === 'kolors')) {
      // Lencería sin forzar → siempre a smartTryOn, que prueba SeedDream v4 edit
      // primero (preserva el producto real) y cae a Kolors si falla. La página
      // manda provider="kolors" por default; lo mandamos a "auto" para que
      // SeedDream tenga el primer turno. No depende de FASHN_API_KEY: FASHN
      // bloquea lencería y ya no está en este camino.
      effectiveProvider = 'auto';
    }

    let resultUrl: string;
    let usedProvider: string;

    if (effectiveProvider === 'auto' || !effectiveProvider) {
      const result = await smartTryOn(httpModelImage, httpGarmentImage, category, garmentType, garmentDescription, fashnMode, scenePrompt, artDirectionId);
      resultUrl = result.url;
      usedProvider = result.provider;
    } else {
      usedProvider = effectiveProvider;
      switch (effectiveProvider) {
        case 'idm-vton':
          resultUrl = await tryOnIdmVton(httpModelImage, httpGarmentImage, category, garmentDescription);
          break;
        case 'fashn':
          resultUrl = await tryOnFashn(httpModelImage, httpGarmentImage, category, fashnMode);
          break;
        case 'kolors':
          resultUrl = await tryOnKolors(httpModelImage, httpGarmentImage);
          break;
        case 'seedream':
          resultUrl = await tryOnSeedDream(httpModelImage, httpGarmentImage, garmentType, garmentDescription, scenePrompt);
          break;
        case 'leffa':
          resultUrl = await tryOnLeffa(httpModelImage, httpGarmentImage, category);
          break;
        case 'uwear':
          // Uwear casts its own model → it ignores httpModelImage and uses the
          // garment image(s) to register a clothing item, then generates a model.
          // Pass the real front + (optional) back photo for max fidelity.
          {
            const uw = await tryOnUwear(httpGarmentImage, category, garmentType, garmentDescription, scenePrompt, garmentBackUrl, artDirectionId);
            resultUrl = uw.url;
            usedProvider = uw.model === 'seedream' ? 'uwear-seedream' : 'uwear';
          }
          break;
        default:
          return NextResponse.json(
            {
              success: false,
              error: `Proveedor "${effectiveProvider}" no soportado. Usa "seedream", "leffa", "uwear", "fashn", "idm-vton", "kolors", o "auto".`,
            },
            { status: 400 },
          );
      }
    }

    const cost = PROVIDER_COSTS[usedProvider] ?? 0;

    await saveJob({
      operation: 'tryon',
      provider: usedProvider,
      inputParams: { modelImage, garmentImage, category, garmentType },
      outputUrl: resultUrl,
      cost,
    });

    return NextResponse.json({
      success: true,
      data: {
        url: proxyReplicateUrl(resultUrl),
        provider: usedProvider,
        category,
        garmentType: garmentType || null,
        cost,
      },
    });
  } catch (error) {
    console.error('[API /tryon] Error:', error);
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : 'An unexpected error occurred during virtual try-on.',
      },
      { status: 500 },
    );
  }
}
