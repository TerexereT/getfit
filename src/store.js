import { STORAGE_KEYS } from './config.js'
import { addSoftDay } from './calendar.js'
import { isExpiredHelpSummary } from './exerciseHelp.js'
import { GENERIC_PLAN, ownedStrengthFromPlan, snapshotPlan, validateStrengthExercise } from './plan.js'
import { SEED_ROUTINES, cardioOf, buildTimeline, totalFixedMs, ROUTINE_ORDERS } from './routine.js'
import { formatClock } from './format.js'
import { bumpUpdatedAt, SYNC_FIELDS } from './sync.js'

const MSG_INT = 'Debe ser un número entero'
const MSG_SEC = 'Entre 5 y 1800 s'
const MSG_WARM = 'Entre 0 y 1800 s'
const MSG_BLOCKS = 'Entre 1 y 20'
const MSG_NAME = '1 a 40 caracteres'
const MSG_PARTS = 'Al menos cardio o fuerza'
const MSG_ORDER = 'Orden no válido'
const MSG_VENUES = 'Debe ser un array'
const MSG_USE_PLAN = 'Requerido'
const STRENGTH_VENUES = ['bars', 'gym', 'bodyweight']
const DEFAULT_VOLUME = 0.8
const DEFAULT_SCHEDULE_TIME = '16:30'
const DEFAULT_WEEK_NAME = 'Mi semana'
const DEFAULT_WEEK_ID = 'w-seed'
const WEEK_GOAL_MAX = 60

/** Claves 0–6 = `Date.getUTCDay()` / `calendar.plannedSlots` (Dom=0, Lun=1 … Sáb=6). */
export const WEEKDAY_ORDER = Object.freeze([1, 2, 3, 4, 5, 6, 0])
export const WEEKDAY_NAMES = Object.freeze({
  0: 'Domingo',
  1: 'Lunes',
  2: 'Martes',
  3: 'Miércoles',
  4: 'Jueves',
  5: 'Viernes',
  6: 'Sábado',
})
export const WEEKDAY_SHORT = Object.freeze({
  0: 'Dom',
  1: 'Lun',
  2: 'Mar',
  3: 'Mié',
  4: 'Jue',
  5: 'Vie',
  6: 'Sáb',
})

function integerInRange(value, min, max, rangeMessage) {
  if (typeof value !== 'number' || !Number.isInteger(value)) return MSG_INT
  if (value < min || value > max) return rangeMessage
  return null
}

function validateCardioFields(cardio, errors) {
  const warmup = integerInRange(cardio.warmupSec, 0, 1800, MSG_WARM)
  if (warmup) errors.warmupSec = warmup
  const jog = integerInRange(cardio.jogSec, 5, 1800, MSG_SEC)
  if (jog) errors.jogSec = jog
  const walk = integerInRange(cardio.walkSec, 5, 1800, MSG_SEC)
  if (walk) errors.walkSec = walk
  const blocks = integerInRange(cardio.blocks, 1, 20, MSG_BLOCKS)
  if (blocks) errors.blocks = blocks
  if (cardio.cooldownSec !== null) {
    const cooldown = integerInRange(cardio.cooldownSec, 5, 1800, MSG_SEC)
    if (cooldown) errors.cooldownSec = cooldown
  }
}

