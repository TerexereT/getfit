/** Cliente Exercise API vía proxy Supabase. Cache hit no debe contar cupo (Fase 6d). */

import { SUPABASE_URL, SUPABASE_ANON_KEY } from './supabase.public.js'
import { pickBestMatch, resolveLookup } from './exerciseMatch.js'
import {
  cacheKeyDetail,
  cacheKeyRef,
  cacheKeySearch,
  createExerciseCache,
} from './exerciseCache.js'

export const EXERCISE_API_MAX_LIMIT = 20
export const EXERCISE_API_FUNCTION = 'exercise-api'
export const EXERCISE_API_RETRY_STORAGE_KEY = 'getfit.exerciseApi.retryAfter.v1'

const EXACT_PATHS = new Set(['health', 'exercises', 'muscles', 'equipment', 'categories'])
const EXERCISE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,199}$/

const STATUS_CODES = {
  400: 'INVALID_PARAMETER',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  429: 'RATE_LIMIT_EXCEEDED',
  500: 'INTERNAL_ERROR',
  502: 'UPSTREAM_UNAVAILABLE',
  503: 'UPSTREAM_UNAVAILABLE',
}

function nonEmptyString(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : ''
}

function defaultStorage() {
  try {
    if (typeof localStorage !== 'undefined' && localStorage && typeof localStorage.getItem === 'function') {
      return localStorage
    }
  } catch {
    return null
  }
  return null
}

function globalFetch(...args) {
  if (typeof globalThis.fetch === 'function') return globalThis.fetch(...args)
  return Promise.reject(new Error('fetch no disponible'))
}

export function hasExerciseApiConfig(url = SUPABASE_URL, anon = SUPABASE_ANON_KEY) {
  return typeof url === 'string' && url.trim() !== '' && typeof anon === 'string' && anon.trim() !== ''
}

export function clampLimit(limit, max = EXERCISE_API_MAX_LIMIT) {
  const cap = Number.isFinite(max) && max > 0 ? Math.floor(max) : EXERCISE_API_MAX_LIMIT
  const n = Number(limit)
  if (!Number.isFinite(n) || n <= 0) return cap
  return Math.min(Math.floor(n), cap)
}

/** Retry-After en segundos (entero o fecha HTTP). */
export function parseRetryAfter(value, now = Date.now()) {
  if (value == null || value === '') return null
  const raw = String(value).trim()
  if (!raw) return null
  if (/^\d+(\.\d+)?$/.test(raw)) return Math.max(0, Number(raw))
  const ms = Date.parse(raw)
  if (Number.isNaN(ms)) return null
  return Math.max(0, (ms - now) / 1000)
}

export function isAllowedExercisePath(path) {
  const trimmed = String(path || '').replace(/^\/+|\/+$/g, '')
  if (!trimmed) return false
  if (EXACT_PATHS.has(trimmed)) return true
  const parts = trimmed.split('/')
  if (parts.length !== 2 || parts[0] !== 'exercises') return false
  return EXERCISE_ID_RE.test(parts[1])
}

export function normalizeSearchParams(params = {}) {
  const out = {}
  const q = nonEmptyString(params.q).slice(0, 200)
  if (q) out.q = q
  for (const key of ['category', 'muscle', 'equipment', 'level', 'force', 'mechanic']) {
    const value = nonEmptyString(params[key])
    if (value) out[key] = value
  }
  if (params.hasVideo === true || params.hasVideo === 'true') out.hasVideo = 'true'
  else if (params.hasVideo === false || params.hasVideo === 'false') out.hasVideo = 'false'
  if (params.random === true || params.random === 'true') out.random = 'true'
  out.limit = String(clampLimit(params.limit))
  const offset = Number(params.offset)
  if (Number.isFinite(offset) && offset > 0) out.offset = String(Math.floor(offset))
  return out
}

export function exerciseProxyUrl(path, query, url = SUPABASE_URL) {
  const base = nonEmptyString(url).replace(/\/+$/, '')
  const rest = String(path || '').replace(/^\/+|\/+$/g, '')
  const origin = `${base}/functions/v1/${EXERCISE_API_FUNCTION}/${rest}`
  if (!query) return origin
  const sp = query instanceof URLSearchParams ? query : new URLSearchParams(query)
  const qs = sp.toString()
  return qs ? `${origin}?${qs}` : origin
}

export function exerciseAuthHeaders(anon = SUPABASE_ANON_KEY) {
  const key = nonEmptyString(anon)
  return {
    Accept: 'application/json',
    Authorization: `Bearer ${key}`,
    apikey: key,
  }
}

