// =============================================================================
// Web Banner API Route - UniStudio
// POST: Accepts JSON { imageUrl, slot?, fill? }
// Returns the exact file a slot of the Unistyles storefront needs (first slot:
// the homepage carousel, 1920x1080). Sharp only, no AI, $0.
// Shared module: any of the three pipelines can send its finished photo here.
// =============================================================================

import { NextRequest, NextResponse } from 'next/server';
import { composeWebBanner, WEB_SLOTS, type WebBannerFill, type WebSlot } from '@/lib/processing/web-banner';
import { uploadToBlob } from '@/lib/api/blob';
import { saveJob } from '@/lib/db/persist';

const VALID_FILLS: WebBannerFill[] = ['extend', 'crop'];

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { imageUrl, slot = 'hero', fill } = body as {
      imageUrl?: string;
      slot?: WebSlot;
      fill?: WebBannerFill;
    };

    if (!imageUrl || typeof imageUrl !== 'string') {
      return NextResponse.json(
        { success: false, error: 'Missing required field "imageUrl".' },
        { status: 400 },
      );
    }
    if (!(slot in WEB_SLOTS)) {
      return NextResponse.json(
        { success: false, error: `Invalid slot "${slot}". Use: ${Object.keys(WEB_SLOTS).join(', ')}.` },
        { status: 400 },
      );
    }
    if (fill && !VALID_FILLS.includes(fill)) {
      return NextResponse.json(
        { success: false, error: `Invalid fill "${fill}". Use: ${VALID_FILLS.join(', ')}.` },
        { status: 400 },
      );
    }

    const result = await composeWebBanner(imageUrl, { slot, fill });

    // Durable copy when Blob is configured; the data URL always goes back too.
    const blobUrl = await uploadToBlob(result.buffer, 'image/jpeg', `web-${slot}.jpg`);

    await saveJob({
      operation: 'web-banner',
      provider: 'sharp',
      inputParams: { slot, fill: result.fill, source: result.source },
      outputUrl: blobUrl ?? '(data-url)',
      cost: 0,
    });

    return NextResponse.json({
      success: true,
      data: {
        url: result.dataUrl,
        blobUrl,
        slot,
        width: result.width,
        height: result.height,
        fill: result.fill,
        source: result.source,
        edgeUnevenness: result.edgeUnevenness ?? null,
        edgeWarning: result.edgeWarning,
        upscaled: result.upscaled,
        mobileBox: WEB_SLOTS[slot].mobileBox,
      },
      cost: 0,
    });
  } catch (error) {
    console.error('[API /web-banner] Error:', error);
    const msg = error instanceof Error ? error.message : 'Error inesperado al armar el banner.';
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