function sanitizeOwnedExercise(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const id = typeof raw.id === 'string' ? raw.id.trim() : ''
  const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 40) : ''
  if (!id || !name) return null
  const sets = Number.isInteger(raw.sets) && raw.sets > 0 ? raw.sets : null
  const repsMin = Number.isInteger(raw.repsMin) && raw.repsMin > 0 ? raw.repsMin : null
  const repsMax = Number.isInteger(raw.repsMax) && raw.repsMax > 0 ? raw.repsMax : null
  const restSec = Number.isInteger(raw.restSec) && raw.restSec > 0 ? raw.restSec : null
  if (sets == null || repsMin == null || repsMax == null || restSec == null) return null
  if (repsMin > repsMax) return null
  const exercise = {
    id,
    name,
    sets,
    repsMin,
    repsMax,
    restSec,
    group: raw.group === 'lower' ? 'lower' : 'upper',
  }
  if (raw.side === 'LR' || raw.side === 'L' || raw.side === 'R') exercise.side = raw.side
  else exercise.side = null
  if (typeof raw.cue === 'string' && raw.cue.trim()) exercise.cue = raw.cue.trim()
  if (Array.isArray(raw.variants) && raw.variants.length) {
    exercise.variants = raw.variants.filter((value) => typeof value === 'string')
  }
  if (raw.exerciseRef && typeof raw.exerciseRef === 'object') {
    exercise.exerciseRef = structuredClone(raw.exerciseRef)
  }
  if (raw.helpSummary && typeof raw.helpSummary === 'object' && !isExpiredHelpSummary(raw.helpSummary)) {
    exercise.helpSummary = structuredClone(raw.helpSummary)
  }
  if (typeof raw.catalogExerciseId === 'string' && raw.catalogExerciseId.trim()) {
    exercise.catalogExerciseId = raw.catalogExerciseId.trim()
  }
  return exercise
}

function sanitizeStrength(raw) {
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) return null
  const incoming = Array.isArray(raw.venues) ? raw.venues : []
  const venues = [...new Set(incoming.filter((value) => STRENGTH_VENUES.includes(value)))]
  const hasExercises = Array.isArray(raw.exercises)
  const wantsOwned = raw.usePlan === false || hasExercises
  if (wantsOwned) {
    const exercises = (hasExercises ? raw.exercises : [])
      .map(sanitizeOwnedExercise)
      .filter(Boolean)
    return { venues, usePlan: false, exercises }
  }
  const strength = { venues, usePlan: true }
  if (raw.legsWeek === 2) strength.legsWeek = 2
  else if (raw.legsWeek === 1) strength.legsWeek = 1
  return strength
}

/** Puro: no lee ni escribe almacenamiento. */
export function validateRoutine(routine) {
  const source = routine && typeof routine === 'object' ? routine : {}
  const errors = {}
  if (typeof source.name !== 'string' || source.name.trim().length < 1 || source.name.trim().length > 40) {
    errors.name = MSG_NAME
  }
  const cardio = cardioOf(source)
  const hasCardio = cardio != null
  const hasStrength = source.strength != null && typeof source.strength === 'object' && !Array.isArray(source.strength)
  if (!hasCardio && !hasStrength) errors.parts = MSG_PARTS
  if (hasCardio) validateCardioFields(cardio, errors)
  if (source.order != null && !ROUTINE_ORDERS.includes(source.order)) errors.order = MSG_ORDER
  if (hasStrength) {
    if (!Array.isArray(source.strength.venues)) errors.venues = MSG_VENUES
    else if (source.strength.venues.length < 1) errors.venues = 'Elegí al menos un lugar'
    const owned = source.strength.usePlan === false || Array.isArray(source.strength.exercises)
    if (owned) {
      if (!Array.isArray(source.strength.exercises) || source.strength.exercises.length < 1) {
        errors.exercises = 'Agregá al menos un ejercicio'
      } else {
        source.strength.exercises.forEach((item, index) => {
          const checked = validateStrengthExercise(item)
          if (!checked.ok) errors[`exercises.${index}`] = checked.errors
        })
      }
    } else if (source.strength.usePlan !== true) {
      errors.usePlan = MSG_USE_PLAN
    }
  }
  return { ok: Object.keys(errors).length === 0, errors }
}

/** `'strength-first'` solo en mixta; el resto no se persiste (rutina vieja sin la clave). */
function storedOrder(data, cardio, strength) {
  if (!cardio || !strength || data?.order !== 'strength-first') return null
  return 'strength-first'
}

export function cloneRoutine(routine) {
  const cardio = cardioOf(routine)
  const strength = sanitizeStrength(routine?.strength)
  const cloned = {
    id: routine?.id,
    name: routine?.name,
    cardio,
    strength,
  }
  if (cardio) Object.assign(cloned, cardio)
  const order = storedOrder(routine, cardio, strength)
  if (order) cloned.order = order
  return cloned
}