function resultMeta({ cacheHit, fromNetwork, stale = false }) {
  const hit = Boolean(cacheHit)
  const net = Boolean(fromNetwork)
  return {
    cacheHit: hit,
    fromNetwork: net,
    stale: Boolean(stale),
    /** Fase 6d: contar cupo solo si hubo red y el data no salió del cache. */
    quotaCounts: !hit && net,
  }
}

function fail(code, message, status, extra = {}) {
  const retryAfter = extra.retryAfter == null ? null : extra.retryAfter
  const retryAfterMs = retryAfter == null ? null : Math.round(retryAfter * 1000)
  return {
    ok: false,
    data: undefined,
    error: {
      code,
      message,
      status: status || 0,
      hint: extra.hint || '',
      details: extra.details && typeof extra.details === 'object' ? extra.details : {},
      retryAfter,
      retryAfterMs,
      upgradeUrl: extra.upgradeUrl || extra.details?.upgrade_url || '',
    },
    ...resultMeta({
      cacheHit: false,
      fromNetwork: extra.fromNetwork !== false,
      stale: false,
    }),
  }
}

/**
 * Tipado: 429 + Retry-After, 404 NOT_FOUND, 401 (MISSING_SECRET / INVALID_API_KEY / UNAUTHORIZED).
 */
export function handleApiError(response, body, { now = Date.now(), fromNetwork = true } = {}) {
  const status = Number(response?.status) || 0
  const err = body && typeof body === 'object' ? body.error : null
  const fromBody = nonEmptyString(err?.code)
  let code = fromBody || STATUS_CODES[status] || 'UPSTREAM_ERROR'
  if (status === 401 && !fromBody) code = 'UNAUTHORIZED'
  const headerRetry = typeof response?.headers?.get === 'function'
    ? response.headers.get('Retry-After')
    : (response?.headers?.['Retry-After'] || response?.headers?.['retry-after'])
  const retryAfter = parseRetryAfter(headerRetry, now)
  const details = err?.details && typeof err.details === 'object' ? err.details : {}
  const message = nonEmptyString(err?.message)
    || (status === 429 ? 'Límite de la API superado' : '')
    || (status === 404 ? 'Ejercicio no encontrado' : '')
    || (status === 401 ? 'No autorizado' : '')
    || `Error ${status || 'de red'}`
  return fail(code, message, status, {
    hint: nonEmptyString(err?.hint),
    details,
    retryAfter,
    upgradeUrl: details.upgrade_url,
    fromNetwork,
  })
}

/** Solo filas con cuerpo de ficha (instrucciones/media/overview). La fila de
 * `gf_catalog_search` es un resumen: no debe tapar `detail:` ni saltar el RPC. */
function isRichExerciseDetail(row) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return false
  return Array.isArray(row.instructions)
    || Array.isArray(row.videos)
    || Array.isArray(row.images)
    || typeof row.overview === 'string'
}

function rememberSearchHits(cache, envelope) {
  const rows = Array.isArray(envelope?.data) ? envelope.data : []
  for (const row of rows) {
    const id = nonEmptyString(row?.id)
    if (!id || !isRichExerciseDetail(row)) continue
    cache.set(cacheKeyDetail(id), row)
  }
}

