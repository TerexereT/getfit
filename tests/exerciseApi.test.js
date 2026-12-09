import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../src/supabase.public.js'
import { EXERCISE_CACHE_TTL_MS, cacheKeyRef } from '../src/exerciseCache.js'
import { EXERCISE_REF_SCHEMA, EXERCISEAPI_PROVIDER } from '../src/exerciseMatch.js'
import {
  EXERCISE_API_MAX_LIMIT,
  clampLimit,
  createExerciseApi,
  exerciseAuthHeaders,
  exerciseProxyUrl,
  handleApiError,
  normalizeSearchParams,
  parseRetryAfter,
} from '../src/exerciseApi.js'

function memory(initial = {}) {
  const data = new Map(Object.entries(initial))
  return {
    getItem(key) {
      return data.has(key) ? data.get(key) : null
    },
    setItem(key, value) {
      data.set(key, String(value))
    },
    removeItem(key) {
      data.delete(key)
    },
  }
}

function jsonResponse(status, body, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  })
}

const pullup = {
  id: 'Assisted_Pull_Up',
  name: 'Assisted Pull-up',
  canonicalName: 'assisted pull-up',
}

test('clampLimit topea en 20', () => {
  assert.equal(EXERCISE_API_MAX_LIMIT, 20)
  assert.equal(clampLimit(100), 20)
  assert.equal(clampLimit(20), 20)
  assert.equal(clampLimit(5), 5)
  assert.equal(clampLimit(undefined), 20)
  assert.equal(normalizeSearchParams({ q: 'pullup', limit: 100 }).limit, '20')
})

test('search 200 cachea y el segundo llamado es cache hit', async () => {
  const calls = []
  const fetch = async (url, init) => {
    calls.push({ url: String(url), init })
    return jsonResponse(200, { data: [pullup], total: null, limit: 20, offset: 0 })
  }
  const api = createExerciseApi({ storage: memory(), fetch })
  const first = await api.search({ q: 'pullup', limit: 10 })
  assert.equal(first.ok, true)
  assert.equal(first.cacheHit, false)
  assert.equal(first.fromNetwork, true)
  assert.equal(first.quotaCounts, true)
  assert.equal(first.stale, false)
  assert.equal(first.data.data[0].id, 'Assisted_Pull_Up')
  assert.equal(calls.length, 1)
  assert.match(calls[0].url, /\/functions\/v1\/exercise-api\/exercises\?/)
  assert.match(calls[0].url, /q=pullup/)
  assert.equal(calls[0].init.headers.Authorization, `Bearer ${SUPABASE_ANON_KEY}`)
  assert.equal(calls[0].init.headers.apikey, SUPABASE_ANON_KEY)
  assert.ok(calls[0].url.startsWith(SUPABASE_URL))

  const second = await api.search({ q: 'pullup', limit: 10 })
  assert.equal(second.ok, true)
  assert.equal(second.cacheHit, true)
  assert.equal(second.fromNetwork, false)
  assert.equal(second.quotaCounts, false)
  assert.equal(second.data.data[0].name, 'Assisted Pull-up')
  assert.equal(calls.length, 1)
})

test('detail cache hit no dispara fetch', async () => {
  const calls = []
  const fetch = async (url) => {
    calls.push(String(url))
    return jsonResponse(200, { data: pullup })
  }
  const api = createExerciseApi({ storage: memory(), fetch })
  const first = await api.getExercise('Assisted_Pull_Up')
  assert.equal(first.ok, true)
  assert.equal(first.cacheHit, false)
  assert.equal(first.quotaCounts, true)
  assert.equal(first.data.id, 'Assisted_Pull_Up')
  assert.equal(calls.length, 1)
  assert.match(calls[0], /\/exercise-api\/exercises\/Assisted_Pull_Up$/)

  const second = await api.getExercise('Assisted_Pull_Up')
  assert.equal(second.ok, true)
  assert.equal(second.cacheHit, true)
  assert.equal(second.fromNetwork, false)
  assert.equal(second.quotaCounts, false)
  assert.equal(second.data.name, 'Assisted Pull-up')
  assert.equal(calls.length, 1)
})

test('limit 100 se clampéa a 20 en el request', async () => {
  const calls = []
  const fetch = async (url) => {
    calls.push(String(url))
    return jsonResponse(200, { data: [], total: 0, limit: 20, offset: 0 })
  }
  const api = createExerciseApi({ storage: memory(), fetch })
  const result = await api.search({ q: 'bench', limit: 100 })
  assert.equal(result.ok, true)
  assert.equal(calls.length, 1)
  assert.match(calls[0], /limit=20/)
  assert.ok(!calls[0].includes('limit=100'))
})

