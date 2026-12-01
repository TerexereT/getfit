/**
 * Cupos de producto (desarrollo) para la biblioteca Exercise API.
 *
 * Clasificación trial vs registered:
 * - Invitado: sin sesión Auth o espacio guest → `guest`, límite 0.
 * - Signup nuevo: default `registered` (3). `trial` (1) solo si Auth trae
 *   `user.user_metadata.getfit_account_kind === 'trial'` (lo escribe `signUp`
 *   desde `pendingKind` / `signupMetadataForKind`). `pendingKind` no entra en
 *   `signIn` ni en `setSession`.
 * - Orden al resolver una cuenta: kind persistido por uid → metadata Auth
 *   (`trial`|`registered`) → `registered`.
 * Persistencia: `localStorage` clave `getfit.exerciseQuota.v1`, usos por cuenta (uid).
 * `consume()` solo incrementa si `result.quotaCounts === true` (red; cache hit no suma).
 */

import { GUEST_SPACE, isGuestSpace } from './config.js'

export const EXERCISE_QUOTA_STORAGE_KEY = 'getfit.exerciseQuota.v1'
export const ACCOUNT_KIND_META_KEY = 'getfit_account_kind'

export const ACCOUNT_KIND = Object.freeze({
  guest: 'guest',
  trial: 'trial',
  registered: 'registered',
})

export const QUOTA_LIMITS = Object.freeze({
  guest: 0,
  trial: 1,
  registered: 3,
})

/** Titulares sin tope de biblioteca (email Auth, minúsculas). */
export const UNLIMITED_QUOTA_EMAILS = Object.freeze([
  'armando130694@gmail.com',
])

function nonEmptyString(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : ''
}

export function isUnlimitedQuotaUser(user) {
  const email = nonEmptyString(user?.email).toLowerCase()
  return Boolean(email) && UNLIMITED_QUOTA_EMAILS.includes(email)
}

function defaultStorage() {
  try {
    if (typeof localStorage !== 'undefined' && localStorage && typeof localStorage.getItem === 'function') {
      return localStorage
    }
  } catch {
    /* Safari private / tests sin DOM */
  }
  return null
}

export function normalizeAccountKind(value) {
  const raw = nonEmptyString(value).toLowerCase()
  if (raw === ACCOUNT_KIND.trial) return ACCOUNT_KIND.trial
  if (raw === ACCOUNT_KIND.registered) return ACCOUNT_KIND.registered
  if (raw === ACCOUNT_KIND.guest) return ACCOUNT_KIND.guest
  return ''
}

export function quotaLimitFor(kind) {
  const normalized = normalizeAccountKind(kind) || ACCOUNT_KIND.guest
  const limit = QUOTA_LIMITS[normalized]
  return Number.isFinite(limit) ? limit : 0
}

/** Payload `options.data` de `auth.signUp`. Guest/vacío → registered. */
export function signupMetadataForKind(kind) {
  const normalized = normalizeAccountKind(kind)
  return {
    [ACCOUNT_KIND_META_KEY]: normalized === ACCOUNT_KIND.trial
      ? ACCOUNT_KIND.trial
      : ACCOUNT_KIND.registered,
  }
}

export function readAccountKindFromUser(user) {
  if (!user || typeof user !== 'object') return ''
  const meta = user.user_metadata || user.app_metadata || {}
  return normalizeAccountKind(meta[ACCOUNT_KIND_META_KEY])
}

export function quotaCountsFrom(result) {
  if (result === true) return true
  if (!result || typeof result !== 'object') return false
  return result.quotaCounts === true
}

export function accountKindLabel(kind) {
  const normalized = normalizeAccountKind(kind) || ACCOUNT_KIND.guest
  if (normalized === ACCOUNT_KIND.registered) return 'Registrado · hasta 3 peticiones API'
  if (normalized === ACCOUNT_KIND.trial) return 'Cuenta de prueba · 1 petición API'
  return 'Invitado · sin cupo de biblioteca'
}

export function quotaBlockedCopy(status) {
  const kind = normalizeAccountKind(status?.kind) || ACCOUNT_KIND.guest
  const used = Math.max(0, Number(status?.used) || 0)
  const limit = quotaLimitFor(kind)
  if (kind === ACCOUNT_KIND.trial) {
    return {
      title: 'Cupo agotado',
      body: 'getFit todavía está en desarrollo. Tu cuenta de prueba ya usó su 1 petición. Pasá a una cuenta registrada para llegar a 3.',
      cta: 'Pasar a registrado (3)',
      upgrade: true,
    }
  }
  if (kind === ACCOUNT_KIND.registered) {
    return {
      title: 'Cupo agotado',
      body: 'Ya usaste las 3 peticiones de esta etapa. Pronto amplíamos el cupo.',
      cta: '',
      upgrade: false,
    }
  }
  return {
    title: 'Estamos en desarrollo',
    body: 'Necesitás una cuenta para usar la asistencia de ejercicios. Prueba: 1 uso · cuenta: 3.',
    cta: 'Crear cuenta',
    upgrade: false,
    used,
    limit,
  }
}

