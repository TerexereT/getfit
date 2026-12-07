import { SUPABASE_URL, SUPABASE_ANON_KEY } from './supabase.public.js'
import {
  GUEST_SPACE,
  accountSpaceId,
  conflictsKey,
  isGuestSpace,
  keysFor,
  normalizeTheme,
  parseKeys,
  readSpaceId,
  readSpaceUid,
} from './config.js'
import {
  applyBlob,
  bumpUpdatedAt,
  conflictWinner,
  detectRevisionConflict,
  mergeConflict,
  onUpdatedAtBump,
  pickSyncBlob,
  readLastRemoteRevision,
  readRevision,
  readUpdatedAt,
  remapSpoterForImport,
  setLastRemoteRevision,
  SYNC_FIELDS,
} from './sync.js'
import { isGenericPlan } from './plan.js'
import {
  clearTombstone,
  copyProfileDomain,
  createUser,
  listTombstones,
  listUsers,
  loadImportMap,
  loadMeta,
  removeLocalProfile,
  saveImportMap,
  setAccountContext,
  setGuestContext,
  updateProfile,
  upsertLocalProfile,
} from './users.js'
import { signupMetadataForKind } from './exerciseQuota.js'

const SDK_URL = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm'

let sdkImport = () => import(SDK_URL)
let cachedClient = null
let signedInUser = null
let lastStorage = null
let lastStatus = ''
let lastStatusError = false
const pendingPushes = new Map()
let lastConflicts = []
const signedOutListeners = new Set()

/** La app cancela recordatorios al cerrar sesión (este módulo no importa la UI). */
export function onSignedOut(fn) {
  if (typeof fn !== 'function') return () => {}
  signedOutListeners.add(fn)
  return () => signedOutListeners.delete(fn)
}

function notifySignedOut() {
  for (const fn of signedOutListeners) {
    try { fn() } catch { /* el cliente reporta */ }
  }
}

export function hasPublicConfig(url = SUPABASE_URL, anon = SUPABASE_ANON_KEY) {
  return typeof url === 'string' && url.trim() !== '' && typeof anon === 'string' && anon.trim() !== ''
}

export function getAccountStatus() {
  return lastStatus
}

export function setAccountStatus(text, { error = false } = {}) {
  lastStatus = text == null ? '' : String(text)
  lastStatusError = Boolean(error)
  if (typeof document === 'undefined') return
  const nodes = typeof document.querySelectorAll === 'function'
    ? [...document.querySelectorAll('[data-account-status], #cuenta-status')]
    : []
  if (!nodes.length && typeof document.getElementById === 'function') {
    const legacy = document.getElementById('cuenta-status')
    if (legacy) nodes.push(legacy)
  }
  for (const node of nodes) {
    node.textContent = lastStatus
    if (lastStatus) node.hidden = false
    node.dataset.error = error ? 'true' : 'false'
  }
}

const SYNC_WAIT_LABEL = 'Sincronizando…'
let syncWaitDepth = 0
let syncWaitSaved = null

function beginSyncWait() {
  if (syncWaitDepth === 0) {
    syncWaitSaved = { text: getAccountStatus(), error: lastStatusError }
  }
  syncWaitDepth += 1
  setAccountStatus(SYNC_WAIT_LABEL)
}

function endSyncWait() {
  syncWaitDepth = Math.max(0, syncWaitDepth - 1)
  if (syncWaitDepth !== 0 || getAccountStatus() !== SYNC_WAIT_LABEL) return
  const saved = syncWaitSaved
  syncWaitSaved = null
  if (saved) setAccountStatus(saved.text, { error: saved.error })
  else setAccountStatus('')
}

export function getSignedInUser() {
  return signedInUser
}

export function generateSuggestedPassword(byteLength = 12) {
  const size = Number.isInteger(byteLength) && byteLength > 0 ? byteLength : 12
  const bytes = new Uint8Array(size)
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes)
  } else {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256)
  }
  return Array.from(bytes, (n) => n.toString(16).padStart(2, '0')).join('')
}

/**
 * getFit en GitHub Pages. Signup/recovery mandan el mail acá.
 * Dashboard (orquestador, no este módulo): Site URL = GETFIT_PROD_URL;
 * Redirect URLs allowlist = GETFIT_PROD_URL (+ localhost solo en dev).
 */
export const GETFIT_PROD_URL = 'https://terexeret.github.io/getfit/'

function currentLocation() {
  return typeof location === 'undefined' ? undefined : location
}

function isGetFitPagesLocation(loc) {
  if (!loc?.origin) return false
  try {
    const url = new URL(loc.pathname || '/', loc.origin)
    if (url.hostname !== 'terexeret.github.io') return false
    const path = url.pathname.replace(/\/+$/, '') || '/'
    return path === '/getfit' || path.startsWith('/getfit/')
  } catch {
    return false
  }
}

function authRedirectBase(loc = currentLocation()) {
  if (isGetFitPagesLocation(loc)) {
    try {
      return new URL(loc.pathname || '/getfit/', loc.origin).toString()
    } catch {
      return GETFIT_PROD_URL
    }
  }
  // localhost, tests sin location, u origin que no sea Pages getFit:
  // el enlace de Auth debe abrir la PWA en Pages, no 127.0.0.1 ni un path viejo.
  return GETFIT_PROD_URL
}

