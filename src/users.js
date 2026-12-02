import {
  GUEST_SPACE,
  STORAGE_KEYS,
  accountSpaceId,
  importMapKey,
  isGuestSpace,
  keysFor,
  metaKeyFor,
  normalizeTheme,
  onboardingKeyFor,
  readSpaceId,
  tombstoneKey,
  writeSpace,
} from './config.js'
import { ARMANDO_PLAN, GENERIC_PLAN, isGenericPlan, snapshotPlan } from './plan.js'
import { seedFor } from './routineConfig.js'
import { bumpUpdatedAt, lastRemoteRevisionKey, revisionKey, updatedAtKey } from './sync.js'

const USER_ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const NAME_MAX = 40
const EMAIL_MAX = 80
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const GLOBAL_DOMAIN_FIELDS = ['routines', 'settings', 'plan', 'calendar', 'history', 'session', 'live']

export function currentSpaceId(storage) {
  return readSpaceId(storage)
}

export function setAccountContext(storage, uid) {
  const spaceId = accountSpaceId(uid)
  writeSpace(storage, spaceId, uid)
  return spaceId
}

export function setGuestContext(storage) {
  writeSpace(storage, GUEST_SPACE)
  return GUEST_SPACE
}

function spaceOf(storage, spaceId) {
  return spaceId == null ? readSpaceId(storage) : spaceId
}

function normalizeEmail(value) {
  if (value == null) return undefined
  const email = String(value).trim().toLowerCase().slice(0, EMAIL_MAX)
  if (!email || !EMAIL_RE.test(email)) return undefined
  return email
}

function cloneUser(user) {
  const next = {
    id: user.id,
    name: user.name,
    updatedAt: user.updatedAt,
    theme: normalizeTheme(user.theme),
  }
  if (user.city != null && String(user.city).trim()) next.city = String(user.city).trim().slice(0, NAME_MAX)
  if (user.sex != null && String(user.sex).trim()) next.sex = String(user.sex).trim().slice(0, NAME_MAX)
  if (user.cloudUid != null) next.cloudUid = user.cloudUid
  if (user.legacyBlobImported) next.legacyBlobImported = true
  const email = normalizeEmail(user.email)
  if (email) next.email = email
  if (user.isDefault === true && !email) next.isDefault = true
  return next
}

function cloneMeta(meta) {
  return {
    activeUserId: meta.activeUserId ?? null,
    users: (meta.users || []).map(cloneUser),
  }
}

export function loadMeta(storage, spaceId) {
  const space = spaceOf(storage, spaceId)
  const raw = storage.getItem(metaKeyFor(space))
  if (raw == null || String(raw).trim() === '') return null
  try {
    const data = JSON.parse(raw)
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null
    if (!Array.isArray(data.users)) return null
    const users = []
    for (const row of data.users) {
      if (!row || typeof row !== 'object') continue
      if (typeof row.id !== 'string' || !USER_ID_RE.test(row.id)) continue
      if (typeof row.name !== 'string') continue
      const user = {
        id: row.id,
        name: row.name,
        updatedAt: Number.isFinite(row.updatedAt) ? row.updatedAt : 0,
        theme: normalizeTheme(row.theme),
      }
      if (typeof row.city === 'string' && row.city.trim()) user.city = row.city.trim().slice(0, NAME_MAX)
      if (typeof row.sex === 'string' && row.sex.trim()) user.sex = row.sex.trim().slice(0, NAME_MAX)
      if (typeof row.cloudUid === 'string') user.cloudUid = row.cloudUid
      if (row.legacyBlobImported === true) user.legacyBlobImported = true
      const email = normalizeEmail(row.email)
      if (email) user.email = email
      if (row.isDefault === true && !email) user.isDefault = true
      users.push(user)
    }
    if (users.length === 0) {
      return { activeUserId: null, users: [] }
    }
    // Un solo Default local; si no hay marca, el primero sin correo.
    const marked = users.filter((user) => user.isDefault && !user.email)
    if (marked.length > 1) {
      for (let i = 1; i < marked.length; i += 1) delete marked[i].isDefault
    } else if (marked.length === 0) {
      const firstLocal = users.find((user) => !user.email)
      if (firstLocal) firstLocal.isDefault = true
    }
    const activeUserId = users.some((user) => user.id === data.activeUserId)
      ? data.activeUserId
      : users[0].id
    return { activeUserId, users }
  } catch {
    return null
  }
}

