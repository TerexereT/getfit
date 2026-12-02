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
} from './config.js'
import {
  applyBlob,
  bumpUpdatedAt,
  detectRevisionConflict,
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
import { ARMANDO_SEED_ROUTINES, ARMANDO_SEED_WEEK, SEED_ROUTINES, cardioOf } from './routine.js'
import { hasApplicableStrength } from './strength.js'
import { sanitizeConfig } from './routineConfig.js'
import {
  clearTombstone,
  copyProfileDomain,
  createUser,
  listTombstones,
  listUsers,
  loadImportMap,
  loadMeta,
  removeLocalProfile,
  retireObsoleteGuestBootstrap,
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
  const node = document.getElementById('cuenta-status')
  if (!node) return
  node.textContent = lastStatus
  if (lastStatus) node.hidden = false
  node.dataset.error = error ? 'true' : 'false'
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

function routinesOf(blob) {
  return Array.isArray(blob?.routines) ? blob.routines : []
}

function isLegacyPairRoutines(routines) {
  if (!Array.isArray(routines) || routines.length !== 2) return false
  const ids = new Set(routines.map((routine) => routine?.id))
  return ids.has('s1') && ids.has('s2') && !ids.has('f-s1') && !ids.has('j-s1')
}

function remoteHasRichArmando(blob) {
  if (routinesOf(blob).length < 6) return false
  const weeks = blob?.settings?.weeks
  return Array.isArray(weeks) && weeks.some((week) => week && week.id === 'w-armando')
}

function cardioEqual(left, right) {
  if (!left && !right) return true
  if (!left || !right) return false
  return left.warmupSec === right.warmupSec
    && left.jogSec === right.jogSec
    && left.walkSec === right.walkSec
    && left.blocks === right.blocks
    && (left.cooldownSec ?? null) === (right.cooldownSec ?? null)
}

function isLegacySeedName(routine) {
  const name = typeof routine?.name === 'string' ? routine.name.trim() : ''
  if (routine?.id === 's1') return name === 'Semana 1' || name === 'Intervalos 30/90'
  if (routine?.id === 's2') return name === 'Semana 2' || name === 'Intervalos 45/90'
  return false
}

function isSeedLikeLegacyRoutine(routine) {
  const seed = SEED_ROUTINES.find((item) => item.id === routine?.id)
  if (!seed || !isLegacySeedName(routine)) return false
  if (!cardioEqual(cardioOf(routine), cardioOf(seed))) return false
  const strength = routine.strength
  if (strength != null && typeof strength === 'object' && !Array.isArray(strength)) return false
  return true
}

function strengthEqual(left, right) {
  try {
    return JSON.stringify(left ?? null) === JSON.stringify(right ?? null)
  } catch {
    return false
  }
}

/** Misma plantilla de fuerza aunque sanitize haya normalizado side/cue. */
function strengthSeedLike(local, seed) {
  if (strengthEqual(local, seed)) return true
  if (!local || !seed || typeof local !== 'object' || typeof seed !== 'object') return false
  if (JSON.stringify(local.venues || []) !== JSON.stringify(seed.venues || [])) return false
  if (local.usePlan === false && seed.usePlan === false) {
    const localIds = (Array.isArray(local.exercises) ? local.exercises : []).map((item) => item?.id)
    const seedIds = (Array.isArray(seed.exercises) ? seed.exercises : []).map((item) => item?.id)
    return localIds.length > 0 && JSON.stringify(localIds) === JSON.stringify(seedIds)
  }
  if (local.usePlan === true && seed.usePlan === true) {
    return (local.legsWeek || 1) === (seed.legsWeek || 1)
  }
  return false
}

/** Biblioteca ya completada por list()/getSettings() (par legacy → 6 seeds) sin edits reales fuera de s1/s2. */
function isSeedOnlyArmandoLibrary(routines) {
  if (!Array.isArray(routines) || routines.length !== ARMANDO_SEED_ROUTINES.length) return false
  const byId = new Map(routines.map((routine) => [routine?.id, routine]))
  for (const seed of ARMANDO_SEED_ROUTINES) {
    const local = byId.get(seed.id)
    if (!local) return false
    // s1/s2: rename/edit overlayable; el resto debe coincidir con la plantilla.
    if (seed.id === 's1' || seed.id === 's2') continue
    if (local.name !== seed.name) return false
    if (!cardioEqual(cardioOf(local), cardioOf(seed))) return false
    if (!strengthSeedLike(local.strength, seed.strength)) return false
  }
  return true
}

function isSeedOnlyArmandoWeek(settings) {
  const weeks = settings?.weeks
  // Solo la plantilla: una semana extra local no debe perderse en la adopción.
  if (!Array.isArray(weeks) || weeks.length !== 1) return false
  if (settings?.activeWeekId !== ARMANDO_SEED_WEEK.id) return false
  const week = weeks[0]
  if (!week || week.id !== ARMANDO_SEED_WEEK.id) return false
  try {
    return JSON.stringify(week.assignments || {}) === JSON.stringify({ ...ARMANDO_SEED_WEEK.assignments })
  } catch {
    return false
  }
}

/**
 * Local pobre o auto-completado por boot (getSettings antes del pull) → adoptar remoto rico.
 * No aplica si la biblioteca Armando ya tiene edits reales fuera de s1/s2.
 */
function shouldAdoptRichArmandoRemote(profileId, local, remote) {
  if (profileId !== 'armando' || !remoteHasRichArmando(remote)) return false
  const routines = routinesOf(local)
  if (isLegacyPairRoutines(routines)) return true
  return isSeedOnlyArmandoLibrary(routines) && isSeedOnlyArmandoWeek(local?.settings)
}

function overlayLegacyRoutineEdits(localRoutines, remoteRoutines) {
  const localById = new Map((localRoutines || []).map((row) => [row?.id, row]))
  let dirty = false
  const routines = (remoteRoutines || []).map((remote) => {
    if (remote?.id !== 's1' && remote?.id !== 's2') return remote
    const local = localById.get(remote.id)
    if (!local || isSeedLikeLegacyRoutine(local)) return remote
    dirty = true
    return local
  })
  return { routines, dirty }
}

const ADOPT_KEEP_LOCAL_FIELDS = Object.freeze([
  'history',
  'calendar',
  'plan',
  'routineConfig',
  'gaps',
  'spoter',
])

function fieldHasKeepableLocalData(field, value) {
  if (value == null) return false
  if (field === 'history') return Array.isArray(value) && value.length > 0
  if (field === 'plan') {
    return typeof value === 'object' && !Array.isArray(value) && !isGenericPlan(value)
  }
  if (Array.isArray(value)) return value.length > 0
  if (typeof value === 'object') return Object.keys(value).length > 0
  return true
}

function valuesDiffer(left, right) {
  try {
    return JSON.stringify(left ?? null) !== JSON.stringify(right ?? null)
  } catch {
    return true
  }
}

/** Adopta routines+semana del remoto; conserva history/calendar/plan/… locales con datos. */
function mergeRichArmandoAdoption(local, remote) {
  const overlay = overlayLegacyRoutineEdits(routinesOf(local), routinesOf(remote))
  const localSettings = local?.settings && typeof local.settings === 'object' && !Array.isArray(local.settings)
    ? local.settings
    : {}
  const remoteSettings = remote?.settings && typeof remote.settings === 'object' && !Array.isArray(remote.settings)
    ? remote.settings
    : {}
  const settings = {
    ...localSettings,
    weeks: remoteSettings.weeks,
    activeWeekId: remoteSettings.activeWeekId,
    selectedRoutineId: remoteSettings.selectedRoutineId,
    scheduleDays: remoteSettings.scheduleDays,
    scheduleTime: remoteSettings.scheduleTime,
  }
  const blob = {
    ...remote,
    routines: overlay.routines,
    settings,
  }
  let keptLocal = overlay.dirty
  for (const field of ADOPT_KEEP_LOCAL_FIELDS) {
    if (!fieldHasKeepableLocalData(field, local?.[field])) continue
    blob[field] = local[field]
    if (valuesDiffer(local[field], remote?.[field])) keptLocal = true
  }
  return { blob, keptLocal }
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

export function renderCuenta() {
  const configured = hasPublicConfig()
  show('cuenta-setup', !configured)
  const inSession = Boolean(signedInUser)
  show('account-guest', configured && !inSession)
  show('account-member', configured && inSession)
  if (typeof document === 'undefined') return
  if (!configured || inSession) {
    show('account-login', false)
    show('account-signup', false)
    show('account-recover', false)
    document.getElementById('account-login')?.reset()
    document.getElementById('account-signup')?.reset()
    document.getElementById('account-recover')?.reset()
  }
  if (!configured || !inSession) {
    show('account-password', false)
    document.getElementById('account-password')?.reset()
  }
  const addr = document.getElementById('account-address')
  const state = document.getElementById('account-state')
  const help = document.getElementById('account-help')
  if (inSession) {
    if (addr) {
      addr.hidden = !signedInUser.email
      addr.textContent = signedInUser.email || ''
    }
    if (state) state.textContent = 'Sesión activa'
    if (help) help.textContent = 'Los perfiles de esta cuenta se sincronizan.'
  } else {
    if (addr) {
      addr.hidden = true
      addr.textContent = ''
    }
    if (state) state.textContent = 'Sin sesión'
    if (help) help.textContent = 'Podés entrenar con tus perfiles locales.'
  }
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

function conflictForProfile(profileId) {
  return getSyncConflicts().some((row) => row.profileId === profileId)
}

export async function pullMergePush(storage, keys, client, session) {
  const uid = session?.user?.id
  if (!uid) return { ok: false, error: 'Sin sesión' }
  rememberStorage(storage)
  const spaceId = setAccountContext(storage, uid)
  beginSyncWait()
  try {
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
      if (remote?.deleted) {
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

    const remoteRev = Number(remote.revision) || 0
    const remoteBlob = rowBlob(remote)
    if (shouldAdoptRichArmandoRemote(user.id, local, remoteBlob)) {
      const merged = mergeRichArmandoAdoption(local, remoteBlob)
      applyRemoteProfile(storage, spaceId, { ...remote, blob: merged.blob })
      if (merged.keptLocal) bumpUpdatedAt(storage, profileKeys)
      appliedRemote += 1
      continue
    }
    const conflictInfo = {
      profileId: user.id,
      conflict: true,
      using: 'local',
      local: { revision: localRev, blob: local, display_name: user.name, theme: user.theme, city: user.city, sex: user.sex },
      remote: {
        revision: remoteRev,
        blob: remoteBlob,
        display_name: remote.display_name,
        theme: remote.theme,
        city: remote.city,
        sex: remote.sex,
      },
    }
    if (detectRevisionConflict(localRev, lastRemote, remoteRev)) {
      conflicts.push(conflictInfo)
      continue
    }

    // Primer sync: plan/cfg semilla (GENERIC/NEUTRAL) no cuentan como dirty de usuario
    // (si no, el guest pisa el blob remoto del titular en el conflicto LWW).
    const dirty = lastRemote == null ? blobHasUserData(local) : localRev > lastRemote
    const remoteChanged = lastRemote == null ? blobHasData(remoteBlob) : remoteRev !== lastRemote

    if (lastRemote == null && dirty && remoteChanged && blobsDiffer(local, remoteBlob)) {
      conflicts.push(conflictInfo)
      continue
    }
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
    if (dirty && remoteChanged) {
      conflicts.push(conflictInfo)
      continue
    }

    setLastRemoteRevision(storage, profileKeys, remoteRev)
  }

  for (const row of remoteById.values()) {
    if (row.deleted) continue
    applyRemoteProfile(storage, spaceId, row)
    appliedRemote += 1
  }

  writeConflicts(storage, uid, conflicts)

  let needsLegacyImport = false
  let legacyBlob = null
  const allRows = rows
  const alreadyImported = allRows.some((row) => row.legacy_blob_imported)
  if (!alreadyImported && listUsers(storage, spaceId).length === 0) {
    legacyBlob = await readLegacyUserBlob(client, uid)
    needsLegacyImport = Boolean(legacyBlob)
  }

  if (conflicts.length) {
    setAccountStatus('Hay cambios locales y en la nube. Se conservan los de este teléfono hasta resolver.')
  } else if (appliedRemote && !appliedLocal) {
    setAccountStatus('Datos actualizados desde la nube.')
  } else {
    setAccountStatus('Cuenta vinculada.')
  }

  const applied = conflicts.length
    ? (appliedRemote || appliedLocal ? 'mixed' : 'conflict')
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

  const result = await pullMergePush(storage, keysFor(selected[0] ? map[selected[0]] : 'armando', destSpace), client, session)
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

function profileLooksLikeNovia(user) {
  if (!user) return false
  return user.id === 'novia' || String(user.name || '').trim() === 'Novia'
}

function profileLooksLikeMichelle(user) {
  if (!user) return false
  const name = String(user.name || '').trim()
  return user.id === 'novia' || user.id === 'michelle' || name === 'Novia' || name === 'Michelle'
}

function profileLooksLikeArmando(user) {
  if (!user) return false
  return user.id === 'armando' || String(user.name || '').trim() === 'Armando'
}

function storedStrengthUseful(plan) {
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) return false
  if (!plan.strength) return false
  return hasApplicableStrength(plan)
}

function strengthOnlyFromArmando(routines) {
  if (!Array.isArray(routines)) return []
  return routines
    .filter((routine) => routine && (routine.id === 'f-s1' || routine.id === 'f-s2'))
    .map((routine) => structuredClone(routine))
}

function copyArmandoStrengthToMichelle(storage, spaceId, armandoId, destId) {
  const srcKeys = keysFor(armandoId, spaceId)
  const destKeys = keysFor(destId, spaceId)
  const srcPlan = parseStoredJson(storage, srcKeys.plan)
  const destPlan = parseStoredJson(storage, destKeys.plan)
  const srcRoutines = parseStoredJson(storage, srcKeys.routines)
  const fuerza = strengthOnlyFromArmando(srcRoutines)
  const destRoutines = parseStoredJson(storage, destKeys.routines)
  const destHasFuerza = Array.isArray(destRoutines)
    && destRoutines.some((routine) => routine && (routine.id === 'f-s1' || routine.id === 'f-s2'))
  if (!storedStrengthUseful(destPlan) && storedStrengthUseful(srcPlan)) {
    const next = destPlan && !Array.isArray(destPlan)
      ? { ...destPlan, strength: structuredClone(srcPlan.strength) }
      : structuredClone(srcPlan)
    storage.setItem(destKeys.plan, JSON.stringify(next))
  }
  if (!destHasFuerza && fuerza.length) {
    storage.setItem(destKeys.routines, JSON.stringify(fuerza))
    const settings = parseStoredJson(storage, destKeys.settings) || {}
    storage.setItem(destKeys.settings, JSON.stringify({
      ...settings,
      selectedRoutineId: 'f-s1',
      activeWeekId: 'w-michelle',
      scheduleDays: [1, 4],
      scheduleTime: settings.scheduleTime || '16:30',
      weeks: [{
        id: 'w-michelle',
        name: 'Mi semana',
        goal: 'Fuerza S1',
        scheduleTime: settings.scheduleTime || '16:30',
        assignments: { 1: 'f-s1', 4: 'f-s1' },
      }],
    }))
  }
  const destCfg = sanitizeConfig(parseStoredJson(storage, destKeys.routineConfig) || {})
  destCfg.order = 'strength_only'
  destCfg.cardio = 'none'
  destCfg.commute = 'none'
  if (!destCfg.strengthVenues.length) {
    const srcCfg = sanitizeConfig(parseStoredJson(storage, srcKeys.routineConfig) || {})
    destCfg.strengthVenues = srcCfg.strengthVenues.length ? srcCfg.strengthVenues : ['bars']
  }
  storage.setItem(destKeys.routineConfig, JSON.stringify(destCfg))
  bumpUpdatedAt(storage, destKeys)
}

function applyImportedNoviaFixes(storage, spaceId) {
  for (const user of listUsers(storage, spaceId)) {
    if (profileLooksLikeNovia(user) && String(user.name).trim() !== 'Michelle') {
      updateProfile(storage, user.id, { name: 'Michelle' }, spaceId)
    }
  }
  const users = listUsers(storage, spaceId)
  const dest = users.find(profileLooksLikeMichelle)
  const armando = users.find(profileLooksLikeArmando)
  if (dest && armando && dest.id !== armando.id) {
    copyArmandoStrengthToMichelle(storage, spaceId, armando.id, dest.id)
  }
}

async function importGuestProfilesIfEmptyAccount(storage, client, session) {
  const uid = session?.user?.id
  if (!storage || !uid) return
  const guests = listUsers(storage, GUEST_SPACE)
  if (!guests.length) return
  const map = loadImportMap(storage, uid)
  const destSpace = accountSpaceId(uid)
  const destUsers = listUsers(storage, destSpace)
  const destIds = new Set(destUsers.map((user) => user.id))
  const accountEmpty = destIds.size === 0
  const toImport = guests
    .filter((user) => {
      const destId = map[user.id] || user.id
      if (destIds.has(destId)) {
        return readUpdatedAt(storage, keysFor(user.id, GUEST_SPACE))
          > readUpdatedAt(storage, keysFor(destId, destSpace))
      }
      // Cuenta ya tiene perfiles remotos: no colar el bootstrap Armando del guest
      // (pasaba con mcuccillom en un teléfono que tenía guest Armando).
      if (!accountEmpty && profileLooksLikeArmando(user)) return false
      if (accountEmpty) return true
      return profileLooksLikeMichelle(user) || profileLooksLikeNovia(user)
    })
    .map((user) => user.id)
  if (!toImport.length) return
  await importSelectedProfiles(storage, client, session, {
    profileIds: toImport,
    sourceSpaceId: GUEST_SPACE,
  })
  applyImportedNoviaFixes(storage, destSpace)
  await pullMergePush(
    storage,
    keysFor(toImport[0] || 'armando', destSpace),
    client,
    session,
  )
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
    if (result?.ok !== false) {
      try {
        await importGuestProfilesIfEmptyAccount(ctx.storage, c, session)
      } catch {
        /* el import del dispositivo no bloquea el login */
      }
    }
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
  try {
    const client = clientOverride || await getClient()
    // scope: 'local' para no revocar las sesiones de otros dispositivos.
    if (client) await client.auth.signOut({ scope: 'local' })
    signedInUser = null
    const storage = storageOverride || lastStorage
    if (storage) {
      setGuestContext(storage)
      // Guest = lienzo vacío si solo quedaba el bootstrap Armando/Novia.
      // Los datos de cuenta siguen en acct.{uid}.
      retireObsoleteGuestBootstrap(storage)
    }
    lastConflicts = []
    setAccountStatus('Sesión cerrada. Los datos de este teléfono siguen.')
    renderCuenta()
    return { ok: true }
  } catch (err) {
    setAccountStatus(formatSyncError(err))
    return { ok: false, error: err }
  }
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
    setAccountStatus('Contraseña actualizada.')
    renderCuenta()
    return { ok: true }
  } catch (err) {
    setAccountStatus(formatSyncError(err), { error: true })
    return { ok: false, error: err }
  }
}

export async function pushLocalBlob(storage, keys, clientOverride) {
  try {
    const parsed = parseKeys(keys)
    if (!parsed.userId || isGuestSpace(parsed.spaceId)) return { ok: true, skipped: true }
    beginSyncWait()
    try {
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
    if (conflictForProfile(parsed.userId)) {
      setAccountStatus('Hay cambios locales y en la nube. Se conservan los de este teléfono hasta resolver.')
      return { ok: true, skipped: true, conflict: true }
    }
    const lastRemote = readLastRemoteRevision(storage, keys)
    const localRev = readRevision(storage, keys)
    const remote = await readRemoteProfile(client, uid, parsed.userId)
    const remoteRev = remote == null ? null : Number(remote.revision) || 0
    if (remote && detectRevisionConflict(localRev, lastRemote, remoteRev)) {
      writeConflicts(storage, uid, [
        ...getSyncConflicts().filter((row) => row.profileId !== parsed.userId),
        {
          profileId: parsed.userId,
          conflict: true,
          using: 'local',
          local: { revision: localRev, blob: pickSyncBlob(storage, keys), display_name: user.name, theme: user.theme },
          remote: { revision: remoteRev, blob: rowBlob(remote), display_name: remote.display_name, theme: remote.theme },
        },
      ])
      setAccountStatus('Hay cambios locales y en la nube. Se conservan los de este teléfono hasta resolver.')
      return { ok: true, skipped: true, conflict: true }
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
    const { data: { session } } = await client.auth.getSession()
    if (!session?.user) {
      signedInUser = null
      if (ctx?.storage) {
        setGuestContext(ctx.storage)
        retireObsoleteGuestBootstrap(ctx.storage)
      }
      renderCuenta()
      return { ok: true, configured: true }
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
