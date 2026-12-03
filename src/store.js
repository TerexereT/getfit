import { STORAGE_KEYS } from './config.js'
import { seedCalendar, addSoftDay } from './calendar.js'
import { GENERIC_PLAN, ownedStrengthFromPlan, snapshotPlan, validateStrengthExercise } from './plan.js'
import { SEED_ROUTINES, ARMANDO_SEED_WEEK, cardioOf, seedRoutinesForProfile } from './routine.js'
import { bumpUpdatedAt, SYNC_FIELDS } from './sync.js'

const MSG_INT = 'Debe ser un número entero'
const MSG_SEC = 'Entre 5 y 1800 s'
const MSG_WARM = 'Entre 0 y 1800 s'
const MSG_BLOCKS = 'Entre 1 y 20'
const MSG_NAME = '1 a 40 caracteres'
const MSG_PARTS = 'Al menos cardio o fuerza'
const MSG_VENUES = 'Debe ser un array'
const MSG_USE_PLAN = 'Requerido'
const STRENGTH_VENUES = ['bars', 'gym', 'bodyweight']
const DEFAULT_VOLUME = 0.8
const DEFAULT_SCHEDULE_DAYS = [1, 4]
const DEFAULT_SCHEDULE_TIME = '16:30'
const DEFAULT_WEEK_NAME = 'Mi semana'
const DEFAULT_WEEK_ID = 'w-seed'
const WEEK_GOAL_MAX = 60