/** Renombra «Semana 1/2» → Intervalos solo en la copia devuelta. No escribe. */
function renameLegacySeedNames(routines) {
  const seedsById = new Map(SEED_ROUTINES.map((seed) => [seed.id, seed]))
  return routines.map((routine) => {
    const seed = seedsById.get(routine.id)
    if (!seed) return routine
    if (routine.name !== 'Semana 1' && routine.name !== 'Semana 2') return routine
    return cloneRoutine({ ...routine, name: seed.name })
  })
}

export function fieldsOf(data) {
  const cardio = cardioOf(data)
  const strength = sanitizeStrength(data.strength)
  const fields = {
    name: data.name.trim(),
    cardio,
    strength,
    ...(cardio || {}),
  }
  const order = storedOrder(data, cardio, strength)
  if (order) fields.order = order
  return fields
}

function newId(routines) {
  const used = new Set(routines.map((routine) => routine.id))
  let id = ''
  do {
    const stamp = Date.now().toString(36)
    const rand = Math.random().toString(36).slice(2, 8).padEnd(6, '0')
    id = `r-${stamp}-${rand}`
  } while (used.has(id))
  return id
}

function sanitizeSettings(raw, routines) {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  // Mezclar = ambient (mezcla con Spotify; el silencio del iPhone mutea).
  // playback del intento anterior se sanea a ambient: cortaba la música.
  const audioMode = source.audioMode === 'transient' ? 'transient' : 'ambient'
  let volume = source.volume
  if (volume == null || volume === '') volume = DEFAULT_VOLUME
  else volume = Number(volume)
  if (!Number.isFinite(volume)) volume = DEFAULT_VOLUME
  volume = Math.min(1, Math.max(0, volume))
  const ids = routines.map((routine) => routine.id)
  const preferredDefault = ids[0] ?? null
  const selectedRoutineId = ids.includes(source.selectedRoutineId) ? source.selectedRoutineId : preferredDefault
  const engine = source.engine === 'media' ? 'media' : 'webaudio'
  const scheduleDays = sanitizeScheduleDays(source.scheduleDays)
  const scheduleTime = sanitizeScheduleTime(source.scheduleTime)
  const remindersEnabled = source.remindersEnabled === true
  const activeLevelId = source.activeLevelId === 2 || source.activeLevelId === 3 ? source.activeLevelId : 1
  const legsWeek = source.legsWeek === 2 ? 2 : 1
  const levelPinned = source.levelPinned === true
  const historyGrain = source.historyGrain === 'day'
    || source.historyGrain === 'week'
    || source.historyGrain === 'month'
    || source.historyGrain === 'year'
    ? source.historyGrain
    : 'week'
  const skippedSlots = sanitizeSkippedSlots(source.skippedSlots)
  const routineIds = new Set(ids)
  let weeks = sanitizeWeeks(source.weeks, scheduleDays, scheduleTime, routineIds, selectedRoutineId)
  let activeWeekId = null
  if (weeks.length) {
    activeWeekId = typeof source.activeWeekId === 'string' && weeks.some((week) => week.id === source.activeWeekId)
      ? source.activeWeekId
      : weeks[0].id
  }
  if (source.__syncScheduleToWeek && weeks.length) {
    const index = weeks.findIndex((week) => week.id === activeWeekId)
    const at = index >= 0 ? index : 0
    const current = weeks[at]
    weeks = weeks.map((week, position) => {
      if (position !== at) return week
      const next = { ...current, assignments: { ...current.assignments } }
      next.assignments = assignmentsFromDays(scheduleDays, current.assignments, selectedRoutineId)
      next.scheduleTime = scheduleTime
      return next
    })
    activeWeekId = weeks[at].id
  }
  const activeWeek = weeks.find((week) => week.id === activeWeekId) || null
  const derivedDays = activeWeek ? daysFromAssignments(activeWeek.assignments) : []
  return {
    audioMode,
    volume,
    selectedRoutineId,
    engine,
    scheduleDays: derivedDays,
    scheduleTime: activeWeek?.scheduleTime || scheduleTime,
    remindersEnabled,
    activeLevelId,
    legsWeek,
    levelPinned,
    historyGrain,
    skippedSlots,
    weeks,
    activeWeekId,
  }
}

