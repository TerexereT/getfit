/** Campos que viajan en el blob. `session` y `live` no entran. */
export const SYNC_FIELDS = Object.freeze([
  'routines',
  'settings',
  'plan',
  'calendar',
  'history',
  'routineConfig',
  'gaps',
  'spoter',
])

let bumpListener = null

/** Listener de un bump local (el cliente de red se engancha acá; este módulo no importa red). */
export function onUpdatedAtBump(fn) {
  bumpListener = typeof fn === 'function' ? fn : null
}

export function updatedAtKey(keys) {
  const settingsKey = keys && typeof keys.settings === 'string' ? keys.settings : ''
  if (settingsKey.endsWith('settings.v1')) {
    return `${settingsKey.slice(0, -'settings.v1'.length)}updatedAt.v1`
  }
  return 'getfit.updatedAt.v1'
}

function parseJson(raw) {
  if (raw == null || String(raw).trim() === '') return null
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

export function readUpdatedAt(storage, keys) {
  const n = Number(storage.getItem(updatedAtKey(keys)))
  return Number.isFinite(n) ? n : 0
}

export function bumpUpdatedAt(storage, keys, now = Date.now()) {
  storage.setItem(updatedAtKey(keys), String(now))
  if (bumpListener) {
    try { bumpListener(storage, keys) } catch { /* el cliente de red reporta */ }
  }
  return now
}

export function readBlob(storage, keys) {
  const blob = { updatedAt: readUpdatedAt(storage, keys) }
  for (const field of SYNC_FIELDS) {
    const key = keys?.[field]
    blob[field] = key ? parseJson(storage.getItem(key)) : null
  }
  return blob
}

export function pickSyncBlob(storage, keys) {
  return readBlob(storage, keys)
}

/**
 * Gana el `updatedAt` mayor. Empate o remoto sin fecha → queda el local.
 */
export function mergeByUpdatedAt(local, remote) {
  const localAt = Number(local?.updatedAt)
  const remoteAt = Number(remote?.updatedAt)
  if (!Number.isFinite(remoteAt)) return local
  if (!Number.isFinite(localAt) || remoteAt > localAt) return remote
  return local
}

/** Escribe el blob en las claves de dominio. Nunca toca `session` ni `live`. */
export function applyBlob(storage, keys, blob) {
  if (!blob || typeof blob !== 'object' || Array.isArray(blob)) return
  for (const field of SYNC_FIELDS) {
    const key = keys?.[field]
    if (!key) continue
    const value = blob[field]
    if (value == null) storage.removeItem(key)
    else storage.setItem(key, JSON.stringify(value))
  }
  const at = Number(blob.updatedAt)
  if (Number.isFinite(at)) storage.setItem(updatedAtKey(keys), String(at))
}
