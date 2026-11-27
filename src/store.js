import { STORAGE_KEYS } from './config.js'
import { SEED_ROUTINES } from './routine.js'

const MSG_INT = 'Debe ser un número entero'
const MSG_SEC = 'Entre 5 y 1800 s'
const MSG_WARM = 'Entre 0 y 1800 s'
const MSG_BLOCKS = 'Entre 1 y 20'
const MSG_NAME = '1 a 40 caracteres'
const DEFAULT_VOLUME = 0.8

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
  return { audioMode, volume, selectedRoutineId, engine }
}

/**
 * CRUD de rutinas y ajustes sobre un almacenamiento tipo localStorage.
 * `list()` siembra si la clave está vacía, ausente o el JSON no es un array.
 */
export function createStore(storage) {
  function readRawRoutines() {
    const raw = storage.getItem(STORAGE_KEYS.routines)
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
    storage.setItem(STORAGE_KEYS.routines, JSON.stringify(routines.map(cloneRoutine)))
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
    const result = validateRoutine(data)
    if (!result.ok) return { ok: false, errors: result.errors }
    const routines = list()
    const routine = { ...fieldsOf(data), id: newId(routines) }
    routines.push(routine)
    writeRoutines(routines)
    return { ok: true, routine: cloneRoutine(routine) }
  }

  function update(id, data) {
    const result = validateRoutine(data)
    if (!result.ok) return { ok: false, errors: result.errors }
    const routines = list()
    const index = routines.findIndex((routine) => routine.id === id)
    if (index < 0) return { ok: false, error: 'Rutina no encontrada' }
    const routine = { ...fieldsOf(data), id }
    routines[index] = routine
    writeRoutines(routines)
    return { ok: true, routine: cloneRoutine(routine) }
  }

  function readSettings() {
    const raw = storage.getItem(STORAGE_KEYS.settings)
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
    storage.setItem(STORAGE_KEYS.settings, JSON.stringify(settings))
  }

  function getSettings() {
    const clean = sanitizeSettings(readSettings(), list())
    writeSettings(clean)
    return clean
  }

  function saveSettings(patch) {
    const extra = patch && typeof patch === 'object' && !Array.isArray(patch) ? patch : {}
    const clean = sanitizeSettings({ ...readSettings(), ...extra }, list())
    writeSettings(clean)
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
    const next = routines.filter((routine) => routine.id !== id)
    writeRoutines(next)
    writeSettings(sanitizeSettings(readSettings(), next))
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
    const routines = list()
    for (const seed of SEED_ROUTINES) {
      const copy = { ...seed }
      const index = routines.findIndex((routine) => routine.id === seed.id)
      if (index >= 0) routines[index] = copy
      else routines.push(copy)
    }
    writeRoutines(routines)
    return list()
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
  }
}
