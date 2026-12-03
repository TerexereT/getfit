/** Plan versionado de trote suave y dosis de fuerza prescrita (catálogo, no ejecución). */

import { cloneExerciseRef } from './exerciseMatch.js'
import { cloneHelpSummary } from './exerciseHelp.js'

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    if (Array.isArray(value)) {
      for (const item of value) deepFreeze(item)
    } else {
      for (const key of Object.keys(value)) deepFreeze(value[key])
    }
    Object.freeze(value)
  }
  return value
}

const UPPER = [
  {
    id: 'assisted-pullup',
    name: 'Dominada asistida',
    sets: 3,
    repsMin: 3,
    repsMax: 5,
    restSec: 150,
    variants: ['assisted', 'negative', 'row'],
    cue: '3×3–5 con apoyo estable de pies',
  },
  {
    id: 'dips',
    name: 'Fondos en paralelas',
    sets: 2,
    repsMin: 3,
    repsMax: 3,
    restSec: 150,
    variants: ['assisted', 'omit-shoulder', 'incline-pushup'],
    cue: '2×3; no bajar más allá del rango cómodo',
  },
  {
    id: 'pushup',
    name: 'Flexiones',
    sets: 2,
    repsMin: 6,
    repsMax: 6,
    restSec: 90,
    variants: ['standard', 'incline'],
    cue: '2×6; quedarse en 5 si la sexta se fuerza',
  },
  {
    id: 'australian-row',
    name: 'Remo australiano',
    sets: 2,
    repsMin: 6,
    repsMax: 10,
    restSec: 90,
    variants: ['bent-knees', 'more-upright', 'omit'],
    cue: '2×6–10; rodillas flexionadas o más vertical al inicio',
  },
]

const LOWER_WEEK1 = [
  {
    id: 'box-squat',
    name: 'Sentadilla a banco',
    sets: 1,
    repsMin: 8,
    repsMax: 8,
    restSec: 75,
    side: null,
    cue: '1×8; sentarse y levantarse con control',
  },
  {
    id: 'reverse-lunge',
    name: 'Zancada hacia atrás con apoyo',
    sets: 1,
    repsMin: 5,
    repsMax: 5,
    restSec: 75,
    side: 'LR',
    cue: '1×5 por lado; no sumar L y R',
  },
  {
    id: 'glute-bridge',
    name: 'Puente de glúteos',
    sets: 1,
    repsMin: 10,
    repsMax: 10,
    restSec: 75,
    side: null,
    cue: '1×10',
  },
  {
    id: 'calf-raise',
    name: 'Elevación de talones',
    sets: 1,
    repsMin: 10,
    repsMax: 10,
    restSec: 75,
    side: null,
    cue: '1×10 ambos pies',
  },
]

const LOWER_WEEK2 = [
  {
    id: 'box-squat',
    name: 'Sentadilla a banco',
    sets: 2,
    repsMin: 8,
    repsMax: 8,
    restSec: 75,
    side: null,
    cue: '2×8 si recuperó bien',
  },
  {
    id: 'reverse-lunge',
    name: 'Zancada hacia atrás con apoyo',
    sets: 1,
    repsMin: 6,
    repsMax: 6,
    restSec: 75,
    side: 'LR',
    cue: '1×6 por lado',
  },
  {
    id: 'glute-bridge',
    name: 'Puente de glúteos',
    sets: 2,
    repsMin: 10,
    repsMax: 10,
    restSec: 75,
    side: null,
    cue: '2×10',
  },
  {
    id: 'calf-raise',
    name: 'Elevación de talones',
    sets: 1,
    repsMin: 12,
    repsMax: 12,
    restSec: 75,
    side: null,
    cue: '1×12',
  },
]