export function saveMeta(storage, meta, spaceId) {
  const space = spaceOf(storage, spaceId)
  storage.setItem(metaKeyFor(space), JSON.stringify(cloneMeta(meta)))
}

export function listUsers(storage, spaceId) {
  const meta = loadMeta(storage, spaceOf(storage, spaceId))
  return meta ? meta.users.map(cloneUser) : []
}

function slugify(name) {
  const ascii = String(name).normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  const slug = ascii.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  return slug || 'perfil'
}

function uniqueId(users, base) {
  const used = new Set(users.map((user) => user.id))
  if (!used.has(base) && USER_ID_RE.test(base)) return base
  let n = 2
  let candidate = `${base}-${n}`
  while (used.has(candidate) || !USER_ID_RE.test(candidate)) {
    n += 1
    candidate = `${base}-${n}`
  }
  return candidate
}

function trimName(name) {
  return String(name ?? '').trim().slice(0, NAME_MAX)
}

function writeSeedConfigIfMissing(storage, userId, spaceId, seed) {
  const key = keysFor(userId, spaceId).routineConfig
  if (storage.getItem(key) != null) return
  storage.setItem(key, JSON.stringify(seed ?? seedFor()))
}

function writeSeedPlanIfMissing(storage, userId, spaceId, plan) {
  const key = keysFor(userId, spaceId).plan
  if (storage.getItem(key) != null) return
  storage.setItem(key, JSON.stringify(snapshotPlan(plan ?? GENERIC_PLAN)))
}

function ensureOnboardingPending(storage, spaceId) {
  const key = onboardingKeyFor(spaceOf(storage, spaceId))
  if (storage.getItem(key) != null) return
  storage.setItem(key, JSON.stringify({ seen: false }))
}

function optionalField(value) {
  if (value == null) return undefined
  const trimmed = String(value).trim().slice(0, NAME_MAX)
  return trimmed || undefined
}

function applyProfilePatch(user, patch = {}) {
  if (Object.prototype.hasOwnProperty.call(patch, 'name')) {
    const trimmed = trimName(patch.name)
    if (!trimmed) return { ok: false, error: 'Nombre requerido' }
    user.name = trimmed
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'city')) {
    const city = optionalField(patch.city)
    if (city) user.city = city
    else delete user.city
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'sex')) {
    const sex = optionalField(patch.sex)
    if (sex) user.sex = sex
    else delete user.sex
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'theme')) {
    user.theme = normalizeTheme(patch.theme)
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'legacyBlobImported')) {
    if (patch.legacyBlobImported) user.legacyBlobImported = true
    else delete user.legacyBlobImported
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'email')) {
    const email = normalizeEmail(patch.email)
    if (patch.email != null && String(patch.email).trim() !== '' && !email) {
      return { ok: false, error: 'Correo inválido' }
    }
    if (email) {
      user.email = email
      delete user.isDefault
    } else {
      delete user.email
    }
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'isDefault')) {
    if (patch.isDefault && !user.email) user.isDefault = true
    else delete user.isDefault
  }
  user.updatedAt = Date.now()
  return { ok: true }
}

function readTombstones(storage, spaceId) {
  const key = tombstoneKey(spaceId)
  if (!key) return []
  const raw = storage.getItem(key)
  if (raw == null || String(raw).trim() === '') return []
  try {
    const data = JSON.parse(raw)
    return Array.isArray(data) ? data.filter((row) => row && typeof row.profile_id === 'string') : []
  } catch {
    return []
  }
}

function writeTombstones(storage, spaceId, rows) {
  const key = tombstoneKey(spaceId)
  if (!key) return
  storage.setItem(key, JSON.stringify(rows))
}

