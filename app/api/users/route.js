import { authenticateSSORequest } from '@/lib/middleware/sso-auth';
import { handleError } from '@/lib/middleware/errorHandler';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { platformOrgId } from '@/lib/platform-org';
import { NextResponse } from 'next/server';




/**
 * GET /api/users - List platform admin users (user_roles_shadow) with pagination, search, and filters
 */
export async function GET(request) {
  try {
    const { error } = await authenticateSSORequest(request, ['super_admin', 'admin']);
    if (error) return error;
    
    // Get parameters from query string
    const url = new URL(request.url);
    const page = parseInt(url.searchParams.get('page') || '1');
    const limit = parseInt(url.searchParams.get('limit') || '20');
    const offset = (page - 1) * limit;
    const search = url.searchParams.get('search') || '';
    const roleFilter = url.searchParams.get('role') || '';
    const activeFilter = url.searchParams.get('active') || '';
    const sortBy = url.searchParams.get('sortBy') || 'granted_at';
    const sortOrder = url.searchParams.get('sortOrder') || 'desc';
    
    // Admin source (Phase G/L7): user_roles_shadow rows for platform roles.
    // `platform_admin` (retired phantom) maps to canonical rm_admin.
    const platformRoles = ['super_admin', 'rm_admin'];
    const wantedRoles = roleFilter && roleFilter !== 'all'
      ? [roleFilter === 'platform_admin' ? 'rm_admin' : roleFilter]
      : platformRoles;
    const { data: shadowRows, error: queryError } = await supabaseAdmin
      .from('user_roles_shadow')
      .select('user_id, role_name, synced_at')
      .in('role_name', wantedRoles);
    if (queryError) {
      console.error('Error fetching admin users:', queryError);
      return NextResponse.json({ error: 'Failed to fetch admin users', details: queryError }, { status: 500 });
    }
    const ascending = sortOrder === 'asc';
    const allAdmins = (shadowRows || [])
      .map((row) => ({ id: row.user_id, admin_role: row.role_name, granted_by: null, granted_at: row.synced_at }))
      .sort((a, b) => ascending
        ? new Date(a.granted_at) - new Date(b.granted_at)
        : new Date(b.granted_at) - new Date(a.granted_at));
    const count = allAdmins.length;
    const adminUsers = allAdmins.slice(offset, offset + limit);
    
    // Fetch user details for all admin users using admin client
    const userIds = (adminUsers || []).map(a => a.id);
    const grantedByIds = (adminUsers || []).map(a => a.granted_by).filter(Boolean);
    
    let usersMap = {};
    let grantedByMap = {};
    
    if (userIds.length > 0) {
      const { data: usersData } = await supabaseAdmin
        .from('users')
        .select('id, email, isActive, createdAt, firstName, lastName, metadata')
        .in('id', userIds);
      
      usersData?.forEach(u => {
        usersMap[u.id] = u;
      });
    }
    
    if (grantedByIds.length > 0) {
      const { data: grantedByData } = await supabaseAdmin
        .from('users')
        .select('id, email, firstName, lastName, metadata')
        .in('id', grantedByIds);
      
      grantedByData?.forEach(u => {
        grantedByMap[u.id] = u;
      });
    }
    
    // Transform the data to match the frontend expectations
    let transformedUsers = (adminUsers || []).map(admin => {
      const user = usersMap[admin.id] || {};
      const grantedByUser = admin.granted_by ? grantedByMap[admin.granted_by] : null;
      
      return {
        id: admin.id,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
        isActive: user.isActive,
        role: admin.admin_role,
        createdAt: user.createdAt,
        metadata: user.metadata || {},
        grantedBy: admin.granted_by,
        grantedByEmail: grantedByUser?.email || null,
        grantedByName: grantedByUser ? `${grantedByUser.firstName || ''} ${grantedByUser.lastName || ''}`.trim() : null,
        grantedAt: admin.granted_at
      };
    });
    
    // Apply active filter
    if (activeFilter && activeFilter !== 'all') {
      transformedUsers = transformedUsers.filter(u => 
        u.isActive === (activeFilter === 'true')
      );
    }
    
    // Apply search filter
    if (search) {
      const searchLower = search.toLowerCase();
      transformedUsers = transformedUsers.filter(user => {
        const email = user.email?.toLowerCase() || '';
        const role = user.role?.toLowerCase() || '';
        const firstName = user.firstName?.toLowerCase() || '';
        const lastName = user.lastName?.toLowerCase() || '';
        const fullName = `${firstName} ${lastName}`.trim();
        const grantedByEmail = user.grantedByEmail?.toLowerCase() || '';
        
        return email.includes(searchLower) || 
               role.includes(searchLower) || 
               firstName.includes(searchLower) ||
               lastName.includes(searchLower) ||
               fullName.includes(searchLower) ||
               grantedByEmail.includes(searchLower);
      });
    }
    
    // Apply email sorting if needed (after filtering)
    if (sortBy === 'email') {
      transformedUsers.sort((a, b) => {
        const emailA = a.email?.toLowerCase() || '';
        const emailB = b.email?.toLowerCase() || '';
        return ascending ? emailA.localeCompare(emailB) : emailB.localeCompare(emailA);
      });
    }
    
    // Return paginated response
    return NextResponse.json({
      data: transformedUsers,
      pagination: {
        page,
        limit,
        total: count || 0,
        totalPages: Math.ceil((count || 0) / limit)
      }
    });
  } catch (error) {
    return handleError(error, 'Users');
  }
}

