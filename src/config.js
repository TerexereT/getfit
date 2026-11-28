/** Nombre visible de la app. Único lugar en código; el HTML lo repite en <title> y manifest.webmanifest debe repetirlo en name y short_name (lo comprueba tests/manifest.test.js). */
export const APP_NAME = 'getFit'

/** Mismo literal que `CACHE` en sw.js (el service worker no importa módulos). */
export const CACHE_NAME = 'getfit-v23'

export const META_KEY = 'getfit.meta.v1'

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

/** Claves namespaced por perfil. No incluye `installSkip` (sigue global en sessionStorage). */
export function keysFor(userId) {
  const keys = {}
  for (const field of USER_KEY_FIELDS) {
    keys[field] = `getfit.u.${userId}.${field}.v1`
  }
  return keys
}
