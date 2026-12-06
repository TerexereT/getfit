/** Conteo de fuerza en sesión. Estado inmutable; el prescrito solo guía el stepper. */

import { GENERIC_PLAN } from './plan.js'

export const VARIANT_LABEL = {
  assisted: 'Asistida',
  negative: 'Negativa',
  row: 'Remo',
  'omit-shoulder': 'Sin hombro',
  'incline-pushup': 'Flexión inclinada',
  standard: 'Estándar',
  incline: 'Inclinada',
  'bent-knees': 'Rodillas flexionadas',
  'more-upright': 'Más vertical',
  omit: 'Omitir',
}

/** Etiqueta visible. Fuera del mapa, o si no es string, no se muestra. */
export function variantLabel(id) {
  if (typeof id !== 'string') return ''
  return VARIANT_LABEL[id] ?? ''
}

function asReps(value) {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.trunc(value))
}

function findExercise(state, exerciseId) {
  return state?.exercises?.find((item) => item.id === exerciseId) ?? null
}

function cloneState(state) {
  return structuredClone(state)
}

function replaceExercise(state, exerciseId, update) {
  const current = findExercise(state, exerciseId)
  if (!current) return state
  const next = cloneState(state)
  const index = next.exercises.findIndex((item) => item.id === exerciseId)
  next.exercises[index] = update(next.exercises[index])
  return next
}

function lowerList(strength, legsWeek) {
  const week = legsWeek === 2 ? 2 : 1
  const lower = strength?.lower
  if (!lower || typeof lower !== 'object') return []
  const list = week === 2 ? lower.semana2 : lower.semana1
  return Array.isArray(list) ? list : []
}

function toExercise(item, group) {
  const variants = Array.isArray(item.variants) ? item.variants.slice() : []
  const repsMin = Number.isInteger(item.repsMin) ? item.repsMin : 0
  const repsMax = Number.isInteger(item.repsMax) ? item.repsMax : repsMin
  const exercise = {
    id: item.id,
    name: item.name,
    cue: item.cue,
    group,
    prescribedSets: item.sets,
    repsMin,
    repsMax,
    restSec: item.restSec,
    variants,
    variant: variants[0] ?? item.id,
    side: item.side ?? null,
    currentReps: repsMin,
    sets: [],
    omitted: false,
  }
  if (item.exerciseRef) {
    exercise.exerciseRef = structuredClone(item.exerciseRef)
  }
  if (item.helpSummary) {
    exercise.helpSummary = structuredClone(item.helpSummary)
  }
  if (item.side === 'LR') {
    exercise.currentRepsL = repsMin
    exercise.currentRepsR = repsMin
  }
  return exercise
}

function stepperOf(exercise, side) {
  if (exercise.side === 'LR') {
    return side === 'L' ? exercise.currentRepsL : exercise.currentRepsR
  }
  return exercise.currentReps
}

function withStepper(exercise, side, reps) {
  if (exercise.side === 'LR') {
    if (side === 'L') exercise.currentRepsL = reps
    else exercise.currentRepsR = reps
    return exercise
  }
  exercise.currentReps = reps
  return exercise
}

function nextSetIndex(exercise) {
  return exercise.sets.reduce((max, set) => Math.max(max, set.setIndex), 0) + 1
}

/** Lista propia de la rutina (`strength.exercises`). Vacía, ausente o no-array → null (plan de Perfil). */
export function ownedExercisesOf(routine) {
  const list = routine?.strength?.exercises
  if (Array.isArray(list) && list.length > 0) return list
  return null
}

/**
 * Stepper inicial = reps prescritas (repsMin), no las hechas.
 * Preferencia: `routineExercises` (lista dueña de la rutina) → `catalog` plano o plan
 * → `planSnapshot.strength` + legsWeek → GENERIC_PLAN.
 */
