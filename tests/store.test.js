import { test } from 'node:test'
import assert from 'node:assert/strict'
import { STORAGE_KEYS } from '../src/config.js'
import { GENERIC_PLAN } from '../src/plan.js'
import { SEED_ROUTINES, kindOf, orderOf } from '../src/routine.js'
import { createStore, validateRoutine, cloneRoutine, fieldsOf, resolveRoutineIdForDay, activeWeekOf, validateWeek } from '../src/store.js'
import { nextActiveWeekId, trainingState } from '../src/appState.js'

function memory(initial = {}) {
  const data = new Map(Object.entries(initial))
  return {
    getItem(key) {
      return data.has(key) ? data.get(key) : null
    },
    setItem(key, value) {
      data.set(key, String(value))
    },
    removeItem(key) {
      data.delete(key)
    },
  }
}

function cloneSeeds(seeds = SEED_ROUTINES) {
  return seeds.map((routine) => ({
    ...routine,
    cardio: routine.cardio ? { ...routine.cardio } : null,
    strength: routine.strength ? { ...routine.strength } : null,
  }))
}

/** Store con seeds explícitas (list() ya no auto-siembra perfiles vacíos). */
function seededStore(options = {}, initial = {}) {
  const storage = memory({
    [STORAGE_KEYS.routines]: JSON.stringify(cloneSeeds()),
    ...initial,
  })
  return { storage, store: createStore(storage, STORAGE_KEYS, options) }
}

function valid(overrides = {}) {
  return {
    name: 'Prueba',
    warmupSec: 10,
    jogSec: 10,
    walkSec: 20,
    blocks: 2,
    cooldownSec: null,
    ...overrides,
  }
}

test('E9 create, update, duplicate y remove persisten en el storage', () => {
  const storage = memory()
  const store = createStore(storage)
  const created = store.create(valid({ name: '  Prueba  ' }))
  assert.equal(created.ok, true)
  assert.equal(created.routine.name, 'Prueba')
  assert.match(created.routine.id, /^r-[0-9a-z]+-[0-9a-z]+$/)
  assert.equal(store.list().some((routine) => routine.id === created.routine.id), true)

  const updated = store.update(created.routine.id, valid({ name: 'Prueba 2', jogSec: 15 }))
  assert.equal(updated.ok, true)
  assert.equal(updated.routine.id, created.routine.id)
  assert.equal(store.get(created.routine.id).name, 'Prueba 2')
  assert.equal(store.get(created.routine.id).jogSec, 15)

  const copy = store.duplicate(created.routine.id)
  assert.equal(copy.ok, true)
  assert.equal(copy.routine.name, 'Prueba 2 (copia)')
  assert.notEqual(copy.routine.id, created.routine.id)
  assert.equal(copy.routine.jogSec, 15)
  assert.equal(store.list().some((routine) => routine.id === copy.routine.id), true)

  const removed = store.remove(copy.routine.id)
  assert.equal(removed.ok, true)
  assert.equal(store.get(copy.routine.id), null)

  const again = createStore(storage)
  assert.equal(again.get(created.routine.id).name, 'Prueba 2')
  assert.equal(again.list().some((routine) => routine.id === copy.routine.id), false)
})

test('create no exige cuenta y la semilla se puede editar', () => {
  const { store } = seededStore()
  const before = store.list().map((routine) => routine.id)
  const created = store.create(valid({ name: 'Mia' }))
  assert.equal(created.ok, true)
  assert.equal(created.routine.name, 'Mia')
  assert.equal(store.list().some((routine) => routine.id === created.routine.id), true)

  const seedId = before[0]
  const edited = store.update(seedId, valid({ name: 'Seed editada' }))
  assert.equal(edited.ok, true)
  assert.equal(store.get(seedId).name, 'Seed editada')
  const copy = store.duplicate(seedId)
  assert.equal(copy.ok, true)
  assert.equal(copy.routine.name, 'Seed editada (copia)')
})

test('duplicate recorta «(copia)» a 40 caracteres', () => {
  const store = createStore(memory())
  const name = 'N'.repeat(40)
  const created = store.create(valid({ name }))
  const copy = store.duplicate(created.routine.id)
  assert.equal(copy.ok, true)
  assert.equal(copy.routine.name, `${name} (copia)`.slice(0, 40))
  assert.equal(copy.routine.name.length, 40)
})

test('X1 jogSec 0, blocks 0, walkSec 12.5 y name vacío: 4 errores y no se guarda', () => {
  const { store } = seededStore()
  const before = store.list()
  const payload = {
    name: '',
    warmupSec: 300,
    jogSec: 0,
    walkSec: 12.5,
    blocks: 0,
    cooldownSec: null,
  }
  const created = store.create(payload)
  assert.equal(created.ok, false)
  assert.equal(Object.keys(created.errors).length, 4)
  assert.equal(created.errors.jogSec, 'Entre 5 y 1800 s')
  assert.equal(created.errors.blocks, 'Entre 1 y 20')
  assert.equal(created.errors.walkSec, 'Debe ser un número entero')
  assert.equal(created.errors.name, '1 a 40 caracteres')
  assert.deepEqual(store.list(), before)

  const updated = store.update('s1', payload)
  assert.equal(updated.ok, false)
  assert.equal(Object.keys(updated.errors).length, 4)
  assert.equal(store.get('s1').name, 'Intervalos 30/90')
  assert.equal(store.get('s1').jogSec, 30)
})