export function listTombstones(storage, spaceId) {
  return readTombstones(storage, spaceOf(storage, spaceId))
}

export function clearTombstone(storage, profileId, spaceId) {
  const space = spaceOf(storage, spaceId)
  const next = readTombstones(storage, space).filter((row) => row.profile_id !== profileId)
  writeTombstones(storage, space, next)
}

export function createUser(storage, name, extras = {}, spaceId) {
  const space = spaceOf(storage, spaceId)
  const trimmed = trimName(name)
  if (!trimmed) return { ok: false, error: 'Nombre requerido' }
  const email = normalizeEmail(extras.email)
  if (extras.email != null && String(extras.email).trim() !== '' && !email) {
    return { ok: false, error: 'Correo inválido' }
  }
  const meta = loadMeta(storage, space) || { activeUserId: null, users: [] }
  const id = uniqueId(meta.users, slugify(trimmed))
  const user = {
    id,
    name: trimmed,
    updatedAt: Date.now(),
    theme: normalizeTheme(extras.theme),
  }
  const city = optionalField(extras.city)
  const sex = optionalField(extras.sex)
  if (city) user.city = city
  if (sex) user.sex = sex
  if (extras.legacyBlobImported) user.legacyBlobImported = true
  if (email) user.email = email
  const hasDefault = meta.users.some((row) => row.isDefault && !row.email)
  if (!email && (extras.isDefault === true || !hasDefault)) {
    if (extras.isDefault === true) {
      for (const row of meta.users) delete row.isDefault
    }
    user.isDefault = true
  }
  meta.users.push(user)
  if (!meta.activeUserId) meta.activeUserId = id
  saveMeta(storage, meta, space)
  writeSeedConfigIfMissing(storage, id, space)
  writeSeedPlanIfMissing(storage, id, space)
  return { ok: true, user: cloneUser(user) }
}

export function renameUser(storage, userId, name, spaceId) {
  return updateProfile(storage, userId, { name }, spaceId)
}

export function updateProfile(storage, userId, patch = {}, spaceId) {
  const space = spaceOf(storage, spaceId)
  const meta = loadMeta(storage, space)
  if (!meta || meta.users.length === 0) return { ok: false, error: 'Sin perfiles' }
  const user = meta.users.find((row) => row.id === userId)
  if (!user) return { ok: false, error: 'Perfil no encontrado' }
  const applied = applyProfilePatch(user, patch)
  if (!applied.ok) return applied
  saveMeta(storage, meta, space)
  const touchesSyncMeta = ['name', 'city', 'sex', 'theme'].some((key) => (
    Object.prototype.hasOwnProperty.call(patch, key)
  ))
  if (touchesSyncMeta) bumpUpdatedAt(storage, keysFor(userId, space))
  return { ok: true, user: cloneUser(user) }
}

export function setCloudUid(storage, userId, cloudUid, spaceId) {
  const space = spaceOf(storage, spaceId)
  const meta = loadMeta(storage, space)
  if (!meta) return { ok: false, error: 'Sin perfiles' }
  const user = meta.users.find((row) => row.id === userId)
  if (!user) return { ok: false, error: 'Perfil no encontrado' }
  if (cloudUid == null || cloudUid === '') delete user.cloudUid
  else user.cloudUid = String(cloudUid)
  user.updatedAt = Date.now()
  saveMeta(storage, meta, space)
  return { ok: true, user: cloneUser(user) }
}

function removeProfileKeys(storage, userId, spaceId) {
  const profileKeys = keysFor(userId, spaceId)
  for (const key of Object.values(profileKeys)) {
    storage.removeItem(key)
  }
  storage.removeItem(updatedAtKey(profileKeys))
  storage.removeItem(revisionKey(profileKeys))
  storage.removeItem(lastRemoteRevisionKey(profileKeys))
}

