import { test } from 'node:test'
import assert from 'node:assert/strict'
import { normalizeSearchText as normalizeCatalog } from '../supabase/functions/exercise-sync/catalog.js'
import { createExerciseApi } from '../src/exerciseApi.js'
import { searchExerciseCards } from '../src/exerciseCatalog.js'
import {
  createCatalogTransport,
  getExerciseLibrary,
  normalizeSearchText,
} from '../src/exerciseLibrary.js'
import { createExerciseQuota } from '../src/exerciseQuota.js'

function memory() {
  const data = new Map()
  return {
    getItem(key) { return data.has(key) ? data.get(key) : null },
    setItem(key, value) { data.set(key, String(value)) },
    removeItem(key) { data.delete(key) },
  }
}

function mockClient(handler) {
  const calls = []
  return {
    calls,
    async rpc(name, args) {
      calls.push({ name, args })
      return handler(name, args)
    },
  }
}

const push = {
  id: 'Pushups',
  exerciseId: '11111111-1111-4111-8111-111111111111',
  name: 'Flexiones',
  nameEn: 'Pushups',
  description: 'Empuje de pecho.',
  category: 'calisthenics',
  level: 'beginner',
  equipment: 'body only',
  hasVideo: true,
  source: 'provider',
}

test('normalizeSearchText es idéntica a catalog.js', () => {
  assert.equal(normalizeSearchText.toString(), normalizeCatalog.toString())
  assert.equal(normalizeSearchText('Flexión'), normalizeCatalog('Flexión'))
  assert.equal(normalizeSearchText('Flexión'), 'flexion')
  assert.equal(normalizeSearchText('  FLEXIÓN   de   brazos '), 'flexion de brazos')
})

test('search mapea q normalizado y muscle a p_muscle_group', async () => {
  const client = mockClient(async (name) => {
    assert.equal(name, 'gf_catalog_search')
    return { data: { data: [push], total: 1 }, error: null }
  })
  const transport = createCatalogTransport(async () => client)
  const result = await transport('exercises', {
    q: '  Flexión  ',
    category: 'strength',
    level: 'beginner',
    muscle: 'back',
    equipment: 'dumbbell',
    limit: '20',
    offset: '5',
  })
  assert.equal(result.ok, true)
  assert.equal(result.quotaCounts, false)
  assert.equal(result.fromNetwork, true)
  assert.equal(result.cacheHit, false)
  assert.equal(result.data.total, 1)
  assert.equal(result.data.data[0].id, 'Pushups')
  assert.deepEqual(client.calls[0].args, {
    p_q: 'flexion',
    p_category: 'strength',
    p_level: 'beginner',
    p_muscle_group: 'back',
    p_equipment: 'dumbbell',
    p_limit: 20,
    p_offset: 5,
    p_locale: 'es',
  })
})

test('tras search, getExercise pide detail y no usa el resumen como ficha', async () => {
  const client = mockClient(async (name) => {
    if (name === 'gf_catalog_search') {
      return { data: { data: [push], total: 1 }, error: null }
    }
    if (name === 'gf_catalog_detail') {
      return {
        data: {
          data: {
            id: 'Pushups',
            name: 'Flexiones',
            overview: 'Empuje de pecho.',
            instructions: ['Manos al ancho de hombros', 'Bajá y subí'],
            videos: [{ url: 'https://cdn.example/push.mp4', aspectRatio: '16:9' }],
            images: [],
          },
        },
        error: null,
      }
    }
    return { data: null, error: { message: `unexpected ${name}` } }
  })
  const api = createExerciseApi({
    storage: memory(),
    transport: createCatalogTransport(async () => client),
    fetch: async () => { throw new Error('proxy') },
  })
  const search = await api.search({ q: 'flexion' })
  assert.equal(search.ok, true)
  assert.equal(api.cache.get('detail:Pushups'), null)
  const detail = await api.getExercise('Pushups')
  assert.equal(detail.ok, true)
  assert.equal(detail.cacheHit, false)
  assert.deepEqual(detail.data.instructions, ['Manos al ancho de hombros', 'Bajá y subí'])
  assert.equal(detail.data.videos[0].url, 'https://cdn.example/push.mp4')
  assert.deepEqual(
    client.calls.map((c) => c.name),
    ['gf_catalog_search', 'gf_catalog_detail'],
  )
})