const SLOT_ID = /^slot-\d{4}-\d{2}-\d{2}$/

function sanitizeSkippedSlots(value) {
  if (!Array.isArray(value)) return []
  const seen = new Set()
  const slots = []
  for (const item of value) {
    if (typeof item !== 'string' || !SLOT_ID.test(item) || seen.has(item)) continue
    seen.add(item)
    slots.push(item)
  }
  return slots.slice(-30)
}

function sanitizeScheduleDays(value) {
  if (!Array.isArray(value)) return []
  return [...new Set(value.filter((day) => Number.isInteger(day) && day >= 0 && day <= 6))].sort((a, b) => a - b)
}

function sanitizeScheduleTime(value) {
  if (typeof value !== 'string') return DEFAULT_SCHEDULE_TIME
  const match = value.trim().match(/^(\d{1,2}):(\d{2})$/)
  if (!match) return DEFAULT_SCHEDULE_TIME
  const hour = Number(match[1])
  const minute = Number(match[2])
  if (hour > 23 || minute > 59) return DEFAULT_SCHEDULE_TIME
  return `${String(hour).padStart(2, '0')}:${match[2]}`
}

function assignmentOf(assignments, day) {
  if (!assignments || typeof assignments !== 'object') return null
  const value = assignments[day] ?? assignments[String(day)]
  return typeof value === 'string' && value ? value : null
}

function sanitizeAssignments(raw, routineIds, fallbackId) {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const assignments = {}
  for (let day = 0; day <= 6; day += 1) {
    const value = assignmentOf(source, day)
    if (!value) continue
    if (routineIds.has(value)) assignments[day] = value
    else if (fallbackId && routineIds.has(fallbackId)) assignments[day] = fallbackId
  }
  return assignments
}

function daysFromAssignments(assignments) {
  const days = []
  for (let day = 0; day <= 6; day += 1) {
    if (assignmentOf(assignments, day)) days.push(day)
  }
  return days
}

function assignmentsFromDays(days, previous, fallbackId) {
  const wanted = new Set(Array.isArray(days) ? days.filter((day) => Number.isInteger(day) && day >= 0 && day <= 6) : [])
  const assignments = {}
  for (const day of wanted) {
    const kept = assignmentOf(previous, day)
    assignments[day] = kept || fallbackId
    if (!assignments[day]) delete assignments[day]
  }
  return assignments
}

function weekFromLegacySchedule(scheduleDays, scheduleTime, routineId) {
  if (!routineId) return null
  const assignments = {}
  const days = Array.isArray(scheduleDays) ? scheduleDays : []
  for (const day of days) {
    if (Number.isInteger(day) && day >= 0 && day <= 6) assignments[day] = routineId
  }
  if (!Object.keys(assignments).length) return null
  return {
    id: DEFAULT_WEEK_ID,
    name: DEFAULT_WEEK_NAME,
    goal: '',
    scheduleTime: sanitizeScheduleTime(scheduleTime),
    assignments,
  }
}

function newWeekId(weeks) {
  const used = new Set((Array.isArray(weeks) ? weeks : []).map((week) => week.id))
  let id = ''
  do {
    const stamp = Date.now().toString(36)
    const rand = Math.random().toString(36).slice(2, 8).padEnd(6, '0')
    id = `w-${stamp}-${rand}`
  } while (used.has(id))
  return id
}

function sanitizeWeek(raw, routineIds, fallbackId, usedIds) {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const name = typeof source.name === 'string' ? source.name.trim().slice(0, 40) : ''
  const goal = typeof source.goal === 'string' ? source.goal.trim().slice(0, WEEK_GOAL_MAX) : ''
  let id = typeof source.id === 'string' ? source.id.trim() : ''
  if (!id || usedIds.has(id)) id = newWeekId([...usedIds].map((value) => ({ id: value })))
  usedIds.add(id)
  const assignments = sanitizeAssignments(source.assignments, routineIds, fallbackId)
  return {
    id,
    name: name || DEFAULT_WEEK_NAME,
    goal,
    scheduleTime: sanitizeScheduleTime(source.scheduleTime),
    assignments,
  }
}

