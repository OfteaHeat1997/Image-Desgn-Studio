// =============================================================================
// Background Generation API Route - UniStudio
// POST: Accepts JSON with mode, style, and optional parameters.
// Routes to precise (Kontext Pro), creative (Flux Dev), or fast (Schnell).
// =============================================================================

import { NextRequest, NextResponse } from 'next/server';
import {
  generateBgPrecise,
  generateBgCreative,
  generateBgFast,
  compositeOnSolidColor,
  parseProductLayout,
  BACKGROUND_PRESETS,
} from '@/lib/processing/bg-generate';
import { ensureHttpUrl } from '@/lib/api/replicate';
import { saveJob } from '@/lib/db/persist';
import { proxyReplicateUrl, bufferToDataUrl } from '@/lib/utils/image';
import { editStaticProductPhotoroom, type PhotoroomStaticShadow } from '@/lib/api/photoroom';

/**
 * Limite de la funcion, declarado ACA y no solo en vercel.json.
 *
 * En vercel.json la primera entrada del bloque `functions` es el comodin
 * `src/app/api/**\/*.ts` con maxDuration 60, y ese patron tambien matchea esta
 * ruta. La entrada especifica que le da 300 esta mas abajo. El export a nivel de
 * ruta es la forma no ambigua de fijarlo en App Router y no depende del orden
 * del JSON.
 */
export const maxDuration = 300;

// Cost estimates in dollars per generation
const MODE_COSTS: Record<string, number> = {
  precise: 0.05, // Kontext Pro
  creative: 0.03, // Flux Dev
  fast: 0.003, // Flux Schnell
  solid: 0,     // Sharp-only composite onto a solid color, no model call
};

