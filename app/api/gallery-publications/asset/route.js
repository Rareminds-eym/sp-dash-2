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
    const fileName = sanitizeContentDispositionFilename(key.split('/').pop() || 'gallery-asset');

    // Allowlist of safe inline content types
    const inlineSafeTypes = new Set([
      'image/png',
      'image/jpeg',
      'image/webp',
      'image/gif',
      'video/mp4',
      'video/webm',
      'application/pdf',
    ]);

    // Only allow inline for explicitly allowlisted types; never pass through uploader-controlled content type
    // SVG files are served as attachment to prevent inline rendering of attacker-controlled metadata
    const isInlineSafe = inlineSafeTypes.has(contentType);
    const finalContentType = isInlineSafe ? contentType : 'application/octet-stream';
    const disposition = isInlineSafe ? 'inline' : 'attachment';

    const baseHeaders = {
      'Content-Type': finalContentType,
      'Content-Disposition': `${disposition}; filename="${fileName}"`,
      'Cache-Control': 'private, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "sandbox; default-src 'none'",
      'Accept-Ranges': 'bytes',
    };

    const rangeHeader = request.headers.get('range');
    const totalSize = object.size;
    
    if (!rangeHeader) {
      // No range request: return full body
      return new NextResponse(object.body, { status: 200, headers: baseHeaders });
    }

    // Cancel the initial full-object body immediately before attempting ranged fetch
    if (object.body?.cancel) {
      object.body.cancel().catch(() => {});
    }

    // Per RFC 7233: invalid Range headers should be ignored and 200 returned
    // Only attempt range handling if we have a valid size
    if (!totalSize) {
      // Size unknown: cannot support ranges, fetch full file and return it
      const full = await activeBucket.get(key);
      if (!full?.body) {
        return NextResponse.json({ success: false, error: 'Failed to fetch asset' }, { status: 500 });
      }
      return new NextResponse(full.body, { status: 200, headers: baseHeaders });
    }

    // Parse range with known size
    let range = parseRangeHeader(rangeHeader, totalSize);
    
    // Invalid range: ignore header per RFC 7233 and return full file
    if (!range || range.start >= totalSize || range.end < range.start) {
      const full = await activeBucket.get(key);
      if (!full?.body) {
        return NextResponse.json({ success: false, error: 'Failed to fetch asset' }, { status: 500 });
      }
      return new NextResponse(full.body, { status: 200, headers: baseHeaders });
    }

    // Clamp end to file bounds
    range.end = Math.min(range.end, totalSize - 1);

    const length = range.end - range.start + 1;
    // Cap buffering to prevent DoS with large ranges
    const maxBufferSize = 50 * 1024 * 1024; // 50MB
    let body;
    
    try {
      // Use ranged get to avoid buffering
      const ranged = await activeBucket.get(key, { range: { offset: range.start, length } });
      if (ranged?.body) {
        body = ranged.body;
      } else if (length <= maxBufferSize) {
        // Fallback: buffer only the requested range if it fits within cap
        const full = await activeBucket.get(key);
        if (full?.body) {
          const bytes = await streamToBytes(full.body);
          body = bytes.slice(range.start, range.end + 1);
        } else {
          return NextResponse.json({ success: false, error: 'Failed to fetch asset' }, { status: 500 });
        }
      } else {
        return NextResponse.json(
          { success: false, error: 'Range request too large' },
          { status: 416 }
        );
      }
    } catch {
      return NextResponse.json({ success: false, error: 'Failed to fetch asset range' }, { status: 500 });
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