/**
 * POST /api/users - Create a new platform admin via the SSO worker (Phase G/L7).
 * The account and its platform-org membership are created in sso-auth
 * (canonical); app-DB profile/shadow rows follow via sync. No Supabase-auth
 * or admin_users writes remain.
 */
export async function POST(request) {
  try {
    const { error } = await authenticateSSORequest(request, ['super_admin', 'admin']);
    if (error) return error;

    const body = await request.json();
    const { email, firstName, lastName } = body;
    const rawRole = body.role;
    const role = rawRole === 'platform_admin' ? 'rm_admin' : rawRole;

    if (!email || !firstName || !lastName || !role) {
      return NextResponse.json({
        success: false,
        error: 'Email, first name, last name, and role are required'
      }, { status: 400 });
    }

    if (!['super_admin', 'rm_admin'].includes(role)) {
      return NextResponse.json({
        success: false,
        error: 'Invalid role. Must be super_admin or rm_admin'
      }, { status: 400 });
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      return NextResponse.json({
        success: false,
        error: 'Invalid email format'
      }, { status: 400 });
    }

    let platformOrg;
    try { platformOrg = platformOrgId(); }
    catch {
      return NextResponse.json({ success: false, error: 'Platform organization is not configured' }, { status: 503 });
    }
    const { createSSOServiceClient } = await import('@/lib/sso-service-client');
    const sso = await createSSOServiceClient();

    let created;
    try {
      created = await sso.createMember({
        email,
        password: crypto.randomUUID(),
        role,
        org_id: platformOrg,
        user_metadata: { firstName, lastName, role: 'admin' },
      });
    } catch (createError) {
      console.error('Error creating admin user via SSO:', createError);
      return NextResponse.json({
        success: false,
        error: createError?.message || 'Failed to create admin user'
      }, { status: 500 });
    }

    const newUserId = created?.user_id;
    let emailError = null;
    try {
      const resetResult = await sso.forgotPassword({ email, correlationId: crypto.randomUUID() });
      if (resetResult && resetResult.kind && resetResult.kind !== 'succeeded' && resetResult.kind !== 'accepted') {
        emailError = resetResult.code || 'password reset request not accepted';
      }
    } catch (resetError) {
      emailError = resetError?.message || 'Failed to send password reset email';
    }

    if (emailError) {
      return NextResponse.json({
        success: true,
        message: `Admin user created successfully, but failed to send password reset email: ${emailError}. Please contact the user directly.`,
        data: { id: newUserId, email, role, firstName, lastName },
        emailError,
      });
    }

    return NextResponse.json({
      success: true,
      message: `Admin user created successfully. Password reset email sent to ${email}`,
      data: { id: newUserId, email, role, firstName, lastName }
    });

  } catch (error) {
    console.error('Error in POST /api/users:', error);
    return handleError(error, 'Create Admin User');
  }
}
