// =============================================================================
// Jewelry / Accessory Virtual Try-On API Route - UniStudio
// POST: Accepts FormData { jewelryFile, modelImage, type, metalType?, finish? }
//    OR JSON { modelImage, jewelryImage, type, metalType?, finish? }
// =============================================================================

import { NextRequest, NextResponse } from 'next/server';
import {
  applyJewelry,
  applyJewelryDisplay,
  applyJewelryByReference,
  JEWELRY_COSTS,
} from '@/lib/processing/jewelry';
import { proxyReplicateUrl } from '@/lib/utils/image';
import { saveJob } from '@/lib/db/persist';

// Must stay in sync with JewelrySubType in src/lib/pipelines/jewelry.ts plus the
// two non-jewelry accessories. `studs`, `hoops` and `set` were missing here, so
// every on-model run for topos / candongas / sets died with a 400 before ever
// reaching the model.
const VALID_TYPES = [
  'earrings',
  'studs',
  'hoops',
  'necklace',
  // El rosario se agregó como sub-tipo propio (cuelga distinto y el macro
  // acerca menos), pero faltaba acá: el paso "En modelo" devolvía HTTP 400 para
  // todo rosario. Esta lista tiene que seguir a JewelrySubType.
  'rosary',
  'ring',
  'bracelet',
  'set',
  'sunglasses',
  'watch',
];
// 'referencia' (ADR-0017): un editor con imagen de referencia genera la persona
// YA llevando la pieza. No necesita modelImage.
const VALID_MODES = ['exhibidor', 'flotante', 'modelo', 'referencia'];
const VALID_AUDIENCES = ['hombre', 'mujer', 'unisex'];

// B-5: Validate that a string is a usable image URL or data URI
function isValidImageUrl(url: string): boolean {
  return url.startsWith('http://') || url.startsWith('https://') || url.startsWith('data:');
}