test('X2 JSON corrupto, vacío o no-array deja biblioteca vacía sin lanzar', () => {
  for (const broken of ['{no json', '', '[]', 'null', '{"a":1}']) {
    const storage = memory({ [STORAGE_KEYS.routines]: broken })
    const store = createStore(storage)
    const listed = store.list()
    assert.equal(listed.length, 0)
    assert.equal(storage.getItem(STORAGE_KEYS.routines), broken === '' ? '' : broken)
  }
  const absent = createStore(memory())
  assert.doesNotThrow(() => absent.list())
  assert.equal(absent.list().length, 0)
})

test('X5 se puede dejar la biblioteca vacía al borrar la última', () => {
  const { store } = seededStore()
  assert.equal(store.remove('s2').ok, true)
  assert.equal(store.remove('s1').ok, true)
  assert.equal(store.list().length, 0)
  assert.equal(store.get('s1'), null)
})

test('B6 al borrar la rutina seleccionada queda la primera restante', () => {
  const { store } = seededStore()
  const created = store.create(valid({ name: 'Propia' }))
  store.saveSettings({ selectedRoutineId: created.routine.id })
  assert.equal(store.remove(created.routine.id).ok, true)
  assert.equal(store.getSettings().selectedRoutineId, 's1')

  store.saveSettings({ selectedRoutineId: 's1' })
  assert.equal(store.remove('s1').ok, true)
  assert.equal(store.getSettings().selectedRoutineId, store.list()[0].id)
  assert.equal(store.getSettings().selectedRoutineId, 's2')
})

test('B7 resetSeeds agrega las plantillas que faltan y no pisa las existentes', () => {
  const { store } = seededStore()
  const created = store.create(valid({ name: 'Mía', jogSec: 20 }))
  assert.equal(store.update('s1', valid({ name: 'Cambiada', jogSec: 60 })).ok, true)
  assert.equal(store.remove('s2').ok, true)
  store.resetSeeds()
  const list = store.list()
  const s1 = list.find((routine) => routine.id === 's1')
  const s2 = list.find((routine) => routine.id === 's2')
  assert.equal(s1.name, 'Cambiada')
  assert.equal(s1.jogSec, 60)
  assert.deepEqual(s2, SEED_ROUTINES[1])
  const own = list.find((routine) => routine.id === created.routine.id)
  assert.equal(own.name, 'Mía')
  assert.equal(own.jogSec, 20)
  assert.equal(SEED_ROUTINES[0].name, 'Intervalos 30/90')
})

test('los ajustes sanean modo, volumen y rutina seleccionada', () => {
  const storage = memory({
    [STORAGE_KEYS.routines]: JSON.stringify(cloneSeeds()),
    [STORAGE_KEYS.settings]: JSON.stringify({
      audioMode: 'loud',
      volume: 4,
      selectedRoutineId: 'no-existe',
    }),
  })
  const store = createStore(storage)
  const settings = store.getSettings()
  assert.equal(settings.audioMode, 'ambient')
  assert.equal(settings.volume, 1)
  assert.equal(settings.selectedRoutineId, 's1')
  assert.equal(settings.engine, 'webaudio')
  assert.deepEqual(settings.scheduleDays, [])
  assert.equal(settings.scheduleTime, '16:30')
  assert.equal(settings.remindersEnabled, false)
  assert.equal(settings.activeLevelId, 1)
  assert.equal(settings.legsWeek, 1)
  assert.equal(settings.levelPinned, false)
  assert.equal(settings.historyGrain, 'week')
  assert.deepEqual(settings.skippedSlots, [])
  assert.equal(settings.activeWeekId, null)
  assert.deepEqual(settings.weeks, [])

  const transient = store.saveSettings({ audioMode: 'transient', volume: -0.2 })
  assert.equal(transient.audioMode, 'transient')
  assert.equal(transient.volume, 0)
  assert.equal(transient.selectedRoutineId, 's1')

  const missing = store.saveSettings({ volume: 'alto', audioMode: 'otro' })
  assert.equal(missing.audioMode, 'ambient')
  assert.equal(missing.volume, 0.8)

  const kept = store.saveSettings({ volume: 0.25, selectedRoutineId: 's2' })
  assert.equal(kept.volume, 0.25)
  assert.equal(kept.audioMode, 'ambient')
  assert.equal(kept.selectedRoutineId, 's2')

  const corrupt = memory({
    [STORAGE_KEYS.routines]: JSON.stringify(cloneSeeds()),
    [STORAGE_KEYS.settings]: '{no',
  })
  const clean = createStore(corrupt).getSettings()
  assert.equal(clean.audioMode, 'ambient')
  assert.equal(clean.volume, 0.8)
  assert.equal(clean.selectedRoutineId, 's1')
  assert.equal(clean.engine, 'webaudio')
})