export function appAuthRedirectUrl({ recovery = false } = {}) {
  try {
    const url = new URL(authRedirectBase())
    if (recovery) url.searchParams.set('recovery', '1')
    return url.toString()
  } catch {
    return undefined
  }
}

export function formatSyncError(err) {
  const msg = String(err?.message || err?.error_description || err || '')
  const lower = msg.toLowerCase()
  if (lower.includes('paused') || lower.includes('project is paused') || lower.includes('inactive')) {
    return 'El proyecto de Supabase está pausado. Reanudaló en el dashboard.'
  }
  if (
    lower.includes('invalid login')
    || lower.includes('invalid_credentials')
    || lower.includes('invalid login credentials')
    || lower.includes('wrong password')
  ) {
    return 'Correo o clave incorrectos.'
  }
  if (
    lower.includes('failed to fetch')
    || lower.includes('networkerror')
    || lower.includes('fetch failed')
    || err?.name === 'TypeError'
  ) {
    return 'Sin red. Los datos de este teléfono siguen.'
  }
  return msg || 'No se pudo sincronizar.'
}

/** Solo tests: sustituye el `import()` del CDN. */
export function setSdkImport(fn) {
  sdkImport = typeof fn === 'function' ? fn : () => import(SDK_URL)
  cachedClient = null
}

export async function getClient() {
  if (!hasPublicConfig()) return null
  if (cachedClient) return cachedClient
  const mod = await sdkImport()
  cachedClient = mod.createClient(SUPABASE_URL, SUPABASE_ANON_KEY)
  return cachedClient
}

function pendingPushKey(uid, profileId) {
  return `${uid}:${profileId}`
}

function rememberStorage(storage) {
  if (storage) lastStorage = storage
}

export function getSyncConflicts() {
  return lastConflicts.slice()
}

function writeConflicts(storage, uid, conflicts) {
  lastConflicts = Array.isArray(conflicts) ? conflicts.map((row) => ({ ...row })) : []
  if (storage && uid) {
    storage.setItem(conflictsKey(uid), JSON.stringify(lastConflicts))
  }
}

function isNetworkError(err) {
  const msg = String(err?.message || err?.error_description || err || '').toLowerCase()
  return (
    msg.includes('failed to fetch')
    || msg.includes('networkerror')
    || msg.includes('fetch failed')
    || err?.name === 'TypeError'
  )
}

function blobHasData(blob) {
  if (!blob || typeof blob !== 'object') return false
  return SYNC_FIELDS.some((field) => blob[field] != null)
}

function blobHasUserData(blob) {
  if (!blob || typeof blob !== 'object') return false
  return SYNC_FIELDS.some((field) => {
    if (field === 'routineConfig') return false
    if (field === 'plan' && isGenericPlan(blob.plan)) return false
    return blob[field] != null
  })
}

function blobsDiffer(local, remote, { ignore = [] } = {}) {
  for (const field of SYNC_FIELDS) {
    if (ignore.includes(field)) continue
    try {
      if (JSON.stringify(local?.[field] ?? null) !== JSON.stringify(remote?.[field] ?? null)) return true
    } catch {
      return true
    }
  }
  return false
}

function rowBlob(row) {
  const blob = row?.blob && typeof row.blob === 'object' && !Array.isArray(row.blob)
    ? { ...row.blob }
    : {}
  const at = Number(row?.updated_at_ms)
  blob.updatedAt = Number.isFinite(at) ? at : Number(blob.updatedAt) || 0
  blob.revision = Number(row?.revision) || 0
  return blob
}

function userFromRow(row) {
  const user = {
    id: row.profile_id,
    name: typeof row.display_name === 'string' ? row.display_name : row.profile_id,
    updatedAt: Number(row.updated_at_ms) || 0,
    theme: normalizeTheme(row.theme),
  }
  if (row.city) user.city = String(row.city)
  if (row.sex) user.sex = String(row.sex)
  if (row.legacy_blob_imported) user.legacyBlobImported = true
  return user
}

function profileRow(storage, uid, user, keys, { deleted = false, legacyBlobImported } = {}) {
  const blob = pickSyncBlob(storage, keys)
  return {
    user_id: uid,
    profile_id: user.id,
    display_name: user.name,
    city: user.city ?? null,
    sex: user.sex ?? null,
    theme: normalizeTheme(user.theme),
    revision: readRevision(storage, keys),
    updated_at_ms: readUpdatedAt(storage, keys),
    deleted,
    blob,
    legacy_blob_imported: legacyBlobImported ?? Boolean(user.legacyBlobImported),
  }
}

function show(id, visible) {
  if (typeof document === 'undefined') return
  const node = document.getElementById(id)
  if (node) node.hidden = !visible
}

function paintAccountAddress(id, inSession) {
  const addr = document.getElementById(id)
  if (!addr) return
  addr.hidden = !inSession || !signedInUser?.email
  addr.textContent = inSession ? (signedInUser.email || '') : ''
}

export function renderCuenta() {
  const inSession = Boolean(signedInUser)
  show('cuenta-card', inSession)
  show('account-member', inSession)
  show('settings-account', inSession)
  if (!inSession) show('dlg-password', false)
  if (typeof document === 'undefined') return
  paintAccountAddress('account-address', inSession)
  paintAccountAddress('settings-account-address', inSession)
}

