/** Nombre visible de la app. Único lugar en código; el HTML lo repite en <title> y manifest.webmanifest debe repetirlo en name y short_name (lo comprueba tests/manifest.test.js). */
export const APP_NAME = 'getFit'

/** Mismo literal que `CACHE` en sw.js (el service worker no importa módulos). */
export const CACHE_NAME = 'getfit-v3'

export const STORAGE_KEYS = {
  session: 'getfit.session.v1',
  routines: 'getfit.routines.v1',
  settings: 'getfit.settings.v1',
  installSkip: 'getfit.install.skip.v1',
}