function clampUsed(used, limit) {
  const n = Number(used)
  const safe = Number.isFinite(n) && n > 0 ? Math.floor(n) : 0
  if (limit === Number.POSITIVE_INFINITY) return safe
  if (!Number.isFinite(limit) || limit <= 0) return 0
  return Math.min(safe, limit)
}

function emptyState() {
  return { pendingKind: null, accounts: {} }
}

function parseState(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return emptyState()
  const pending = normalizeAccountKind(raw.pendingKind)
  const pendingKind = pending === ACCOUNT_KIND.trial || pending === ACCOUNT_KIND.registered
    ? pending
    : null
  const accounts = {}
  const src = raw.accounts && typeof raw.accounts === 'object' && !Array.isArray(raw.accounts)
    ? raw.accounts
    : {}
  for (const [id, row] of Object.entries(src)) {
    if (!id || !row || typeof row !== 'object') continue
    const kind = normalizeAccountKind(row.kind)
    accounts[id] = {
      kind: kind === ACCOUNT_KIND.trial || kind === ACCOUNT_KIND.registered ? kind : ACCOUNT_KIND.registered,
      used: Math.max(0, Math.floor(Number(row.used) || 0)),
    }
  }
  return { pendingKind, accounts }
}

export function quotaBarHtml(status) {
  const st = status && typeof status === 'object' ? status : {}
  // Titular sin tope: no ocupar espacio en buscador/ayuda con un badge informativo.
  if (st.unlimited) return ''
  const variant = st.variant === 'ok' ? 'ok' : 'dev'
  const title = nonEmptyString(st.title) || 'Estamos en desarrollo'
  const detail = nonEmptyString(st.detail) || ''
  const chip = nonEmptyString(st.chip) || 'Dev'
  return [
    `<div class="quota-bar ${variant}" role="status">`,
    '<div>',
    `<b>${escapeHtml(title)}</b>`,
    detail ? `<div class="muted">${escapeHtml(detail)}</div>` : '',
    '</div>',
    `<span class="quota-chip">${escapeHtml(chip)}</span>`,
    '</div>',
  ].join('')
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

export function renderQuotaBar(el, status) {
  if (!el) return status || null
  const html = quotaBarHtml(status)
  if (typeof el.innerHTML === 'string' || 'innerHTML' in el) el.innerHTML = html
  el.hidden = !html
  return status
}

function statusFrom(kind, used, accountId, { unlimited = false } = {}) {
  const normalized = normalizeAccountKind(kind) || ACCOUNT_KIND.guest
  if (unlimited && normalized !== ACCOUNT_KIND.guest) {
    const safeUsed = clampUsed(used, Number.POSITIVE_INFINITY)
    return {
      kind: normalized,
      used: safeUsed,
      limit: Number.POSITIVE_INFINITY,
      remaining: Number.POSITIVE_INFINITY,
      canConsume: true,
      exhausted: false,
      blocked: false,
      unlimited: true,
      accountId: accountId || null,
      label: 'Titular · sin tope de biblioteca',
      title: 'Titular · sin tope de biblioteca',
      detail: 'Cuenta del producto: la asistencia no consume cupo.',
      chip: '∞',
      variant: 'ok',
      upgradeHint: false,
    }
  }
  const limit = quotaLimitFor(normalized)
  const safeUsed = clampUsed(used, limit || used)
  const remaining = Math.max(0, limit - safeUsed)
  const canConsume = remaining > 0
  const exhausted = !canConsume
  const guest = normalized === ACCOUNT_KIND.guest
  const variant = guest || exhausted ? 'dev' : 'ok'
  let title = accountKindLabel(normalized)
  let detail = `Biblioteca · ${remaining} de ${limit} disponible${remaining === 1 ? '' : 's'}`
  let chip = `${safeUsed}/${limit}`
  if (guest || exhausted) {
    title = 'Estamos en desarrollo'
    detail = guest
      ? 'Registrate para probar la asistencia (prueba: 1 uso · cuenta: 3).'
      : `Usaste ${safeUsed}/${limit} peticiones de biblioteca. Pronto habrá más cupo.`
    chip = !guest && exhausted ? 'Sin cupo' : 'Dev'
  }
  return {
    kind: normalized,
    used: guest ? 0 : safeUsed,
    limit,
    remaining,
    canConsume,
    exhausted,
    blocked: exhausted,
    unlimited: false,
    accountId: accountId || null,
    label: accountKindLabel(normalized),
    title,
    detail,
    chip,
    variant,
    upgradeHint: normalized === ACCOUNT_KIND.trial && exhausted,
  }
}

/**
 * @param {{ storage?: Storage|null, signedIn?: boolean, spaceId?: string, user?: object|null }} [opts]
 */
export function createExerciseQuota({
  storage = defaultStorage(),
  signedIn = false,
  spaceId = GUEST_SPACE,
  user = null,
} = {}) {
  let session = {
    signedIn: Boolean(signedIn),
    spaceId: spaceId || GUEST_SPACE,
    user: user || null,
  }

  function readState() {
    if (!storage || typeof storage.getItem !== 'function') return emptyState()
    try {
      const raw = storage.getItem(EXERCISE_QUOTA_STORAGE_KEY)
      if (raw == null || String(raw).trim() === '') return emptyState()
      return parseState(JSON.parse(raw))
    } catch {
      return emptyState()
    }
  }

  function writeState(next) {
    if (!storage || typeof storage.setItem !== 'function') return
    try {
      storage.setItem(EXERCISE_QUOTA_STORAGE_KEY, JSON.stringify(next))
    } catch {
      /* quota / private mode */
    }
  }

  function accountId() {
    return nonEmptyString(session.user?.id)
  }

  function isGuestSession() {
    if (!session.signedIn) return true
    if (isGuestSpace(session.spaceId)) return true
    return !accountId()
  }

  function persistAccount(patch) {
    const id = accountId()
    if (!id) return
    const state = readState()
    const prev = state.accounts[id] || { kind: ACCOUNT_KIND.registered, used: 0 }
    state.accounts[id] = { ...prev, ...patch }
    writeState(state)
  }

  function resolveKind() {
    if (isGuestSession()) return ACCOUNT_KIND.guest
    const state = readState()
    const id = accountId()
    const stored = id ? normalizeAccountKind(state.accounts[id]?.kind) : ''
    if (stored === ACCOUNT_KIND.trial || stored === ACCOUNT_KIND.registered) return stored
    const fromAuth = readAccountKindFromUser(session.user)
    if (fromAuth === ACCOUNT_KIND.trial || fromAuth === ACCOUNT_KIND.registered) return fromAuth
    return ACCOUNT_KIND.registered
  }

  function bindPersistedKind() {
    if (isGuestSession()) return
    const id = accountId()
    if (!id) return
    const state = readState()
    const kind = resolveKind()
    const prev = state.accounts[id]
    let changed = false
    if (!prev || prev.kind !== kind) {
      state.accounts[id] = { kind, used: prev?.used || 0 }
      changed = true
    }
    if (state.pendingKind) {
      state.pendingKind = null
      changed = true
    }
    if (changed) writeState(state)
  }

  function getStatus() {
    const kind = resolveKind()
    if (kind === ACCOUNT_KIND.guest) return statusFrom(ACCOUNT_KIND.guest, 0, null)
    const id = accountId()
    const row = id ? readState().accounts[id] : null
    return statusFrom(kind, row?.used || 0, id, {
      unlimited: isUnlimitedQuotaUser(session.user),
    })
  }

  function canConsume() {
    return getStatus().canConsume
  }

  function consume(result) {
    if (!quotaCountsFrom(result)) return false
    const status = getStatus()
    if (!status.canConsume) return false
    if (status.unlimited) return true
    const nextUsed = status.used + 1
    persistAccount({ kind: status.kind, used: nextUsed })
    return true
  }

  function setSession(next = {}) {
    session = {
      signedIn: next.signedIn != null ? Boolean(next.signedIn) : session.signedIn,
      spaceId: next.spaceId != null ? next.spaceId : session.spaceId,
      user: next.user !== undefined ? next.user : session.user,
    }
    bindPersistedKind()
    return getStatus()
  }

  function markPendingKind(kind) {
    const normalized = normalizeAccountKind(kind)
    const pendingKind = normalized === ACCOUNT_KIND.trial || normalized === ACCOUNT_KIND.registered
      ? normalized
      : null
    const state = readState()
    state.pendingKind = pendingKind
    writeState(state)
    return pendingKind
  }

  function getPendingKind() {
    return readState().pendingKind
  }

  function clearPendingKind() {
    const state = readState()
    if (!state.pendingKind) return null
    state.pendingKind = null
    writeState(state)
    return null
  }

  function setKind(kind) {
    const normalized = normalizeAccountKind(kind)
    if (normalized !== ACCOUNT_KIND.trial && normalized !== ACCOUNT_KIND.registered) return getStatus()
    if (isGuestSession()) {
      markPendingKind(normalized)
      return getStatus()
    }
    persistAccount({ kind: normalized })
    return getStatus()
  }

  function resetUsed() {
    if (isGuestSession()) return getStatus()
    persistAccount({ used: 0 })
    return getStatus()
  }

  bindPersistedKind()

  return {
    setSession,
    markPendingKind,
    getPendingKind,
    clearPendingKind,
    resolveKind,
    canConsume,
    consume,
    getStatus,
    setKind,
    resetUsed,
    upgradeToRegistered() {
      return setKind(ACCOUNT_KIND.registered)
    },
  }
}

let defaultQuota = null

export function getExerciseQuota(opts) {
  if (!defaultQuota || opts) defaultQuota = createExerciseQuota(opts)
  return defaultQuota
}

export function resetExerciseQuota() {
  defaultQuota = null
}