const PASSWORD_UPDATED = 'Contraseña actualizada.'

/** Validación de cliente y una sola llamada a `update`. Confirmación no viaja. */
export async function runPasswordChange(password, confirm, update) {
  const next = String(password ?? '')
  const again = String(confirm ?? '')
  if (next.length < 8 || again.length < 8) {
    return { ok: false, called: false, close: false, error: 'Mínimo 8 caracteres.' }
  }
  if (next !== again) {
    return { ok: false, called: false, close: false, error: 'Las contraseñas no coinciden.' }
  }
  let result
  try {
    result = await update(next)
  } catch (err) {
    return { ok: false, called: true, close: false, error: formatSyncError(err) }
  }
  if (result?.ok) {
    return { ok: true, called: true, close: true, message: PASSWORD_UPDATED }
  }
  const error = result?.error
    ? formatSyncError(result.error)
    : (getAccountStatus() || 'No se pudo actualizar la contraseña.')
  return { ok: false, called: true, close: false, error }
}

async function listRemoteProfiles(client, uid) {
  const { data, error } = await client
    .from('account_profiles')
    .select('*')
    .eq('user_id', uid)
  if (error) return { rows: [], error }
  return { rows: Array.isArray(data) ? data : [], error: null }
}

async function upsertProfileRow(client, row) {
  return client.from('account_profiles').upsert(row, { onConflict: 'user_id,profile_id' })
}

async function readLegacyUserBlob(client, uid) {
  try {
    const table = client.from('user_blobs')
    if (!table || typeof table.select !== 'function') return null
    const { data, error } = await table.select('blob, updated_at_ms').eq('user_id', uid).maybeSingle()
    if (error || !data) return null
    return {
      ...(data.blob && typeof data.blob === 'object' && !Array.isArray(data.blob) ? data.blob : {}),
      updatedAt: Number(data.updated_at_ms) || 0,
    }
  } catch {
    return null
  }
}

function applyRemoteProfile(storage, spaceId, row) {
  const user = upsertLocalProfile(storage, userFromRow(row), spaceId)
  const keys = keysFor(user.id, spaceId)
  applyBlob(storage, keys, rowBlob(row), {
    revision: Number(row.revision) || 0,
    lastRemoteRevision: Number(row.revision) || 0,
  })
  return keys
}

async function pushProfileRow(client, storage, uid, user, keys, extras) {
  const row = profileRow(storage, uid, user, keys, extras)
  const { error } = await upsertProfileRow(client, row)
  if (error) return { ok: false, error }
  setLastRemoteRevision(storage, keys, row.revision)
  pendingPushes.delete(pendingPushKey(uid, user.id))
  return { ok: true, row }
}

function markPending(uid, profileId, storage, keys, extra = {}) {
  pendingPushes.set(pendingPushKey(uid, profileId), {
    uid,
    profileId,
    storage,
    keys,
    kind: extra.kind || 'upsert',
    revision: extra.revision,
    displayName: extra.displayName,
  })
}

function accountKeysFor(storage, uid, fallbackKeys) {
  const spaceId = accountSpaceId(uid)
  const activeId = loadMeta(storage, spaceId)?.activeUserId
    || listUsers(storage, spaceId)[0]?.id
    || parseKeys(fallbackKeys || {}).userId
  return keysFor(activeId && activeId !== '_' ? activeId : (parseKeys(fallbackKeys || {}).userId || '_'), spaceId)
}

async function readRemoteProfile(client, uid, profileId) {
  try {
    const table = client.from('account_profiles')
    if (!table || typeof table.select !== 'function') return null
    const { data, error } = await table.select('*').eq('user_id', uid).eq('profile_id', profileId).maybeSingle()
    if (error || data == null) return null
    if (Array.isArray(data)) return data.find((row) => row.profile_id === profileId) || null
    return data
  } catch {
    return null
  }
}

const CONFLICT_BACKUP_LIMIT = 3

function conflictBackupKey(uid, profileId) {
  return `getfit.acct.${uid}.backup.${profileId}.v1`
}

function preEstadosKey(uid, profileId) {
  return `getfit.backup.pre-estados.${uid}.${profileId}`
}

function readJsonArray(storage, key) {
  try {
    const data = JSON.parse(storage.getItem(key) || '[]')
    return Array.isArray(data) ? data : []
  } catch {
    return []
  }
}

function rememberConflictBackup(storage, uid, profileId, blob) {
  if (!storage || !uid || !profileId || blob == null) return
  const key = conflictBackupKey(uid, profileId)
  const list = readJsonArray(storage, key)
  const snapshot = { savedAt: Date.now(), blob }
  const last = list[list.length - 1]
  try {
    if (last && JSON.stringify(last.blob) === JSON.stringify(snapshot.blob)) return
  } catch { /* sigue y guarda */ }
  list.push(snapshot)
  while (list.length > CONFLICT_BACKUP_LIMIT) list.shift()
  storage.setItem(key, JSON.stringify(list))
}

function snapshotPreEstados(storage, uid, spaceId) {
  if (!storage || !uid) return
  for (const user of listUsers(storage, spaceId)) {
    const key = preEstadosKey(uid, user.id)
    if (storage.getItem(key) != null) continue
    storage.setItem(key, JSON.stringify({
      savedAt: Date.now(),
      blob: pickSyncBlob(storage, keysFor(user.id, spaceId)),
    }))
  }
}

