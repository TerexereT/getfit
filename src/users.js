import { META_KEY, STORAGE_KEYS, keysFor } from './config.js'
import { seedFor } from './routineConfig.js'
import { updatedAtKey } from './sync.js'

const USER_ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const NAME_MAX = 40
const GLOBAL_DOMAIN_FIELDS = ['routines', 'settings', 'plan', 'calendar', 'history', 'session', 'live']

function cloneUser(user) {
  const next = {
    id: user.id,
    name: user.name,
    updatedAt: user.updatedAt,
  }
  if (user.cloudUid != null) next.cloudUid = user.cloudUid
  return next
}

function cloneMeta(meta) {
  return {
    activeUserId: meta.activeUserId,
    users: meta.users.map(cloneUser),
  }
}

export function loadMeta(storage) {
  const raw = storage.getItem(META_KEY)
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
      }
      if (typeof row.cloudUid === 'string') user.cloudUid = row.cloudUid
      users.push(user)
    }
    if (users.length === 0) return null
    const activeUserId = users.some((user) => user.id === data.activeUserId)
      ? data.activeUserId
      : users[0].id
    return { activeUserId, users }
  } catch {
    return null
  }
}

export function saveMeta(storage, meta) {
  storage.setItem(META_KEY, JSON.stringify(cloneMeta(meta)))
}

export function listUsers(storage) {
  const meta = loadMeta(storage)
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

function writeSeedConfigIfMissing(storage, userId) {
  const key = keysFor(userId).routineConfig
  if (storage.getItem(key) != null) return
  storage.setItem(key, JSON.stringify(seedFor(userId)))
}

export function createUser(storage, name) {
  const trimmed = trimName(name)
  if (!trimmed) return { ok: false, error: 'Nombre requerido' }
  const meta = loadMeta(storage) || { activeUserId: null, users: [] }
  const id = uniqueId(meta.users, slugify(trimmed))
  const user = { id, name: trimmed, updatedAt: Date.now() }
  meta.users.push(user)
  if (!meta.activeUserId) meta.activeUserId = id
  saveMeta(storage, meta)
  writeSeedConfigIfMissing(storage, id)
  return { ok: true, user: cloneUser(user) }
}

export function renameUser(storage, userId, name) {
  const meta = loadMeta(storage)
  if (!meta) return { ok: false, error: 'Sin perfiles' }
  const user = meta.users.find((row) => row.id === userId)
  if (!user) return { ok: false, error: 'Perfil no encontrado' }
  const trimmed = trimName(name)
  if (!trimmed) return { ok: false, error: 'Nombre requerido' }
  user.name = trimmed
  user.updatedAt = Date.now()
  saveMeta(storage, meta)
  return { ok: true, user: cloneUser(user) }
}

export function setCloudUid(storage, userId, cloudUid) {
  const meta = loadMeta(storage)
  if (!meta) return { ok: false, error: 'Sin perfiles' }
  const user = meta.users.find((row) => row.id === userId)
  if (!user) return { ok: false, error: 'Perfil no encontrado' }
  if (cloudUid == null || cloudUid === '') delete user.cloudUid
  else user.cloudUid = String(cloudUid)
  user.updatedAt = Date.now()
  saveMeta(storage, meta)
  return { ok: true, user: cloneUser(user) }
}

export function deleteUser(storage, userId) {
  const meta = loadMeta(storage)
  if (!meta) return { ok: false, error: 'Sin perfiles' }
  if (meta.users.length <= 1) {
    return { ok: false, error: 'No se puede eliminar el último perfil' }
  }
  const index = meta.users.findIndex((row) => row.id === userId)
  if (index < 0) return { ok: false, error: 'Perfil no encontrado' }
  const profileKeys = keysFor(userId)
  for (const key of Object.values(profileKeys)) {
    storage.removeItem(key)
  }
  storage.removeItem(updatedAtKey(profileKeys))
  meta.users.splice(index, 1)
  if (meta.activeUserId === userId) meta.activeUserId = meta.users[0].id
  saveMeta(storage, meta)
  return { ok: true, meta: cloneMeta(meta) }
}

export function setActiveUser(storage, userId) {
  const meta = loadMeta(storage)
  if (!meta) return { ok: false, error: 'Sin perfiles' }
  if (!meta.users.some((row) => row.id === userId)) {
    return { ok: false, error: 'Perfil no encontrado' }
  }
  meta.activeUserId = userId
  saveMeta(storage, meta)
  return { ok: true, meta: cloneMeta(meta) }
}

function hasGlobalDomain(storage) {
  return GLOBAL_DOMAIN_FIELDS.some((field) => storage.getItem(STORAGE_KEYS[field]) != null)
}

function copyGlobalsTo(storage, userId) {
  const dest = keysFor(userId)
  for (const field of GLOBAL_DOMAIN_FIELDS) {
    const raw = storage.getItem(STORAGE_KEYS[field])
    if (raw == null) continue
    storage.setItem(dest[field], raw)
    storage.removeItem(STORAGE_KEYS[field])
  }
}

function seedUser(id, name, now) {
  return { id, name, updatedAt: now }
}

export function migrateLegacyIfNeeded(storage) {
  const existing = loadMeta(storage)
  if (existing) return cloneMeta(existing)

  const now = Date.now()
  if (!hasGlobalDomain(storage)) {
    const meta = {
      activeUserId: 'armando',
      users: [seedUser('armando', 'Armando', now)],
    }
    saveMeta(storage, meta)
    writeSeedConfigIfMissing(storage, 'armando')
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
  saveMeta(storage, meta)
  writeSeedConfigIfMissing(storage, 'armando')
  writeSeedConfigIfMissing(storage, 'novia')
  return cloneMeta(meta)
}
