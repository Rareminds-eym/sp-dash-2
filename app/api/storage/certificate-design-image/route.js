import { getSharedAssetsBucket } from '@/lib/services/course-assets-r2';
import { NextResponse } from 'next/server';

export const runtime = 'nodejs';

const IMAGE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * GET /api/storage/certificate-design-image?id=<uuid> - one uploaded certificate design image, for the preview.
 * Public like SkillPassport's route of the same path: the preview frame is sandboxed, so it sends no login,
 * and the images are not secret. Only <uuid>.webp in the certificate-designs folder can be read.
 */
export async function GET(request) {
    const id = new URL(request.url).searchParams.get('id') || '';
    if (!IMAGE_ID.test(id)) return NextResponse.json({ error: 'Invalid image' }, { status: 400 });
    try {
        const object = await (await getSharedAssetsBucket()).get(`certificate-designs/${id}.webp`);
        if (!object?.body || object.httpMetadata?.contentType !== 'image/webp') {
            return NextResponse.json({ error: 'Image not found' }, { status: 404 });
        }
        return new NextResponse(object.body, { headers: {
            'Content-Type': 'image/webp',
            'Cache-Control': 'public, max-age=31536000, immutable',
            'X-Content-Type-Options': 'nosniff',
        } });
    } catch (error) {
        console.error('[Certificate design image] R2 read failed', error);
        return NextResponse.json({ error: 'Image storage unavailable' }, { status: 503 });
    }
}