test('E18 saveSettings persiste el motor media', () => {
  const storage = memory()
  const store = createStore(storage)
  const saved = store.saveSettings({ engine: 'media' })
  assert.equal(saved.engine, 'media')
  const persisted = JSON.parse(storage.getItem(STORAGE_KEYS.settings))
  assert.equal(persisted.engine, 'media')
  assert.equal(store.getSettings().engine, 'media')
  const kept = store.saveSettings({ volume: 0.5 })
  assert.equal(kept.engine, 'media')
  assert.equal(kept.volume, 0.5)
})

test('B8 ajustes antiguos sin engine o con engine inválido quedan en webaudio', () => {
  const storage = memory({
    [STORAGE_KEYS.routines]: JSON.stringify(cloneSeeds()),
    [STORAGE_KEYS.settings]: JSON.stringify({
      audioMode: 'transient',
      volume: 0.4,
      selectedRoutineId: 's2',
    }),
  })
  const store = createStore(storage)
  const settings = store.getSettings()
  assert.equal(settings.engine, 'webaudio')
  assert.equal(settings.audioMode, 'transient')
  assert.equal(settings.volume, 0.4)
  assert.equal(settings.selectedRoutineId, 's2')
  // Lectura pura: el storage queda como estaba; el engine saneado solo vive en memoria.
  const persisted = JSON.parse(storage.getItem(STORAGE_KEYS.settings))
  assert.equal(persisted.audioMode, 'transient')
  assert.equal(persisted.volume, 0.4)
  assert.equal(persisted.selectedRoutineId, 's2')
  assert.equal(persisted.engine, undefined)

  const invalid = store.saveSettings({ engine: 'x' })
  assert.equal(invalid.engine, 'webaudio')
  assert.equal(invalid.audioMode, 'transient')
  assert.equal(invalid.volume, 0.4)
  assert.equal(invalid.selectedRoutineId, 's2')
  assert.equal(JSON.parse(storage.getItem(STORAGE_KEYS.settings)).engine, 'webaudio')
})

test('E22 saveSettings persiste audioMode ambient', () => {
  const storage = memory()
  const store = createStore(storage)
  const saved = store.saveSettings({ audioMode: 'ambient' })
  assert.equal(saved.audioMode, 'ambient')
  assert.equal(store.getSettings().audioMode, 'ambient')
  const persisted = JSON.parse(storage.getItem(STORAGE_KEYS.settings))
  assert.equal(persisted.audioMode, 'ambient')
})

test('B13 audioMode playback se sanea a ambient', () => {
  const storage = memory({
    [STORAGE_KEYS.routines]: JSON.stringify(cloneSeeds()),
    [STORAGE_KEYS.settings]: JSON.stringify({
      audioMode: 'playback',
      volume: 0.5,
      selectedRoutineId: 's1',
      engine: 'webaudio',
    }),
  })
  const store = createStore(storage)
  const settings = store.getSettings()
  assert.equal(settings.audioMode, 'ambient')
  assert.equal(settings.volume, 0.5)
  assert.equal(settings.selectedRoutineId, 's1')
  // Lectura pura: no reescribe el valor legacy hasta la próxima edición.
  const persisted = JSON.parse(storage.getItem(STORAGE_KEYS.settings))
  assert.equal(persisted.audioMode, 'playback')
})

test('historyGrain se sanea a day|week|month|year y default week', () => {
  const store = createStore(memory())
  assert.equal(store.getSettings().historyGrain, 'week')
  assert.equal(store.saveSettings({ historyGrain: 'day' }).historyGrain, 'day')
  assert.equal(store.saveSettings({ historyGrain: 'month' }).historyGrain, 'month')
  assert.equal(store.saveSettings({ historyGrain: 'year' }).historyGrain, 'year')
  assert.equal(store.getSettings().historyGrain, 'year')
  assert.equal(store.saveSettings({ historyGrain: 'hora' }).historyGrain, 'week')
  const persisted = memory({
    [STORAGE_KEYS.settings]: JSON.stringify({ historyGrain: 'month' }),
  })
  assert.equal(createStore(persisted).getSettings().historyGrain, 'month')
})

test('ajustes nuevos tienen defaults de horario, nivel y piernas', () => {
  const { store } = seededStore()
  const settings = store.getSettings()
  assert.deepEqual(settings.scheduleDays, [])
  assert.equal(settings.activeWeekId, null)
  assert.equal(settings.scheduleTime, '16:30')
  assert.equal(settings.remindersEnabled, false)
  assert.equal(settings.activeLevelId, 1)
  assert.equal(settings.legsWeek, 1)
  const saved = store.saveSettings({
    scheduleDays: [1, 3, 4],
    scheduleTime: '7:05',
    remindersEnabled: true,
    activeLevelId: 2,
    legsWeek: 2,
  })
  assert.deepEqual(saved.scheduleDays, [1, 3, 4])
  assert.equal(saved.scheduleTime, '07:05')
  assert.equal(saved.remindersEnabled, true)
  assert.equal(saved.activeLevelId, 2)
  assert.equal(saved.legsWeek, 2)
  const invalid = store.saveSettings({
    scheduleDays: 'lun',
    scheduleTime: '25:99',
    remindersEnabled: 'sí',
    activeLevelId: 9,
    legsWeek: 0,
  })
  assert.deepEqual(invalid.scheduleDays, [])
  assert.equal(invalid.scheduleTime, '16:30')
  assert.equal(invalid.remindersEnabled, false)
  assert.equal(invalid.activeLevelId, 1)
  assert.equal(invalid.legsWeek, 1)
})