/** Baja local sin tombstone (p. ej. el remoto ya marcó deleted). Permite dejar el espacio vacío. */
export function removeLocalProfile(storage, userId, spaceId) {
  const space = spaceOf(storage, spaceId)
  const meta = loadMeta(storage, space)
  if (!meta) return { ok: false, error: 'Sin perfiles' }
  const index = meta.users.findIndex((row) => row.id === userId)
  if (index < 0) return { ok: false, error: 'Perfil no encontrado' }
  removeProfileKeys(storage, userId, space)
  meta.users.splice(index, 1)
  meta.activeUserId = meta.activeUserId === userId
    ? (meta.users[0]?.id ?? null)
    : meta.activeUserId
  saveMeta(storage, meta, space)
  return { ok: true, meta: cloneMeta(meta) }
}

export function deleteUser(storage, userId, spaceId) {
  const space = spaceOf(storage, spaceId)
  const meta = loadMeta(storage, space)
  if (!meta) return { ok: false, error: 'Sin perfiles' }
  if (meta.users.length <= 1) {
    return { ok: false, error: 'No se puede eliminar el último perfil' }
  }
  const profileKeys = keysFor(userId, space)
  const revision = Number(storage.getItem(revisionKey(profileKeys))) || 0
  const removed = removeLocalProfile(storage, userId, space)
  if (!removed.ok) return removed
  if (!isGuestSpace(space)) {
    const rows = readTombstones(storage, space).filter((row) => row.profile_id !== userId)
    rows.push({ profile_id: userId, revision: revision + 1 })
    writeTombstones(storage, space, rows)
  }
  return removed
}

export function setActiveUser(storage, userId, spaceId) {
  const space = spaceOf(storage, spaceId)
  const meta = loadMeta(storage, space)
  if (!meta) return { ok: false, error: 'Sin perfiles' }
  if (!meta.users.some((row) => row.id === userId)) {
    return { ok: false, error: 'Perfil no encontrado' }
  }
  meta.activeUserId = userId
  saveMeta(storage, meta, space)
  return { ok: true, meta: cloneMeta(meta) }
}

export function upsertLocalProfile(storage, user, spaceId) {
  const space = spaceOf(storage, spaceId)
  const meta = loadMeta(storage, space) || { activeUserId: null, users: [] }
  const next = cloneUser(user)
  const index = meta.users.findIndex((row) => row.id === next.id)
  if (index < 0) meta.users.push(next)
  else meta.users[index] = next
  if (!meta.activeUserId) meta.activeUserId = next.id
  saveMeta(storage, meta, space)
  return cloneUser(next)
}

export function loadImportMap(storage, uid) {
  if (!uid) return {}
  const raw = storage.getItem(importMapKey(uid))
  if (raw == null || String(raw).trim() === '') return {}
  try {
    const data = JSON.parse(raw)
    if (!data || typeof data !== 'object' || Array.isArray(data)) return {}
    const map = {}
    for (const [src, dest] of Object.entries(data)) {
      if (typeof src === 'string' && typeof dest === 'string' && USER_ID_RE.test(dest)) map[src] = dest
    }
    return map
  } catch {
    return {}
  }
}

export function saveImportMap(storage, uid, map) {
  if (!uid) return
  storage.setItem(importMapKey(uid), JSON.stringify(map || {}))
}

function parseStoredPlan(raw) {
  if (raw == null || String(raw).trim() === '') return null
  try {
    const data = JSON.parse(raw)
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null
    return data
  } catch {
    return null
  }
}

export function copyProfileDomain(storage, srcKeys, destKeys, { includeSession = false } = {}) {
  const skip = includeSession ? new Set() : new Set(['session', 'live'])
  for (const [field, key] of Object.entries(srcKeys || {})) {
    if (skip.has(field) || !destKeys?.[field]) continue
    const raw = storage.getItem(key)
    if (raw == null) continue
    if (field === 'plan' && isGenericPlan(parseStoredPlan(raw))) {
      const destPlan = parseStoredPlan(storage.getItem(destKeys.plan))
      if (destPlan && !isGenericPlan(destPlan)) continue
    }
    storage.setItem(destKeys[field], raw)
  }
  const updatedAt = storage.getItem(updatedAtKey(srcKeys))
  if (updatedAt != null) storage.setItem(updatedAtKey(destKeys), updatedAt)
  const revision = storage.getItem(revisionKey(srcKeys))
  if (revision != null) storage.setItem(revisionKey(destKeys), revision)
}

