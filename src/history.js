/** Dominio de historial de sesiones. Persistencia genérica: store.listHistory/saveHistory. */

import { STORAGE_KEYS } from './config.js'
import { TIME_ZONE, zonedIso, localYmd } from './calendar.js'
import { bumpUpdatedAt } from './sync.js'

const STATUSES = new Set(['complete', 'adapted', 'walk-only'])
const GRAINS = new Set(['day', 'week', 'month', 'year'])
const COVER_STYLES = new Set(['foto', 'lima', 'aurora', 'dusk', 'pista', 'custom'])

function addDaysYmd(year, month, day, delta) {
  const utc = new Date(Date.UTC(year, month - 1, day + delta))
  return { y: utc.getUTCFullYear(), m: utc.getUTCMonth() + 1, d: utc.getUTCDate() }
}

function mondayIndex(year, month, day) {
  return (new Date(Date.UTC(year, month - 1, day)).getUTCDay() + 6) % 7
}

function localYmdParts(ms, timeZone) {
  const key = localYmd(new Date(ms).toISOString(), timeZone)
  const [y, m, d] = key.split('-').map(Number)
  return { y, m, d }
}

function startOfLocalDay(year, month, day, timeZone) {
  return Date.parse(zonedIso(year, month, day, 0, 0, timeZone))
}

/**
 * Ventana [start, end) del grano en America/Montevideo.
 * `week` arranca lunes. Grano inválido → week. Ancla inválida → ahora.
 */
export function rangeBounds(grain, anchorMs, timeZone = TIME_ZONE) {
  const kind = GRAINS.has(grain) ? grain : 'week'
  const ms = Number.isFinite(anchorMs) ? anchorMs : Date.now()
  const { y, m, d } = localYmdParts(ms, timeZone)
  if (kind === 'day') {
    const next = addDaysYmd(y, m, d, 1)
    return { start: startOfLocalDay(y, m, d, timeZone), end: startOfLocalDay(next.y, next.m, next.d, timeZone) }
  }
  if (kind === 'week') {
    const mon = addDaysYmd(y, m, d, -mondayIndex(y, m, d))
    const next = addDaysYmd(mon.y, mon.m, mon.d, 7)
    return {
      start: startOfLocalDay(mon.y, mon.m, mon.d, timeZone),
      end: startOfLocalDay(next.y, next.m, next.d, timeZone),
    }
  }
  if (kind === 'month') {
    const nextM = m === 12 ? 1 : m + 1
    const nextY = m === 12 ? y + 1 : y
    return { start: startOfLocalDay(y, m, 1, timeZone), end: startOfLocalDay(nextY, nextM, 1, timeZone) }
  }
  return { start: startOfLocalDay(y, 1, 1, timeZone), end: startOfLocalDay(y + 1, 1, 1, timeZone) }
}

function sanitizeCover(cover) {
  if (!cover || typeof cover !== 'object' || Array.isArray(cover)) return { style: 'foto' }
  const style = COVER_STYLES.has(cover.style) ? cover.style : 'foto'
  if (style !== 'custom') return { style }
  const dataUrl = typeof cover.dataUrl === 'string' && /^data:image\/jpeg[,;]/i.test(cover.dataUrl)
    ? cover.dataUrl
    : null
  if (!dataUrl) return { style: 'foto' }
  return { style: 'custom', dataUrl }
}

function readRows(storage, keys = STORAGE_KEYS) {
  const raw = storage.getItem(keys.history)
  if (raw == null || String(raw).trim() === '') return []
  try {
    const data = JSON.parse(raw)
    if (!Array.isArray(data)) return []
    return data.map((row) => structuredClone(row))
  } catch {
    return []
  }
}

function writeRows(storage, rows, keys = STORAGE_KEYS) {
  const next = JSON.stringify(rows)
  const prev = storage.getItem(keys.history)
  storage.setItem(keys.history, next)
  if (prev !== next) bumpUpdatedAt(storage, keys)
}

