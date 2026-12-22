// =============================================================================
// Uwear try-on — crear el pedido (clothing item + generation) sin esperar.
//
// Compartido por /api/tryon (espera en el servidor, tope 300s de Vercel) y
// /api/tryon/uwear-async (encola y el NAVEGADOR consulta). Este ultimo existe
// porque el 2026-12-22 la cola de Qwen Intimate en Uwear tardaba 20-40 min por
// foto: Uwear SI entregaba (resultado excelente), pero despues de que la
// funcion de Vercel ya habia cortado.
// =============================================================================

import {
  createUwearClothingItem,
  createUwearGeneration,
  UWEAR_MODEL_SLUGS,
} from '@/lib/api/uwear';

// Human-readable noun per garment type — used in the prompt. Color is
// intentionally NOT here: prompts are color-agnostic.
export const GARMENT_NOUN: Record<string, string> = {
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

export interface StartUwearTryOnParams {
  garmentImage: string;
  category: string;
  garmentType?: string;
  garmentDescription?: string;
  scenePrompt?: string;
  garmentBackUrl?: string;
  artDirectionId?: number | null;
  /** Slug de modelo de Uwear. Sin el, UWEAR_MODEL_SLUG o Seedream 5.5. */
  modelSlug?: string;
  /** Vista pedida. 'back' = modelo de espaldas (Foto Espalda). Default 'front'. */
  view?: 'front' | 'back';
}

/** Registra la prenda en Uwear y pide la generacion. Devuelve el generationId. */
export async function startUwearTryOn({
  garmentImage,
  garmentType,
  garmentDescription,
  scenePrompt,
  garmentBackUrl,
  artDirectionId,
  modelSlug: modelSlugParam,
  view = 'front',
}: StartUwearTryOnParams): Promise<number> {
  const modelSlug =
    modelSlugParam?.trim() || process.env.UWEAR_MODEL_SLUG?.trim() || UWEAR_MODEL_SLUGS.seedream55;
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
    (view === 'back'
      ? // FOTO ESPALDA (2026-12-22): FASHN deformaba la foto de espalda sobre el
        // avatar y redibujaba la prenda (espalda mas baja, conector perdido, hasta
        // mangas inventadas). Uwear recibe la espalda REAL como clothing back.
        `seen from directly BEHIND: the model stands with her back to the camera, face not visible, ` +
        `the whole back of the ${noun} visible — back panel height, straps, strap adjusters, mesh and band exactly as in the back photo. ` +
        `Clean white studio background, soft even studio lighting, sharp focus. `
      : `standing front view, clean white studio background, soft even studio lighting, sharp focus. `) +
    // Qwen encuadra solo de cintura para arriba; Seedream 5.5 devolvio cuerpo
    // entero con el short del avatar (2026-12-22). Se le pide el mismo encuadre.
    (isQwen ? '' : 'Waist-up framing: from just above the head down to the navel, the garment large and centered. ') +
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
  const generationId = await createUwearGeneration({
    clothingItemId,
    modelSlug,
    prompt,
    numImages: 1,
    camera: 'auto',
    aspectRatio: isQwen ? undefined : '3:4',
    resolution: isQwen ? '1024X1280' : '2K',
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
    // Vista trasera SIN avatar: con el avatar Uwear usa su foto upper_body_front
    // y devuelve la vista de FRENTE aunque el prompt pida espalda (medido
    // 2026-12-22, gen 1292244). De espaldas la cara no se ve, asi que la
    // coherencia de identidad no se pierde.
    avatarId: view === 'back' ? null : Number(process.env.UWEAR_AVATAR_ID?.trim() || 21663),
    artDirectionId: effectiveArtDir,
  });

  return generationId;
}
