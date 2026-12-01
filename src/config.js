/** Nombre visible de la app. Único lugar en código; el HTML lo repite en <title> y manifest.webmanifest debe repetirlo en name y short_name (lo comprueba tests/manifest.test.js). */
export const APP_NAME = 'getFit'

/** Mismo literal que `CACHE` en sw.js (el service worker no importa módulos). */
export const CACHE_NAME = 'getfit-v53'

export const META_KEY = 'getfit.meta.v1'

/** Flag de tutorial del espacio invitado. `{ seen: false }` = pendiente. Cuentas: `onboardingKeyFor`. */
export const ONBOARDING_KEY = 'getfit.onboarding.v1'

/** Espacio activo: invitado o cuenta autenticada. */
export const SPACE_KEY = 'getfit.space.v1'

export const GUEST_SPACE = 'guest'

/** Acentos persistidos por perfil (Fase 3 pinta; Fase 1 viaja en meta/sync). */
export const THEMES = Object.freeze(['lima', 'rosa', 'azul', 'rojo'])

export const DEFAULT_THEME = 'lima'

/** Fondo negro de la PWA; `meta[name=theme-color]` y el manifiesto lo repiten. */
export const THEME_BG = '#080a09'

export const THEME_ACCENTS = Object.freeze({
  lima: '#c4f542',
  rosa: '#ff82ce',
  azul: '#69bafa',
  rojo: '#ff6c56',
})

export const STORAGE_KEYS = {
  session: 'getfit.session.v1',
  routines: 'getfit.routines.v1',
  settings: 'getfit.settings.v1',
  installSkip: 'getfit.install.skip.v1',
  plan: 'getfit.plan.v1',
  calendar: 'getfit.calendar.v1',
  history: 'getfit.history.v1',
  live: 'getfit.live.v1',
}

const USER_KEY_FIELDS = [
  'routines',
  'settings',
  'plan',
  'calendar',
  'history',
  'session',
  'live',
  'routineConfig',
  'gaps',
  'spoter',
]

export function normalizeTheme(theme) {
  return THEMES.includes(theme) ? theme : DEFAULT_THEME
}

/** Theme del perfil activo en el espacio vigente. Fallback Lima. */
export function readActiveTheme(storage) {
  if (!storage || typeof storage.getItem !== 'function') return DEFAULT_THEME
  try {
    const spaceId = readSpaceId(storage)
    const raw = storage.getItem(metaKeyFor(spaceId))
    if (raw == null || String(raw).trim() === '') return DEFAULT_THEME
    const data = JSON.parse(raw)
    const users = Array.isArray(data?.users) ? data.users : []
    const active = users.find((row) => row && row.id === data.activeUserId) || users[0]
    return normalizeTheme(active?.theme)
  } catch {
    return DEFAULT_THEME
  }
}

/** Aplica `data-theme` y el meta theme-color (fondo negro) antes o después del pintado. */
export function applyDocumentTheme(doc, theme) {
  const next = normalizeTheme(theme)
  if (!doc) return next
  const root = doc.documentElement
  if (root) {
    if (root.dataset) root.dataset.theme = next
    else if (typeof root.setAttribute === 'function') root.setAttribute('data-theme', next)
  }
  const meta = typeof doc.querySelector === 'function'
    ? doc.querySelector('meta[name="theme-color"]')
    : null
  if (meta && typeof meta.setAttribute === 'function') {
    meta.setAttribute('content', THEME_BG)
  }
  return next
}

export function isGuestSpace(spaceId) {
  return spaceId == null || spaceId === '' || spaceId === GUEST_SPACE
}

export function accountSpaceId(uid) {
  return uid ? `acct.${uid}` : GUEST_SPACE
}

export function metaKeyFor(spaceId) {
  if (isGuestSpace(spaceId)) return META_KEY
  return `getfit.meta.${spaceId}.v1`
}

/** Flag de tutorial por espacio: invitado usa `ONBOARDING_KEY`; cuenta, clave namespaced. */
export function onboardingKeyFor(spaceId) {
  if (isGuestSpace(spaceId)) return ONBOARDING_KEY
  return `getfit.onboarding.${spaceId}.v1`
}

export function importMapKey(uid) {
  return `getfit.acct.${uid}.importMap.v1`
}

export function tombstoneKey(spaceId) {
  if (isGuestSpace(spaceId)) return null
  return `getfit.${spaceId}.tombstones.v1`
}

export function conflictsKey(uid) {
  return `getfit.acct.${uid}.conflicts.v1`
}

export function readSpaceId(storage) {
  if (!storage || typeof storage.getItem !== 'function') return GUEST_SPACE
  const raw = storage.getItem(SPACE_KEY)
  if (raw == null || String(raw).trim() === '') return GUEST_SPACE
  try {
    const data = JSON.parse(raw)
    if (!data || typeof data !== 'object' || Array.isArray(data)) return GUEST_SPACE
    if (data.kind === 'account' && typeof data.uid === 'string' && data.uid) {
      return accountSpaceId(data.uid)
    }
    if (typeof data.spaceId === 'string' && data.spaceId.startsWith('acct.')) return data.spaceId
    return GUEST_SPACE
  } catch {
    return GUEST_SPACE
  }
}

export function readSpaceUid(storage) {
  const spaceId = readSpaceId(storage)
  if (isGuestSpace(spaceId)) return null
  return spaceId.slice('acct.'.length)
}

export function writeSpace(storage, spaceId, uid) {
  if (!storage || typeof storage.setItem !== 'function') return
  if (isGuestSpace(spaceId)) {
    storage.setItem(SPACE_KEY, JSON.stringify({ kind: 'guest', spaceId: GUEST_SPACE }))
    return
  }
  const id = uid || (String(spaceId).startsWith('acct.') ? String(spaceId).slice('acct.'.length) : '')
  storage.setItem(SPACE_KEY, JSON.stringify({ kind: 'account', uid: id, spaceId }))
}

/** Claves namespaced por perfil (y por cuenta si no es invitado). No incluye `installSkip`. */
export function keysFor(userId, spaceId = GUEST_SPACE) {
  const prefix = isGuestSpace(spaceId)
    ? `getfit.u.${userId}`
    : `getfit.u.${spaceId}.${userId}`
  const keys = {}
  for (const field of USER_KEY_FIELDS) {
    keys[field] = `${prefix}.${field}.v1`
  }
  return keys
}

export function parseKeys(keys) {
  const settings = String(keys?.settings || '')
  const acct = settings.match(/^getfit\.u\.(acct\.[^.]+)\.([^.]+)\./)
  if (acct) {
    const spaceId = acct[1]
    return { spaceId, uid: spaceId.slice('acct.'.length), userId: acct[2] }
  }
  const guest = settings.match(/^getfit\.u\.([^.]+)\./)
  if (guest) return { spaceId: GUEST_SPACE, uid: null, userId: guest[1] }
  return { spaceId: GUEST_SPACE, uid: null, userId: null }
}
