import { STORAGE_KEYS } from './config.js'
import { seedCalendar, addSoftDay } from './calendar.js'
import { GENERIC_PLAN, snapshotPlan } from './plan.js'
import { SEED_ROUTINES } from './routine.js'
import { bumpUpdatedAt, SYNC_FIELDS } from './sync.js'

const MSG_INT = 'Debe ser un número entero'
const MSG_SEC = 'Entre 5 y 1800 s'
const MSG_WARM = 'Entre 0 y 1800 s'
const MSG_BLOCKS = 'Entre 1 y 20'
const MSG_NAME = '1 a 40 caracteres'
const DEFAULT_VOLUME = 0.8
const DEFAULT_SCHEDULE_DAYS = [1, 4]
const DEFAULT_SCHEDULE_TIME = '16:30'

function integerInRange(value, min, max, rangeMessage) {
  if (typeof value !== 'number' || !Number.isInteger(value)) return MSG_INT
  if (value < min || value > max) return rangeMessage
  return null
}

/** Puro: no lee ni escribe almacenamiento. */
export function validateRoutine(routine) {
  const source = routine && typeof routine === 'object' ? routine : {}
  const errors = {}
  if (typeof source.name !== 'string' || source.name.trim().length < 1 || source.name.trim().length > 40) {
    errors.name = MSG_NAME
  }
  const warmup = integerInRange(source.warmupSec, 0, 1800, MSG_WARM)
  if (warmup) errors.warmupSec = warmup
  const jog = integerInRange(source.jogSec, 5, 1800, MSG_SEC)
  if (jog) errors.jogSec = jog
  const walk = integerInRange(source.walkSec, 5, 1800, MSG_SEC)
  if (walk) errors.walkSec = walk
  const blocks = integerInRange(source.blocks, 1, 20, MSG_BLOCKS)
  if (blocks) errors.blocks = blocks
  if (source.cooldownSec !== null) {
    const cooldown = integerInRange(source.cooldownSec, 5, 1800, MSG_SEC)
    if (cooldown) errors.cooldownSec = cooldown
  }
  return { ok: Object.keys(errors).length === 0, errors }
}

function cloneRoutine(routine) {
  return {
    id: routine?.id,
    name: routine?.name,
    warmupSec: routine?.warmupSec,
    jogSec: routine?.jogSec,
    walkSec: routine?.walkSec,
    blocks: routine?.blocks,
    cooldownSec: routine?.cooldownSec ?? null,
  }
}

function seedCopies() {
  return SEED_ROUTINES.map((routine) => ({ ...routine }))
}

function fieldsOf(data) {
  return {
    name: data.name.trim(),
    warmupSec: data.warmupSec,
    jogSec: data.jogSec,
    walkSec: data.walkSec,
    blocks: data.blocks,
    cooldownSec: data.cooldownSec,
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
  const selectedRoutineId = ids.includes(source.selectedRoutineId) ? source.selectedRoutineId : ids[0]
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
  const bgBeeps = source.bgBeeps === true
  return {
    audioMode,
    volume,
    selectedRoutineId,
    engine,
    scheduleDays,
    scheduleTime,
    remindersEnabled,
    activeLevelId,
    legsWeek,
    levelPinned,
    historyGrain,
    skippedSlots,
    bgBeeps,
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

/**
 * CRUD de rutinas y ajustes sobre un almacenamiento tipo localStorage.
 * `list()` siembra si la clave está vacía, ausente o el JSON no es un array.
 */
export function createStore(storage, keys = STORAGE_KEYS, options = {}) {
  const canCreateCustom = typeof options.canCreateCustom === 'function'
    ? options.canCreateCustom
    : () => true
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

  function list() {
    const found = readRawRoutines()
    if (!found) {
      const seeds = seedCopies()
      writeRoutines(seeds)
      return seeds.map(cloneRoutine)
    }
    return found.map(cloneRoutine)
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
    const result = validateRoutine(data)
    if (!result.ok) return { ok: false, errors: result.errors }
    const before = domainFingerprint()
    const routines = list()
    const index = routines.findIndex((routine) => routine.id === id)
    if (index < 0) return { ok: false, error: 'Rutina no encontrada' }
    const routine = { ...fieldsOf(data), id }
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
    const clean = sanitizeSettings(readSettings(), list())
    writeSettings(clean)
    return clean
  }

  function saveSettings(patch) {
    const extra = patch && typeof patch === 'object' && !Array.isArray(patch) ? patch : {}
    const before = domainFingerprint()
    const clean = sanitizeSettings({ ...readSettings(), ...extra }, list())
    writeSettings(clean)
    bumpIfChanged(before)
    return clean
  }

  function remove(id) {
    const routines = list()
    if (routines.length <= 1) {
      return { ok: false, error: 'No se puede eliminar la última rutina' }
    }
    if (!routines.some((routine) => routine.id === id)) {
      return { ok: false, error: 'Rutina no encontrada' }
    }
    const before = domainFingerprint()
    const next = routines.filter((routine) => routine.id !== id)
    writeRoutines(next)
    writeSettings(sanitizeSettings(readSettings(), next))
    bumpIfChanged(before)
    return { ok: true }
  }

  function duplicate(id) {
    const routine = get(id)
    if (!routine) return { ok: false, error: 'Rutina no encontrada' }
    return create({
      name: `${routine.name} (copia)`.slice(0, 40),
      warmupSec: routine.warmupSec,
      jogSec: routine.jogSec,
      walkSec: routine.walkSec,
      blocks: routine.blocks,
      cooldownSec: routine.cooldownSec,
    })
  }

  function resetSeeds() {
    const before = domainFingerprint()
    const routines = list()
    for (const seed of SEED_ROUTINES) {
      const copy = { ...seed }
      const index = routines.findIndex((routine) => routine.id === seed.id)
      if (index >= 0) routines[index] = copy
      else routines.push(copy)
    }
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