function sanitizeWeeks(rawWeeks, scheduleDays, scheduleTime, routineIds, fallbackId) {
  const usedIds = new Set()
  const weeks = Array.isArray(rawWeeks)
    ? rawWeeks
      .filter((item) => item && typeof item === 'object' && !Array.isArray(item))
      .map((item) => sanitizeWeek(item, routineIds, fallbackId, usedIds))
    : []
  if (weeks.length) return weeks
  const routineId = fallbackId && routineIds.has(fallbackId) ? fallbackId : null
  const legacy = weekFromLegacySchedule(scheduleDays, scheduleTime, routineId)
  return legacy ? [legacy] : []
}

/** Semana activa del blob de settings (o la primera). */
export function activeWeekOf(settings) {
  const weeks = Array.isArray(settings?.weeks) ? settings.weeks : []
  if (!weeks.length) return null
  return weeks.find((week) => week.id === settings.activeWeekId) || weeks[0]
}

/**
 * Días de la semana activa que asignan esta rutina («Lun · Jue» o «sin día asignado»)
 * y, si hay cardio, la duración fija (suma de `buildTimeline`; el enfriamiento libre no suma).
 */
export function planActiveMeta(routine, week) {
  const days = []
  if (routine && typeof routine.id === 'string' && week) {
    for (const day of WEEKDAY_ORDER) {
      if (assignmentOf(week.assignments, day) === routine.id) days.push(WEEKDAY_SHORT[day])
    }
  }
  const daysLabel = days.length ? days.join(' · ') : 'sin día asignado'
  if (!cardioOf(routine)) return daysLabel
  return `${daysLabel} · ${formatClock(totalFixedMs(buildTimeline(routine)) / 1000)}`
}

/**
 * Día 0–6 → routineId de la semana activa, o `selectedRoutineId` si el día no tiene assignment.
 * @param {{weeks?:object[], activeWeekId?:string, selectedRoutineId?:string}} settings
 * @param {number} day
 */
export function resolveRoutineIdForDay(settings, day) {
  const key = Number(day)
  const week = activeWeekOf(settings)
  const assigned = assignmentOf(week?.assignments, key)
  if (assigned) return assigned
  return typeof settings?.selectedRoutineId === 'string' ? settings.selectedRoutineId : null
}

export function validateWeek(week) {
  const source = week && typeof week === 'object' ? week : {}
  const errors = {}
  if (typeof source.name !== 'string' || source.name.trim().length < 1 || source.name.trim().length > 40) {
    errors.name = MSG_NAME
  }
  if (typeof source.goal === 'string' && source.goal.trim().length > WEEK_GOAL_MAX) {
    errors.goal = `Hasta ${WEEK_GOAL_MAX} caracteres`
  }
  const assignments = source.assignments && typeof source.assignments === 'object' ? source.assignments : {}
  if (daysFromAssignments(assignments).length < 1) errors.days = 'Elegí al menos un día'
  return { ok: Object.keys(errors).length === 0, errors }
}

/**
 * CRUD de rutinas y ajustes sobre un almacenamiento tipo localStorage.
 * Las lecturas no escriben: la normalización vive en la copia devuelta.
 */