function jogLevels() {
  return [
    { id: 1, jogSec: 30, walkSec: 90, blocks: 4, warmupSec: 300, maxJogSec: 120 },
    { id: 2, jogSec: 45, walkSec: 90, blocks: 4, warmupSec: 300, maxJogSec: 180 },
    { id: 3, jogSec: 60, walkSec: 90, blocks: 4, warmupSec: 300, maxJogSec: 240 },
  ]
}

/** Catálogo titular (migración/import). No es la plantilla de un perfil nuevo. */
export const ARMANDO_PLAN = deepFreeze({
  version: 1,
  levels: jogLevels(),
  strength: {
    upper: UPPER,
    lower: {
      semana1: LOWER_WEEK1,
      semana2: LOWER_WEEK2,
    },
  },
})

/** Alias legado: tests y código que aún nombran SEED_PLAN. Fallback público = GENERIC_PLAN. */
export const SEED_PLAN = ARMANDO_PLAN

const GENERIC_UPPER = [
  {
    id: 'demo-flexion-suelo',
    name: 'Flexiones',
    sets: 2,
    repsMin: 6,
    repsMax: 6,
    restSec: 90,
    cue: '2×6; cuerpo alineado',
  },
]

const GENERIC_LOWER = [
  {
    id: 'demo-sentadilla-libre',
    name: 'Sentadilla',
    sets: 2,
    repsMin: 8,
    repsMax: 8,
    restSec: 75,
    side: null,
    cue: '2×8; rango cómodo',
  },
  {
    id: 'demo-plancha-antebrazos',
    name: 'Plancha',
    sets: 2,
    repsMin: 20,
    repsMax: 20,
    restSec: 75,
    side: null,
    cue: '2×20 s; tronco alineado',
  },
]

/** Plantilla mínima de perfiles nuevos. IDs distintos al catálogo Armando. */
export const GENERIC_PLAN = deepFreeze({
  version: 1,
  levels: jogLevels(),
  strength: {
    upper: GENERIC_UPPER,
    lower: {
      semana1: GENERIC_LOWER,
      semana2: GENERIC_LOWER.map((item) => ({ ...item })),
    },
  },
})

export function isGenericPlan(plan) {
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) return false
  try {
    return JSON.stringify(plan) === JSON.stringify(GENERIC_PLAN)
  } catch {
    return false
  }
}

const MSG_EX_NAME = 'Nombre requerido'
const MSG_EX_SETS = 'Series enteras mayores a 0'
const MSG_EX_REPS = 'Rango de repeticiones positivas y ordenado'
const MSG_EX_REST = 'Descanso en segundos enteros mayores a 0'
const NAME_MAX = 40

/** Trote planeado de un nivel: bloques × segundos de jog por tramo. */
export function plannedJogSec(level) {
  return level.blocks * level.jogSec
}

/**
 * Copia profunda inmutable. Mutar el snapshot no altera el origen
 * (y el snapshot queda frozen).
 */
export function snapshotPlan(plan) {
  const clone = structuredClone(plan ?? GENERIC_PLAN)
  return deepFreeze(clone)
}

export function collectStrengthItems(strength) {
  return {
    upper: Array.isArray(strength?.upper) ? strength.upper : [],
    semana1: Array.isArray(strength?.lower?.semana1) ? strength.lower.semana1 : [],
    semana2: Array.isArray(strength?.lower?.semana2) ? strength.lower.semana2 : [],
  }
}

function cloneOwnedExerciseItem(item, group) {
  const next = structuredClone(item && typeof item === 'object' ? item : {})
  next.group = group === 'lower' ? 'lower' : 'upper'
  return next
}

/**
 * Copia el catálogo del plan a una lista plana dueña de la rutina.
 * `legsWeek` elige semana1/semana2 de piernas; upper siempre entra.
 */
