import { NextResponse } from 'next/server';
import { processGalleryDecision } from '@/lib/services/galleryPublications';

const MIN_REASON_LENGTH = 10;

export async function POST(request) {
  try {
    const body = await request.json().catch(() => ({}));
    const { id, reason } = body || {};

    const sanitizedReason = typeof reason === 'string'
      ? reason.replace(/<[^>]*>/g, '').trim()
      : '';

    if (sanitizedReason.length < MIN_REASON_LENGTH) {
      return NextResponse.json(
        { success: false, error: `Rejection reason must be at least ${MIN_REASON_LENGTH} characters` },
        { status: 400 }
      );
    }

    const result = await processGalleryDecision({
      request,
      id,
      action: 'reject',
      auditAction: 'reject_gallery_publication',
      note: sanitizedReason,
      buildUpdateFields: () => ({
        gallery_status: 'withdrawn',
        gallery_rejection_reason: sanitizedReason,
      }),
    });

    if (result.errorResponse) return result.errorResponse;

    return NextResponse.json({
      success: true,
      id: result.updated.id,
      galleryStatus: result.updated.gallery_status,
      message: 'Item rejected.',
    });
  } catch (error) {
    console.error('[Gallery Reject] Unexpected error:', error);
    return NextResponse.json(
      { success: false, error: 'Internal server error' },
      { status: 500 }
    );
  }
}
