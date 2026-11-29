import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  EXERCISE_CACHE_TTL_MS,
  EXERCISE_CACHE_STORAGE_KEY,
  cacheKeyDetail,
  cacheKeySearch,
  cacheKeyRef,
  createExerciseCache,
} from '../src/exerciseCache.js'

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

test('claves detail / search / ref son estables', () => {
  assert.equal(cacheKeyDetail('Assisted_Pull_Up'), 'detail:Assisted_Pull_Up')
  assert.equal(cacheKeySearch({ q: 'pullup', limit: '20' }), 'search:q=pullup&limit=20')
  assert.equal(
    cacheKeyRef({ method: 'provider', providerId: 'Assisted_Pull_Up', query: 'Assisted_Pull_Up' }),
    'ref:exerciseapi.dev:Assisted_Pull_Up',
  )
  assert.equal(
    cacheKeyRef({ method: 'canonical', query: 'assisted pull-up' }),
    'ref:q:assisted pull-up',
  )
  assert.equal(cacheKeyDetail(''), '')
  assert.equal(cacheKeyRef({ method: 'none', query: '' }), '')
})

test('TTL 24h: fresco vs stale (SWR) y persistencia local', () => {
  let clock = 1_000
  const storage = memory()
  const cache = createExerciseCache({ storage, now: () => clock })
  const key = cacheKeyDetail('Assisted_Pull_Up')
  const payload = { id: 'Assisted_Pull_Up', name: 'Assisted Pull-up' }

  cache.set(key, payload)
  const fresh = cache.get(key)
  assert.equal(fresh.fresh, true)
  assert.equal(fresh.stale, false)
  assert.equal(fresh.value.id, 'Assisted_Pull_Up')
  assert.ok(storage.getItem(EXERCISE_CACHE_STORAGE_KEY).includes('Assisted_Pull_Up'))

  clock = 1_000 + EXERCISE_CACHE_TTL_MS - 1
  assert.equal(cache.get(key).fresh, true)

  clock = 1_000 + EXERCISE_CACHE_TTL_MS + 1
  const stale = cache.get(key)
  assert.equal(stale.fresh, false)
  assert.equal(stale.stale, true)
  assert.equal(stale.value.name, 'Assisted Pull-up')

  const reloaded = createExerciseCache({ storage, now: () => clock })
  const fromStore = reloaded.get(key)
  assert.equal(fromStore.stale, true)
  assert.equal(fromStore.value.id, 'Assisted_Pull_Up')
})