function profileNeedsMerge(storage, keys, local, remote) {
  if (!remote || remote.deleted) return false
  const lastRemote = readLastRemoteRevision(storage, keys)
  const localRev = readRevision(storage, keys)
  const remoteRev = Number(remote.revision) || 0
  if (detectRevisionConflict(localRev, lastRemote, remoteRev)) return true
  const remoteBlob = rowBlob(remote)
  const dirty = lastRemote == null ? blobHasUserData(local) : localRev > lastRemote
  const remoteChanged = lastRemote == null ? blobHasData(remoteBlob) : remoteRev !== lastRemote
  return Boolean(dirty && remoteChanged && (lastRemote != null || blobsDiffer(local, remoteBlob)))
}

async function uploadMergedProfile(client, storage, uid, user, keys, remoteRow, local, remoteBlob) {
  const localRev = readRevision(storage, keys)
  const remoteRev = Number(remoteRow?.revision) || 0
  const winner = conflictWinner(local, remoteBlob)
  rememberConflictBackup(storage, uid, user.id, winner === 'remote' ? local : remoteBlob)
  const nextRev = Math.max(localRev, remoteRev) + 1
  const now = Date.now()
  const blob = { ...mergeConflict(local, remoteBlob), updatedAt: now, revision: nextRev }
  const row = {
    user_id: uid,
    profile_id: user.id,
    display_name: user.name,
    city: user.city ?? null,
    sex: user.sex ?? null,
    theme: normalizeTheme(user.theme),
    revision: nextRev,
    updated_at_ms: now,
    deleted: false,
    blob,
    legacy_blob_imported: Boolean(user.legacyBlobImported || remoteRow?.legacy_blob_imported),
  }
  const { error } = await upsertProfileRow(client, row)
  if (error) return { ok: false, error }
  applyBlob(storage, keys, blob, { revision: nextRev, lastRemoteRevision: nextRev })
  pendingPushes.delete(pendingPushKey(uid, user.id))
  const rest = getSyncConflicts().filter((item) => item.profileId !== user.id)
  if (rest.length !== getSyncConflicts().length) writeConflicts(storage, uid, rest)
  return { ok: true, revision: nextRev }
}

function supabaseAuthTokenKey() {
  try {
    const ref = new URL(SUPABASE_URL).hostname.split('.')[0]
    return ref ? `sb-${ref}-auth-token` : null
  } catch {
    return null
  }
}

function clearLocalAuthToken(storage) {
  if (!storage || typeof storage.removeItem !== 'function') return
  const key = supabaseAuthTokenKey()
  if (key) {
    storage.removeItem(key)
    storage.removeItem(`${key}-code-verifier`)
  }
  if (typeof storage.key !== 'function' || typeof storage.length !== 'number') return
  const extra = []
  for (let i = 0; i < storage.length; i += 1) {
    const name = storage.key(i)
    if (name && name.startsWith('sb-') && name.includes('auth-token')) extra.push(name)
  }
  for (const name of extra) storage.removeItem(name)
}

function releaseLocalAccount(storage) {
  signedInUser = null
  lastConflicts = []
  if (storage) {
    const uid = readSpaceUid(storage)
    setGuestContext(storage)
    clearLocalAuthToken(storage)
    if (uid) writeConflicts(storage, uid, [])
  }
  notifySignedOut()
}

