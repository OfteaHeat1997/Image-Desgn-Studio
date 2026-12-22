// =============================================================================
// Uwear try-on ASINCRONO — POST encola, GET consulta una vez.
//
// Por que existe: el 2026-12-22 la cola de Qwen Intimate en Uwear tardaba
// 20-40 min por foto. Uwear SI entregaba (resultado fiel: ganchos, malla,
// saten), pero /api/tryon espera dentro de una funcion de Vercel con tope de
// 300s y cortaba antes. Aca ninguna llamada dura mas de unos segundos: el
// navegador repite el GET hasta que Uwear termina. Mismo patron que
// /api/tryon/async para FASHN.
// =============================================================================

import { NextRequest, NextResponse } from 'next/server';
import { ensureHttpUrl } from '@/lib/api/replicate';
import { getUwearGenerationOnce } from '@/lib/api/uwear';
import { startUwearTryOn } from '@/lib/api/uwear-tryon';
import { withApiErrorHandler, requireFields } from '@/lib/api/route-helpers';
import { proxyReplicateUrl } from '@/lib/utils/image';

export const dynamic = 'force-dynamic';

export const POST = withApiErrorHandler('tryon-uwear-async', async (request: NextRequest) => {
  const body = (await request.json()) as {
    garmentImage?: string;
    category?: string;
    garmentType?: string;
    garmentDescription?: string;
    scenePrompt?: string;
    garmentBackUrl?: string;
    artDirectionId?: number | null;
    /** Slug de modelo de Uwear (p. ej. 'seedream-v5-5-edit'). Solo [a-z0-9-]. */
    modelSlug?: string;
    view?: 'front' | 'back';
  };
  const missing = requireFields(body, ['garmentImage']);
  if (missing) return missing;
  if (!process.env.UWEAR_API_KEY?.trim()) {
    return NextResponse.json({ success: false, error: 'Falta UWEAR_API_KEY en Vercel.' }, { status: 500 });
  }

  const garmentImage = await ensureHttpUrl(body.garmentImage!);
  const garmentBackUrl = body.garmentBackUrl ? await ensureHttpUrl(body.garmentBackUrl) : undefined;
  const generationId = await startUwearTryOn({
    garmentImage,
    category: body.category ?? 'tops',
    garmentType: body.garmentType,
    garmentDescription: body.garmentDescription,
    scenePrompt: body.scenePrompt,
    garmentBackUrl,
    artDirectionId: body.artDirectionId,
    modelSlug: body.modelSlug && /^[a-z0-9-]{2,60}$/.test(body.modelSlug) ? body.modelSlug : undefined,
    view: body.view === 'back' ? 'back' : 'front',
  });
  return NextResponse.json({ success: true, data: { generationId, provider: 'uwear' } });
});

export const GET = withApiErrorHandler('tryon-uwear-async', async (request: NextRequest) => {
  const id = Number(request.nextUrl.searchParams.get('id'));
  if (!Number.isFinite(id) || id <= 0) {
    return NextResponse.json({ success: false, error: 'Falta id de la generacion.' }, { status: 400 });
  }
  const r = await getUwearGenerationOnce(id);
  if (r.done && r.error) {
    return NextResponse.json({ success: false, error: r.error });
  }
  return NextResponse.json({
    success: true,
    data: { done: r.done, status: r.status, url: r.url ? proxyReplicateUrl(r.url) : undefined, cost: 0.2 },
  });
});