test('429 RATE_LIMIT_EXCEEDED honra Retry-After', async () => {
  const calls = []
  const fetch = async () => {
    calls.push(1)
    return jsonResponse(
      429,
      {
        error: {
          code: 'RATE_LIMIT_EXCEEDED',
          message: 'Per-minute rate limit exceeded (60/min). Slow down.',
          hint: 'Wait 32s or upgrade your plan for a higher per-minute limit.',
          details: {
            upgrade_url: 'https://exerciseapi.dev/dashboard/billing',
            current_tier: 'free',
          },
        },
      },
      { 'Retry-After': '32' },
    )
  }
  const api = createExerciseApi({ storage: memory(), fetch, now: () => 1_000_000 })
  const first = await api.search({ q: 'pullup' })
  assert.equal(first.ok, false)
  assert.equal(first.error.code, 'RATE_LIMIT_EXCEEDED')
  assert.equal(first.error.status, 429)
  assert.equal(first.error.retryAfter, 32)
  assert.equal(first.error.retryAfterMs, 32_000)
  assert.equal(first.error.upgradeUrl, 'https://exerciseapi.dev/dashboard/billing')
  assert.equal(first.cacheHit, false)
  assert.equal(first.quotaCounts, true)
  assert.equal(calls.length, 1)

  const second = await api.search({ q: 'pullup' })
  assert.equal(second.ok, false)
  assert.equal(second.error.code, 'RATE_LIMIT_EXCEEDED')
  assert.equal(second.fromNetwork, false)
  assert.equal(second.quotaCounts, false)
  assert.equal(calls.length, 1)
})

test('handleApiError tipa 404 y 401', () => {
  const notFound = handleApiError(
    new Response('{}', { status: 404 }),
    { error: { code: 'NOT_FOUND', message: 'Exercise not found: missing', hint: 'Buscá por nombre' } },
  )
  assert.equal(notFound.ok, false)
  assert.equal(notFound.error.code, 'NOT_FOUND')
  assert.equal(notFound.error.status, 404)

  const missingSecret = handleApiError(
    new Response('{}', { status: 401 }),
    { error: { code: 'MISSING_SECRET', message: 'El proxy no tiene configurada la clave de Exercise API' } },
  )
  assert.equal(missingSecret.error.code, 'MISSING_SECRET')
  assert.equal(missingSecret.error.status, 401)

  const unauthorized = handleApiError(new Response('{}', { status: 401 }), {})
  assert.equal(unauthorized.error.code, 'UNAUTHORIZED')
})

test('getByLocal no rejuvenace TTL de ref en cache hit; stale revalida', async () => {
  let clock = 0
  const calls = []
  const fetch = async (url) => {
    calls.push(String(url))
    return jsonResponse(200, { data: pullup })
  }
  const api = createExerciseApi({ storage: memory(), fetch, now: () => clock })
  const local = {
    id: 'assisted-pullup',
    name: 'Dominada asistida',
    exerciseRef: {
      schema: EXERCISE_REF_SCHEMA,
      localId: 'assisted-pullup',
      localName: 'Dominada asistida',
      canonicalName: 'assisted pull-up',
      providers: {
        [EXERCISEAPI_PROVIDER]: {
          id: 'Assisted_Pull_Up',
          name: 'Assisted Pull-up',
          matchedAt: '2026-11-29T15:30:00.000Z',
          matchMethod: 'search',
        },
      },
    },
  }
  const refKey = cacheKeyRef({
    method: 'provider',
    providerId: 'Assisted_Pull_Up',
    query: 'Assisted_Pull_Up',
  })

  clock = 0
  const primed = await api.getExercise('Assisted_Pull_Up')
  assert.equal(primed.ok, true)
  assert.equal(primed.cacheHit, false)
  assert.equal(calls.length, 1)

  clock = EXERCISE_CACHE_TTL_MS - 1
  const hit = await api.getByLocal(local)
  assert.equal(hit.ok, true)
  assert.equal(hit.cacheHit, true)
  assert.equal(hit.fromNetwork, false)
  assert.equal(hit.quotaCounts, false)
  assert.equal(hit.stale, false)
  assert.equal(calls.length, 1)
  const refAtHit = api.cache.get(refKey)
  assert.ok(refAtHit)
  assert.equal(refAtHit.storedAt, 0)
  assert.equal(refAtHit.fresh, true)

  clock = EXERCISE_CACHE_TTL_MS + 1
  const stale = await api.getByLocal(local)
  assert.equal(stale.ok, true)
  assert.equal(stale.cacheHit, true)
  assert.equal(stale.stale, true)
  assert.equal(stale.fromNetwork, true)
  assert.equal(stale.quotaCounts, false)
  assert.equal(typeof stale.revalidate?.then, 'function')
  const refWhileStale = api.cache.get(refKey)
  assert.equal(refWhileStale.stale, true)
  assert.equal(refWhileStale.storedAt, 0)
  await stale.revalidate
  assert.ok(calls.length >= 2)
  const refAfter = api.cache.get(refKey)
  assert.equal(refAfter.fresh, true)
  assert.equal(refAfter.storedAt, EXERCISE_CACHE_TTL_MS + 1)
})

