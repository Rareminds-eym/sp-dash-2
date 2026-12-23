import { NextResponse } from 'next/server';
import { authenticateSSORequest } from '@/lib/middleware/sso-auth';
import { CourseAssetsBindingError, getSharedAssetsBucket } from '@/lib/services/course-assets-r2';
import { sanitizeContentDispositionFilename } from '@/lib/services/course-resource-validation';
import { extractGalleryAssetKey, GALLERY_ADMIN_ROLES } from '@/lib/services/galleryPublications';

export const runtime = 'nodejs';

function parseRangeHeader(header, size) {
  if (!header || !header.startsWith('bytes=')) return null;
  const spec = header.slice('bytes='.length).trim().split(',')[0].trim();
  const match = spec.match(/^(\d*)-(\d*)$/);
  if (!match) return null;
  const [, startStr, endStr] = match;
  if (startStr === '' && endStr === '') return null;
  if (startStr === '') {
    const suffix = Number(endStr);
    if (!Number.isSafeInteger(suffix) || suffix <= 0 || size === 0) return null;
    return { start: Math.max(0, size - suffix), end: size - 1 };
  }
  const start = Number(startStr);
  if (!Number.isSafeInteger(start) || start < 0) return null;
  const end = endStr === '' ? size - 1 : Number(endStr);
  if (!Number.isSafeInteger(end) || end < 0) return null;
  return { start, end };
}

async function streamToBytes(stream) {
  const reader = stream.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      total += value.byteLength;
    }
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export async function GET(request) {
  try {
    const { error: authError } = await authenticateSSORequest(request, GALLERY_ADMIN_ROLES);
    if (authError) return authError;

    const rawUrl = request.nextUrl.searchParams.get('url') || request.nextUrl.searchParams.get('key') || '';
    const key = extractGalleryAssetKey(rawUrl);
    if (!key) {
      return NextResponse.json({ success: false, error: 'Invalid gallery asset key' }, { status: 400 });
    }

    const bucket = await getSharedAssetsBucket().catch((err) => {
      if (err instanceof CourseAssetsBindingError) return null;
      throw err;
    });

    if (!bucket) {
      return NextResponse.json(
        { success: false, error: 'Storage binding is not configured' },
        { status: 503 }
      );
    }

    let activeBucket = bucket;
    let object = await activeBucket.get(key);
    if (!object || !object.body) {
      // Locally, skillpassport may persist uploads to the 'skill-echosystem' R2 bucket while sp-dash-2 [env.dev] binds 'skill-echosystem-dev'
      try {
        const { getCloudflareContext } = await import('@opennextjs/cloudflare');
        const cfContext = await getCloudflareContext({ async: true });
        const localBucket = cfContext?.env?.SKILLPASSPORT_LOCAL_ASSETS;
        if (localBucket) {
          object = await localBucket.get(key);
          if (object && object.body) activeBucket = localBucket;
        }
      } catch {
        // Ignore when Cloudflare context is unavailable
      }
    }
    if (!object || !object.body) {
      return NextResponse.json({ success: false, error: 'Asset not found' }, { status: 404 });
    }

    const contentType = object.httpMetadata?.contentType || 'application/octet-stream';
    const isSvg = key.toLowerCase().endsWith('.svg') || contentType === 'image/svg+xml';
    const fileName = sanitizeContentDispositionFilename(key.split('/').pop() || 'gallery-asset');

    const baseHeaders = {
      'Content-Type': isSvg ? 'image/svg+xml' : contentType,
      'Content-Disposition': `${isSvg ? 'attachment' : 'inline'}; filename="${fileName}"`,
      'Cache-Control': 'private, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
      'Accept-Ranges': 'bytes',
    };

    const rangeHeader = request.headers.get('range');
    if (!rangeHeader) {
      return new NextResponse(object.body, { status: 200, headers: baseHeaders });
    }

    let bytes = object.size !== undefined ? null : await streamToBytes(object.body);
    const totalSize = object.size ?? bytes?.byteLength ?? 0;
    const range = parseRangeHeader(rangeHeader, totalSize);
    if (!range || range.start >= totalSize || range.end >= totalSize || range.end < range.start) {
      return new NextResponse('Range Not Satisfiable', {
        status: 416,
        headers: { ...baseHeaders, 'Content-Range': `bytes */${totalSize}` },
      });
    }

    const length = range.end - range.start + 1;
    let body;
    try {
      const ranged = await activeBucket.get(key, { range: { offset: range.start, length } });
      if (ranged?.body) {
        body = ranged.body;
      } else {
        bytes = bytes ?? (await streamToBytes(object.body));
        body = bytes.slice(range.start, range.end + 1);
      }
    } catch {
      bytes = bytes ?? (await streamToBytes(object.body));
      body = bytes.slice(range.start, range.end + 1);
    }

    return new NextResponse(body, {
      status: 206,
      headers: {
        ...baseHeaders,
        'Content-Range': `bytes ${range.start}-${range.end}/${totalSize}`,
        'Content-Length': String(length),
      },
    });
  } catch (error) {
    console.error('[Gallery Asset] Failed to serve asset:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to serve asset' },
      { status: 500 }
    );
  }
}
