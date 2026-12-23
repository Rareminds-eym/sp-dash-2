import { NextResponse } from 'next/server';
import { processGalleryDecision } from '@/lib/services/galleryPublications';

export async function POST(request) {
  try {
    const body = await request.json().catch(() => ({}));
    const { id, notes } = body || {};

    const cleanNote =
      typeof notes === 'string' && notes.trim()
        ? notes.trim().slice(0, 500)
        : 'Approved for gallery publication';

    const result = await processGalleryDecision({
      request,
      id,
      action: 'approve',
      auditAction: 'approve_gallery_publication',
      note: cleanNote,
      buildUpdateFields: (user, nowIso) => {
        // Actor ID was already validated in processGalleryDecision
        const actorId = user?.id || user?.userId;
        return {
          gallery_status: 'approved',
          gallery_approved_by: actorId,
          gallery_approved_at: nowIso,
        };
      },
    });

    if (result.errorResponse) return result.errorResponse;

    return NextResponse.json({
      success: true,
      id: result.updated.id,
      galleryStatus: result.updated.gallery_status,
      galleryApprovedAt: result.updated.gallery_approved_at,
      message: 'Item approved for gallery publication.',
    });
  } catch (error) {
    console.error('[Gallery Approve] Unexpected error:', error);
    return NextResponse.json(
      { success: false, error: 'Internal server error' },
      { status: 500 }
    );
  }
}