export async function POST(request: NextRequest) {
  try {
    let modelImage: string = '';
    let jewelryImage: string;
    let type: string;
    let mode: string = 'modelo';
    let metalType: string | undefined;
    let finish: string | undefined;
    let bgStyle: string | undefined;
    let featureDescriptor: string | undefined;
    let placementDirection: string | undefined;
    let negative: string | undefined;
    let publico: string | undefined;
    let scale = false;

    const contentType = request.headers.get('content-type') || '';

    if (contentType.includes('multipart/form-data')) {
      // ---- FormData mode (preferred — avoids huge JSON bodies) ----
      const formData = await request.formData();
      const jewelryFile = formData.get('jewelryFile') as File | null;
      const modelFile = formData.get('modelFile') as File | null;
      const modelImageUrl = formData.get('modelImageUrl') as string | null; // F-4: URL alternative
      modelImage = formData.get('modelImage') as string || '';
      type = formData.get('type') as string || '';
      mode = (formData.get('mode') as string) || 'modelo';
      metalType = (formData.get('metalType') as string) || undefined;
      finish = (formData.get('finish') as string) || undefined;
      bgStyle = (formData.get('bgStyle') as string) || undefined;
      featureDescriptor = (formData.get('featureDescriptor') as string) || undefined;
      placementDirection = (formData.get('placementDirection') as string) || undefined;
      negative = (formData.get('negative') as string) || undefined;

      if (!jewelryFile) {
        return NextResponse.json(
          { success: false, error: 'Missing jewelryFile in form data.' },
          { status: 400 },
        );
      }

      // Convert jewelry file to data URL
      const jBuffer = Buffer.from(await jewelryFile.arrayBuffer());
      const jMime = jewelryFile.type || 'image/png';
      jewelryImage = `data:${jMime};base64,${jBuffer.toString('base64')}`;

      // F-4: Accept model as file upload OR as a URL (avoids re-downloading + re-encoding)
      if (modelFile) {
        const mBuffer = Buffer.from(await modelFile.arrayBuffer());
        const mMime = modelFile.type || 'image/jpeg';
        modelImage = `data:${mMime};base64,${mBuffer.toString('base64')}`;
      } else if (modelImageUrl) {
        modelImage = modelImageUrl; // fetchImageBuffer in jewelry.ts handles http:// URLs natively
      }
    } else {
      // ---- JSON mode (legacy, for smaller payloads) ----
      const body = await request.json();
      modelImage = body.modelImage || '';
      jewelryImage = body.jewelryImage || '';
      type = body.type || '';
      mode = body.mode || 'modelo';
      metalType = body.metalType;
      finish = body.finish;
      bgStyle = body.bgStyle;
      featureDescriptor = body.featureDescriptor;
      placementDirection = body.placementDirection;
      negative = body.negative;
      publico = body.publico;
      scale = body.scale === true;

      // B-5: Validate that provided image strings are valid URLs or data URIs
      if (jewelryImage && !isValidImageUrl(jewelryImage)) {
        return NextResponse.json(
          { success: false, error: 'jewelryImage must be a valid URL (http/https) or data URI.' },
          { status: 400 },
        );
      }
      if (modelImage && !isValidImageUrl(modelImage)) {
        return NextResponse.json(
          { success: false, error: 'modelImage must be a valid URL (http/https) or data URI.' },
          { status: 400 },
        );
      }
    }

    if (!jewelryImage) {
      return NextResponse.json(
        { success: false, error: 'Missing jewelryImage.' },
        { status: 400 },
      );
    }
    if (!type || !VALID_TYPES.includes(type)) {
      return NextResponse.json(
        { success: false, error: `Invalid type "${type}". Use: ${VALID_TYPES.join(', ')}.` },
        { status: 400 },
      );
    }
    if (!VALID_MODES.includes(mode)) {
      return NextResponse.json(
        { success: false, error: `Invalid mode "${mode}". Use: ${VALID_MODES.join(', ')}.` },
        { status: 400 },
      );
    }

    // Modelo mode requires a model image
    if (mode === 'modelo' && !modelImage) {
      return NextResponse.json(
        { success: false, error: 'Missing modelImage for modelo mode.' },
        { status: 400 },
      );
    }

    if (publico !== undefined && !VALID_AUDIENCES.includes(publico)) {
      return NextResponse.json(
        { success: false, error: `Invalid publico "${publico}". Use: ${VALID_AUDIENCES.join(', ')}.` },
        { status: 400 },
      );
    }

    let cost = JEWELRY_COSTS[type] ?? 0.05;
    let provider = 'flux-kontext-pro';
    let resultUrl: string;

    if (mode === 'referencia') {
      const ref = await applyJewelryByReference(jewelryImage, type, {
        publico: publico as 'hombre' | 'mujer' | 'unisex' | undefined,
        scale,
        featureDescriptor,
        placementDirection,
        negative,
      });
      resultUrl = ref.url;
      provider = ref.provider;
      cost = ref.cost;
    } else if (mode === 'exhibidor' || mode === 'flotante') {
      resultUrl = await applyJewelryDisplay(jewelryImage, type, mode, { metalType, finish });
    } else {
      // P-4: Pass bgStyle so the modelo prompt can include background instructions
      // featureDescriptor: per-photo feature anchor (eg "anillo redondo · oro
      //   brillante · 3 piedras transparentes · grabados") so Kontext respects
      //   the actual piece instead of inventing one.
      resultUrl = await applyJewelry(modelImage, jewelryImage, type, {
        metalType,
        finish,
        bgStyle,
        featureDescriptor,
        // Direccion de colocacion escrita por Vision para ESTA pieza + el
        // negativo de la marca. Antes se generaban y no llegaban hasta aca.
        placementDirection,
        negative,
      });
    }

    await saveJob({
      operation: 'jewelry-tryon',
      provider,
      inputParams: { type, mode, metalType, finish, publico, scale },
      outputUrl: resultUrl,
      cost,
    });

    return NextResponse.json({
      success: true,
      data: { url: proxyReplicateUrl(resultUrl), type, mode, cost, provider },
    });
  } catch (error) {
    console.error('[API /jewelry-tryon] Error:', error);
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : 'Error en prueba de joyeria.',
      },
      { status: 500 },
    );
  }
}