function newId(rows) {
  const used = new Set(rows.map((row) => row.id))
  let id = ''
  do {
    const stamp = Date.now().toString(36)
    const rand = Math.random().toString(36).slice(2, 8).padEnd(6, '0')
    id = `h-${stamp}-${rand}`
  } while (used.has(id))
  return id
}

function resolveStatus(payload) {
  if (STATUSES.has(payload.status)) return payload.status
  if (payload.cardio?.arrivedAt != null) return 'adapted'
  if (payload.cardio?.mode === 'walk-only') return 'walk-only'
  return 'complete'
}

function cloneStrength(strength) {
  if (!Array.isArray(strength)) return []
  return structuredClone(strength)
}

/**
 * Aceptar un nivel sugerido no sube la dosis de piernas.
 * El caller persiste el par con store.saveSettings.
 */
export function acceptLevel(settings, nextLevel) {
  const source = settings && typeof settings === 'object' && !Array.isArray(settings) ? settings : {}
  return {
    activeLevelId: nextLevel,
    legsWeek: source.legsWeek === 2 ? 2 : 1,
  }
}

export function listSessions(storage, keys = STORAGE_KEYS) {
  return readRows(storage, keys)
}

export function getSession(storage, sessionId, keys = STORAGE_KEYS) {
  return readRows(storage, keys).find((row) => row.id === sessionId) ?? null
}

export function saveSession(storage, payload = {}, keys = STORAGE_KEYS) {
  const rows = readRows(storage, keys)
  const planSnapshot = payload.planSnapshot != null ? structuredClone(payload.planSnapshot) : null
  const cardio = payload.cardio != null ? structuredClone(payload.cardio) : {}
  const session = {
    id: newId(rows),
    savedAt: Date.now(),
    planSnapshot,
    planVersion: planSnapshot?.version ?? payload.planVersion,
    levelId: payload.levelId ?? payload.level ?? planSnapshot?.levelId,
    level: payload.level ?? payload.levelId ?? planSnapshot?.levelId,
    legsWeek: payload.legsWeek ?? planSnapshot?.legsWeek,
    cardio,
    strength: cloneStrength(payload.strength),
    feel: payload.feel,
    discomfort: payload.discomfort === true,
    status: resolveStatus({ ...payload, cardio }),
  }
  if (payload.discomfortNote != null) session.discomfortNote = payload.discomfortNote
  if (payload.recoveryNote != null) session.recoveryNote = payload.recoveryNote
  if (Number.isFinite(payload.startedAt)) session.startedAt = payload.startedAt
  if (typeof payload.plannedFor === 'string') session.plannedFor = payload.plannedFor
  if (Number.isFinite(payload.endedAt)) session.endedAt = payload.endedAt
  if (Number.isFinite(payload.pausedTotalMs)) session.pausedTotalMs = payload.pausedTotalMs
  if (Number.isFinite(payload.skippedMs)) session.skippedMs = payload.skippedMs
  if (Number.isFinite(payload.strengthStartedAt)) session.strengthStartedAt = payload.strengthStartedAt
  if (Number.isFinite(payload.strengthEndedAt)) session.strengthEndedAt = payload.strengthEndedAt
  if (Number.isFinite(payload.cardioStartedAt)) session.cardioStartedAt = payload.cardioStartedAt
  if (payload.order === 'strength-first') session.order = 'strength-first'
  if (Array.isArray(payload.gapsRun)) session.gapsRun = structuredClone(payload.gapsRun)
  if (Array.isArray(payload.spoterMarks) && payload.spoterMarks.length) {
    session.spoterMarks = structuredClone(payload.spoterMarks)
  }
  rows.push(session)
  writeRows(storage, rows, keys)
  return structuredClone(session)
}

const EDITABLE = new Set([
  'strength',
  'feel',
  'discomfort',
  'discomfortNote',
  'recoveryNote',
  'cardio',
  'status',
  'cover',
])

