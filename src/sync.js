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

function siblingKey(keys, suffix, fallback) {
  const settingsKey = keys && typeof keys.settings === 'string' ? keys.settings : ''
  if (settingsKey.endsWith('settings.v1')) {
    return `${settingsKey.slice(0, -'settings.v1'.length)}${suffix}`
  }
  return fallback
}

export function updatedAtKey(keys) {
  return siblingKey(keys, 'updatedAt.v1', 'getfit.updatedAt.v1')
}

export function revisionKey(keys) {
  return siblingKey(keys, 'revision.v1', 'getfit.revision.v1')
}

export function lastRemoteRevisionKey(keys) {
  return siblingKey(keys, 'lastRemoteRevision.v1', 'getfit.lastRemoteRevision.v1')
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

export function readRevision(storage, keys) {
  const n = Number(storage.getItem(revisionKey(keys)))
  return Number.isFinite(n) && n >= 0 ? n : 0
}

export function readLastRemoteRevision(storage, keys) {
  const raw = storage.getItem(lastRemoteRevisionKey(keys))
  if (raw == null || String(raw).trim() === '') return null
  const n = Number(raw)
  return Number.isFinite(n) ? n : null
}

export function setRevision(storage, keys, revision) {
  storage.setItem(revisionKey(keys), String(revision))
}

export function setLastRemoteRevision(storage, keys, revision) {
  storage.setItem(lastRemoteRevisionKey(keys), String(revision))
}

export function bumpUpdatedAt(storage, keys, now = Date.now()) {
  storage.setItem(updatedAtKey(keys), String(now))
  storage.setItem(revisionKey(keys), String(readRevision(storage, keys) + 1))
  if (bumpListener) {
    try { bumpListener(storage, keys) } catch { /* el cliente de red reporta */ }
  }
  return now
}

export function detectRevisionConflict(localRevision, lastRemoteRevision, remoteRevision) {
  if (lastRemoteRevision == null) return false
  const remoteChanged = Number(remoteRevision) !== Number(lastRemoteRevision)
  const dirty = Number(localRevision) > Number(lastRemoteRevision)
  return remoteChanged && dirty
}

/** Remapea Spoter solo si el bro también se importó; si no, apaga el vínculo. */
export function remapSpoterForImport(spoter, idMap, importedSourceIds) {
  if (!spoter || typeof spoter !== 'object' || Array.isArray(spoter)) return spoter
  const next = { ...spoter }
  const srcBro = next.broId
  if (!srcBro) return next
  const imported = importedSourceIds instanceof Set
    ? importedSourceIds.has(srcBro)
    : Array.isArray(importedSourceIds) && importedSourceIds.includes(srcBro)
  if (imported && idMap && idMap[srcBro]) {
    next.broId = idMap[srcBro]
    return next
  }
  next.broId = null
  next.on = false
  next.broCanSave = false
  return next
}

export function readBlob(storage, keys) {
  const blob = {
    updatedAt: readUpdatedAt(storage, keys),
    revision: readRevision(storage, keys),
  }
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

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function cloneData(value) {
  if (value == null) return value ?? null
  return JSON.parse(JSON.stringify(value))
}

function sideUpdatedAt(blob) {
  if (!isPlainObject(blob)) return null
  const n = Number(blob.updatedAt)
  // 0 / ausente = sin marca (el contrato trata eso como “sin updatedAt”).
  return Number.isFinite(n) && n > 0 ? n : null
}

/**
 * Lado que gana los campos que no se unen.
 * Sin `updatedAt` local gana el remoto. Empate de fechas → local.
 */
export function conflictWinner(local, remote) {
  const localAt = sideUpdatedAt(local)
  const remoteAt = sideUpdatedAt(remote)
  if (localAt == null) return 'remote'
  if (remoteAt == null) return 'local'
  if (remoteAt > localAt) return 'remote'
  return 'local'
}

function itemStamp(item, sideAt) {
  const n = Number(item?.updatedAt)
  if (Number.isFinite(n)) return n
  return sideAt == null ? Number.NEGATIVE_INFINITY : sideAt
}

function itemId(item) {
  return typeof item?.id === 'string' && item.id ? item.id : ''
}

/** Unión por `id`. El primario ordena; el mismo id se queda con el `updatedAt` mayor. */
function unionById(primaryList, secondaryList, primaryAt, secondaryAt) {
  if (!Array.isArray(primaryList) && !Array.isArray(secondaryList)) return null
  const chosen = new Map()
  const order = []
  const extras = []
  function take(item, sideAt, isPrimary) {
    if (!isPlainObject(item)) return
    const id = itemId(item)
    if (!id) {
      if (isPrimary) extras.push(cloneData(item))
      return
    }
    const at = itemStamp(item, sideAt)
    const prev = chosen.get(id)
    if (!prev) {
      chosen.set(id, { item: cloneData(item), at })
      order.push(id)
      return
    }
    if (at > prev.at) chosen.set(id, { item: cloneData(item), at })
  }
  for (const item of Array.isArray(primaryList) ? primaryList : []) take(item, primaryAt, true)
  for (const item of Array.isArray(secondaryList) ? secondaryList : []) take(item, secondaryAt, false)
  return order.map((id) => chosen.get(id).item).concat(extras)
}

function mergeSettings(winnerSettings, loserSettings, winnerAt, loserAt) {
  const winnerWeeks = isPlainObject(winnerSettings) ? winnerSettings.weeks : null
  const loserWeeks = isPlainObject(loserSettings) ? loserSettings.weeks : null
  const hasWeeks = Array.isArray(winnerWeeks) || Array.isArray(loserWeeks)
  if (!isPlainObject(winnerSettings) && !hasWeeks) return winnerSettings ?? null
  const base = isPlainObject(winnerSettings) ? cloneData(winnerSettings) : {}
  if (hasWeeks) base.weeks = unionById(winnerWeeks, loserWeeks, winnerAt, loserAt)
  return base
}

/**
 * Conflicto: rutinas, semanas e historial se unen por `id`;
 * el resto de campos sale del lado más reciente. Pura: no escribe.
 */
export function mergeConflict(local, remote) {
  const left = isPlainObject(local) ? local : {}
  const right = isPlainObject(remote) ? remote : {}
  const winnerSide = conflictWinner(left, right)
  const winner = winnerSide === 'remote' ? right : left
  const loser = winnerSide === 'remote' ? left : right
  const winnerAt = sideUpdatedAt(winner)
  const loserAt = sideUpdatedAt(loser)
  const merged = {}
  for (const field of SYNC_FIELDS) {
    merged[field] = cloneData(winner[field] ?? null)
  }
  merged.routines = unionById(winner.routines, loser.routines, winnerAt, loserAt)
  merged.history = unionById(winner.history, loser.history, winnerAt, loserAt)
  merged.settings = mergeSettings(winner.settings, loser.settings, winnerAt, loserAt)
  const at = winnerAt != null ? winnerAt : loserAt
  if (at != null) merged.updatedAt = at
  const rev = Number(winner.revision)
  if (Number.isFinite(rev)) merged.revision = rev
  return merged
}

/** Escribe el blob en las claves de dominio. Nunca toca `session` ni `live`. */
export function applyBlob(storage, keys, blob, extras = {}) {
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
  const rev = Number(extras.revision ?? blob.revision)
  if (Number.isFinite(rev)) storage.setItem(revisionKey(keys), String(rev))
  if (extras.lastRemoteRevision != null) {
    storage.setItem(lastRemoteRevisionKey(keys), String(extras.lastRemoteRevision))
  }
}