export function ownedStrengthFromPlan(plan, {
  legsWeek = 1,
  venues = ['bars', 'bodyweight'],
} = {}) {
  const { upper, semana1, semana2 } = collectStrengthItems(plan?.strength)
  const lower = legsWeek === 2 ? semana2 : semana1
  const safeVenues = Array.isArray(venues)
    ? venues.filter((value) => value === 'bars' || value === 'gym' || value === 'bodyweight')
    : ['bars', 'bodyweight']
  return {
    venues: safeVenues.length ? [...new Set(safeVenues)] : ['bars'],
    usePlan: false,
    exercises: [
      ...upper.map((item) => cloneOwnedExerciseItem(item, 'upper')),
      ...lower.map((item) => cloneOwnedExerciseItem(item, 'lower')),
    ],
  }
}

/** ID nuevo para un ítem de lista plana de rutina. */
export function newOwnedExerciseId(exercises) {
  const used = new Set(
    (Array.isArray(exercises) ? exercises : [])
      .map((item) => (typeof item?.id === 'string' ? item.id : ''))
      .filter(Boolean),
  )
  let id = ''
  do {
    const stamp = Date.now().toString(36)
    const rand = Math.random().toString(36).slice(2, 8).padEnd(6, '0')
    id = `ex-${stamp}-${rand}`
  } while (used.has(id))
  return id
}

export function blankOwnedExercise(exercises) {
  return {
    id: newOwnedExerciseId(exercises),
    name: 'Nuevo ejercicio',
    sets: 1,
    repsMin: 8,
    repsMax: 8,
    restSec: 90,
    side: null,
    group: 'upper',
  }
}

function positiveInt(value) {
  return Number.isInteger(value) && value > 0
}

function usedExerciseIds(strength) {
  const { upper, semana1, semana2 } = collectStrengthItems(strength)
  return new Set(
    [...upper, ...semana1, ...semana2]
      .map((item) => (typeof item?.id === 'string' ? item.id : ''))
      .filter(Boolean),
  )
}

function lowerLists(strength, legsWeek) {
  const { semana1, semana2 } = collectStrengthItems(strength)
  return legsWeek === 2 ? [semana2, semana1] : [semana1, semana2]
}

function findStrengthItem(strength, id, extras = {}) {
  if (typeof id !== 'string' || !id) return null
  const { upper } = collectStrengthItems(strength)
  const lowers = lowerLists(strength, extras.legsWeek)
  const lists = extras.group === 'lower'
    ? [...lowers, upper]
    : extras.group === 'upper'
      ? [upper, ...lowers]
      : [upper, ...lowers]
  for (const list of lists) {
    const found = list.find((item) => item?.id === id)
    if (found) return found
  }
  return null
}

export function validateStrengthExercise(item) {
  const source = item && typeof item === 'object' && !Array.isArray(item) ? item : {}
  const errors = {}
  if (typeof source.name !== 'string' || !source.name.trim()) errors.name = MSG_EX_NAME
  if (!positiveInt(source.sets)) errors.sets = MSG_EX_SETS
  const minOk = positiveInt(source.repsMin)
  const maxOk = positiveInt(source.repsMax)
  if (!minOk || !maxOk || source.repsMin > source.repsMax) errors.reps = MSG_EX_REPS
  if (!positiveInt(source.restSec)) errors.restSec = MSG_EX_REST
  if (typeof source.id !== 'string' || !source.id.trim()) errors.id = 'ID requerido'
  return { ok: Object.keys(errors).length === 0, errors }
}

export function validateStrengthCatalog(strength) {
  const lists = collectStrengthItems(strength)
  const errors = {}
  for (const [key, list] of Object.entries(lists)) {
    list.forEach((item, index) => {
      const result = validateStrengthExercise(item)
      if (!result.ok) errors[`${key}.${index}`] = result.errors
    })
  }
  return { ok: Object.keys(errors).length === 0, errors }
}

export function newExerciseId(strength) {
  const used = usedExerciseIds(strength)
  let id = ''
  do {
    const stamp = Date.now().toString(36)
    const rand = Math.random().toString(36).slice(2, 8).padEnd(6, '0')
    id = `ex-${stamp}-${rand}`
  } while (used.has(id))
  return id
}