export function createStrengthState({
  planSnapshot,
  catalog,
  legsWeek,
  routineExercises,
} = {}) {
  const week = legsWeek === 2 ? 2 : 1
  if (Array.isArray(routineExercises) && routineExercises.length > 0) {
    return {
      legsWeek: week,
      exercises: routineExercises.map((item) => (
        toExercise(item, item?.group === 'lower' ? 'lower' : 'upper')
      )),
    }
  }
  // Catálogo plano (array) legado de tests / callers.
  if (Array.isArray(catalog) && catalog.length > 0) {
    return {
      legsWeek: week,
      exercises: catalog.map((item) => (
        toExercise(item, item?.group === 'lower' ? 'lower' : 'upper')
      )),
    }
  }
  const strength = (catalog && !Array.isArray(catalog) ? catalog : null)
    ?? planSnapshot?.strength
    ?? GENERIC_PLAN.strength
  const upper = Array.isArray(strength?.upper) ? strength.upper : []
  const exercises = [
    ...upper.map((item) => toExercise(item, 'upper')),
    ...lowerList(strength, week).map((item) => toExercise(item, 'lower')),
  ]
  return { legsWeek: week, exercises }
}

export function bumpReps(state, exerciseId, delta, side) {
  if (!Number.isFinite(delta)) return state
  const current = findExercise(state, exerciseId)
  if (!current) return state
  if (current.side === 'LR' && side !== 'L' && side !== 'R') return state
  return replaceExercise(state, exerciseId, (exercise) => (
    withStepper(exercise, side, asReps(stepperOf(exercise, side) + delta))
  ))
}

export function setVariant(state, exerciseId, variant) {
  if (typeof variant !== 'string') return state
  const current = findExercise(state, exerciseId)
  if (!current) return state
  if (current.variants.length > 0 && !current.variants.includes(variant)) return state
  return replaceExercise(state, exerciseId, (exercise) => {
    exercise.variant = variant
    return exercise
  })
}

export function setEccentrics(state, exerciseId, seconds) {
  if (!Number.isFinite(seconds)) return state
  const current = findExercise(state, exerciseId)
  if (!current) return state
  return replaceExercise(state, exerciseId, (exercise) => {
    exercise.currentEccentricsSec = asReps(seconds)
    return exercise
  })
}

/** Cola de 0,5 s al llegar a cero el descanso. No suma a la duración. */
export const REST_TAIL_MS = 500

/** Fin del descanso: skip = now; a cero = endsAt (no el tick tardío). */
export function restClosedAt({ endsAt, now, skipped }) {
  return skipped ? now : endsAt
}

/** Cuándo abre la serie siguiente. Skip no espera la cola. */
export function restNextSetAt({ endsAt, now, skipped }) {
  if (skipped) return now
  return endsAt + REST_TAIL_MS
}

export function confirmSet(state, exerciseId, side, clock) {
  const current = findExercise(state, exerciseId)
  if (!current) return state
  if (current.side === 'LR' && side !== 'L' && side !== 'R') return state
  const stamp = clock && typeof clock === 'object' && !Array.isArray(clock) ? clock : null
  const timed = stamp && Number.isFinite(stamp.now) && Number.isFinite(stamp.startedAt)
  return replaceExercise(state, exerciseId, (exercise) => {
    const set = {
      setIndex: nextSetIndex(exercise),
      reps: asReps(stepperOf(exercise, side)),
      variant: exercise.variant,
    }
    if (exercise.side === 'LR') set.side = side
    if (exercise.currentEccentricsSec != null) set.eccentricsSec = exercise.currentEccentricsSec
    if (timed) {
      set.startedAt = stamp.startedAt
      set.endedAt = stamp.now
    }
    exercise.sets.push(set)
    exercise.omitted = false
    return exercise
  })
}

/** Cuelga `rest: { startedAt, endedAt }` en la última serie del ejercicio. */
export function attachRest(state, exerciseId, rest) {
  if (!rest || !Number.isFinite(rest.startedAt) || !Number.isFinite(rest.endedAt)) return state
  const current = findExercise(state, exerciseId)
  if (!current || current.sets.length === 0) return state
  return replaceExercise(state, exerciseId, (exercise) => {
    const set = exercise.sets[exercise.sets.length - 1]
    set.rest = { startedAt: rest.startedAt, endedAt: rest.endedAt }
    return exercise
  })
}