/** Claves 0–6 = `Date.getUTCDay()` / `calendar.plannedSlots` (Dom=0, Lun=1 … Sáb=6).
 * El plan escribió 1–7; el repo ya usa 0–6 (default lun/jue = `[1, 4]`). */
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
  if (raw.helpSummary && typeof raw.helpSummary === 'object') {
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

function needsMigration(raw) {
  if (!raw || typeof raw !== 'object') return true
  return !Object.prototype.hasOwnProperty.call(raw, 'cardio')
    || !Object.prototype.hasOwnProperty.call(raw, 'strength')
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

function cloneRoutine(routine) {
  const cardio = cardioOf(routine)
  const strength = sanitizeStrength(routine?.strength)
  const cloned = {
    id: routine?.id,
    name: routine?.name,
    cardio,
    strength,
  }
  if (cardio) Object.assign(cloned, cardio)
  return cloned
}

function isLegacyPairLibrary(routines) {
  if (!Array.isArray(routines) || routines.length !== 2) return false
  const ids = new Set(routines.map((routine) => routine?.id))
  return ids.has('s1') && ids.has('s2') && !ids.has('f-s1') && !ids.has('j-s1')
}

/** Renombra «Semana 1/2» → Intervalos. Completa el par legacy Armando (solo s1/s2) con la
 * plantilla; no reinyecta sobre biblioteca rica (eso pisaba edits y rompía borrar/migración). */
function mergeSeedLibrary(existing, profileId) {
  const seeds = seedRoutinesForProfile(profileId)
  const seedsById = new Map(seeds.map((seed) => [seed.id, seed]))
  let dirty = false
  let next = existing.map((routine) => {
    const cloned = cloneRoutine(routine)
    const seed = seedsById.get(cloned.id)
    if (!seed) return cloned
    if (cloned.name === 'Semana 1' || cloned.name === 'Semana 2') {
      dirty = true
      return cloneRoutine({ ...cloned, name: seed.name })
    }
    return cloned
  })
  let ensureArmandoWeek = false
  if (profileId === 'armando' && isLegacyPairLibrary(next)) {
    const have = new Map(next.map((routine) => [routine.id, routine]))
    next = seeds.map((seed) => have.get(seed.id) || cloneRoutine(seed))
    dirty = true
    ensureArmandoWeek = true
  }
  return { routines: next, dirty, ensureArmandoWeek }
}

function fieldsOf(data) {
  const cardio = cardioOf(data)
  const strength = sanitizeStrength(data.strength)
  return {
    name: data.name.trim(),
    cardio,
    strength,
    ...(cardio || {}),
  }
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

function sanitizeSettings(raw, routines, profileId = null) {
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
  const preferredDefault = profileId === 'armando' && ids.includes('j-s1') ? 'j-s1' : ids[0]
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
  let weeks = sanitizeWeeks(source.weeks, scheduleDays, scheduleTime, routineIds, selectedRoutineId, profileId)
  let activeWeekId = typeof source.activeWeekId === 'string' && weeks.some((week) => week.id === source.activeWeekId)
    ? source.activeWeekId
    : weeks[0].id
  if (source.__syncScheduleToWeek) {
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
  const activeWeek = weeks.find((week) => week.id === activeWeekId) || weeks[0]
  const derivedDays = daysFromAssignments(activeWeek.assignments)
  return {
    audioMode,
    volume,
    selectedRoutineId,
    engine,
    scheduleDays: derivedDays.length ? derivedDays : DEFAULT_SCHEDULE_DAYS.slice(),
    scheduleTime: activeWeek.scheduleTime || scheduleTime,
    remindersEnabled,
    activeLevelId,
    legsWeek,
    levelPinned,
    historyGrain,
    skippedSlots,
    weeks,
    activeWeekId: activeWeek.id,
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
  if (!Array.isArray(value)) return DEFAULT_SCHEDULE_DAYS.slice()
  const days = [...new Set(value.filter((day) => Number.isInteger(day) && day >= 0 && day <= 6))].sort((a, b) => a - b)
  return days.length > 0 ? days : DEFAULT_SCHEDULE_DAYS.slice()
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

function seedWeek(scheduleDays, scheduleTime, routineId, profileId) {
  if (profileId === 'armando' && routineId === 'j-s1') {
    return {
      id: ARMANDO_SEED_WEEK.id,
      name: ARMANDO_SEED_WEEK.name,
      goal: ARMANDO_SEED_WEEK.goal,
      scheduleTime: sanitizeScheduleTime(scheduleTime || ARMANDO_SEED_WEEK.scheduleTime),
      assignments: { ...ARMANDO_SEED_WEEK.assignments },
    }
  }
  const days = Array.isArray(scheduleDays) && scheduleDays.length ? scheduleDays : DEFAULT_SCHEDULE_DAYS
  const assignments = {}
  if (routineId) {
    for (const day of days) {
      if (Number.isInteger(day) && day >= 0 && day <= 6) assignments[day] = routineId
    }
  }
  if (!Object.keys(assignments).length && routineId) {
    for (const day of DEFAULT_SCHEDULE_DAYS) assignments[day] = routineId
  }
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
  let assignments = sanitizeAssignments(source.assignments, routineIds, fallbackId)
  if (!Object.keys(assignments).length && fallbackId && routineIds.has(fallbackId)) {
    for (const day of DEFAULT_SCHEDULE_DAYS) assignments[day] = fallbackId
  }
  return {
    id,
    name: name || DEFAULT_WEEK_NAME,
    goal,
    scheduleTime: sanitizeScheduleTime(source.scheduleTime),
    assignments,
  }
}

function sanitizeWeeks(rawWeeks, scheduleDays, scheduleTime, routineIds, fallbackId, profileId = null) {
  const usedIds = new Set()
  let weeks = Array.isArray(rawWeeks)
    ? rawWeeks
      .filter((item) => item && typeof item === 'object' && !Array.isArray(item))
      .map((item) => sanitizeWeek(item, routineIds, fallbackId, usedIds))
    : []
  if (!weeks.length) return [seedWeek(scheduleDays, scheduleTime, fallbackId, profileId)]
  return weeks
}

/** Semana activa del blob de settings (o la primera). */
export function activeWeekOf(settings) {
  const weeks = Array.isArray(settings?.weeks) ? settings.weeks : []
  if (!weeks.length) return null
  return weeks.find((week) => week.id === settings.activeWeekId) || weeks[0]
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
 * `list()` siembra si la clave está vacía, ausente o el JSON no es un array.
 */
export function createStore(storage, keys = STORAGE_KEYS, options = {}) {
  const canCreateCustom = typeof options.canCreateCustom === 'function'
    ? options.canCreateCustom
    : () => true
  const profileId = typeof options.profileId === 'string' ? options.profileId : null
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

  function writeRoutines(routines) {
    storage.setItem(keys.routines, JSON.stringify(routines.map(cloneRoutine)))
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
    // Biblioteca vacía = vacía. Las seeds solo entran por resetSeeds / datos sync,
    // no se auto-inyectan a perfiles nuevos ni al guest sin auth.
    if (!found) return []
    const migrated = found.map(cloneRoutine)
    let dirty = found.some(needsMigration)
    const merged = mergeSeedLibrary(migrated, profileId)
    if (merged.dirty) dirty = true
    const owned = ensureOwnedStrength(merged.routines)
    if (owned.dirty) dirty = true
    if (dirty) writeRoutines(owned.routines)
    if (merged.ensureArmandoWeek) writeArmandoSeedWeek(owned.routines)
    return owned.routines.map(cloneRoutine)
  }

  function get(id) {
    return list().find((routine) => routine.id === id) ?? null
  }

  function create(data) {
    if (!canCreateCustom()) {
      return { ok: false, error: 'Cuenta requerida', code: 'auth-required' }
    }
    const result = validateRoutine(data)
    if (!result.ok) return { ok: false, errors: result.errors }
    const before = domainFingerprint()
    const routines = list()
    const routine = { ...fieldsOf(data), id: newId(routines) }
    routines.push(routine)
    writeRoutines(routines)
    bumpIfChanged(before)
    return { ok: true, routine: cloneRoutine(routine) }
  }

  function update(id, data) {
    const before = domainFingerprint()
    const routines = list()
    const index = routines.findIndex((routine) => routine.id === id)
    if (index < 0) return { ok: false, error: 'Rutina no encontrada' }
    // Drafts planos del editor (solo intervalos) no mandan `strength`: conservar la parte existente.
    const incoming = data && typeof data === 'object' ? data : {}
    const merged = 'strength' in incoming
      ? incoming
      : { ...incoming, strength: routines[index].strength }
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

  function writeArmandoSeedWeek(routines) {
    const settings = readSettings()
    writeSettings(sanitizeSettings({
      ...settings,
      weeks: [{
        ...ARMANDO_SEED_WEEK,
        assignments: { ...ARMANDO_SEED_WEEK.assignments },
      }],
      activeWeekId: ARMANDO_SEED_WEEK.id,
      selectedRoutineId: 'j-s1',
      scheduleDays: [1, 4],
      scheduleTime: ARMANDO_SEED_WEEK.scheduleTime,
    }, routines, profileId))
  }

  function getSettings() {
    const routines = list()
    const clean = sanitizeSettings(readSettings(), routines, profileId)
    writeSettings(clean)
    return clean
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
    const clean = sanitizeSettings(merged, routines, profileId)
    writeSettings(clean)
    bumpIfChanged(before)
    return clean
  }

  function remove(id) {
    const routines = list()
    if (!routines.some((routine) => routine.id === id)) {
      return { ok: false, error: 'Rutina no encontrada' }
    }
    const before = domainFingerprint()
    const next = routines.filter((routine) => routine.id === id ? false : true)
    writeRoutines(next)
    writeSettings(sanitizeSettings(readSettings(), next, profileId))
    bumpIfChanged(before)
    return { ok: true }
  }

  function duplicate(id) {
    const routine = get(id)
    if (!routine) return { ok: false, error: 'Rutina no encontrada' }
    const cardio = cardioOf(routine)
    return create({
      name: `${routine.name} (copia)`.slice(0, 40),
      cardio,
      strength: routine.strength,
      ...(cardio || {}),
    })
  }

  function resetSeeds() {
    const before = domainFingerprint()
    // Partir de la biblioteca actual (si hay) o de cero; no pasar por list() vacío.
    const routines = (readRawRoutines() || []).map(cloneRoutine)
    for (const seed of seedRoutinesForProfile(profileId)) {
      const copy = cloneRoutine(seed)
      const index = routines.findIndex((routine) => routine.id === seed.id)
      if (index >= 0) routines[index] = copy
      else routines.push(copy)
    }
    writeRoutines(routines)
    if (profileId === 'armando' && routines.some((routine) => routine.id === 'j-s1')) {
      writeArmandoSeedWeek(routines)
    }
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
    if (!found) {
      const seed = snapshotPlan(GENERIC_PLAN)
      writePlan(seed)
      return snapshotPlan(seed)
    }
    return snapshotPlan(found)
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
    if (!found) {
      const seeds = seedCalendar().map(cloneDay)
      writeCalendar(seeds)
      return seeds.map(cloneDay)
    }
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
    if (raw == null || String(raw).trim() === '') {
      writeHistory([])
      return []
    }
    try {
      const data = JSON.parse(raw)
      if (!Array.isArray(data)) {
        writeHistory([])
        return []
      }
      return data.map((row) => structuredClone(row))
    } catch {
      writeHistory([])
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
