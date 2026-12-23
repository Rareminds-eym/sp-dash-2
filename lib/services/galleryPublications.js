import { NextResponse } from 'next/server';
import { v4 as uuidv4 } from 'uuid';
import { authenticateSSORequest } from '@/lib/middleware/sso-auth';
import { logAudit } from '@/lib/services/auditService';
import { supabaseAdmin } from '@/lib/supabase-admin';

export const GALLERY_ADMIN_ROLES = ['super_admin', 'rm_admin', 'rm_manager', 'admin'];

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GALLERY_KEY_RE = /^uploads\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/gallery\/(?:projects|certificates)\/[A-Za-z0-9._-]+$/i;

export function isValidUuid(value) {
  return typeof value === 'string' && UUID_RE.test(value.trim());
}

/**
 * Extracts and validates a gallery R2 object key from a stored URL or key.
 * Returns null if the key is missing, contains traversal, or is outside gallery paths.
 */
export function extractGalleryAssetKey(rawValue) {
  if (!rawValue || typeof rawValue !== 'string') return null;
  let candidate = rawValue.trim();

  try {
    if (candidate.includes('?key=')) {
      const parsed = new URL(candidate, 'https://storage.invalid');
      candidate = parsed.searchParams.get('key') || '';
    } else if (candidate.includes('?url=')) {
      const parsed = new URL(candidate, 'https://storage.invalid');
      return extractGalleryAssetKey(parsed.searchParams.get('url') || '');
    } else if (/^https?:\/\//i.test(candidate)) {
      const parsed = new URL(candidate);
      candidate = parsed.pathname;
    }
  } catch {
    return null;
  }

  candidate = candidate.replace(/^\/+/, '');
  if (!candidate || candidate.includes('..') || candidate.includes('\\')) return null;
  return GALLERY_KEY_RE.test(candidate) ? candidate : null;
}

/**
 * Shared handler for gallery publication approve/reject mutations.
 * Handles SSO auth, UUID check, pending guard, optimistic concurrency (409), and audit logging.
 */
export async function processGalleryDecision({
  request,
  id,
  action,
  auditAction,
  note,
  buildUpdateFields,
}) {
  const { error: authError, user } = await authenticateSSORequest(request, GALLERY_ADMIN_ROLES);
  if (authError) return { errorResponse: authError };

  if (!isValidUuid(id)) {
    return {
      errorResponse: NextResponse.json(
        { success: false, error: 'Valid gallery publication ID is required' },
        { status: 400 }
      ),
    };
  }

  const trimmedId = id.trim();

  const { data: existing, error: fetchError } = await supabaseAdmin
    .from('gallery_publications')
    .select('id, gallery_status')
    .eq('id', trimmedId)
    .maybeSingle();

  if (fetchError) {
    console.error(`[Gallery ${action}] Fetch error:`, fetchError);
    return {
      errorResponse: NextResponse.json(
        { success: false, error: 'Failed to load gallery publication' },
        { status: 500 }
      ),
    };
  }

  if (!existing) {
    return {
      errorResponse: NextResponse.json(
        { success: false, error: 'Gallery publication not found' },
        { status: 404 }
      ),
    };
  }

  if (existing.gallery_status !== 'pending') {
    return {
      errorResponse: NextResponse.json(
        { success: false, error: 'Item is not in pending state' },
        { status: 400 }
      ),
    };
  }

  // Resolve and validate actor FIRST, before any database changes
  const actorId = user?.id || user?.userId;
  if (!actorId || !isValidUuid(actorId)) {
    return {
      errorResponse: NextResponse.json(
        { success: false, error: 'Invalid actor attribution - cannot proceed without actor ID' },
        { status: 403 }
      ),
    };
  }

  const nowIso = new Date().toISOString();
  const updatePayload = {
    ...buildUpdateFields(user, nowIso),
    updated_at: nowIso,
  };

  // Update status AND write audit and verification in quick succession
  // Note: Ideally this would be a transaction, but Supabase doesn't support multi-statement transactions
  const { data: updated, error: updateError } = await supabaseAdmin
    .from('gallery_publications')
    .update(updatePayload)
    .eq('id', trimmedId)
    .eq('gallery_status', 'pending')
    .select('id, gallery_status, gallery_approved_at, gallery_rejection_reason')
    .maybeSingle();

  if (updateError) {
    console.error(`[Gallery ${action}] Update error:`, updateError);
    return {
      errorResponse: NextResponse.json(
        { success: false, error: 'Failed to update gallery publication' },
        { status: 500 }
      ),
    };
  }

  if (!updated) {
    return {
      errorResponse: NextResponse.json(
        { success: false, error: 'Item already processed by another admin' },
        { status: 409 }
      ),
    };
  }

  // Write audit and verification after status update succeeds
  // If these fail, return success since status is already committed
  // Log warning but don't fail the response
  await logAudit(actorId, auditAction, trimmedId, { note });

  // Record verification entry
  const { error: verifyErr } = await supabaseAdmin.from('verifications').insert({
    id: uuidv4(),
    targetTable: 'gallery_publications',
    targetId: trimmedId,
    action,
    performedBy: actorId,
    note,
  });

  if (verifyErr) {
    console.warn(`[Gallery ${action}] Warning: verification audit row insert failed (status already committed):`, verifyErr.message);
    // Don't fail the response; status update succeeded and is persisted
  }

  return { updated, user, nowIso };
}
