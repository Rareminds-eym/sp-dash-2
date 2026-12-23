import { cookies } from 'next/headers'
import { extractUserFromJWT, verifyJWT } from './jwt-utils'
import { supabaseAdmin } from './supabase-admin'
const isSecure = process.env.NODE_ENV === 'production'
const COOKIE_ACCESS = isSecure ? '__Host-sso_access_token' : 'sso_access_token'
/**
 * Resolves the SSO user from the access-token cookie. The dashboard never
 * reaches Supabase from the browser; data access uses `supabaseAdmin` on the
 * server after the caller has been authorized.
 *
 * @param {Request} [request] - API route request; omit in server components
 * @returns {Promise<{ user: object | null, error: Error | null }>}
 */
export async function getRequestUser(request = null) {
  const ssoToken = request
    ? parseCookieHeader(request.headers.get('cookie') || '')[COOKIE_ACCESS]
    : (await cookies()).get(COOKIE_ACCESS)?.value
  if (!ssoToken) return { user: null, error: new Error('No SSO token found') }
  const verification = await verifyJWT(ssoToken)
  if (!verification.valid) return { user: null, error: new Error('Invalid SSO token') }
  return { user: extractUserFromJWT(ssoToken), error: null }
}
/**
 * Helper function to parse cookie header string
 */
function parseCookieHeader(cookieHeader) {
  const cookies = {}
  if (!cookieHeader) return cookies

  cookieHeader.split(';').forEach(cookie => {
    const [name, ...rest] = cookie.split('=')
    if (name && rest.length > 0) {
      cookies[name.trim()] = rest.join('=').trim()
    }
  })

  return cookies
}


/**
 * Get user's role and entity information for authorization checks.
 * Uses supabaseAdmin to bypass RLS since the user is authenticated via SSO JWT.
 */
export async function getUserContext(user) {
  if (!user) return null

  // Fetch user details from users table using admin client to bypass RLS
  const { data: userData, error } = await supabaseAdmin
    .from('users')
    .select('id, email, firstName, lastName, isActive, metadata, organizationId')
    .eq('email', user.email)
    .maybeSingle()

  if (error || !userData) {
    console.error('Error fetching user context:', error)
    return null
  }

  // Fetch organization data if applicable
  let organizationData = null
  if (userData.organizationId) {
    const { data: orgData } = await supabaseAdmin
      .from('organizations')
      .select('id, name')
      .eq('id', userData.organizationId)
      .maybeSingle()
    organizationData = orgData
  }

  const userName = userData?.firstName && userData?.lastName
    ? `${userData.firstName} ${userData.lastName}`
    : user.user_metadata?.firstName && user.user_metadata?.lastName
      ? `${user.user_metadata.firstName} ${user.user_metadata.lastName}`
      : user.email.split('@')[0]

  return {
    id: userData.id,
    authId: user.id,
    email: userData.email,
    firstName: userData.firstName,
    lastName: userData.lastName,
    role: user.roles?.[0] || null,
    organizationId: userData.organizationId,
    organization: organizationData,
    isActive: userData.isActive,
    metadata: userData.metadata,
    name: userName
  }
}

/**
 * Get session with full user context.
 * This function is designed for server components (pages).
 * Uses SSO JWT and supabaseAdmin to construct the session.
 */
export async function getSession() {
  const cookieStore = await cookies()
  const ssoToken = cookieStore.get(COOKIE_ACCESS)?.value

  if (!ssoToken) return null

  const verification = await verifyJWT(ssoToken)
  if (!verification.valid) return null

  const jwtUser = extractUserFromJWT(ssoToken)
  if (!jwtUser) return null

  // Fetch user data from database bypassing RLS
  const { data: userData, error: userError } = await supabaseAdmin
    .from('users')
    .select('id, email, firstName, lastName, isActive, organizationId, createdAt, metadata')
    .eq('email', jwtUser.email)
    .maybeSingle()

  if (userError || !userData) {
    return {
      user: {
        id: jwtUser.id,
        email: jwtUser.email,
        firstName: '',
        lastName: '',
        name: jwtUser.email.split('@')[0],
        role: jwtUser.roles?.[0] || 'user',
        roles: jwtUser.roles || [],
      }
    }
  }

  let organizationData = null
  if (userData.organizationId) {
    const { data: orgData } = await supabaseAdmin
      .from('organizations')
      .select('id, name')
      .eq('id', userData.organizationId)
      .maybeSingle()
    organizationData = orgData
  }

  return {
    user: {
      id: userData.id,
      email: userData.email,
      firstName: userData.firstName,
      lastName: userData.lastName,
      name: `${userData.firstName} ${userData.lastName}`.trim() || jwtUser.email.split('@')[0],
      // Both `role` and `roles` come from the verified SSO JWT (authoritative
      // since the admin_users/users.role retirement, Phase G/L7).
      role: jwtUser.roles?.[0] || 'user',
      roles: jwtUser.roles || [],
      organizationId: userData.organizationId,
      organization: organizationData,
      isActive: userData.isActive,
    }
  }
}