export async function pullMergePush(storage, keys, client, session) {
  const uid = session?.user?.id
  if (!uid) return { ok: false, error: 'Sin sesión' }
  rememberStorage(storage)
  const spaceId = setAccountContext(storage, uid)
  beginSyncWait()
  try {
  snapshotPreEstados(storage, uid, spaceId)
  const { rows, error } = await listRemoteProfiles(client, uid)
  if (error) {
    setAccountStatus(formatSyncError(error))
    if (isNetworkError(error) && storage) {
      const accountKeys = accountKeysFor(storage, uid, keys)
      const parsed = parseKeys(accountKeys)
      if (parsed.userId && parsed.userId !== '_') {
        markPending(uid, parsed.userId, storage, accountKeys)
      }
    }
    return { ok: false, error }
  }

  const remoteById = new Map(rows.map((row) => [row.profile_id, row]))
  const localUsers = listUsers(storage, spaceId)
  const conflicts = []
  let appliedRemote = 0
  let appliedLocal = 0

  for (const tomb of listTombstones(storage, spaceId)) {
    const remote = remoteById.get(tomb.profile_id)
    const revision = Math.max(Number(tomb.revision) || 0, Number(remote?.revision) || 0)
    const { error: delErr } = await upsertProfileRow(client, {
      user_id: uid,
      profile_id: tomb.profile_id,
      display_name: remote?.display_name || tomb.profile_id,
      city: remote?.city ?? null,
      sex: remote?.sex ?? null,
      theme: normalizeTheme(remote?.theme),
      revision,
      updated_at_ms: Date.now(),
      deleted: true,
      blob: remote?.blob && typeof remote.blob === 'object' ? remote.blob : {},
      legacy_blob_imported: Boolean(remote?.legacy_blob_imported),
    })
    if (delErr) {
      if (isNetworkError(delErr)) {
        markPending(uid, tomb.profile_id, storage, keysFor(tomb.profile_id, spaceId), {
          kind: 'tombstone',
          revision,
          displayName: remote?.display_name || tomb.profile_id,
        })
      }
      setAccountStatus(formatSyncError(delErr))
      return { ok: false, error: delErr, conflicts }
    }
    clearTombstone(storage, tomb.profile_id, spaceId)
    remoteById.delete(tomb.profile_id)
  }

  for (const user of localUsers) {
    const profileKeys = keysFor(user.id, spaceId)
    const local = pickSyncBlob(storage, profileKeys)
    const localRev = readRevision(storage, profileKeys)
    const lastRemote = readLastRemoteRevision(storage, profileKeys)
    const remote = remoteById.get(user.id)
    remoteById.delete(user.id)

    if (!remote || remote.deleted) {
      if (remote?.deleted && lastRemote != null) {
        removeLocalProfile(storage, user.id, spaceId)
        continue
      }
      const pushed = await pushProfileRow(client, storage, uid, user, profileKeys)
      if (!pushed.ok) {
        if (isNetworkError(pushed.error)) markPending(uid, user.id, storage, profileKeys)
        setAccountStatus(formatSyncError(pushed.error))
        return { ok: false, error: pushed.error, conflicts }
      }
      appliedLocal += 1
      continue
    }

    if (profileNeedsMerge(storage, profileKeys, local, remote)) {
      const merged = await uploadMergedProfile(
        client, storage, uid, user, profileKeys, remote, local, rowBlob(remote),
      )
      if (!merged.ok) {
        if (isNetworkError(merged.error)) markPending(uid, user.id, storage, profileKeys)
        setAccountStatus(formatSyncError(merged.error))
        return { ok: false, error: merged.error, conflicts }
      }
      appliedLocal += 1
      continue
    }

    const remoteRev = Number(remote.revision) || 0
    const remoteBlob = rowBlob(remote)
    // Primer sync: plan/cfg semilla (GENERIC/NEUTRAL) no cuentan como dirty de usuario.
    const dirty = lastRemote == null ? blobHasUserData(local) : localRev > lastRemote
    const remoteChanged = lastRemote == null ? blobHasData(remoteBlob) : remoteRev !== lastRemote

    if (dirty && !remoteChanged) {
      const pushed = await pushProfileRow(client, storage, uid, user, profileKeys, {
        legacyBlobImported: Boolean(user.legacyBlobImported || remote.legacy_blob_imported),
      })
      if (!pushed.ok) {
        if (isNetworkError(pushed.error)) markPending(uid, user.id, storage, profileKeys)
        setAccountStatus(formatSyncError(pushed.error))
        return { ok: false, error: pushed.error, conflicts }
      }
      appliedLocal += 1
      continue
    }
    if (remoteChanged && !dirty) {
      applyRemoteProfile(storage, spaceId, remote)
      appliedRemote += 1
      continue
    }

    setLastRemoteRevision(storage, profileKeys, remoteRev)
  }

  for (const row of remoteById.values()) {
    if (row.deleted) continue
    applyRemoteProfile(storage, spaceId, row)
    appliedRemote += 1
  }

  writeConflicts(storage, uid, [])

  let needsLegacyImport = false
  let legacyBlob = null
  const allRows = rows
  const alreadyImported = allRows.some((row) => row.legacy_blob_imported)
  if (!alreadyImported && listUsers(storage, spaceId).length === 0) {
    legacyBlob = await readLegacyUserBlob(client, uid)
    needsLegacyImport = Boolean(legacyBlob)
  }

  if (appliedRemote && !appliedLocal) {
    setAccountStatus('Datos actualizados desde la nube.')
  } else {
    setAccountStatus('Cuenta vinculada.')
  }

  const applied = appliedRemote && appliedLocal
    ? 'mixed'
    : appliedRemote && !appliedLocal ? 'remote' : 'local'
  return { ok: true, applied, conflicts, needsLegacyImport, legacyBlob }
  } finally {
    endSyncWait()
  }
}

export async function importLegacyBlob(storage, client, session, { targetProfileId } = {}) {
  const uid = session?.user?.id
  if (!uid) return { ok: false, error: 'Sin sesión' }
  if (!targetProfileId) return { ok: false, error: 'Perfil receptor requerido' }
  rememberStorage(storage)
  const spaceId = setAccountContext(storage, uid)
  const { rows, error } = await listRemoteProfiles(client, uid)
  if (error) return { ok: false, error }
  if (rows.some((row) => row.legacy_blob_imported) || listUsers(storage, spaceId).some((user) => user.legacyBlobImported)) {
    return { ok: true, skipped: true, reason: 'already-imported' }
  }
  const remote = await readLegacyUserBlob(client, uid)
  if (!remote) return { ok: true, skipped: true, reason: 'no-blob' }

  let meta = loadMeta(storage, spaceId)
  let user = (meta?.users || []).find((row) => row.id === targetProfileId)
  if (!user) {
    const created = createUser(storage, targetProfileId, {}, spaceId)
    if (!created.ok) return created
    if (created.user.id !== targetProfileId) {
      return { ok: false, error: 'No se pudo usar el id receptor' }
    }
    user = created.user
  }
  const keys = keysFor(user.id, spaceId)
  const local = pickSyncBlob(storage, keys)
  if (blobHasUserData(local) && blobsDiffer(local, remote, { ignore: ['routineConfig'] })) {
    writeConflicts(storage, uid, [{
      profileId: user.id,
      conflict: true,
      using: 'local',
      source: 'legacy-blob',
      local: { blob: local, revision: readRevision(storage, keys) },
      remote: { blob: remote, revision: 0 },
    }])
    return { ok: true, pending: true, using: 'local', local, remote }
  }
  if (!blobHasUserData(local)) applyBlob(storage, keys, remote, { revision: readRevision(storage, keys) })
  const pushed = await pushProfileRow(client, storage, uid, user, keys, { legacyBlobImported: true })
  if (!pushed.ok) {
    if (isNetworkError(pushed.error)) markPending(uid, user.id, storage, keys)
    return pushed
  }
  const marked = updateProfile(storage, user.id, { legacyBlobImported: true }, spaceId)
  if (marked.ok) user = marked.user
  return { ok: true, applied: blobHasData(local) ? 'local' : 'remote' }
}

