import 'jsr:@supabase/functions-js/edge-runtime.d.ts'

const FUNCTION_NAME = 'exercise-api'
const UPSTREAM_BASE = 'https://api.exerciseapi.dev/v1'
const PAGES_ORIGIN = 'https://terexeret.github.io'
const MAX_LIMIT = 20
const UPSTREAM_TIMEOUT_MS = 20_000
const EXERCISE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,199}$/

const EXACT_PATHS = new Set([
  'health',
  'exercises',
  'muscles',
  'equipment',
  'categories',
])

const CORS_ALLOW_HEADERS = 'authorization, apikey, content-type, x-client-info'
const CORS_ALLOW_METHODS = 'GET, OPTIONS'
const RATE_LIMIT_HEADERS = [
  'retry-after',
  'x-ratelimit-limit',
  'x-ratelimit-remaining',
  'x-ratelimit-reset',
] as const

type ErrorBody = { error: { code: string; message: string } }

function jsonError(status: number, code: string, message: string, extra?: HeadersInit): Response {
  const body: ErrorBody = { error: { code, message } }
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...Object.fromEntries(new Headers(extra).entries()),
    },
  })
}

function isAllowedOrigin(origin: string): boolean {
  if (origin === PAGES_ORIGIN) return true
  try {
    const url = new URL(origin)
    if (url.protocol !== 'http:') return false
    return url.hostname === 'localhost' || url.hostname === '127.0.0.1'
  } catch {
    return false
  }
}

function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('Origin') ?? ''
  const headers: Record<string, string> = {
    Vary: 'Origin',
    'Access-Control-Allow-Methods': CORS_ALLOW_METHODS,
    'Access-Control-Allow-Headers': CORS_ALLOW_HEADERS,
    'Access-Control-Max-Age': '86400',
  }
  if (origin && isAllowedOrigin(origin)) {
    headers['Access-Control-Allow-Origin'] = origin
    headers['Access-Control-Allow-Credentials'] = 'true'
  }
  return headers
}

function withCors(req: Request, res: Response): Response {
  const next = new Headers(res.headers)
  for (const [key, value] of Object.entries(corsHeaders(req))) {
    next.set(key, value)
  }
  return new Response(res.body, { status: res.status, headers: next })
}

function remainingPath(pathname: string): string {
  const parts = pathname.split('/').filter(Boolean)
  const idx = parts.lastIndexOf(FUNCTION_NAME)
  const rest = idx === -1 ? parts : parts.slice(idx + 1)
  return rest.join('/')
}

function isAllowedPath(rest: string): boolean {
  const trimmed = rest.replace(/^\/+|\/+$/g, '')
  if (!trimmed) return false
  if (EXACT_PATHS.has(trimmed)) return true
  const parts = trimmed.split('/')
  if (parts.length !== 2 || parts[0] !== 'exercises') return false
  let id = parts[1]
  try {
    id = decodeURIComponent(id)
  } catch {
    return false
  }
  if (!id || id === '.' || id === '..' || id.includes('/') || id.includes('\\')) return false
  return EXERCISE_ID_RE.test(id)
}

function clampQuery(search: string): string {
  const params = new URLSearchParams(search)
  const raw = params.get('limit')
  if (raw != null && raw !== '') {
    const n = Number(raw)
    if (Number.isFinite(n) && n > MAX_LIMIT) params.set('limit', String(MAX_LIMIT))
  }
  const qs = params.toString()
  return qs ? `?${qs}` : ''
}

function copyUpstreamHeaders(upstream: Response, status: number): Headers {
  const headers = new Headers()
  const contentType = upstream.headers.get('content-type')
  headers.set('Content-Type', contentType || 'application/json; charset=utf-8')
  for (const name of RATE_LIMIT_HEADERS) {
    if (name === 'retry-after' && status !== 429) continue
    const value = upstream.headers.get(name)
    if (value) headers.set(name, value)
  }
  return headers
}

Deno.serve(async (req) => {
  const cors = corsHeaders(req)

  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: cors })
  }

  if (req.method !== 'GET') {
    return withCors(
      req,
      jsonError(405, 'METHOD_NOT_ALLOWED', 'Solo GET', { Allow: CORS_ALLOW_METHODS }),
    )
  }

  const url = new URL(req.url)
  const rest = remainingPath(url.pathname)
  if (!isAllowedPath(rest)) {
    return withCors(
      req,
      jsonError(404, 'PATH_NOT_ALLOWED', 'Path no permitido por el proxy'),
    )
  }

  // Proxy sin uso en la app: no comparte la key de exercise-sync, para que nadie gaste su cupo Free.
  const apiKey = Deno.env.get('EXERCISEAPI_PROXY_KEY')?.trim() ?? ''
  if (!apiKey) {
    return withCors(
      req,
      jsonError(401, 'MISSING_SECRET', 'El proxy no tiene configurada la clave de Exercise API'),
    )
  }

  const trimmed = rest.replace(/^\/+|\/+$/g, '')
  const query = clampQuery(url.search.startsWith('?') ? url.search.slice(1) : url.search)
  const upstreamUrl = `${UPSTREAM_BASE}/${trimmed}${query}`

  let upstream: Response
  try {
    upstream = await fetch(upstreamUrl, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'X-API-Key': apiKey,
      },
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    })
  } catch {
    return withCors(
      req,
      jsonError(502, 'UPSTREAM_UNAVAILABLE', 'No se pudo contactar Exercise API'),
    )
  }

  const headers = copyUpstreamHeaders(upstream, upstream.status)
  return withCors(req, new Response(upstream.body, { status: upstream.status, headers }))
})