test('R1 JSON de history corrupto reinyecta lista vacía sin lanzar', () => {
  for (const broken of ['{no json', '', 'null', '{"a":1}', '0']) {
    const storage = memory({ [STORAGE_KEYS.history]: broken })
    const store = createStore(storage)
    assert.doesNotThrow(() => store.listHistory())
    assert.deepEqual(store.listHistory(), [])
    assert.equal(storage.getItem(STORAGE_KEYS.history), broken === '' ? '' : broken)
  }
})

test('JSON de calendar ausente o corrupto devuelve [] sin escribir', () => {
  for (const broken of ['{no json', '', '[]', 'null', '{"a":1}']) {
    const storage = memory({ [STORAGE_KEYS.calendar]: broken })
    const store = createStore(storage)
    assert.doesNotThrow(() => store.getCalendar())
    assert.deepEqual(store.getCalendar(), [])
    assert.equal(storage.getItem(STORAGE_KEYS.calendar), broken === '' ? '' : broken)
  }
})

test('editar plan no toca history ni la sesión abierta', () => {
  const history = [{ id: 'h1', planSnapshot: { levelId: 1, jogSec: 30 } }]
  const session = JSON.stringify({ routineId: 's1', startedAt: 1, pausedAt: null, pausedTotalMs: 0 })
  const storage = memory({
    [STORAGE_KEYS.history]: JSON.stringify(history),
    [STORAGE_KEYS.session]: session,
  })
  const store = createStore(storage)
  const edited = structuredClone(store.getPlan())
  edited.levels[0].jogSec = 99
  store.savePlan(edited)
  store.saveSettings({ activeLevelId: 2, legsWeek: 2 })
  store.saveCalendar([{ id: 'soft-2026-12-14', atIso: '2026-12-14T19:30:00.000Z' }])
  assert.deepEqual(JSON.parse(storage.getItem(STORAGE_KEYS.history)), history)
  assert.equal(storage.getItem(STORAGE_KEYS.session), session)
  assert.equal(store.getPlan().levels[0].jogSec, 99)
  assert.equal(JSON.parse(storage.getItem(STORAGE_KEYS.history))[0].planSnapshot.jogSec, 30)
  assert.equal(store.getPlan().version, GENERIC_PLAN.version)
})

test('bgBeeps legado ya no se conserva en settings', () => {
  const fresh = createStore(memory())
  assert.equal('bgBeeps' in fresh.getSettings(), false)
  const fromTrue = memory({
    [STORAGE_KEYS.settings]: JSON.stringify({ bgBeeps: true }),
  })
  assert.equal('bgBeeps' in createStore(fromTrue).getSettings(), false)
  const storage = memory()
  const store = createStore(storage)
  store.saveSettings({ bgBeeps: true })
  assert.equal('bgBeeps' in store.getSettings(), false)
  assert.equal('bgBeeps' in JSON.parse(storage.getItem(STORAGE_KEYS.settings)), false)
})

test('E2 skippedSlots se sanea a ids únicos y el default es []', () => {
  const fresh = createStore(memory())
  assert.deepEqual(fresh.getSettings().skippedSlots, [])
  const store = createStore(memory())
  const dirty = store.saveSettings({
    skippedSlots: ['slot-2026-11-30', 3, 'x', 'slot-2026-11-30'],
  })
  assert.deepEqual(dirty.skippedSlots, ['slot-2026-11-30'])
  const partial = store.saveSettings({ volume: 0.4 })
  assert.deepEqual(partial.skippedSlots, ['slot-2026-11-30'])
  assert.equal(partial.volume, 0.4)
  const many = []
  for (let day = 1; day <= 31; day += 1) {
    many.push(`slot-2026-01-${String(day).padStart(2, '0')}`)
  }
  const capped = store.saveSettings({ skippedSlots: many })
  assert.equal(capped.skippedSlots.length, 30)
  assert.equal(capped.skippedSlots[0], 'slot-2026-01-02')
  assert.equal(capped.skippedSlots[29], 'slot-2026-01-31')
  assert.deepEqual(store.saveSettings({ skippedSlots: 'no' }).skippedSlots, [])
})

test('history vacío se puede guardar y el plan semilla no lo pisa', () => {
  const store = createStore(memory())
  assert.deepEqual(store.listHistory(), [])
  store.saveHistory([{ id: 'h2', feel: 'comfortable' }])
  store.getPlan()
  store.getCalendar()
  store.saveSettings({ activeLevelId: 3 })
  assert.equal(store.listHistory().length, 1)
  assert.equal(store.listHistory()[0].id, 'h2')
})