// Styles that bypass Flux entirely and composite onto a solid color via Sharp.
// Used by the static-product pipeline for marketplace/ecommerce white bg
// (Amazon/MercadoLibre require true #FFFFFF, which Flux cannot guarantee).
const SOLID_COLOR_STYLES: Record<string, string> = {
  'pure-white': '#FFFFFF',
  'pure-black': '#000000',
  'pure-gray': '#808080',
};

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const {
      imageUrl,
      mode,
      style,
      customPrompt,
      aspectRatio = '1:1',
      productDescription,
      seed,
      provider,
      shadow,
      sandbox,
      layout: rawLayout,
    } = body as {
      imageUrl?: string;
      mode: 'precise' | 'creative' | 'fast';
      style: string;
      customPrompt?: string;
      aspectRatio?: string;
      productDescription?: string;
      /**
       * Optional deterministic seed. Pipeline Estáticos lo usa para que todos
       * los SKUs del mismo (productType, brand) compartan fondo idéntico.
       * Forwarded to Flux models via runModel.
       */
      seed?: number;
      /**
       * Proveedor opcional. Default = Flux (rutas existentes intactas).
       * 'photoroom' → recorte + fondo + sombra en UNA llamada a Photoroom, para
       * el pipeline de estáticos. Aditivo: no cambia el comportamiento por
       * defecto de ningún estilo/modo existente.
       */
      provider?: 'photoroom';
      /** Sombra de IA de Photoroom (sólo aplica con provider:'photoroom'). */
      shadow?: PhotoroomStaticShadow;
      /**
       * Sólo para provider:'photoroom'. Default TRUE (sandbox gratis) — sólo se
       * desactiva si el request manda explícitamente sandbox:false.
       */
      sandbox?: boolean;
      /**
       * Opcional (pipeline Estáticos): anclaje + escala + sombra del producto
       * en el lienzo final. Sólo aplica a 'fast' y a los estilos de color
       * sólido. Sin él, la colocación es la de siempre.
       */
      layout?: unknown;
    };
    const layout = parseProductLayout(rawLayout);

    if (!mode) {
      return NextResponse.json(
        { success: false, error: 'Missing required field "mode". Use "precise", "creative", or "fast".' },
        { status: 400 },
      );
    }

    if (!style) {
      return NextResponse.json(
        { success: false, error: 'Missing required field "style".' },
        { status: 400 },
      );
    }

    // Accept the style if it's:
    //   1. A known BACKGROUND_PRESETS key (Flux preset prompts), OR
    //   2. A SOLID_COLOR_STYLES key (sharp composite, no IA), OR
    //   3. The caller provided a customPrompt (free-form Flux generation).
    // Otherwise reject with the full list of accepted values.
    if (!BACKGROUND_PRESETS[style] && !SOLID_COLOR_STYLES[style] && !customPrompt) {
      const validStyles = [
        ...Object.keys(SOLID_COLOR_STYLES),
        ...Object.keys(BACKGROUND_PRESETS),
      ];
      return NextResponse.json(
        {
          success: false,
          error: `Unknown style "${style}" and no "customPrompt" provided. Use one of: ${validStyles.join(', ')}.`,
        },
        { status: 400 },
      );
    }

    let resultUrl: string;
    let cost = MODE_COSTS[mode] ?? 0;

    // Convert data URLs to Replicate HTTP URLs to avoid payload size limits
    let httpImageUrl = imageUrl;
    if (imageUrl && imageUrl.startsWith('data:')) {
      httpImageUrl = await ensureHttpUrl(imageUrl);
    }

    // Photoroom provider: recorte + fondo + sombra en UNA sola llamada. Aditivo
    // — sólo se activa cuando el request pide provider:'photoroom'. El resto de
    // proveedores (Flux precise/creative/fast, Sharp solid) quedan intactos.
    // Sandbox por defecto TRUE (gratis, con marca de agua): sólo se desactiva
    // si el request manda explícitamente sandbox:false.
    if (provider === 'photoroom') {
      if (!httpImageUrl) {
        return NextResponse.json(
          { success: false, error: 'Photoroom provider requires "imageUrl".' },
          { status: 400 },
        );
      }
      // Blanco puro para 'pure-white'; escena por prompt en cualquier otro caso.
      const isWhite = style === 'pure-white';
      const scenePrompt = customPrompt || BACKGROUND_PRESETS[style]?.prompt || style;
      try {
        const png = await editStaticProductPhotoroom(httpImageUrl, {
          background: isWhite ? 'white' : { prompt: scenePrompt },
          shadow: shadow ?? 'none',
          sandbox: sandbox === false ? false : true,
        });
        resultUrl = bufferToDataUrl(png, 'image/png');
        cost = 0; // sandbox = gratis; en producción Photoroom tiene su propio costo por plan
        await saveJob({
          operation: 'bg-generate',
          provider: 'photoroom',
          inputParams: { imageUrl, mode, style, customPrompt, shadow: shadow ?? 'none', sandbox: sandbox === false ? false : true },
          outputUrl: resultUrl,
          cost,
        });
        return NextResponse.json({
          success: true,
          data: { url: proxyReplicateUrl(resultUrl), mode: 'photoroom', style },
          cost,
        });
      } catch (photoroomErr) {
        // Photoroom falló (ej. HTTP 401 al bajar la imagen, o su filtro de
        // contenido). NO rompemos el output: dejamos caer la ejecución al método
        // Sharp (solid, para pure-white) o Flux de abajo, que SIEMPRE funcionan.
        // Así la tarjeta nunca muestra "Falló" por culpa de Photoroom.
        console.warn('[bg-generate] Photoroom falló, cayendo a Sharp/Flux:', photoroomErr);
      }
    }

    // Solid-color shortcut: bypass Flux entirely. The bg-remove + Sharp
    // composite path guarantees product pixel-perfect AND background hex-exact.
    if (SOLID_COLOR_STYLES[style]) {
      if (!httpImageUrl) {
        return NextResponse.json(
          { success: false, error: `Style "${style}" requires "imageUrl".` },
          { status: 400 },
        );
      }
      const hexColor = SOLID_COLOR_STYLES[style];
      resultUrl = await compositeOnSolidColor(httpImageUrl, hexColor, aspectRatio, 2000, layout);
      cost = MODE_COSTS.solid;
      await saveJob({
        operation: 'bg-generate',
        provider: 'solid',
        inputParams: { imageUrl, mode, style, hexColor, aspectRatio },
        outputUrl: resultUrl,
        cost,
      });
      return NextResponse.json({
        success: true,
        data: { url: proxyReplicateUrl(resultUrl), mode: 'solid', style },
        cost,
      });
    }

    switch (mode) {
      case 'precise': {
        if (!httpImageUrl) {
          return NextResponse.json(
            {
              success: false,
              error: 'Precise mode requires "imageUrl" - the original product image to keep intact.',
            },
            { status: 400 },
          );
        }
        resultUrl = await generateBgPrecise(httpImageUrl, style, customPrompt, aspectRatio, seed);
        break;
      }

      case 'creative': {
        if (!productDescription) {
          return NextResponse.json(
            {
              success: false,
              error: 'Creative mode requires "productDescription" to generate the full scene.',
            },
            { status: 400 },
          );
        }
        resultUrl = await generateBgCreative(productDescription, style, customPrompt, aspectRatio, seed);
        break;
      }

      case 'fast': {
        const preset = BACKGROUND_PRESETS[style];
        const prompt = customPrompt || preset?.prompt || style;
        // Pass httpImageUrl so the product is composited onto the generated background
        resultUrl = await generateBgFast(prompt, aspectRatio, httpImageUrl, seed, layout);
        break;
      }

      default:
        return NextResponse.json(
          {
            success: false,
            error: `Unsupported mode "${mode}". Use "precise", "creative", or "fast".`,
          },
          { status: 400 },
        );
    }

    await saveJob({
      operation: 'bg-generate',
      provider: mode,
      inputParams: { imageUrl, mode, style, customPrompt, aspectRatio, productDescription },
      outputUrl: resultUrl,
      cost,
    });

    return NextResponse.json({
      success: true,
      data: { url: proxyReplicateUrl(resultUrl), mode, style },
      cost,
    });
  } catch (error) {
    console.error('[API /bg-generate] Error:', error);
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : 'An unexpected error occurred during background generation.',
      },
      { status: 500 },
    );
  }
}