test('transport reemplaza al proxy y apaga el cupo', async () => {
  const calls = []
  const fetch = async () => {
    throw new Error('el proxy no debería llamarse')
  }
  const transport = async (path, query) => {
    calls.push({ path, query })
    return {
      ok: true,
      data: { data: [pullup], total: 1 },
      fromNetwork: true,
      cacheHit: false,
      quotaCounts: true,
    }
  }
  const api = createExerciseApi({ storage: memory(), fetch, transport })
  const result = await api.search({ q: 'pullup', limit: 10 })
  assert.equal(result.ok, true)
  assert.equal(result.quotaCounts, false)
  assert.equal(result.fromNetwork, true)
  assert.equal(result.cacheHit, false)
  assert.equal(result.data.data[0].id, 'Assisted_Pull_Up')
  assert.equal(calls.length, 1)
  assert.equal(calls[0].path, 'exercises')
  assert.equal(calls[0].query.q, 'pullup')
  assert.equal(calls[0].query.limit, '10')
})

test('persistRef escribe con now() si hubo red aunque quotaCounts sea false', async () => {
  let clock = 50
  const calls = []
  const transport = async (path) => {
    calls.push(String(path))
    return {
      ok: true,
      data: { data: pullup },
      fromNetwork: true,
      cacheHit: false,
      quotaCounts: false,
    }
  }
  const api = createExerciseApi({
    storage: memory(),
    transport,
    now: () => clock,
    fetch: async () => { throw new Error('el proxy no debería llamarse') },
  })
  const local = {
    id: 'assisted-pullup',
    name: 'Dominada asistida',
    exerciseRef: {
      schema: EXERCISE_REF_SCHEMA,
      localId: 'assisted-pullup',
      localName: 'Dominada asistida',
      canonicalName: 'assisted pull-up',
      providers: {
        [EXERCISEAPI_PROVIDER]: {
          id: 'Assisted_Pull_Up',
          name: 'Assisted Pull-up',
          matchedAt: '2026-11-29T15:30:00.000Z',
          matchMethod: 'search',
        },
      },
    },
  }
  const refKey = cacheKeyRef({
    method: 'provider',
    providerId: 'Assisted_Pull_Up',
    query: 'Assisted_Pull_Up',
  })
  const result = await api.getByLocal(local)
  assert.equal(result.ok, true)
  assert.equal(result.quotaCounts, false)
  assert.equal(result.data.id, 'Assisted_Pull_Up')
  const ref = api.cache.get(refKey)
  assert.equal(ref.storedAt, 50)
  assert.equal(ref.value.id, 'Assisted_Pull_Up')
  assert.equal(calls.length, 1)

  clock = 80
  const hit = await api.getByLocal(local)
  assert.equal(hit.cacheHit, true)
  assert.equal(hit.quotaCounts, false)
  assert.equal(api.cache.get(refKey).storedAt, 50)
  assert.equal(calls.length, 1)
})

test('proxy URL y Retry-After numérico / HTTP-date', () => {
  const url = exerciseProxyUrl('exercises', { q: 'pullup', limit: '20' })
  assert.equal(url, `${SUPABASE_URL}/functions/v1/exercise-api/exercises?q=pullup&limit=20`)
  assert.deepEqual(exerciseAuthHeaders()['apikey'], SUPABASE_ANON_KEY)
  assert.equal(parseRetryAfter('32'), 32)
  assert.equal(parseRetryAfter('0'), 0)
  const later = new Date(Date.now() + 5_000).toUTCString()
  const secs = parseRetryAfter(later)
  assert.ok(secs > 3 && secs < 7)
})