test('kindOf de s1 migrada es cardio y strength es null', () => {
  const s1 = seededStore().store.get('s1')
  assert.equal(kindOf(s1), 'cardio')
  assert.equal(s1.strength, null)
  assert.deepEqual(s1.cardio, {
    warmupSec: 300,
    jogSec: 30,
    walkSec: 90,
    blocks: 4,
    cooldownSec: null,
  })
  assert.equal(s1.jogSec, 30)
})

test('kindOf mixed si hay cardio y strength venues', () => {
  const store = createStore(memory())
  const created = store.create({
    name: 'Mixta',
    cardio: { warmupSec: 10, jogSec: 10, walkSec: 20, blocks: 2, cooldownSec: null },
    strength: { venues: ['bars', 'gym'], usePlan: true },
  })
  assert.equal(created.ok, true)
  assert.equal(kindOf(created.routine), 'mixed')
  assert.deepEqual(created.routine.strength, { venues: ['bars', 'gym'], usePlan: true })
  assert.equal(created.routine.jogSec, 10)
})

test('validateRoutine sin partes es ok:false', () => {
  const empty = validateRoutine({ name: 'Sin partes' })
  assert.equal(empty.ok, false)
  assert.equal(empty.errors.parts, 'Al menos cardio o fuerza')
  const bothNull = validateRoutine({ name: 'Sin partes', cardio: null, strength: null })
  assert.equal(bothNull.ok, false)
  assert.equal(bothNull.errors.parts, 'Al menos cardio o fuerza')
  assert.equal(createStore(memory()).create({ name: 'Sin partes' }).ok, false)
})

test('legacy plana migra a nested cardio-only sin perder tiempos', () => {
  const legacy = [{
    id: 'r-old',
    name: 'Vieja',
    warmupSec: 10,
    jogSec: 20,
    walkSec: 30,
    blocks: 2,
    cooldownSec: 60,
  }]
  const storage = memory({ [STORAGE_KEYS.routines]: JSON.stringify(legacy) })
  const store = createStore(storage)
  const listed = store.list()
  assert.equal(listed.length, 1)
  assert.equal(listed[0].id, 'r-old')
  assert.equal(listed[0].name, 'Vieja')
  assert.deepEqual(listed[0].cardio, {
    warmupSec: 10,
    jogSec: 20,
    walkSec: 30,
    blocks: 2,
    cooldownSec: 60,
  })
  assert.equal(listed[0].strength, null)
  assert.equal(listed[0].warmupSec, 10)
  assert.equal(listed[0].jogSec, 20)
  assert.equal(listed[0].walkSec, 30)
  assert.equal(listed[0].blocks, 2)
  assert.equal(listed[0].cooldownSec, 60)
  assert.equal(kindOf(listed[0]), 'cardio')
  // Lectura pura: el JSON plano sigue en storage; la forma nested solo en memoria.
  const rawBefore = storage.getItem(STORAGE_KEYS.routines)
  const persisted = JSON.parse(rawBefore)
  assert.equal(persisted[0].cardio, undefined)
  assert.equal(persisted[0].jogSec, 20)
  assert.equal(storage.getItem(STORAGE_KEYS.routines), rawBefore)
  const again = createStore(storage).list()
  assert.deepEqual(again[0].cardio, listed[0].cardio)
  assert.equal(again[0].jogSec, 20)
})

test('list vacío no siembra; resetSeeds planta Intervalos cardio-only', () => {
  const empty = createStore(memory()).list()
  assert.equal(empty.length, 0)
  const store = createStore(memory())
  const listed = store.resetSeeds()
  assert.equal(listed.length, 2)
  assert.equal(listed[0].id, 's1')
  assert.equal(listed[1].id, 's2')
  assert.equal(kindOf(listed[0]), 'cardio')
  assert.equal(kindOf(listed[1]), 'cardio')
  assert.equal(listed[0].strength, null)
  assert.equal(listed[1].strength, null)
  assert.deepEqual(listed[0], SEED_ROUTINES[0])
  assert.deepEqual(listed[1], SEED_ROUTINES[1])
})

test('settings viejos con scheduleDays y rutinas arman la semana solo en memoria', () => {
  const raw = JSON.stringify({ scheduleDays: [1, 4], scheduleTime: '16:30' })
  const storage = memory({
    [STORAGE_KEYS.routines]: JSON.stringify(cloneSeeds()),
    [STORAGE_KEYS.settings]: raw,
  })
  const store = createStore(storage)
  const settings = store.getSettings()
  assert.equal(settings.activeWeekId, 'w-seed')
  assert.deepEqual(settings.scheduleDays, [1, 4])
  assert.equal(settings.weeks[0].assignments[1], 's1')
  assert.equal(settings.weeks[0].assignments[4], 's1')
  assert.equal(resolveRoutineIdForDay(settings, 1), 's1')
  assert.equal(resolveRoutineIdForDay(settings, 4), 's1')
  assert.equal(resolveRoutineIdForDay(settings, 2), 's1')
  assert.equal(activeWeekOf(settings).name, 'Mi semana')
  assert.equal(storage.getItem(STORAGE_KEYS.settings), raw)
})

