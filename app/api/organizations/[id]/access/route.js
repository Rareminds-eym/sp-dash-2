import { NextResponse } from 'next/server';
import { requirePlatformAdmin } from '@/lib/platform-admin';

/**
 * Organization member-permission grants (permission-based access plan, Phase E).
 *
 * Platform-admin session required. All authorization rules are enforced by
 * the caller-verified sso-worker RPCs with the caller's own access token:
 * the caller must also hold access.manage in the target organization, so a
 * platform admin without that org membership is denied by the RPC.
 *
 * GET  ?catalog=1 | ?membershipId=<uuid> | (default) members of params.id
 * POST { action: 'grant'|'revoke', membershipId, permissionKey }
 */
export async function GET(request, { params }) {
  const authorization = await requirePlatformAdmin(request);
  if (authorization.error) return authorization.error;

  const { id: orgId } = params;
  const sso = authorization.env.SSO;
  const token = authorization.accessToken;
  const { searchParams } = new URL(request.url);

  try {
    let result;
    if (searchParams.get('catalog') === '1') {
      result = await sso.listPermissionCatalog(token);
    } else if (searchParams.get('membershipId')) {
      result = await sso.getMemberPermissions(token, searchParams.get('membershipId'));
    } else {
      result = await sso.listOrgMembersWithPermissions(token, orgId, searchParams.get('cursor') || undefined);
    }
    return NextResponse.json({ success: true, data: result });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const status = message.includes('access_manage') || message.includes('different_organization') ? 403 : 500;
    return NextResponse.json({ success: false, error: message }, { status });
  }
}

export async function POST(request, { params }) {
  const authorization = await requirePlatformAdmin(request);
  if (authorization.error) return authorization.error;

  const sso = authorization.env.SSO;
  const token = authorization.accessToken;

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, error: 'Invalid JSON body' }, { status: 400 });
  }

  const { action, membershipId, permissionKey } = body ?? {};
  if ((action !== 'grant' && action !== 'revoke') || !membershipId || !permissionKey) {
    return NextResponse.json(
      { success: false, error: "Expected { action: 'grant'|'revoke', membershipId, permissionKey }" },
      { status: 400 },
    );
  }

  try {
    const result = action === 'grant'
      ? await sso.grantMemberPermission(token, membershipId, permissionKey)
      : await sso.revokeMemberPermission(token, membershipId, permissionKey);
    if (!result?.success) {
      return NextResponse.json({ success: false, error: result?.reason ?? 'denied' }, { status: 403 });
    }
    return NextResponse.json({ success: true, data: result });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
