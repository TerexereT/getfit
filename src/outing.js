/** Resumen y línea de tiempo de una jornada guardada (sin DOM). */

import { buildTimeline } from './routine.js'

function finiteMs(value) {
  if (value == null) return null
  const n = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(n) ? n : null
}

function sessionIsStrengthOnly(row) {
  return row?.mode === 'strength-only' || row?.cardio?.mode === 'strength-only'
}

function sessionIsWalkOnly(row) {
  return row?.status === 'walk-only' || row?.cardio?.mode === 'walk-only' || row?.mode === 'walk-only'
}

const PHASE_LABEL = {
  warmup: 'Calentamiento',
  jog: 'Trote suave',
  walk: 'Caminata',
  cooldown: 'Enfriamiento',
}

const PHASE_EFFORT = { warmup: 2, jog: 4, walk: 1, cooldown: 1 }

function levelOfRow(row) {
  const snap = row?.planSnapshot
  const levelId = row?.levelId ?? row?.level ?? snap?.levelId
  const levels = Array.isArray(snap?.levels) ? snap.levels : []
  return levels.find((item) => item.id === levelId) || levels[0] || null
}

/** Fin del cardio: arrivedAt, si no el primer traslado, si no la fuerza (salvo strength-first), si no el fin. */
function cardioEndMs(row) {
  const arrived = finiteMs(row?.cardio?.arrivedAt)
  if (arrived != null) return arrived
  let firstGap = null
  for (const gap of Array.isArray(row?.gapsRun) ? row.gapsRun : []) {
    const t = finiteMs(gap?.startedAt)
    if (t == null) continue
    if (firstGap == null || t < firstGap) firstGap = t
  }
  if (firstGap != null) return firstGap
  if (row?.order !== 'strength-first') {
    const strength = finiteMs(row?.strengthStartedAt)
    if (strength != null) return strength
  }
  return finiteMs(row?.endedAt)
}

/**
 * Segundos de cardio en el plan, la misma cuenta que `elapsed`:
 * `(fin − startedAt) − pausedTotalMs + skippedMs`.
 * Fin = `cardioEndMs`. Sin `startedAt` o sin fin, null. No usa `actualJogMs`.
 * @returns {number|null}
 */
export function cardioCutSec(row) {
  const start = finiteMs(row?.cardioStartedAt) ?? finiteMs(row?.startedAt)
  const end = cardioEndMs(row)
  if (start == null || end == null) return null
  let ms = end - start
  const paused = finiteMs(row?.pausedTotalMs)
  if (paused != null) ms -= Math.max(0, paused)
  const skipped = finiteMs(row?.skippedMs)
  if (skipped != null) ms += Math.max(0, skipped)
  if (ms < 0) return 0
  return Math.floor(ms / 1000)
}

function clipTimeline(timeline, doneSec) {
  const out = []
  let left = doneSec
  for (const seg of timeline) {
    if (!(left > 0)) break
    if (seg.durationMs == null) {
      out.push({ kind: seg.kind, sec: left })
      break
    }
    const full = seg.durationMs / 1000
    if (!(full > 0)) continue
    const take = Math.min(full, left)
    out.push({ kind: seg.kind, sec: take })
    left -= take
  }
  return out
}

/**
 * Fases de cardio recortadas al tiempo hecho. Walk-only: una caminata de ese reloj.
 * Sin reloj o sin nivel, [] (el caller no inventa el plan).
 * @returns {Array<{ kind: string, label: string, sec: number, effort: number }>}
 */
export function cardioPhases(row) {
  if (!row || typeof row !== 'object' || sessionIsStrengthOnly(row)) return []
  const cut = cardioCutSec(row)
  if (!(cut > 0)) return []
  if (sessionIsWalkOnly(row)) {
    return [{ kind: 'walk', label: 'Caminata', sec: cut, effort: 1 }]
  }
  const level = levelOfRow(row)
  if (!level) return []
  return clipTimeline(buildTimeline(level), cut).map((seg) => ({
    kind: seg.kind,
    label: PHASE_LABEL[seg.kind] || 'Cardio',
    sec: seg.sec,
    effort: PHASE_EFFORT[seg.kind] ?? 2,
  }))
}

