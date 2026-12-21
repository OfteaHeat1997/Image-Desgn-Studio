// =============================================================================
// Product Image Search API Route — UniStudio
// POST { imageUrl, hints? } → busca en internet la foto OFICIAL del mismo
// producto (Claude + web search), la verifica con Claude Vision y devuelve las
// candidatas verificadas subidas a Vercel Blob. La usuaria elige cuál usar:
// nunca se reemplaza la foto automáticamente.
// Lógica: src/lib/processing/product-image-search.ts
// =============================================================================

import { NextRequest, NextResponse } from 'next/server';
import {
  searchOfficialProductImage,
  type ProductSearchHints,
} from '@/lib/processing/product-image-search';
import { replicateHeaders } from '@/lib/utils/image';

export const maxDuration = 300;

const MAX_INPUT_BYTES = 15 * 1024 * 1024;

async function loadInput(imageUrl: string): Promise<Buffer> {
  if (imageUrl.startsWith('data:')) {
    return Buffer.from(imageUrl.slice(imageUrl.indexOf(',') + 1), 'base64');
  }
  const u = new URL(imageUrl);
  if (u.protocol !== 'https:') throw new Error('imageUrl debe ser https o data URL.');
  const res = await fetch(imageUrl, { headers: replicateHeaders(imageUrl), signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`No se pudo descargar la foto (${res.status}).`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_INPUT_BYTES) throw new Error('La foto es demasiado grande.');
  return buf;
}

const str = (v: unknown, max = 200): string | null =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null;

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as { imageUrl?: string; hints?: Record<string, unknown> };
    if (!body.imageUrl || typeof body.imageUrl !== 'string') {
      return NextResponse.json({ success: false, error: 'imageUrl es requerido.' }, { status: 400 });
    }
    if (!process.env.ANTHROPIC_API_KEY?.trim()) {
      return NextResponse.json(
        { success: false, error: 'La búsqueda necesita ANTHROPIC_API_KEY configurada en el servidor.' },
        { status: 503 },
      );
    }

    const hints: ProductSearchHints = {
      brand: str(body.hints?.brand),
      productName: str(body.hints?.productName),
      labelText: str(body.hints?.labelText, 400),
      productType: str(body.hints?.productType),
    };

    const original = await loadInput(body.imageUrl);
    const result = await searchOfficialProductImage(original, hints);

    return NextResponse.json({ success: true, data: result, cost: result.cost });
  } catch (error) {
    console.error('[API /product-image-search] Error:', error);
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : 'Error inesperado.' },
      { status: 500 },
    );
  }
}
