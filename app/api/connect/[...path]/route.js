import { NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { authenticateSSORequest } from '@/lib/middleware/sso-auth'

const SKILLPASSPORT_BASE =
  process.env.SKILLPASSPORT_API_URL ||
  process.env.NEXT_PUBLIC_SKILLPASSPORT_API_URL ||
  'http://127.0.0.1:8788'

const ALLOWED_ROLES = ['super_admin', 'platform_admin', 'rm_admin', 'sp2']

async function proxyConnect(request, context) {
  const { error } = await authenticateSSORequest(request, ALLOWED_ROLES)
  if (error) return error

  const cookieStore = await cookies()
  const ssoAccessToken =
    cookieStore.get('__Host-sso_access_token')?.value ||
    cookieStore.get('sso_access_token')?.value

  if (!ssoAccessToken) {
    return NextResponse.json(
      { success: false, error: { code: 'UNAUTHORIZED', message: 'Missing SSO access token.' } },
      { status: 401 }
    )
  }

  const { path = [] } = await context.params
  const subPath = Array.isArray(path) ? path.join('/') : String(path || '')
  const search = new URL(request.url).search
  const targetUrl = `${SKILLPASSPORT_BASE.replace(/\/+$/, '')}/api/connect/v1/${subPath}${search}`

  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${ssoAccessToken}`,
    'X-RM-CSRF': '1',
  }

  const method = request.method.toUpperCase()
  const body = method === 'GET' || method === 'HEAD' ? undefined : await request.text()

  const upstream = await fetch(targetUrl, { method, headers, body })
  const text = await upstream.text()

  return new NextResponse(text, {
    status: upstream.status,
    headers: { 'Content-Type': upstream.headers.get('Content-Type') || 'application/json' },
  })
}

export async function GET(request, context) {
  return proxyConnect(request, context)
}
export async function POST(request, context) {
  return proxyConnect(request, context)
}
export async function PATCH(request, context) {
  return proxyConnect(request, context)
}
export async function DELETE(request, context) {
  return proxyConnect(request, context)
}