export async function importSelectedProfiles(storage, client, session, { profileIds = [], sourceSpaceId = GUEST_SPACE } = {}) {
  const uid = session?.user?.id
  if (!uid) return { ok: false, error: 'Sin sesión' }
  rememberStorage(storage)
  const destSpace = setAccountContext(storage, uid)
  const selected = Array.isArray(profileIds) ? profileIds.filter(Boolean) : []
  const map = loadImportMap(storage, uid)
  for (const srcId of selected) {
    if (!map[srcId]) map[srcId] = srcId
  }
  saveImportMap(storage, uid, map)

  const imported = new Set(selected)
  const sourceUsers = listUsers(storage, sourceSpaceId)
  for (const srcId of selected) {
    const srcUser = sourceUsers.find((user) => user.id === srcId)
    if (!srcUser) continue
    const destId = map[srcId]
    const srcKeys = keysFor(srcId, sourceSpaceId)
    const destKeys = keysFor(destId, destSpace)
    copyProfileDomain(storage, srcKeys, destKeys, { includeSession: false })
    const spoterRaw = destKeys.spoter ? storage.getItem(destKeys.spoter) : null
    if (spoterRaw) {
      try {
        const remapped = remapSpoterForImport(JSON.parse(spoterRaw), map, imported)
        storage.setItem(destKeys.spoter, JSON.stringify(remapped))
      } catch { /* spoter inválido se deja */ }
    }
    upsertLocalProfile(storage, { ...srcUser, id: destId }, destSpace)
  }

  const anchorId = selected[0] ? map[selected[0]] : null
  const result = await pullMergePush(storage, keysFor(anchorId || '_', destSpace), client, session)
  return { ok: result.ok, map, ...result }
}

export function spaceKeysAfterAuth(storage) {
  const spaceId = readSpaceId(storage)
  const userId = loadMeta(storage, spaceId)?.activeUserId || null
  return {
    spaceId,
    userId,
    keys: userId ? keysFor(userId, spaceId) : keysFor('_', spaceId),
  }
}

function syncFields(result) {
  const syncOk = result?.ok !== false
  return {
    syncOk,
    error: syncOk ? undefined : result?.error,
    conflicts: result?.conflicts,
  }
}

function parseStoredJson(storage, key) {
  if (!storage || !key) return null
  const raw = storage.getItem(key)
  if (raw == null || String(raw).trim() === '') return null
  try {
    const data = JSON.parse(raw)
    return data && typeof data === 'object' ? data : null
  } catch {
    return null
  }
}

async function afterAuth(session, ctx, client) {
  signedInUser = session?.user || null
  rememberStorage(ctx?.storage)
  const uid = session?.user?.id
  if (ctx?.storage && uid) setAccountContext(ctx.storage, uid)
  const keys = ctx?.storage && uid
    ? accountKeysFor(ctx.storage, uid, ctx.keys)
    : ctx?.keys
  try {
    const c = client || await getClient()
    const result = await pullMergePush(ctx.storage, keys, c, session)
    renderCuenta()
    return syncFields(result)
  } catch (err) {
    setAccountStatus(formatSyncError(err), { error: true })
    renderCuenta()
    return { syncOk: false, error: err }
  }
}

export async function signIn(email, password, ctx, clientOverride) {
  try {
    const client = clientOverride || await getClient()
    if (!client) {
      setAccountStatus('Faltan la URL y la anon key de Supabase.', { error: true })
      return { ok: false }
    }
    const { data, error } = await client.auth.signInWithPassword({
      email: String(email || '').trim(),
      password: String(password || ''),
    })
    if (error) {
      setAccountStatus(formatSyncError(error), { error: true })
      return { ok: false, error }
    }
    return { ok: true, ...(await afterAuth(data.session, ctx, client)) }
  } catch (err) {
    setAccountStatus(formatSyncError(err), { error: true })
    return { ok: false, error: err }
  }
}