export function editSet(state, exerciseId, setIndex, patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return state
  const current = findExercise(state, exerciseId)
  if (!current) return state
  if (!current.sets.some((set) => set.setIndex === setIndex)) return state
  return replaceExercise(state, exerciseId, (exercise) => {
    const set = exercise.sets.find((item) => item.setIndex === setIndex)
    if ('reps' in patch) set.reps = asReps(patch.reps)
    if ('eccentricsSec' in patch) {
      if (patch.eccentricsSec == null) delete set.eccentricsSec
      else set.eccentricsSec = asReps(patch.eccentricsSec)
    }
    if (typeof patch.variant === 'string') set.variant = patch.variant
    if ('side' in patch) {
      if (patch.side === 'L' || patch.side === 'R') set.side = patch.side
      else delete set.side
    }
    if ('omitted' in patch) {
      if (patch.omitted) set.omitted = true
      else delete set.omitted
    }
    return exercise
  })
}

export function undoLastSet(state, exerciseId) {
  const current = findExercise(state, exerciseId)
  if (!current || current.sets.length === 0) return state
  return replaceExercise(state, exerciseId, (exercise) => {
    exercise.sets.pop()
    return exercise
  })
}

export function omitExercise(state, exerciseId) {
  const current = findExercise(state, exerciseId)
  if (!current) return state
  return replaceExercise(state, exerciseId, (exercise) => {
    exercise.omitted = true
    return exercise
  })
}

/** Series hechas de un lado (o totales si no es L/R). */
export function setsDone(exercise, side) {
  if (!exercise) return 0
  if (exercise.side === 'LR') {
    if (side !== 'L' && side !== 'R') return 0
    return exercise.sets.filter((set) => set.side === side).length
  }
  return exercise.sets.length
}

/** Completo si omitido o alcanzó las series prescritas (L y R por separado). */
export function isExerciseComplete(exercise) {
  if (!exercise) return true
  if (exercise.omitted) return true
  const need = exercise.prescribedSets || 0
  if (exercise.side === 'LR') {
    return setsDone(exercise, 'L') >= need && setsDone(exercise, 'R') >= need
  }
  return setsDone(exercise) >= need
}

/** Índice del primer ejercicio pendiente; -1 si todos listos. */
export function currentExerciseIndex(state) {
  if (!state || !Array.isArray(state.exercises)) return -1
  return state.exercises.findIndex((exercise) => !isExerciseComplete(exercise))
}

/** Qué viene después del descanso: misma serie, siguiente ejercicio o resumen. */
export function restNextUp(state, exerciseId) {
  const current = findExercise(state, exerciseId)
  if (current && !isExerciseComplete(current)) {
    const totalSets = current.prescribedSets || 0
    const setNumber = current.side === 'LR'
      ? Math.min(setsDone(current, 'L'), setsDone(current, 'R')) + 1
      : setsDone(current) + 1
    return { kind: 'set', name: current.name, setNumber, totalSets }
  }
  const index = currentExerciseIndex(state)
  if (index >= 0) {
    const next = state.exercises[index]
    return { kind: 'exercise', name: next.name, totalSets: next.prescribedSets || 0 }
  }
  return { kind: 'summary' }
}

/** Hay ≥1 ejercicio con ID y nombre para la semana vigente. */
export function hasApplicableStrength(plan, legsWeek) {
  const state = createStrengthState({
    catalog: plan?.strength,
    planSnapshot: plan,
    legsWeek,
  })
  return state.exercises.some((item) => (
    typeof item?.id === 'string' && item.id
    && typeof item.name === 'string' && item.name.trim()
  ))
}

/** Arreglo de ejercicios con sets contados (lo real, no lo prescrito) para history. */
export function countedStrength(state) {
  if (!state || !Array.isArray(state.exercises)) return []
  return state.exercises
    .filter((exercise) => exercise.omitted || exercise.sets.length > 0)
    .map((exercise) => {
      const row = {
        exerciseId: exercise.id,
        variant: exercise.variant,
        sets: exercise.sets.map((set) => {
          const copy = { setIndex: set.setIndex, reps: set.reps, variant: set.variant }
          if (set.side) copy.side = set.side
          if (set.eccentricsSec != null) copy.eccentricsSec = set.eccentricsSec
          if (set.omitted) copy.omitted = true
          if (set.startedAt != null) copy.startedAt = set.startedAt
          if (set.endedAt != null) copy.endedAt = set.endedAt
          if (set.rest && Number.isFinite(set.rest.startedAt) && Number.isFinite(set.rest.endedAt)) {
            copy.rest = { startedAt: set.rest.startedAt, endedAt: set.rest.endedAt }
          }
          return copy
        }),
      }
      if (exercise.omitted) row.omitted = true
      return row
    })
}
