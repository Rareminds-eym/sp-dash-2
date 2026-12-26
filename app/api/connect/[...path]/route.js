import { NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { requirePlatformAdmin } from '@/lib/platform-admin'

const SKILLPASSPORT_BASE =
  process.env.SKILLPASSPORT_API_URL ||
  process.env.NEXT_PUBLIC_SKILLPASSPORT_API_URL ||
  (process.env.NODE_ENV === 'production' ? '' : 'http://127.0.0.1:8788')

const ALLOWED_ROLES = ['super_admin', 'platform_admin', 'rm_admin', 'sp2']
const EMPTY_BODY_STATUSES = new Set([204, 205, 304])

async function proxyConnect(request, context) {
  if (!SKILLPASSPORT_BASE) {
    return NextResponse.json(
      { success: false, error: { code: 'CONNECT_NOT_CONFIGURED', message: 'Connect API URL is not configured.' } },
      { status: 503 }
    )
  }

  const { error } = await requirePlatformAdmin(request, ALLOWED_ROLES)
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
  const rawSegments = Array.isArray(path) ? path : [String(path || '')]
  const segments = rawSegments.map((s) => String(s || ''))
  if (
    segments.some(
      (seg) =>
        !seg ||
        seg === '.' ||
        seg === '..' ||
        seg.includes('/') ||
        seg.includes('\\') ||
        /%2f|%5c/i.test(seg)
    )
  ) {
    return NextResponse.json(
      { success: false, error: { code: 'BAD_REQUEST', message: 'Invalid Connect path.' } },
      { status: 400 }
    )
  }

  const subPath = segments.join('/')
  const search = new URL(request.url).search
  const targetUrl = `${SKILLPASSPORT_BASE.replace(/\/+$/, '')}/api/connect/v1/${subPath}${search}`

  let parsedTarget
  try {
    parsedTarget = new URL(targetUrl)
  } catch {
    return NextResponse.json(
      { success: false, error: { code: 'BAD_REQUEST', message: 'Invalid Connect target URL.' } },
      { status: 400 }
    )
  }
  if (!parsedTarget.pathname.startsWith('/api/connect/v1/')) {
    return NextResponse.json(
      { success: false, error: { code: 'BAD_REQUEST', message: 'Invalid Connect path.' } },
      { status: 400 }
    )
  }

  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${ssoAccessToken}`,
    'X-RM-CSRF': '1',
  }

  const method = request.method.toUpperCase()
  const body = method === 'GET' || method === 'HEAD' ? undefined : await request.text()

  let upstream
  let text = ''
  try {
    upstream = await fetch(parsedTarget.toString(), {
      method,
      headers,
      body,
      redirect: 'manual',
      signal: AbortSignal.timeout(30_000),
    })
    if (EMPTY_BODY_STATUSES.has(upstream.status)) {
      return new NextResponse(null, {
        status: upstream.status,
        headers: { 'Cache-Control': 'private, no-store' },
      })
    }
    text = await upstream.text()
  } catch {
    return NextResponse.json(
      { success: false, error: { code: 'UPSTREAM_ERROR', message: 'Failed to reach Connect service.' } },
      { status: 502 }
    )
  }

  if (method === 'POST' && subPath.endsWith('/join') && upstream.ok) {
    try {
      const parsed = JSON.parse(text)
      if (parsed && parsed.data && typeof parsed.data === 'object') {
        parsed.data.roomUiBaseUrl = parsedTarget.origin
        text = JSON.stringify(parsed)
      }
    } catch {
      // Keep original response text if not JSON
    }
  }

  return new NextResponse(text, {
    status: upstream.status,
    headers: {
      'Content-Type': upstream.headers.get('Content-Type') || 'application/json',
      'Cache-Control': 'private, no-store',
    },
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
