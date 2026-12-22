// =============================================================================
// Video ASINCRONO (Kling 2.6 Pro en fal) — POST encola, GET consulta una vez.
//
// Por que existe: el 2026-12-22 la cola de Kling paso de 64 s a 3 min y luego a
// mas de 5 min. /api/video espera dentro de una funcion de Vercel con tope de
// 300 s, y al pasarse Vercel devuelve su pagina de error en texto plano: el
// navegador mostraba "Unexpected token 'A'... is not valid JSON". Aca ninguna
// llamada dura mas de unos segundos: el navegador repite el GET hasta que fal
// termina. Mismo patron que /api/tryon/uwear-async.
// =============================================================================

import { NextRequest, NextResponse } from 'next/server';
import { submitFal, getFalStatus, getFalResult, extractFalVideoUrl, ensureFalAccessibleUrl } from '@/lib/api/fal';
import { withApiErrorHandler, requireFields } from '@/lib/api/route-helpers';
import { VIDEO_PROVIDERS, getProviderCost } from '@/lib/video/providers';

export const dynamic = 'force-dynamic';

const FAL_QUEUE = 'https://queue.fal.run/';

export const POST = withApiErrorHandler('video-async', async (request: NextRequest) => {
  const body = (await request.json()) as {
    imageUrl?: string;
    prompt?: string;
    negativePrompt?: string;
    duration?: number;
  };
  const missing = requireFields(body, ['imageUrl', 'prompt']);
  if (missing) return missing;
  if (!(process.env.FAL_KEY ?? process.env.FAL_API_KEY)?.trim()) {
    return NextResponse.json({ success: false, error: 'El servicio de video (fal.ai) no está configurado.' }, { status: 503 });
  }
  const provider = VIDEO_PROVIDERS['kling-2.6'];
  const duration = Math.min(Math.max(Number(body.duration) || 5, 5), 10);
  const input: Record<string, unknown> = {
    start_image_url: await ensureFalAccessibleUrl(body.imageUrl!),
    prompt: body.prompt,
    duration: String(duration),
  };
  if (body.negativePrompt?.trim()) input.negative_prompt = body.negativePrompt.trim();

  const queued = await submitFal(provider.model, input);
  return NextResponse.json({
    success: true,
    data: { statusUrl: queued.status_url, responseUrl: queued.response_url, cost: getProviderCost(provider, duration) },
  });
});

export const GET = withApiErrorHandler('video-async', async (request: NextRequest) => {
  const statusUrl = request.nextUrl.searchParams.get('status') ?? '';
  const responseUrl = request.nextUrl.searchParams.get('response') ?? '';
  // Solo URLs de la cola de fal: la key de fal viaja en estos fetch.
  if (!statusUrl.startsWith(FAL_QUEUE) || !responseUrl.startsWith(FAL_QUEUE)) {
    return NextResponse.json({ success: false, error: 'URL de cola inválida.' }, { status: 400 });
  }
  const status = await getFalStatus(statusUrl);
  if (status.status === 'FAILED') {
    return NextResponse.json({ success: false, error: 'Kling no pudo generar el video. Dale Reintentar.' });
  }
  if (status.status !== 'COMPLETED') {
    return NextResponse.json({ success: true, data: { done: false, status: status.status } });
  }
  const result = await getFalResult(responseUrl);
  return NextResponse.json({ success: true, data: { done: true, status: 'COMPLETED', url: extractFalVideoUrl(result) } });
});