function hasGlobalDomain(storage) {
  return GLOBAL_DOMAIN_FIELDS.some((field) => storage.getItem(STORAGE_KEYS[field]) != null)
}

function copyGlobalsTo(storage, userId) {
  const dest = keysFor(userId, GUEST_SPACE)
  for (const field of GLOBAL_DOMAIN_FIELDS) {
    const raw = storage.getItem(STORAGE_KEYS[field])
    if (raw == null) continue
    storage.setItem(dest[field], raw)
    storage.removeItem(STORAGE_KEYS[field])
  }
}

function seedUser(id, name, now) {
  return { id, name, updatedAt: now, theme: normalizeTheme() }
}

const GUEST_BOOTSTRAP_IDS = new Set(['armando', 'novia', 'michelle', 'miche'])

function guestProfileHasUserData(storage, userId) {
  const keys = keysFor(userId, GUEST_SPACE)
  for (const field of ['history', 'calendar', 'session', 'live', 'gaps']) {
    const raw = storage.getItem(keys[field])
    if (raw == null || String(raw).trim() === '') continue
    try {
      const data = JSON.parse(raw)
      if (Array.isArray(data) && data.length > 0) return true
      if (data && typeof data === 'object' && !Array.isArray(data) && Object.keys(data).length > 0) {
        return true
      }
    } catch {
      return true
    }
  }
  const routinesRaw = storage.getItem(keys.routines)
  if (routinesRaw == null || String(routinesRaw).trim() === '') return false
  try {
    const routines = JSON.parse(routinesRaw)
    if (!Array.isArray(routines) || routines.length === 0) return false
    // Seeds de plantilla no cuentan como dato de usuario en guest.
    const seedIds = new Set(['s1', 's2', 'f-s1', 'f-s2', 'j-s1', 'j-s2'])
    return routines.some((routine) => routine && !seedIds.has(routine.id))
  } catch {
    return true
  }
}

/** Guest con solo perfiles bootstrap (Armando/Novia/Michelle) y sin historial propio → vacío. */
export function retireObsoleteGuestBootstrap(storage) {
  const meta = loadMeta(storage, GUEST_SPACE)
  if (!meta || meta.users.length === 0) {
    return { activeUserId: null, users: [] }
  }
  if (meta.users.some((user) => !GUEST_BOOTSTRAP_IDS.has(user.id))) {
    return cloneMeta(meta)
  }
  if (meta.users.some((user) => guestProfileHasUserData(storage, user.id))) {
    return cloneMeta(meta)
  }
  for (const user of meta.users) {
    removeProfileKeys(storage, user.id, GUEST_SPACE)
  }
  const empty = { activeUserId: null, users: [] }
  saveMeta(storage, empty, GUEST_SPACE)
  ensureOnboardingPending(storage, GUEST_SPACE)
  return cloneMeta(empty)
}

export function migrateLegacyIfNeeded(storage) {
  const existing = loadMeta(storage, GUEST_SPACE)
  if (existing) return retireObsoleteGuestBootstrap(storage)

  const now = Date.now()
  if (!hasGlobalDomain(storage)) {
    const meta = { activeUserId: null, users: [] }
    saveMeta(storage, meta, GUEST_SPACE)
    ensureOnboardingPending(storage, GUEST_SPACE)
    return cloneMeta(meta)
  }

  copyGlobalsTo(storage, 'armando')
  const meta = {
    activeUserId: 'armando',
    users: [
      seedUser('armando', 'Armando', now),
      seedUser('novia', 'Novia', now),
    ],
  }
  saveMeta(storage, meta, GUEST_SPACE)
  writeSeedConfigIfMissing(storage, 'armando', GUEST_SPACE, seedFor('armando'))
  writeSeedConfigIfMissing(storage, 'novia', GUEST_SPACE, seedFor('novia'))
  writeSeedPlanIfMissing(storage, 'armando', GUEST_SPACE, ARMANDO_PLAN)
  return cloneMeta(meta)
}
