/** Cache local 24h (SWR) del catálogo Exercise API. No cuenta cupo: eso lo decide el cliente. */

export const EXERCISE_CACHE_TTL_MS = 24 * 60 * 60 * 1000
export const EXERCISE_CACHE_STORAGE_KEY = 'getfit.exerciseCache.v1'
export const EXERCISE_CACHE_STALE_KEEP_MS = EXERCISE_CACHE_TTL_MS * 7

function nonEmptyString(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : ''
}

export function cacheKeyDetail(id) {
  const trimmed = nonEmptyString(id)
  return trimmed ? `detail:${trimmed}` : ''
}

/**
 * Serializa params ya normalizados (orden fijo) para que limit 100 y 20
 * no convivan si el cliente clampéa antes de pedir la clave.
 */
export function cacheKeySearch(params = {}) {
  const sp = new URLSearchParams()
  for (const key of ['q', 'category', 'muscle', 'equipment', 'level', 'force', 'mechanic', 'hasVideo', 'random', 'limit', 'offset']) {
    const value = params[key]
    if (value == null || value === '') continue
    sp.set(key, String(value))
  }
  return `search:${sp.toString()}`
}

export function cacheKeyRef(lookup = {}, provider = 'exerciseapi.dev') {
  const providerId = nonEmptyString(
    lookup.providerId
    || lookup.providers?.[provider]?.id
    || (lookup.method === 'provider' ? lookup.query : ''),
  )
  const providerKey = nonEmptyString(provider) || 'exerciseapi.dev'
  if (providerId) return `ref:${providerKey}:${providerId}`
  const query = nonEmptyString(lookup.query || lookup.canonicalName).toLowerCase()
  if (!query) return ''
  return `ref:q:${query}`
}

function isEntry(value) {
  return Boolean(
    value
    && typeof value === 'object'
    && !Array.isArray(value)
    && typeof value.storedAt === 'number'
    && Number.isFinite(value.storedAt)
    && 'value' in value,
  )
}

function defaultStorage() {
  try {
    if (typeof localStorage !== 'undefined' && localStorage && typeof localStorage.getItem === 'function') {
      return localStorage
    }
  } catch {
    /* Safari private / tests sin DOM */
  }
  return null
}

/**
 * Map en memoria + persistencia namespaced. `get` marca fresh/stale (SWR).
 * `storage` tipo localStorage; sin storage queda solo el Map (tests).
 */
export function createExerciseCache({
  storage = defaultStorage(),
  now = () => Date.now(),
  ttlMs = EXERCISE_CACHE_TTL_MS,
  staleKeepMs = EXERCISE_CACHE_STALE_KEEP_MS,
} = {}) {
  const mem = new Map()
  const persistKey = EXERCISE_CACHE_STORAGE_KEY
  const ttl = Number.isFinite(ttlMs) && ttlMs > 0 ? ttlMs : EXERCISE_CACHE_TTL_MS
  const keep = Number.isFinite(staleKeepMs) && staleKeepMs > 0 ? staleKeepMs : EXERCISE_CACHE_STALE_KEEP_MS

  function readStore() {
    if (!storage || typeof storage.getItem !== 'function') return
    try {
      const raw = storage.getItem(persistKey)
      if (raw == null || String(raw).trim() === '') return
      const parsed = JSON.parse(raw)
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return
      const cutoff = now() - keep
      for (const [key, entry] of Object.entries(parsed)) {
        if (!nonEmptyString(key) || !isEntry(entry)) continue
        if (entry.storedAt < cutoff) continue
        mem.set(key, { storedAt: entry.storedAt, value: entry.value })
      }
    } catch {
      /* JSON roto: cache frío */
    }
  }

  function writeStore() {
    if (!storage || typeof storage.setItem !== 'function') return
    const cutoff = now() - keep
    const obj = {}
    for (const [key, entry] of mem) {
      if (!isEntry(entry) || entry.storedAt < cutoff) {
        mem.delete(key)
        continue
      }
      obj[key] = entry
    }
    try {
      storage.setItem(persistKey, JSON.stringify(obj))
    } catch {
      /* quota del storage: seguimos con el Map */
    }
  }

  readStore()

  function inspect(key) {
    const id = nonEmptyString(key)
    if (!id) return null
    const entry = mem.get(id)
    if (!isEntry(entry)) return null
    const age = now() - entry.storedAt
    if (age > keep) {
      mem.delete(id)
      writeStore()
      return null
    }
    const fresh = age >= 0 && age < ttl
    return {
      key: id,
      value: entry.value,
      storedAt: entry.storedAt,
      age,
      fresh,
      stale: !fresh,
    }
  }

  return {
    ttlMs: ttl,
    get(key) {
      return inspect(key)
    },
    set(key, value, opts = {}) {
      const id = nonEmptyString(key)
      if (!id) return false
      const ts = typeof opts.storedAt === 'number' && Number.isFinite(opts.storedAt)
        ? opts.storedAt
        : now()
      mem.set(id, { storedAt: ts, value })
      writeStore()
      return true
    },
    delete(key) {
      const id = nonEmptyString(key)
      if (!id) return false
      const had = mem.delete(id)
      if (had) writeStore()
      return had
    },
    clear() {
      mem.clear()
      writeStore()
    },
    keys() {
      return [...mem.keys()]
    },
  }
}

export function createDefaultExerciseCache(opts) {
  return createExerciseCache(opts)
}