export function createExerciseApi({
  storage = defaultStorage(),
  fetch: fetchFn = globalFetch,
  now = () => Date.now(),
  url = SUPABASE_URL,
  anon = SUPABASE_ANON_KEY,
  cache,
  ttlMs,
  transport,
} = {}) {
  const exerciseCache = cache || createExerciseCache({ storage, now, ttlMs })
  let blockedUntil = 0

  function readBlock() {
    if (blockedUntil > 0) return blockedUntil
    if (!storage || typeof storage.getItem !== 'function') return 0
    const n = Number(storage.getItem(EXERCISE_API_RETRY_STORAGE_KEY))
    blockedUntil = Number.isFinite(n) && n > 0 ? n : 0
    return blockedUntil
  }

  function writeBlock(until) {
    blockedUntil = until
    if (!storage || typeof storage.setItem !== 'function') return
    try {
      if (until > 0) storage.setItem(EXERCISE_API_RETRY_STORAGE_KEY, String(until))
      else storage.removeItem(EXERCISE_API_RETRY_STORAGE_KEY)
    } catch {
      /* ignore */
    }
  }

  function remainingRetrySec() {
    const until = readBlock()
    const left = until - now()
    return left > 0 ? left / 1000 : 0
  }

  function honorRetryAfter(seconds) {
    if (seconds == null || !Number.isFinite(seconds) || seconds <= 0) return
    writeBlock(now() + seconds * 1000)
  }

  async function request(path, query) {
    if (typeof transport === 'function') {
      try {
        const result = await transport(path, query)
        if (!result || typeof result !== 'object') {
          return {
            ...fail('CATALOG_ERROR', 'Respuesta vacía del catálogo', 0, { fromNetwork: true }),
            quotaCounts: false,
          }
        }
        return { ...result, quotaCounts: false }
      } catch {
        return {
          ...fail('NETWORK_ERROR', 'Sin red. No se pudo leer el catálogo.', 0, { fromNetwork: true }),
          quotaCounts: false,
        }
      }
    }
    if (!hasExerciseApiConfig(url, anon)) {
      return fail('MISSING_CONFIG', 'Faltan la URL y la anon key de Supabase.', 401, { fromNetwork: false })
    }
    const rest = String(path || '').replace(/^\/+|\/+$/g, '')
    if (!isAllowedExercisePath(rest)) {
      return fail('PATH_NOT_ALLOWED', 'Path no permitido por el proxy', 404, { fromNetwork: false })
    }
    const wait = remainingRetrySec()
    if (wait > 0) {
      return fail('RATE_LIMIT_EXCEEDED', 'Rate limit activo; honor Retry-After', 429, {
        retryAfter: wait,
        hint: `Esperá ${Math.ceil(wait)}s antes de reintentar.`,
        fromNetwork: false,
      })
    }
    const target = exerciseProxyUrl(rest, query, url)
    let response
    try {
      response = await fetchFn(target, {
        method: 'GET',
        headers: exerciseAuthHeaders(anon),
      })
    } catch {
      return fail('NETWORK_ERROR', 'Sin red. No se pudo contactar el proxy.', 0, { fromNetwork: true })
    }
    let body = null
    let text = ''
    try {
      text = await response.text()
      if (text) body = JSON.parse(text)
    } catch {
      body = text ? { raw: text } : null
    }
    if (response.status === 429) {
      const typed = handleApiError(response, body, { now: now(), fromNetwork: true })
      honorRetryAfter(typed.error.retryAfter)
      return typed
    }
    if (!response.ok) {
      return handleApiError(response, body, { now: now(), fromNetwork: true })
    }
    return {
      ok: true,
      data: body,
      error: undefined,
      ...resultMeta({ cacheHit: false, fromNetwork: true }),
    }
  }

  async function cachedFetch(key, loader) {
    const hit = key ? exerciseCache.get(key) : null
    if (hit?.fresh) {
      return {
        ok: true,
        data: hit.value,
        error: undefined,
        ...resultMeta({ cacheHit: true, fromNetwork: false, stale: false }),
      }
    }
    if (hit?.stale) {
      const revalidate = Promise.resolve()
        .then(() => loader())
        .then((result) => {
          if (result?.ok) exerciseCache.set(key, result.data)
          return result
        })
        .catch(() => null)
      return {
        ok: true,
        data: hit.value,
        error: undefined,
        revalidate,
        ...resultMeta({ cacheHit: true, fromNetwork: true, stale: true }),
      }
    }
    const result = await loader()
    if (result?.ok && key) exerciseCache.set(key, result.data)
    return result
  }

  async function search(params = {}) {
    const query = normalizeSearchParams(params)
    const key = cacheKeySearch(query)
    return cachedFetch(key, async () => {
      const result = await request('exercises', query)
      if (result.ok) rememberSearchHits(exerciseCache, result.data)
      return result
    })
  }

  async function getExercise(id) {
    const trimmed = nonEmptyString(id)
    if (!trimmed) {
      return fail('INVALID_PARAMETER', 'Falta el id del ejercicio', 400, { fromNetwork: false })
    }
    if (!EXERCISE_ID_RE.test(trimmed)) {
      return fail('INVALID_PARAMETER', 'Id de ejercicio inválido', 400, { fromNetwork: false })
    }
    const key = cacheKeyDetail(trimmed)
    return cachedFetch(key, async () => {
      const result = await request(`exercises/${trimmed}`)
      if (!result.ok) return result
      const payload = result.data
      const exercise = payload && typeof payload === 'object' && payload.data && typeof payload.data === 'object' && !Array.isArray(payload.data)
        ? payload.data
        : payload
      return { ...result, data: exercise }
    })
  }

  async function health() {
    return request('health')
  }

  async function listMuscles() {
    return cachedFetch('search:path=muscles', () => request('muscles'))
  }

  async function listEquipment() {
    return cachedFetch('search:path=equipment', () => request('equipment'))
  }

  async function listCategories() {
    return cachedFetch('search:path=categories', () => request('categories'))
  }

  function sourceStoredAt(lookup) {
    if (lookup.method === 'provider') {
      const id = lookup.providerId || lookup.query
      return exerciseCache.get(cacheKeyDetail(id))?.storedAt
    }
    return exerciseCache.get(cacheKeySearch(normalizeSearchParams({
      q: lookup.query,
      limit: EXERCISE_API_MAX_LIMIT,
    })))?.storedAt
  }

  /** `ref:` con now() si hubo red y no es cache hit. En hit/SWR hereda storedAt del origen. */
  function persistRef(refKey, result, lookup) {
    if (!refKey || !result?.ok || result.data == null) return
    if (result.fromNetwork && !result.cacheHit) {
      exerciseCache.set(refKey, result.data)
      return
    }
    if (!result.cacheHit) return
    const storedAt = sourceStoredAt(lookup)
    if (typeof storedAt !== 'number' || !Number.isFinite(storedAt)) return
    exerciseCache.set(refKey, result.data, { storedAt })
  }

  async function resolveFromLookup(lookup) {
    if (lookup.method === 'provider') {
      return getExercise(lookup.providerId || lookup.query)
    }
    const found = await search({ q: lookup.query, limit: EXERCISE_API_MAX_LIMIT })
    if (!found.ok) return found
    const rows = Array.isArray(found.data?.data) ? found.data.data : []
    const pick = pickBestMatch(rows, lookup)
    return { ...found, data: pick }
  }

  /** Espera el revalidate anidado (detail/search) para refrescar `ref:` de verdad. */
  async function resolveFresh(lookup) {
    const result = await resolveFromLookup(lookup)
    if (!(result?.ok && result.stale && result.revalidate)) return result
    const next = await result.revalidate
    if (!next?.ok) return result
    if (lookup.method === 'provider') return next
    const rows = Array.isArray(next.data?.data) ? next.data.data : []
    const pick = pickBestMatch(rows, lookup)
    return { ...next, data: pick }
  }

  /**
   * Lookup local → detail (si hay provider id) o search + pickBestMatch.
   * Clave `ref:` para reabrir sin red; no rejuvenace TTL en cache hit.
   */
  async function getByLocal(local) {
    const lookup = resolveLookup(local)
    const refKey = cacheKeyRef(lookup)
    if (lookup.method === 'none' || !lookup.query) {
      return fail('NO_LOOKUP', 'No hay nombre ni ref para buscar', 400, { fromNetwork: false })
    }
    const refHit = refKey ? exerciseCache.get(refKey) : null
    if (refHit?.fresh) {
      return {
        ok: true,
        data: refHit.value,
        error: undefined,
        lookup,
        ...resultMeta({ cacheHit: true, fromNetwork: false, stale: false }),
      }
    }
    if (refHit?.stale) {
      const revalidate = Promise.resolve()
        .then(() => resolveFresh(lookup))
        .then((result) => {
          persistRef(refKey, result, lookup)
          return result ? { ...result, lookup } : result
        })
        .catch(() => null)
      return {
        ok: true,
        data: refHit.value,
        error: undefined,
        lookup,
        revalidate,
        ...resultMeta({ cacheHit: true, fromNetwork: true, stale: true }),
      }
    }
    const result = await resolveFromLookup(lookup)
    persistRef(refKey, result, lookup)
    return { ...result, lookup }
  }

  return {
    cache: exerciseCache,
    clampLimit,
    search,
    getExercise,
    getByLocal,
    health,
    listMuscles,
    listEquipment,
    listCategories,
    remainingRetrySec,
  }
}

let defaultApi = null

export function getExerciseApi(opts) {
  if (opts && typeof opts === 'object' && Object.keys(opts).length) {
    return createExerciseApi(opts)
  }
  if (!defaultApi) defaultApi = createExerciseApi()
  return defaultApi
}

export function resetExerciseApi() {
  defaultApi = null
}

export function searchExercises(params, opts) {
  return getExerciseApi(opts).search(params)
}

export function getExercise(id, opts) {
  return getExerciseApi(opts).getExercise(id)
}

export function getExerciseByLocal(local, opts) {
  return getExerciseApi(opts).getByLocal(local)
}