export async function signUp(email, password, ctx, clientOverride) {
  try {
    const client = clientOverride || await getClient()
    if (!client) {
      setAccountStatus('Faltan la URL y la anon key de Supabase.', { error: true })
      return { ok: false }
    }
    const redirectTo = appAuthRedirectUrl()
    const { data, error } = await client.auth.signUp({
      email: String(email || '').trim(),
      password: String(password || ''),
      options: {
        ...(redirectTo ? { emailRedirectTo: redirectTo } : {}),
        data: signupMetadataForKind(ctx?.accountKind),
      },
    })
    if (error) {
      setAccountStatus(formatSyncError(error), { error: true })
      return { ok: false, error }
    }
    if (!data.session) {
      setAccountStatus('Revisá el correo para confirmar la cuenta.')
      renderCuenta()
      return { ok: true, confirmEmail: true }
    }
    return { ok: true, ...(await afterAuth(data.session, ctx, client)) }
  } catch (err) {
    setAccountStatus(formatSyncError(err), { error: true })
    return { ok: false, error: err }
  }
}

export async function signOut(clientOverride, storageOverride) {
  const storage = storageOverride || lastStorage
  let sdkError = null
  try {
    const client = clientOverride === undefined ? await getClient() : clientOverride
    // scope: 'local' para no revocar las sesiones de otros dispositivos.
    if (client) await client.auth.signOut({ scope: 'local' })
  } catch (err) {
    sdkError = err
  }
  releaseLocalAccount(storage)
  if (sdkError) {
    setAccountStatus(formatSyncError(sdkError))
    renderCuenta()
    return { ok: false, error: sdkError }
  }
  setAccountStatus('Sesión cerrada. Los datos de este teléfono siguen.')
  renderCuenta()
  return { ok: true }
}

/**
 * Theme (y nombre) del perfil más reciente de una cuenta getFit por correo.
 * Requiere sesión; si no hay cuenta/config, null.
 */
export async function lookupPartnerTheme(email, clientOverride) {
  const normalized = String(email || '').trim().toLowerCase()
  if (!normalized || !normalized.includes('@')) return null
  try {
    const client = clientOverride || await getClient()
    if (!client || !signedInUser) return null
    const { data, error } = await client.rpc('lookup_account_theme', { p_email: normalized })
    if (error) return null
    const row = Array.isArray(data) ? data[0] : data
    if (!row || typeof row !== 'object') return null
    const theme = normalizeTheme(String(row.theme || '').trim().toLowerCase())
    const displayName = typeof row.display_name === 'string' ? row.display_name.trim() : ''
    return {
      theme,
      displayName: displayName || undefined,
    }
  } catch {
    return null
  }
}

export async function recoverPassword(email, clientOverride) {
  try {
    const client = clientOverride || await getClient()
    if (!client) {
      setAccountStatus('Faltan la URL y la anon key de Supabase.', { error: true })
      return { ok: false }
    }
    const redirectTo = appAuthRedirectUrl({ recovery: true })
    const { error } = await client.auth.resetPasswordForEmail(
      String(email || '').trim(),
      redirectTo ? { redirectTo } : undefined,
    )
    if (error) {
      setAccountStatus(formatSyncError(error), { error: true })
      return { ok: false, error }
    }
    setAccountStatus('Si el correo existe, vas a recibir el enlace para cambiar la clave.')
    return { ok: true }
  } catch (err) {
    setAccountStatus(formatSyncError(err), { error: true })
    return { ok: false, error: err }
  }
}

export async function updatePassword(password, clientOverride) {
  try {
    const client = clientOverride || await getClient()
    if (!client) {
      setAccountStatus('Faltan la URL y la anon key de Supabase.', { error: true })
      return { ok: false }
    }
    const { error } = await client.auth.updateUser({ password: String(password || '') })
    if (error) {
      setAccountStatus(formatSyncError(error), { error: true })
      return { ok: false, error }
    }
    setAccountStatus(PASSWORD_UPDATED)
    renderCuenta()
    return { ok: true }
  } catch (err) {
    setAccountStatus(formatSyncError(err), { error: true })
    return { ok: false, error: err }
  }
}

const pushLanes = new Map()

function followPushLane(lane, run) {
  if (!lane.repeat) {
    let resolve
    const promise = new Promise((res) => { resolve = res })
    lane.repeat = { run, promise, resolve }
  } else {
    lane.repeat.run = run
  }
  return lane.repeat.promise
}

function schedulePushLane(laneKey, run) {
  let lane = pushLanes.get(laneKey)
  if (!lane) {
    lane = { busy: false, repeat: null }
    pushLanes.set(laneKey, lane)
  }
  if (lane.busy) return followPushLane(lane, run)
  lane.busy = true
  return drivePushLane(lane, laneKey, run)
}

async function drivePushLane(lane, laneKey, run) {
  try {
    return await run()
  } finally {
    await finishPushLane(lane, laneKey)
  }
}

async function finishPushLane(lane, laneKey) {
  const repeat = lane.repeat
  if (!repeat) {
    lane.busy = false
    if (!lane.repeat) pushLanes.delete(laneKey)
    return
  }
  lane.repeat = null
  try {
    repeat.resolve(await repeat.run())
  } catch (err) {
    repeat.resolve({ ok: false, error: err })
  } finally {
    await finishPushLane(lane, laneKey)
  }
}