/**
 * @param {object|null|undefined} row
 * @returns {{
 *   totalSec: number,
 *   cardioSec: number,
 *   strengthSec: number,
 *   setCount: number,
 *   repCount: number,
 *   exerciseCount: number,
 *   omittedExerciseCount: number,
 *   feel: string|null,
 *   discomfort: boolean,
 *   notes: { discomfort: string|null, recovery: string|null },
 * }}
 */
export function buildOutingSummary(row) {
  if (!row || typeof row !== 'object') {
    return {
      totalSec: 0,
      cardioSec: 0,
      strengthSec: 0,
      setCount: 0,
      repCount: 0,
      exerciseCount: 0,
      omittedExerciseCount: 0,
      feel: null,
      discomfort: false,
      notes: { discomfort: null, recovery: null },
    }
  }

  const started = finiteMs(row.startedAt)
  const ended = finiteMs(row.endedAt)
  const strengthStarted = finiteMs(row.strengthStartedAt)
  const strengthEnd = finiteMs(row.strengthEndedAt) ?? ended
  const jogMs = finiteMs(row.cardio?.actualJogMs)

  let totalSec = 0
  if (started != null && ended != null) totalSec = Math.max(0, Math.floor((ended - started) / 1000))
  else if (jogMs != null) totalSec = Math.max(0, Math.floor(jogMs / 1000))

  const strengthOnly = sessionIsStrengthOnly(row)
  const cardioSec = strengthOnly || jogMs == null ? 0 : Math.max(0, Math.floor(jogMs / 1000))

  let strengthSec = 0
  if (strengthStarted != null && strengthEnd != null) {
    strengthSec = Math.max(0, Math.floor((strengthEnd - strengthStarted) / 1000))
  } else if (totalSec > 0 && cardioSec >= 0) {
    strengthSec = Math.max(0, totalSec - cardioSec)
  }

  let setCount = 0
  let repCount = 0
  let exerciseCount = 0
  let omittedExerciseCount = 0
  for (const ex of Array.isArray(row.strength) ? row.strength : []) {
    exerciseCount += 1
    const sets = Array.isArray(ex?.sets) ? ex.sets : []
    if (ex?.omitted && sets.length === 0) {
      omittedExerciseCount += 1
      continue
    }
    for (const set of sets) {
      if (set?.omitted) continue
      setCount += 1
      const reps = Number(set?.reps)
      if (Number.isFinite(reps)) repCount += reps
    }
  }

  const discomfortNote = typeof row.discomfortNote === 'string' && row.discomfortNote
    ? row.discomfortNote
    : null
  const recoveryNote = typeof row.recoveryNote === 'string' && row.recoveryNote
    ? row.recoveryNote
    : null

  return {
    totalSec,
    cardioSec,
    strengthSec,
    setCount,
    repCount,
    exerciseCount,
    omittedExerciseCount,
    feel: typeof row.feel === 'string' ? row.feel : null,
    discomfort: row.discomfort === true,
    notes: { discomfort: discomfortNote, recovery: recoveryNote },
  }
}

/**
 * @param {object|null|undefined} row
 * @returns {Array<{ kind: 'cardio'|'gap'|'strength', label: string, startMs: number|null, endMs: number|null, durSec: number|null, effort?: number }>}
 */