export function createStore(storage, keys = STORAGE_KEYS) {
  function domainFingerprint() {
    return SYNC_FIELDS.map((field) => (keys[field] ? storage.getItem(keys[field]) : '') ?? '').join('\n')
  }

  function bumpIfChanged(before) {
    if (domainFingerprint() !== before) bumpUpdatedAt(storage, keys)
  }

  function readRawRoutines() {
    const raw = storage.getItem(keys.routines)
    if (raw == null || String(raw).trim() === '') return null
    try {
      const data = JSON.parse(raw)
      if (!Array.isArray(data) || data.length === 0) return null
      return data
    } catch {
      return null
    }
  }

  function loadPersistedRoutines() {
    const found = readRawRoutines()
    return found ? JSON.parse(JSON.stringify(found)) : []
  }

  /** Persiste la forma dada. No aplica rename ni nested de lectura. */
  function writeRoutines(routines) {
    storage.setItem(keys.routines, JSON.stringify(routines))
  }

  function ensureOwnedStrength(routines) {
    let dirty = false
    let plan = null
    const next = routines.map((routine) => {
      const strength = routine.strength
      if (!strength || typeof strength !== 'object') return routine
      if (strength.usePlan === false && Array.isArray(strength.exercises) && strength.exercises.length > 0) {
        return routine
      }
      if (Array.isArray(strength.exercises) && strength.exercises.length > 0) {
        dirty = true
        return {
          ...routine,
          strength: {
            venues: strength.venues,
            usePlan: false,
            exercises: strength.exercises.map(sanitizeOwnedExercise).filter(Boolean),
          },
        }
      }
      // Legado usePlan:true → clonar plantilla del plan del perfil.
      if (!plan) plan = getPlan()
      const legsWeek = strength.legsWeek === 2 ? 2 : 1
      const owned = ownedStrengthFromPlan(plan, {
        legsWeek,
        venues: Array.isArray(strength.venues) && strength.venues.length
          ? strength.venues
          : ['bars', 'bodyweight'],
      })
      if (!owned.exercises.length) return routine
      dirty = true
      return { ...routine, strength: owned }
    })
    return { routines: next, dirty }
  }

  function list() {
    const found = readRawRoutines()
    if (!found) return []
    const renamed = renameLegacySeedNames(found.map(cloneRoutine))
    const owned = ensureOwnedStrength(renamed)
    return owned.routines.map(cloneRoutine)
  }

  function get(id) {
    return list().find((routine) => routine.id === id) ?? null
  }

  function create(data) {
    const result = validateRoutine(data)
    if (!result.ok) return { ok: false, errors: result.errors }
    const before = domainFingerprint()
    const routines = loadPersistedRoutines()
    const routine = { ...fieldsOf(data), id: newId(routines) }
    routines.push(routine)
    writeRoutines(routines)
    bumpIfChanged(before)
    return { ok: true, routine: cloneRoutine(routine) }
  }

  function update(id, data) {
    const before = domainFingerprint()
    const routines = loadPersistedRoutines()
    const index = routines.findIndex((routine) => routine.id === id)
    if (index < 0) return { ok: false, error: 'Rutina no encontrada' }
    // Drafts planos del editor (solo intervalos) no mandan `strength`: conservar la parte existente.
    const incoming = data && typeof data === 'object' ? data : {}
    const merged = { ...incoming }
    if (!('strength' in incoming)) merged.strength = routines[index].strength
    if (!('order' in incoming) && routines[index].order) merged.order = routines[index].order
    const result = validateRoutine(merged)
    if (!result.ok) return { ok: false, errors: result.errors }
    const routine = { ...fieldsOf(merged), id }
    routines[index] = routine
    writeRoutines(routines)
    bumpIfChanged(before)
    return { ok: true, routine: cloneRoutine(routine) }
  }

  function readSettings() {
    const raw = storage.getItem(keys.settings)
    if (raw == null || String(raw).trim() === '') return {}
    try {
      const data = JSON.parse(raw)
      if (!data || typeof data !== 'object' || Array.isArray(data)) return {}
      return data
    } catch {
      return {}
    }
  }

  function writeSettings(settings) {
    storage.setItem(keys.settings, JSON.stringify(settings))
  }

  function getSettings() {
    return sanitizeSettings(readSettings(), list())
  }

  function saveSettings(patch) {
    const extra = patch && typeof patch === 'object' && !Array.isArray(patch) ? patch : {}
    const routines = list()
    const before = domainFingerprint()
    const merged = { ...readSettings(), ...extra }
    if (!Object.prototype.hasOwnProperty.call(extra, 'weeks')
      && (Object.prototype.hasOwnProperty.call(extra, 'scheduleDays')
        || Object.prototype.hasOwnProperty.call(extra, 'scheduleTime'))) {
      merged.__syncScheduleToWeek = true
    }
    const clean = sanitizeSettings(merged, routines)
    writeSettings(clean)
    bumpIfChanged(before)
    return clean
  }

  function remove(id) {
    const routines = loadPersistedRoutines()
    if (!routines.some((routine) => routine.id === id)) {
      return { ok: false, error: 'Rutina no encontrada' }
    }
    const before = domainFingerprint()
    const next = routines.filter((routine) => routine.id === id ? false : true)
    writeRoutines(next)
    writeSettings(sanitizeSettings(readSettings(), list()))
    bumpIfChanged(before)
    return { ok: true }
  }

  function duplicate(id) {
    const routine = get(id)
    if (!routine) return { ok: false, error: 'Rutina no encontrada' }
    return create({
      ...fieldsOf(routine),
      name: `${routine.name} (copia)`.slice(0, 40),
    })
  }

  function resetSeeds(onlyIds) {
    const before = domainFingerprint()
    const routines = loadPersistedRoutines()
    const allow = Array.isArray(onlyIds) ? new Set(onlyIds) : null
    let added = false
    for (const seed of SEED_ROUTINES) {
      if (allow && !allow.has(seed.id)) continue
      if (routines.some((routine) => routine.id === seed.id)) continue
      routines.push(cloneRoutine(seed))
      added = true
    }
    if (!added) return list()
    writeRoutines(routines)
    bumpIfChanged(before)
    return list()
  }

  function readPlan() {
    const raw = storage.getItem(keys.plan)
    if (raw == null || String(raw).trim() === '') return null
    try {
      const data = JSON.parse(raw)
      if (!data || typeof data !== 'object' || Array.isArray(data)) return null
      if (!Array.isArray(data.levels) || data.levels.length === 0) return null
      return data
    } catch {
      return null
    }
  }

  function writePlan(plan) {
    storage.setItem(keys.plan, JSON.stringify(plan))
  }

  function getPlan() {
    const found = readPlan()
    return snapshotPlan(found || GENERIC_PLAN)
  }

  function savePlan(plan) {
    const before = domainFingerprint()
    const snap = snapshotPlan(plan && typeof plan === 'object' ? plan : GENERIC_PLAN)
    writePlan(snap)
    bumpIfChanged(before)
    return snapshotPlan(snap)
  }

  function cloneDay(day) {
    return { id: day.id, atIso: day.atIso, kind: 'soft' }
  }

  function readCalendar() {
    const raw = storage.getItem(keys.calendar)
    if (raw == null || String(raw).trim() === '') return null
    try {
      const data = JSON.parse(raw)
      if (!Array.isArray(data) || data.length === 0) return null
      const days = data
        .filter((item) => item && typeof item.id === 'string' && typeof item.atIso === 'string')
        .map(cloneDay)
      return days.length > 0 ? days : null
    } catch {
      return null
    }
  }

  function writeCalendar(dates) {
    storage.setItem(keys.calendar, JSON.stringify(dates.map(cloneDay)))
  }

  function getCalendar() {
    const found = readCalendar()
    if (!found) return []
    return found.map(cloneDay)
  }

  function saveCalendar(dates) {
    const before = domainFingerprint()
    const list = Array.isArray(dates) ? dates.filter((item) => item && typeof item.atIso === 'string').map(cloneDay) : []
    writeCalendar(list)
    bumpIfChanged(before)
    return getCalendar()
  }

  function addCalendarDay(candidate, clock) {
    const before = domainFingerprint()
    const result = addSoftDay(getCalendar(), candidate, clock)
    if (result.ok) {
      writeCalendar(result.dates)
      bumpIfChanged(before)
    }
    return result
  }

  function writeHistory(rows) {
    storage.setItem(keys.history, JSON.stringify(rows))
  }

  function listHistory() {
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

  function saveHistory(rows) {
    const before = domainFingerprint()
    const list = Array.isArray(rows) ? rows.map((row) => structuredClone(row)) : []
    writeHistory(list)
    bumpIfChanged(before)
    return listHistory()
  }

  return {
    list,
    get,
    create,
    update,
    remove,
    duplicate,
    resetSeeds,
    validateRoutine,
    getSettings,
    saveSettings,
    getPlan,
    savePlan,
    getCalendar,
    saveCalendar,
    addCalendarDay,
    listHistory,
    saveHistory,
  }
}