export function blankStrengthExercise(strength) {
  return {
    id: newExerciseId(strength),
    name: 'Nuevo ejercicio',
    sets: 1,
    repsMin: 8,
    repsMax: 8,
    restSec: 90,
    side: null,
  }
}

function extrasForList(listKey) {
  if (listKey === 'upper') return { group: 'upper' }
  if (listKey === 'semana2') return { group: 'lower', legsWeek: 2 }
  if (listKey === 'semana1') return { group: 'lower', legsWeek: 1 }
  return {}
}

function normalizeStrengthExercise(raw, catalog, listKey) {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const id = typeof source.id === 'string' && source.id.trim()
    ? source.id.trim()
    : newExerciseId(catalog)
  const prev = findStrengthItem(catalog, id, extrasForList(listKey))
  const exercise = {
    id,
    name: typeof source.name === 'string' ? source.name.trim().slice(0, NAME_MAX) : '',
    sets: source.sets,
    repsMin: source.repsMin,
    repsMax: source.repsMax,
    restSec: source.restSec,
    side: prev?.side ?? source.side ?? null,
  }
  const variants = Array.isArray(prev?.variants)
    ? prev.variants.slice()
    : (Array.isArray(source.variants) ? source.variants.slice() : [])
  if (variants.length) exercise.variants = variants
  const cue = prev?.cue ?? source.cue
  if (cue != null) exercise.cue = cue
  const incomingRef = Object.prototype.hasOwnProperty.call(source, 'exerciseRef')
    ? source.exerciseRef
    : prev?.exerciseRef
  const exerciseRef = cloneExerciseRef(incomingRef)
  if (exerciseRef) exercise.exerciseRef = exerciseRef
  const incomingSummary = Object.prototype.hasOwnProperty.call(source, 'helpSummary')
    ? source.helpSummary
    : prev?.helpSummary
  const helpSummary = cloneHelpSummary(incomingSummary)
  if (helpSummary) exercise.helpSummary = helpSummary
  return exercise
}

function emptyStrength() {
  return { upper: [], lower: { semana1: [], semana2: [] } }
}

/** Pisa una lista del catálogo. Conserva lateralidad/variantes/cue/exerciseRef/helpSummary del ID existente. */
export function replaceStrengthList(plan, listKey, nextList) {
  const current = structuredClone(plan && typeof plan === 'object' ? plan : GENERIC_PLAN)
  if (!current.strength || typeof current.strength !== 'object') current.strength = emptyStrength()
  if (!current.strength.lower || typeof current.strength.lower !== 'object') {
    current.strength.lower = { semana1: [], semana2: [] }
  }
  const previous = structuredClone(plan?.strength ?? current.strength)
  const normalized = (Array.isArray(nextList) ? nextList : []).map((item) => (
    normalizeStrengthExercise(item, previous, listKey)
  ))
  const candidate = structuredClone(current.strength)
  if (!candidate.lower || typeof candidate.lower !== 'object') {
    candidate.lower = { semana1: [], semana2: [] }
  }
  if (listKey === 'upper') candidate.upper = normalized
  else if (listKey === 'semana1') candidate.lower.semana1 = normalized
  else if (listKey === 'semana2') candidate.lower.semana2 = normalized
  else return { ok: false, errors: { list: 'Lista desconocida' }, plan }
  const checked = validateStrengthCatalog(candidate)
  if (!checked.ok) return { ok: false, errors: checked.errors, plan }
  current.strength = candidate
  return { ok: true, plan: current, errors: {} }
}

export function exerciseNameFromSnapshot(planSnapshot, exerciseId, extras = {}) {
  if (typeof exerciseId !== 'string' || !exerciseId) return ''
  const found = findStrengthItem(planSnapshot?.strength, exerciseId, extras)
  const name = typeof found?.name === 'string' ? found.name.trim() : ''
  return name || exerciseId
}
