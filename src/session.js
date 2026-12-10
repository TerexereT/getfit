/**
 * Sesión inmutable. El tiempo se deriva de timestamps; las pausas no cuentan.
 * Quien llama persiste el JSON en localStorage['getfit.session.v1'].
 * No importa audio: la cancelación de cues queda en el caller (app.js).
 */

import { positionAt } from './routine.js'

const MODE_INTERVALS = 'intervals'
const MODE_WALK_ONLY = 'walk-only'
const MODE_STRENGTH_ONLY = 'strength-only'

function normalizeMode(mode) {
  if (mode === MODE_WALK_ONLY) return MODE_WALK_ONLY
  if (mode === MODE_STRENGTH_ONLY) return MODE_STRENGTH_ONLY
  return MODE_INTERVALS
}

export function start(routineId, now, extras) {
  const extra = extras && typeof extras === 'object' && !Array.isArray(extras) ? extras : {}
  return {
    routineId,
    startedAt: now,
    pausedAt: null,
    pausedTotalMs: 0,
    skippedMs: 0,
    mode: normalizeMode(extra.mode),
    planSnapshot: extra.planSnapshot ?? null,
    phaseLog: [],
    arrivedAt: null,
    actualJogMs: 0,
    jogEstimated: false,
    plannedFor: typeof extra.plannedFor === 'string' ? extra.plannedFor : null,
  }
}

/** Reinicia el reloj del cardio. Conserva rutina, modo y snapshot. */
export function rebase(state, now) {
  return {
    ...state,
    startedAt: now,
    pausedAt: null,
    pausedTotalMs: 0,
    skippedMs: 0,
    phaseLog: [],
    arrivedAt: null,
    actualJogMs: 0,
  }
}

export function pause(state, now) {
  if (state.pausedAt != null) return { ...state }
  return { ...state, pausedAt: now }
}

export function resume(state, now) {
  if (state.pausedAt == null) return { ...state }
  return {
    ...state,
    pausedAt: null,
    pausedTotalMs: state.pausedTotalMs + (now - state.pausedAt),
  }
}

export function elapsed(state, now) {
  const end = state.pausedAt != null ? state.pausedAt : now
  const skippedMs = state.skippedMs ?? 0
  return (end - state.startedAt) - state.pausedTotalMs + skippedMs
}

export function skipSegment(state, timeline, now) {
  const t = elapsed(state, now)
  const pos = positionAt(timeline, t)
  if (!pos.segment || pos.remainingMs == null || pos.remainingMs === 0) {
    return { ...state }
  }
  const phaseLog = appendPhase(
    flushCompleted(state.phaseLog, timeline, t),
    pos.segment,
    pos.inSegmentMs,
    'skip',
  )
  const next = {
    ...state,
    phaseLog,
    skippedMs: (state.skippedMs ?? 0) + pos.remainingMs,
  }
  return { ...next, actualJogMs: computeActualJogMs(next, timeline, now) }
}

export function arrive(state, timeline, now) {
  const t = elapsed(state, now)
  const pos = positionAt(timeline, t)
  let phaseLog = flushCompleted(state.phaseLog, timeline, t)
  if (pos.segment && !isClosed(phaseLog, pos.segment)) {
    phaseLog = appendPhase(phaseLog, pos.segment, pos.inSegmentMs, 'arrive')
  }
  const next = {
    ...state,
    phaseLog,
    arrivedAt: now,
  }
  return { ...next, actualJogMs: computeActualJogMs(next, timeline, now) }
}

export function serialize(state) {
  return JSON.stringify(state)
}

export function restore(str) {
  let data
  try {
    data = JSON.parse(str)
  } catch {
    return null
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null
  if (typeof data.routineId !== 'string') return null
  if (!isFiniteNumber(data.startedAt)) return null
  if (data.pausedAt !== null && !isFiniteNumber(data.pausedAt)) return null
  if (!isFiniteNumber(data.pausedTotalMs)) return null
  return {
    routineId: data.routineId,
    startedAt: data.startedAt,
    pausedAt: data.pausedAt,
    pausedTotalMs: data.pausedTotalMs,
    skippedMs: isFiniteNumber(data.skippedMs) ? data.skippedMs : 0,
    mode: normalizeMode(data.mode),
    planSnapshot: data.planSnapshot ?? null,
    phaseLog: restorePhaseLog(data.phaseLog),
    arrivedAt: isFiniteNumber(data.arrivedAt) ? data.arrivedAt : null,
    actualJogMs: isFiniteNumber(data.actualJogMs) ? data.actualJogMs : 0,
    jogEstimated: data.jogEstimated === true,
    plannedFor: typeof data.plannedFor === 'string' ? data.plannedFor : null,
  }
}

function restorePhaseLog(value) {
  if (!Array.isArray(value)) return []
  const log = []
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') continue
    log.push({
      kind: entry.kind,
      block: entry.block ?? null,
      plannedMs: entry.plannedMs ?? null,
      actualMs: entry.actualMs,
      endedBy: entry.endedBy,
    })
  }
  return log
}

function appendPhase(phaseLog, segment, actualMs, endedBy) {
  return [
    ...phaseLog,
    {
      kind: segment.kind,
      block: segment.block,
      plannedMs: segment.durationMs,
      actualMs,
      endedBy,
    },
  ]
}

function isClosed(phaseLog, segment) {
  return phaseLog.some((entry) => entry.kind === segment.kind && entry.block === segment.block)
}

function flushCompleted(phaseLog, timeline, t) {
  const log = [...(phaseLog ?? [])]
  if (!Array.isArray(timeline)) return log
  for (const segment of timeline) {
    if (segment.durationMs == null) continue
    const end = segment.startMs + segment.durationMs
    if (t < end) break
    if (isClosed(log, segment)) continue
    log.push({
      kind: segment.kind,
      block: segment.block,
      plannedMs: segment.durationMs,
      actualMs: segment.durationMs,
      endedBy: 'complete',
    })
  }
  return log
}

function computeActualJogMs(state, timeline, now) {
  const t = elapsed(state, now)
  const logged = new Map()
  for (const entry of state.phaseLog ?? []) {
    if (entry.kind === 'jog') logged.set(entry.block, entry.actualMs)
  }
  let total = 0
  if (!Array.isArray(timeline)) return total
  for (const segment of timeline) {
    if (segment.kind !== 'jog') continue
    if (logged.has(segment.block)) {
      total += logged.get(segment.block)
      continue
    }
    if (segment.durationMs == null) continue
    const end = segment.startMs + segment.durationMs
    if (t >= end) total += segment.durationMs
    else if (t > segment.startMs) total += t - segment.startMs
  }
  return total
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value)
}