test('detail null es NOT_FOUND 404 y un error de RPC no cuenta cupo', async () => {
  const missing = mockClient(async () => ({ data: null, error: null }))
  const notFound = await createCatalogTransport(async () => missing)('exercises/Pushups')
  assert.equal(notFound.ok, false)
  assert.equal(notFound.error.code, 'NOT_FOUND')
  assert.equal(notFound.error.status, 404)
  assert.equal(notFound.quotaCounts, false)

  const broken = mockClient(async () => ({ data: null, error: { message: 'rpc down', code: 'PGRST' } }))
  const api = createExerciseApi({
    storage: memory(),
    transport: createCatalogTransport(async () => broken),
    fetch: async () => { throw new Error('proxy') },
  })
  const failed = await api.search({ q: 'flexion' })
  assert.equal(failed.ok, false)
  assert.equal(failed.error.code, 'CATALOG_ERROR')
  assert.equal(failed.quotaCounts, false)
  const quota = createExerciseQuota({
    storage: memory(),
    signedIn: true,
    spaceId: 'acct.u1',
    user: { id: 'u1', user_metadata: { getfit_account_kind: 'registered' } },
  })
  assert.equal(quota.getStatus().used, 0)
  assert.equal(quota.consume(failed), false)
  assert.equal(quota.getStatus().used, 0)

  const thrown = mockClient(async () => { throw new TypeError('Failed to fetch') })
  const network = await createCatalogTransport(async () => thrown)('exercises', { q: 'press' })
  assert.equal(network.ok, false)
  assert.equal(network.error.code, 'NETWORK_ERROR')
  assert.equal(network.quotaCounts, false)
})

test('searchExerciseCards conserva exercise_id, slug y title', async () => {
  const client = mockClient(async (name, args) => {
    assert.equal(name, 'gf_catalog_search')
    assert.equal(args.p_q, 'flexion')
    assert.equal(args.p_limit, 20)
    assert.equal(args.p_locale, 'es')
    return { data: { data: [push], total: 1 }, error: null }
  })
  const result = await searchExerciseCards(client, { query: 'Flexión', limit: 20, locale: 'es' })
  assert.equal(result.ok, true)
  assert.deepEqual(client.calls[0].args, {
    p_q: 'flexion',
    p_category: null,
    p_level: null,
    p_muscle_group: null,
    p_equipment: null,
    p_limit: 20,
    p_offset: 0,
    p_locale: 'es',
  })
  assert.deepEqual(result.rows, [{
    exercise_id: push.exerciseId,
    slug: 'Pushups',
    title: 'Flexiones',
    description: 'Empuje de pecho.',
    source: 'provider',
    has_video: true,
    nameEn: 'Pushups',
    category: 'calisthenics',
    level: 'beginner',
    equipment: 'body only',
  }])
  const empty = await searchExerciseCards(null, { query: 'press' })
  assert.equal(empty.ok, false)
  assert.deepEqual(empty.rows, [])

  const filtered = mockClient(async () => ({ data: { data: [], total: 0 }, error: null }))
  await searchExerciseCards(filtered, {
    query: 'press',
    category: 'strength',
    level: 'all',
    muscle: 'chest',
    equipment: 'dumbbell',
  })
  assert.deepEqual(filtered.calls[0].args, {
    p_q: 'press',
    p_category: 'strength',
    p_level: null,
    p_muscle_group: 'chest',
    p_equipment: 'dumbbell',
    p_limit: 20,
    p_offset: 0,
    p_locale: 'es',
  })
})

test('getExerciseLibrary es un singleton', () => {
  assert.equal(getExerciseLibrary(), getExerciseLibrary())
  assert.equal(typeof getExerciseLibrary().search, 'function')
  assert.equal(typeof getExerciseLibrary().getExercise, 'function')
})