async function pushLocalBlobNow(storage, keys, clientOverride) {
  try {
    const parsed = parseKeys(keys)
    if (!parsed.userId || isGuestSpace(parsed.spaceId)) return { ok: true, skipped: true }
    const client = clientOverride || await getClient()
    if (!client) return { ok: true, skipped: true }
    const { data: { session } } = await client.auth.getSession()
    if (!session?.user?.id) return { ok: true, skipped: true }
    if (parsed.spaceId !== accountSpaceId(session.user.id)) return { ok: true, skipped: true }
    rememberStorage(storage)
    const uid = session.user.id
    const spaceId = parsed.spaceId
    const user = listUsers(storage, spaceId).find((row) => row.id === parsed.userId)
    if (!user) return { ok: true, skipped: true }
    beginSyncWait()
    try {
    const lastRemote = readLastRemoteRevision(storage, keys)
    const local = pickSyncBlob(storage, keys)
    const remote = await readRemoteProfile(client, uid, parsed.userId)
    if (remote?.deleted && lastRemote != null) {
      // Misma baja que pullMergePush: perfil ya sincronizado y borrado en la nube.
      removeLocalProfile(storage, parsed.userId, spaceId)
      return { ok: true, deleted: true }
    }
    if (remote && profileNeedsMerge(storage, keys, local, remote)) {
      const merged = await uploadMergedProfile(client, storage, uid, user, keys, remote, local, rowBlob(remote))
      if (!merged.ok) {
        if (isNetworkError(merged.error)) markPending(uid, user.id, storage, keys)
        setAccountStatus(formatSyncError(merged.error))
        return { ok: false, error: merged.error }
      }
      return { ok: true, merged: true }
    }
    const pushed = await pushProfileRow(client, storage, uid, user, keys)
    if (!pushed.ok) {
      if (isNetworkError(pushed.error)) markPending(uid, user.id, storage, keys)
      setAccountStatus(formatSyncError(pushed.error))
      return { ok: false, error: pushed.error }
    }
    return { ok: true }
    } finally {
      endSyncWait()
    }
  } catch (err) {
    const parsed = parseKeys(keys)
    if (parsed.userId && isNetworkError(err) && signedInUser?.id) {
      markPending(signedInUser.id, parsed.userId, storage, keys)
    }
    setAccountStatus(formatSyncError(err))
    return { ok: false, error: err }
  }
}

/** Una subida en vuelo por `uid:perfil`. Otra llamada deja una sola repetición con el estado más reciente. */
export async function pushLocalBlob(storage, keys, clientOverride) {
  const parsed = parseKeys(keys)
  if (!parsed.userId || isGuestSpace(parsed.spaceId) || !parsed.uid) {
    return pushLocalBlobNow(storage, keys, clientOverride)
  }
  const laneKey = pendingPushKey(parsed.uid, parsed.userId)
  return schedulePushLane(laneKey, () => pushLocalBlobNow(storage, keys, clientOverride))
}

export async function retryPendingPushes(clientOverride) {
  const uid = signedInUser?.id
  if (!uid) return { ok: true, skipped: true }
  const client = clientOverride || await getClient()
  if (!client) return { ok: true, skipped: true }
  const storage = lastStorage
  const items = [...pendingPushes.values()].filter((item) => item.uid === uid)

  for (const item of items) {
    if (item.kind !== 'tombstone') continue
    const { error } = await upsertProfileRow(client, {
      user_id: uid,
      profile_id: item.profileId,
      display_name: item.displayName || item.profileId,
      city: null,
      sex: null,
      theme: 'lima',
      revision: Number(item.revision) || 0,
      updated_at_ms: Date.now(),
      deleted: true,
      blob: {},
      legacy_blob_imported: false,
    })
    if (!error) pendingPushes.delete(pendingPushKey(uid, item.profileId))
  }

  if (storage) {
    const accountKeys = accountKeysFor(storage, uid, items[0]?.keys)
    const pulled = await pullMergePush(storage, accountKeys, client, { user: { id: uid } })
    if (!pulled.ok) return pulled
  }

  let last = { ok: true }
  for (const item of [...pendingPushes.values()].filter((row) => row.uid === uid && row.kind !== 'tombstone')) {
    last = await pushLocalBlob(item.storage, item.keys, client)
  }
  return last
}

export async function bootCuenta(ctx, { onApplied } = {}) {
  try {
    renderCuenta()
    rememberStorage(ctx?.storage)
    if (!hasPublicConfig()) return { ok: true, configured: false }
    const client = await getClient()
    if (!client) return { ok: true, configured: true }
    const sessionResult = await client.auth.getSession()
    const session = sessionResult?.data?.session
    if (!session?.user) {
      if (isNetworkError(sessionResult?.error)) {
        return { ok: false, configured: true, offline: true, error: sessionResult.error }
      }
      signedInUser = null
      if (ctx?.storage) setGuestContext(ctx.storage)
      renderCuenta()
      return { ok: true, configured: true, access: 'acceso' }
    }
    signedInUser = session.user
    if (ctx?.storage) setAccountContext(ctx.storage, session.user.id)
    const accountKeys = ctx?.storage
      ? accountKeysFor(ctx.storage, session.user.id, ctx.keys)
      : ctx.keys
    const result = await pullMergePush(ctx.storage, accountKeys, client, session)
    if (result.ok) await retryPendingPushes(client)
    renderCuenta()
    onApplied?.()
    return { ok: result.ok, configured: true, ...result }
  } catch (err) {
    setAccountStatus(formatSyncError(err))
    return { ok: false, error: err }
  }
}

onUpdatedAtBump((storage, keys) => {
  void pushLocalBlob(storage, keys)
})

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('online', () => { void retryPendingPushes() })
}
