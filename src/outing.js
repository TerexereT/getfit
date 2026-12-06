/** Resumen y línea de tiempo de una jornada guardada (sin DOM). */

function finiteMs(value) {
  const n = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(n) ? n : null
}

function sessionIsStrengthOnly(row) {
  return row?.mode === 'strength-only' || row?.cardio?.mode === 'strength-only'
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
  const jogMs = finiteMs(row.cardio?.actualJogMs)

  let totalSec = 0
  if (started != null && ended != null) totalSec = Math.max(0, Math.floor((ended - started) / 1000))
  else if (jogMs != null) totalSec = Math.max(0, Math.floor(jogMs / 1000))

  const strengthOnly = sessionIsStrengthOnly(row)
  const cardioSec = strengthOnly || jogMs == null ? 0 : Math.max(0, Math.floor(jogMs / 1000))

  let strengthSec = 0
  if (strengthStarted != null && ended != null) {
    strengthSec = Math.max(0, Math.floor((ended - strengthStarted) / 1000))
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
 * @returns {Array<{ kind: 'cardio'|'gap'|'strength', label: string, startMs: number|null, endMs: number|null, durSec: number|null }>}
 */
export function buildOutingTimeline(row) {
  if (!row || typeof row !== 'object') return []
  const stages = []
  const strengthOnly = sessionIsStrengthOnly(row)

  const jogMs = finiteMs(row.cardio?.actualJogMs)
  const start = finiteMs(row.startedAt)
  const hasCardioSignal = !strengthOnly && (
    start != null
    || jogMs != null
    || finiteMs(row.cardio?.arrivedAt) != null
    || (row.cardio && row.cardio.mode && row.cardio.mode !== 'strength-only')
  )
  if (hasCardioSignal) {
    const arrived = finiteMs(row.cardio?.arrivedAt)
    const firstGap = Array.isArray(row.gapsRun) ? finiteMs(row.gapsRun[0]?.startedAt) : null
    const strengthStarted = finiteMs(row.strengthStartedAt)
    const end = arrived ?? firstGap ?? strengthStarted
    let durSec = null
    if (jogMs != null) durSec = Math.max(0, Math.floor(jogMs / 1000))
    else if (start != null && end != null) durSec = Math.max(0, Math.floor((end - start) / 1000))
    stages.push({
      kind: 'cardio',
      label: row.cardio?.mode === 'walk-only' ? 'Caminata' : 'Cardio',
      startMs: start,
      endMs: end,
      durSec,
    })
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
    const end = finiteMs(row.endedAt)
    stages.push({
      kind: 'strength',
      label: 'Fuerza',
      startMs: start,
      endMs: end,
      durSec: start != null && end != null ? Math.max(0, Math.floor((end - start) / 1000)) : null,
    })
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