export function editSession(storage, sessionId, patch, keys = STORAGE_KEYS) {
  const rows = readRows(storage, keys)
  const index = rows.findIndex((row) => row.id === sessionId)
  if (index < 0) return null
  const extra = patch && typeof patch === 'object' && !Array.isArray(patch) ? patch : {}
  const previous = structuredClone(rows[index])
  const next = structuredClone(rows[index])
  for (const key of EDITABLE) {
    if (!Object.prototype.hasOwnProperty.call(extra, key)) continue
    if (key === 'discomfort') next.discomfort = extra.discomfort === true
    else if (key === 'status') {
      if (STATUSES.has(extra.status)) next.status = extra.status
    } else if (key === 'strength') next.strength = cloneStrength(extra.strength)
    else if (key === 'cover') next.cover = sanitizeCover(extra.cover)
    else next[key] = extra[key] == null ? extra[key] : structuredClone(extra[key])
  }
  rows[index] = next
  try {
    writeRows(storage, rows, keys)
  } catch {
    return previous
  }
  return structuredClone(next)
}

export function deleteSession(storage, sessionId, keys = STORAGE_KEYS) {
  const rows = readRows(storage, keys)
  const next = rows.filter((row) => row.id !== sessionId)
  writeRows(storage, next, keys)
  return next.map((row) => structuredClone(row))
}

function variantKey(exerciseId, variant, side) {
  return `${exerciseId}\0${variant}\0${side ?? ''}`
}

function seriesRepsLabel(reps) {
  if (reps.length === 0) return ''
  const first = reps[0]
  if (reps.every((n) => n === first)) return `${reps.length}×${first}`
  return reps.join('+')
}

export function summaries(storage, keys = STORAGE_KEYS) {
  const sessions = readRows(storage, keys)
  let totalJogMs = 0
  const byVariant = new Map()
  for (const session of sessions) {
    const jog = session.cardio?.actualJogMs
    if (Number.isFinite(jog)) totalJogMs += jog
    const exercises = Array.isArray(session.strength) ? session.strength : []
    for (const exercise of exercises) {
      const sets = Array.isArray(exercise.sets) ? exercise.sets : []
      for (const set of sets) {
        if (set.omitted) continue
        const variant = set.variant ?? exercise.variant ?? exercise.exerciseId
        const key = variantKey(exercise.exerciseId, variant, set.side)
        if (!byVariant.has(key)) {
          byVariant.set(key, {
            exerciseId: exercise.exerciseId,
            variant,
            side: set.side,
            setCount: 0,
            totalReps: 0,
            reps: [],
          })
        }
        const row = byVariant.get(key)
        row.setCount += 1
        row.totalReps += Number.isFinite(set.reps) ? set.reps : 0
        row.reps.push(set.reps)
      }
    }
  }
  return {
    sessionsDone: sessions.length,
    totalJogMs,
    variants: [...byVariant.values()].map((row) => ({
      ...row,
      seriesReps: seriesRepsLabel(row.reps),
    })),
  }
}

/** Fecha de la salida: `startedAt` y, si falta, `savedAt`. */
export function sessionDateMs(row) {
  if (Number.isFinite(row?.startedAt)) return row.startedAt
  if (Number.isFinite(row?.savedAt)) return row.savedAt
  return null
}

export function buildHistoryFocus({ profileId, sessionId, dateMs, filtered = true } = {}) {
  if (!profileId || !sessionId) return null
  return {
    profileId: String(profileId),
    sessionId: String(sessionId),
    dateMs: Number.isFinite(dateMs) ? dateMs : null,
    filtered: filtered !== false,
  }
}

export function resolveHistoryFocus(focus, { profileId, session } = {}) {
  if (!focus || !focus.profileId || !focus.sessionId) return { ok: false, reason: 'empty' }
  if (profileId !== focus.profileId) return { ok: false, reason: 'profile' }
  if (!session || session.id !== focus.sessionId) return { ok: false, reason: 'missing' }
  const dateMs = sessionDateMs(session) ?? (Number.isFinite(focus.dateMs) ? focus.dateMs : null)
  return { ok: true, session, dateMs, filtered: focus.filtered !== false }
}