test('día con assignment Lun≠Jue resuelve esa rutina', () => {
  const { store } = seededStore()
  store.create({
    name: 'Jueves cardio',
    cardio: { warmupSec: 10, jogSec: 10, walkSec: 20, blocks: 2, cooldownSec: null },
    strength: null,
  })
  const jueves = store.list().find((routine) => routine.name === 'Jueves cardio')
  const settings = store.saveSettings({
    weeks: [{
      id: 'w-mix',
      name: 'Mix',
      goal: 'Lun mixta Jue cardio',
      scheduleTime: '07:30',
      assignments: { 1: 's1', 4: jueves.id },
    }],
    activeWeekId: 'w-mix',
  })
  assert.equal(resolveRoutineIdForDay(settings, 1), 's1')
  assert.equal(resolveRoutineIdForDay(settings, 4), jueves.id)
  assert.equal(resolveRoutineIdForDay(settings, 0), settings.selectedRoutineId)
  assert.deepEqual(settings.scheduleDays, [1, 4])
  assert.equal(settings.scheduleTime, '07:30')
})

test('assignment a id borrado cae a default o null el día', () => {
  const { store } = seededStore()
  const created = store.create({
    name: 'Temporal',
    cardio: { warmupSec: 10, jogSec: 10, walkSec: 20, blocks: 2, cooldownSec: null },
  })
  store.saveSettings({
    selectedRoutineId: 's1',
    weeks: [{
      id: 'w-gone',
      name: 'Con borrada',
      goal: '',
      scheduleTime: '16:30',
      assignments: { 1: created.routine.id, 4: 'no-existe' },
    }],
    activeWeekId: 'w-gone',
  })
  assert.equal(store.remove(created.routine.id).ok, true)
  const settings = store.getSettings()
  assert.equal(settings.weeks[0].assignments[1], 's1')
  assert.equal(settings.weeks[0].assignments[4], 's1')
  assert.equal(resolveRoutineIdForDay(settings, 1), 's1')
})

test('validateWeek exige nombre y al menos un día; goal ≤60', () => {
  const empty = validateWeek({ name: '', goal: '', assignments: {} })
  assert.equal(empty.ok, false)
  assert.equal(empty.errors.name, '1 a 40 caracteres')
  assert.equal(empty.errors.days, 'Elegí al menos un día')
  const long = validateWeek({ name: 'Ok', goal: 'x'.repeat(61), assignments: { 1: 's1' } })
  assert.equal(long.ok, false)
  assert.equal(long.errors.goal, 'Hasta 60 caracteres')
  const ok = validateWeek({ name: 'Semana 2', goal: 'Cuatro salidas', assignments: { 1: 's1' } })
  assert.equal(ok.ok, true)
})

test('create fuerza-sola y update plano conserva strength', () => {
  const store = createStore(memory())
  const strengthBars = {
    venues: ['bars'],
    usePlan: false,
    exercises: [{
      id: 'ex-bars',
      name: 'Flexiones',
      sets: 2,
      repsMin: 6,
      repsMax: 8,
      restSec: 90,
      group: 'upper',
      side: null,
    }],
  }
  const created = store.create({
    name: 'Mixta',
    cardio: { warmupSec: 10, jogSec: 10, walkSec: 20, blocks: 2, cooldownSec: null },
    strength: strengthBars,
  })
  assert.equal(created.ok, true)
  const onlyStrength = store.create({
    name: 'Solo fuerza',
    cardio: null,
    strength: {
      venues: ['gym'],
      usePlan: false,
      exercises: [{
        id: 'ex-gym',
        name: 'Sentadilla',
        sets: 3,
        repsMin: 8,
        repsMax: 10,
        restSec: 75,
        group: 'lower',
        side: null,
      }],
    },
  })
  assert.equal(onlyStrength.ok, true)
  assert.equal(kindOf(onlyStrength.routine), 'strength')
  assert.equal(onlyStrength.routine.cardio, null)
  assert.equal(onlyStrength.routine.jogSec, undefined)
  assert.equal(onlyStrength.routine.strength.usePlan, false)
  assert.equal(onlyStrength.routine.strength.exercises.length, 1)

  const updated = store.update(created.routine.id, {
    name: 'Mixta',
    warmupSec: 15,
    jogSec: 12,
    walkSec: 20,
    blocks: 2,
    cooldownSec: null,
  })
  assert.equal(updated.ok, true)
  assert.equal(kindOf(updated.routine), 'mixed')
  assert.equal(updated.routine.strength.usePlan, false)
  assert.deepEqual(updated.routine.strength.venues, ['bars'])
  assert.equal(updated.routine.strength.exercises[0].id, 'ex-bars')
  assert.equal(updated.routine.warmupSec, 15)
  assert.equal(updated.routine.jogSec, 12)
})