export function buildOutingTimeline(row) {
  if (!row || typeof row !== 'object') return []
  const stages = []
  const strengthOnly = sessionIsStrengthOnly(row)

  const jogMs = finiteMs(row.cardio?.actualJogMs)
  const start = finiteMs(row.startedAt)
  const cardioStart = finiteMs(row.cardioStartedAt) ?? start
  const hasCardioSignal = !strengthOnly && (
    start != null
    || jogMs != null
    || finiteMs(row.cardio?.arrivedAt) != null
    || (row.cardio && row.cardio.mode && row.cardio.mode !== 'strength-only')
  )
  if (hasCardioSignal) {
    const phases = cardioPhases(row)
    if (phases.length) {
      let cursor = cardioStart
      for (const phase of phases) {
        const durMs = Math.round(phase.sec * 1000)
        const startMs = cursor
        const endMs = cursor != null ? cursor + durMs : null
        stages.push({
          kind: 'cardio',
          label: phase.label,
          startMs,
          endMs,
          durSec: phase.sec,
          effort: phase.effort,
        })
        if (cursor != null) cursor = endMs
      }
    } else if (!sessionIsWalkOnly(row) && cardioCutSec(row) !== 0) {
      const arrived = finiteMs(row.cardio?.arrivedAt)
      const firstGap = Array.isArray(row.gapsRun) ? finiteMs(row.gapsRun[0]?.startedAt) : null
      const strengthStarted = finiteMs(row.strengthStartedAt)
      const end = row.order === 'strength-first'
        ? (arrived ?? firstGap ?? finiteMs(row.endedAt))
        : (arrived ?? firstGap ?? strengthStarted)
      const cut = cardioCutSec(row)
      let durSec = null
      if (cut != null) durSec = cut
      else if (jogMs != null) durSec = Math.max(0, Math.floor(jogMs / 1000))
      else if (cardioStart != null && end != null) durSec = Math.max(0, Math.floor((end - cardioStart) / 1000))
      stages.push({
        kind: 'cardio',
        label: 'Cardio',
        startMs: cardioStart,
        endMs: end,
        durSec,
      })
    }
  }

  for (const gap of Array.isArray(row.gapsRun) ? row.gapsRun : []) {
    const start = finiteMs(gap?.startedAt)
    const end = finiteMs(gap?.endedAt)
    stages.push({
      kind: 'gap',
      label: typeof gap?.label === 'string' && gap.label ? gap.label : 'Traslado',
      startMs: start,
      endMs: end,
      durSec: start != null && end != null ? Math.max(0, Math.floor((end - start) / 1000)) : null,
    })
  }

  const hasStrength = (Array.isArray(row.strength) && row.strength.length > 0)
    || finiteMs(row.strengthStartedAt) != null
  if (hasStrength) {
    const start = finiteMs(row.strengthStartedAt)
    const end = finiteMs(row.strengthEndedAt) ?? finiteMs(row.endedAt)
    stages.push({
      kind: 'strength',
      label: 'Fuerza',
      startMs: start,
      endMs: end,
      durSec: start != null && end != null ? Math.max(0, Math.floor((end - start) / 1000)) : null,
    })
  }

  if (row.order === 'strength-first') {
    const force = []
    const rest = []
    for (const stage of stages) {
      if (stage.kind === 'strength') force.push(stage)
      else rest.push(stage)
    }
    return [...force, ...rest]
  }
  return stages
}

/**
 * @param {object|null|undefined} row
 * @returns {{ people: Array<{ who: string, sets: number, sec: number }>, deadSec: number }}
 */
export function buildOutingPartner(row) {
  const people = new Map()
  let deadSec = 0
  const marks = Array.isArray(row?.spoterMarks) ? row.spoterMarks : []
  for (const mark of marks) {
    if (!mark || typeof mark !== 'object') continue
    const sec = Number(mark.sec)
    const add = Number.isFinite(sec) ? sec : 0
    if (mark.kind === 'dead') {
      deadSec += add
      continue
    }
    const who = typeof mark.who === 'string' && mark.who ? mark.who : 'partner'
    const cur = people.get(who) || { who, sets: 0, sec: 0 }
    if (mark.kind === 'set') cur.sets += 1
    cur.sec += add
    people.set(who, cur)
  }
  return { people: [...people.values()], deadSec }
}

/** Descanso de una serie en segundos, o null si no hay tiempos válidos. */
export function setRestSec(set) {
  const start = finiteMs(set?.rest?.startedAt)
  const end = finiteMs(set?.rest?.endedAt)
  if (start == null || end == null) return null
  return Math.max(0, Math.floor((end - start) / 1000))
}

/** Duración de una serie en segundos, o null. */
export function setWorkSec(set) {
  const start = finiteMs(set?.startedAt)
  const end = finiteMs(set?.endedAt)
  if (start == null || end == null) return null
  return Math.max(0, Math.floor((end - start) / 1000))
}

/**
 * Columnas opcionales de la tabla de series del historial.
 * Sin sets, Lado y Bajada quedan ocultas (también si la variante es negative).
 * @param {object|null|undefined} item
 * @returns {{ side: boolean, ecc: boolean }}
 */
export function outingSetColumns(item) {
  const sets = Array.isArray(item?.sets) ? item.sets : []
  if (sets.length === 0) return { side: false, ecc: false }
  const side = sets.some((set) => Boolean(set?.side))
  const ecc = item.variant === 'negative'
    || sets.some((set) => Number.isFinite(set?.eccentricsSec))
  return { side, ecc }
}
