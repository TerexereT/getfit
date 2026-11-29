/** Match local ↔ exerciseapi.dev: aliases seed, lookup y `getfit.exerciseRef.v1`. */

export const EXERCISE_REF_SCHEMA = 'getfit.exerciseRef.v1'
export const EXERCISEAPI_PROVIDER = 'exerciseapi.dev'

/**
 * Claves = id seed o nombre ES (minúsculas). Valor = canonical EN.
 * No incluye ids de API: el provider id solo entra con un pick real.
 */
export const SEED_ALIASES = Object.freeze({
  'assisted-pullup': 'assisted pull-up',
  'dominada asistida': 'assisted pull-up',
  'dominadas asistidas': 'assisted pull-up',
  dips: 'dip',
  'fondos en paralelas': 'dip',
  fondos: 'dip',
  pushup: 'push-up',
  flexiones: 'push-up',
  flexion: 'push-up',
  'australian-row': 'inverted row',
  'remo australiano': 'inverted row',
  'box-squat': 'box squat',
  'sentadilla a banco': 'box squat',
  'reverse-lunge': 'reverse lunge',
  'zancada hacia atras con apoyo': 'reverse lunge',
  'zancada hacia atrás con apoyo': 'reverse lunge',
  'glute-bridge': 'glute bridge',
  'puente de gluteos': 'glute bridge',
  'puente de glúteos': 'glute bridge',
  'calf-raise': 'calf raise',
  'elevacion de talones': 'calf raise',
  'elevación de talones': 'calf raise',
})

function foldName(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ')
}

function compactName(value) {
  return foldName(value).replace(/ /g, '')
}

function nonEmptyString(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : ''
}

function lookupAlias(text) {
  const raw = nonEmptyString(text)
  if (!raw) return ''
  const lower = raw.toLowerCase()
  if (SEED_ALIASES[lower]) return SEED_ALIASES[lower]
  const folded = foldName(raw)
  if (SEED_ALIASES[folded]) return SEED_ALIASES[folded]
  for (const [key, canonical] of Object.entries(SEED_ALIASES)) {
    if (foldName(key) === folded) return canonical
  }
  return ''
}

export function canonicalFromAlias(local) {
  if (typeof local === 'string') return lookupAlias(local)
  return lookupAlias(local?.id) || lookupAlias(local?.name) || ''
}

function isProviderEntry(entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return false
  return Boolean(
    nonEmptyString(entry.id)
    && nonEmptyString(entry.name)
    && nonEmptyString(entry.matchedAt)
    && nonEmptyString(entry.matchMethod),
  )
}

export function isExerciseRef(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  if (value.schema !== EXERCISE_REF_SCHEMA) return false
  if (!nonEmptyString(value.localId)) return false
  if (!nonEmptyString(value.localName)) return false
  if (!nonEmptyString(value.canonicalName)) return false
  if (!value.providers || typeof value.providers !== 'object' || Array.isArray(value.providers)) {
    return false
  }
  for (const [key, entry] of Object.entries(value.providers)) {
    if (!nonEmptyString(key) || !isProviderEntry(entry)) return false
  }
  return true
}

export function cloneExerciseRef(value) {
  if (!isExerciseRef(value)) return undefined
  const providers = {}
  for (const [key, entry] of Object.entries(value.providers)) {
    providers[key] = {
      id: entry.id.trim(),
      name: entry.name.trim(),
      matchedAt: entry.matchedAt.trim(),
      matchMethod: entry.matchMethod.trim(),
    }
  }
  return {
    schema: EXERCISE_REF_SCHEMA,
    localId: value.localId.trim(),
    localName: value.localName.trim(),
    canonicalName: value.canonicalName.trim(),
    providers,
  }
}

function isoNow(now) {
  if (typeof now === 'string' && now.trim()) return now.trim()
  if (now instanceof Date && !Number.isNaN(now.valueOf())) return now.toISOString()
  return new Date().toISOString()
}

/**
 * Arma un ref v1. Sin `pick.id` deja `providers` vacío: no inventa ids de API.
 */
export function buildExerciseRef({
  local,
  pick,
  matchMethod,
  provider = EXERCISEAPI_PROVIDER,
  now,
} = {}) {
  const localId = nonEmptyString(local?.id)
  const localName = nonEmptyString(local?.name)
  const fromPick = nonEmptyString(pick?.canonicalName)
  const canonicalName = fromPick || canonicalFromAlias(local) || localName
  const ref = {
    schema: EXERCISE_REF_SCHEMA,
    localId,
    localName,
    canonicalName,
    providers: {},
  }
  const pickId = nonEmptyString(pick?.id)
  const providerKey = nonEmptyString(provider)
  if (pickId && providerKey) {
    ref.providers[providerKey] = {
      id: pickId,
      name: nonEmptyString(pick?.name) || pickId,
      matchedAt: isoNow(now),
      matchMethod: nonEmptyString(matchMethod) || 'search',
    }
  }
  return ref
}

/**
 * Orden: provider id → canonical del ref → alias seed → name local.
 * Nunca inventa un provider id.
 */
export function resolveLookup(local, { provider = EXERCISEAPI_PROVIDER } = {}) {
  const ref = local?.exerciseRef && typeof local.exerciseRef === 'object'
    ? local.exerciseRef
    : null
  const providerId = nonEmptyString(ref?.providers?.[provider]?.id)
  if (providerId) {
    return { method: 'provider', query: providerId, providerId }
  }
  const canonical = nonEmptyString(ref?.canonicalName)
  if (canonical) {
    return { method: 'canonical', query: canonical }
  }
  const aliased = canonicalFromAlias(local)
  if (aliased) {
    return { method: 'alias', query: aliased }
  }
  const name = nonEmptyString(local?.name)
  if (name) {
    return { method: 'name', query: name }
  }
  return { method: 'none', query: '' }
}

/**
 * Elige el mejor candidato del listado API. Sin match → null (no inventa id).
 */
export function pickBestMatch(candidates, lookup) {
  const list = Array.isArray(candidates) ? candidates : []
  const query = nonEmptyString(lookup?.query)
  if (!list.length || !query) return null

  if (lookup.method === 'provider' || nonEmptyString(lookup.providerId)) {
    const id = nonEmptyString(lookup.providerId) || query
    return list.find((row) => nonEmptyString(row?.id) === id) ?? null
  }

  const folded = foldName(query)
  const compact = compactName(query)
  if (!compact) return null

  const exactCanonical = list.find((row) => foldName(row?.canonicalName) === folded)
  if (exactCanonical) return exactCanonical
  const exactName = list.find((row) => foldName(row?.name) === folded)
  if (exactName) return exactName
  const compactHit = list.find((row) => (
    compactName(row?.id) === compact
    || compactName(row?.canonicalName) === compact
    || compactName(row?.name) === compact
  ))
  return compactHit ?? null
}