test('resetSeeds planta solo las plantillas genéricas y no crea semana', () => {
  const store = createStore(memory())
  const listed = store.resetSeeds()
  assert.equal(listed.length, SEED_ROUTINES.length)
  assert.deepEqual(listed.map((routine) => routine.id), ['s1', 's2'])
  assert.equal(kindOf(listed[0]), 'cardio')
  assert.equal(store.getSettings().activeWeekId, null)
  assert.equal(activeWeekOf(store.getSettings()), null)
})

test('migra usePlan legado a lista propia desde el plan', () => {
  const storage = memory({
    [STORAGE_KEYS.routines]: JSON.stringify([{
      id: 'f-legacy',
      name: 'Fuerza legacy',
      cardio: null,
      strength: { venues: ['bars'], usePlan: true, legsWeek: 1 },
    }]),
  })
  const listed = createStore(storage).list()
  assert.equal(listed[0].strength.usePlan, false)
  assert.ok(listed[0].strength.exercises.length >= 1)
})

test('fuerza sin exercises se rechaza', () => {
  const store = createStore(memory())
  const rejected = store.create({
    name: 'Vacía',
    cardio: null,
    strength: { venues: ['bars'], usePlan: false, exercises: [] },
  })
  assert.equal(rejected.ok, false)
  assert.equal(rejected.errors.exercises, 'Agregá al menos un ejercicio')
})

test('biblioteca existente no reinyecta seeds faltantes', () => {
  const storage = memory({
    [STORAGE_KEYS.routines]: JSON.stringify([{
      id: 'r-mine',
      name: 'Mía',
      cardio: { warmupSec: 10, jogSec: 20, walkSec: 30, blocks: 2, cooldownSec: null },
      strength: null,
    }]),
  })
  const listed = createStore(storage).list()
  assert.equal(listed.length, 1)
  assert.equal(listed[0].id, 'r-mine')
})

function legacyPair(names = { s1: 'Semana 1', s2: 'Semana 2' }) {
  return [
    {
      id: 's1',
      name: names.s1,
      cardio: { warmupSec: 300, jogSec: 30, walkSec: 90, blocks: 4, cooldownSec: null },
      strength: null,
    },
    {
      id: 's2',
      name: names.s2,
      cardio: { warmupSec: 300, jogSec: 45, walkSec: 90, blocks: 4, cooldownSec: null },
      strength: null,
    },
  ]
}

test('par s1/s2 no se completa con más plantillas', () => {
  const storage = memory({
    [STORAGE_KEYS.routines]: JSON.stringify(legacyPair({ s1: 'Intervalos 30/90', s2: 'Intervalos 45/90' })),
  })
  const listed = createStore(storage).list()
  assert.deepEqual(listed.map((routine) => routine.id), ['s1', 's2'])
  assert.equal(createStore(storage).getSettings().activeWeekId, null)
})

test('rename Semana 1/2 a Intervalos queda en memoria y no se escribe', () => {
  const raw = JSON.stringify(legacyPair())
  const storage = memory({ [STORAGE_KEYS.routines]: raw })
  const listed = createStore(storage).list()
  assert.equal(listed.length, 2)
  assert.equal(listed.find((routine) => routine.id === 's1').name, 'Intervalos 30/90')
  assert.equal(listed.find((routine) => routine.id === 's2').name, 'Intervalos 45/90')
  assert.equal(storage.getItem(STORAGE_KEYS.routines), raw)
})

test('create/update/remove no persisten rename ni nested de hermanas', () => {
  const flat = [{
    id: 's1',
    name: 'Semana 1',
    warmupSec: 300,
    jogSec: 30,
    walkSec: 90,
    blocks: 4,
    cooldownSec: null,
  }]
  const storage = memory({ [STORAGE_KEYS.routines]: JSON.stringify(flat) })
  const store = createStore(storage)
  assert.equal(store.list()[0].name, 'Intervalos 30/90')
  assert.ok(store.list()[0].cardio)

  const created = store.create({
    name: 'Mia',
    warmupSec: 10,
    jogSec: 10,
    walkSec: 20,
    blocks: 2,
    cooldownSec: null,
  })
  assert.equal(created.ok, true)
  let persisted = JSON.parse(storage.getItem(STORAGE_KEYS.routines))
  const s1AfterCreate = persisted.find((routine) => routine.id === 's1')
  assert.equal(s1AfterCreate.name, 'Semana 1')
  assert.equal(s1AfterCreate.cardio, undefined)
  assert.equal(s1AfterCreate.jogSec, 30)

  assert.equal(store.update(created.routine.id, {
    name: 'Mia 2',
    warmupSec: 10,
    jogSec: 12,
    walkSec: 20,
    blocks: 2,
    cooldownSec: null,
  }).ok, true)
  persisted = JSON.parse(storage.getItem(STORAGE_KEYS.routines))
  assert.equal(persisted.find((routine) => routine.id === 's1').name, 'Semana 1')
  assert.equal(persisted.find((routine) => routine.id === 's1').cardio, undefined)

  assert.equal(store.remove(created.routine.id).ok, true)
  persisted = JSON.parse(storage.getItem(STORAGE_KEYS.routines))
  assert.equal(persisted.length, 1)
  assert.equal(persisted[0].name, 'Semana 1')
  assert.equal(persisted[0].cardio, undefined)
  assert.equal(persisted[0].jogSec, 30)
})

test('perfil nuevo: plantilla 30/90, semana y queda listo para empezar', () => {
  const store = createStore(memory())
  const stateOf = () => trainingState({
    routines: store.list(),
    week: activeWeekOf(store.getSettings()),
    sessionOpen: false,
  })
  assert.equal(stateOf(), 'sin-rutinas')
  store.resetSeeds(['s1'])
  assert.deepEqual(store.list().map((routine) => routine.id), ['s1'])
  assert.equal(store.list().find((routine) => routine.id === 's2'), undefined)
  assert.equal(stateOf(), 'sin-semana')
  assert.equal(trainingState({
    routines: store.list(),
    week: { id: 'w-seed', assignments: {} },
    sessionOpen: false,
  }), 'sin-semana')
  const id = 'w-nueva'
  const settings = store.getSettings()
  const activeWeekId = nextActiveWeekId(settings, id, store.list().map((routine) => routine.id))
  store.saveSettings({
    weeks: [{ id, name: 'Semana', goal: '', scheduleTime: '16:30', assignments: { 1: 's1' } }],
    activeWeekId,
  })
  const saved = store.getSettings()
  assert.equal(saved.activeWeekId, id)
  assert.equal(stateOf(), 'listo')
  assert.equal(trainingState({
    routines: store.list(),
    week: activeWeekOf(saved),
    sessionOpen: true,
  }), 'en-salida')
})

const mixedCardio = { warmupSec: 10, jogSec: 10, walkSec: 20, blocks: 2, cooldownSec: null }
const mixedStrength = {
  venues: ['bars'],
  usePlan: false,
  exercises: [{
    id: 'ex-bars',
    name: 'Flexiones',
    sets: 2,
    repsMin: 6,
    repsMax: 8,
    restSec: 90,
    group: 'upper',
    side: null,
  }],
}

test('E3 guarda order strength-first y orderOf lo lee', () => {
  const store = createStore(memory())
  const created = store.create({
    name: 'M',
    cardio: mixedCardio,
    strength: mixedStrength,
    order: 'strength-first',
  })
  assert.equal(created.ok, true)
  assert.equal(created.routine.order, 'strength-first')
  const loaded = store.get(created.routine.id)
  assert.equal(loaded.order, 'strength-first')
  assert.equal(orderOf(loaded), 'strength-first')
  const first = store.create({
    name: 'C',
    cardio: mixedCardio,
    strength: mixedStrength,
    order: 'cardio-first',
  })
  assert.equal(first.ok, true)
  assert.equal('order' in first.routine, false)
  assert.equal(orderOf(first.routine), 'cardio-first')
  const kept = store.update(created.routine.id, {
    name: 'M',
    warmupSec: 10,
    jogSec: 10,
    walkSec: 20,
    blocks: 2,
    cooldownSec: null,
  })
  assert.equal(kept.ok, true)
  assert.equal(kept.routine.order, 'strength-first')
})

test('duplicate de mixta strength-first conserva order', () => {
  const store = createStore(memory())
  const created = store.create({
    name: 'M',
    cardio: mixedCardio,
    strength: mixedStrength,
    order: 'strength-first',
  })
  assert.equal(created.ok, true)
  const copy = store.duplicate(created.routine.id)
  assert.equal(copy.ok, true)
  assert.equal(copy.routine.order, 'strength-first')
  assert.equal(orderOf(copy.routine), 'strength-first')
  assert.notEqual(copy.routine.id, created.routine.id)
})

test('X1 orden inválido', () => {
  const result = validateRoutine({
    name: 'M',
    cardio: mixedCardio,
    strength: { venues: ['bars'], usePlan: true },
    order: 'x',
  })
  assert.equal(result.ok, false)
  assert.ok(result.errors.order)
})

test('B1 rutina vieja mixta sin order se clona sin la clave', () => {
  const raw = {
    id: 'r-old',
    name: 'Vieja',
    cardio: mixedCardio,
    strength: { venues: ['bars'], usePlan: true },
    warmupSec: 10,
    jogSec: 10,
    walkSec: 20,
    blocks: 2,
    cooldownSec: null,
  }
  const cloned = cloneRoutine(raw)
  assert.equal('order' in cloned, false)
  assert.equal(JSON.stringify(cloneRoutine(cloned)), JSON.stringify(cloned))
  assert.equal(orderOf(cloned), 'cardio-first')
  assert.equal('order' in cloneRoutine({ ...raw, order: 'cardio-first' }), false)
  assert.equal(cloneRoutine({ ...raw, order: 'strength-first' }).order, 'strength-first')
})

test('B2 order en rutina no mixta se omite', () => {
  const fields = fieldsOf({
    name: 'Solo',
    cardio: mixedCardio,
    strength: null,
    order: 'strength-first',
  })
  assert.equal('order' in fields, false)
  assert.equal(orderOf(fields), 'cardio-first')
  assert.equal('order' in cloneRoutine({ ...fields, id: 'r-solo', order: 'strength-first' }), false)
})

