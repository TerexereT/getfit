import { test } from 'node:test'
import assert from 'node:assert/strict'
import { STORAGE_KEYS } from '../src/config.js'
import { SEED_ROUTINES } from '../src/routine.js'
import { createStore } from '../src/store.js'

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
  const store = createStore(memory())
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
  assert.equal(store.get('s1').name, 'Semana 1')
  assert.equal(store.get('s1').jogSec, 30)
})

test('X2 JSON corrupto, vacío o no-array devuelve las semillas sin lanzar', () => {
  for (const broken of ['{no json', '', '[]', 'null', '{"a":1}']) {
    const storage = memory({ [STORAGE_KEYS.routines]: broken })
    const store = createStore(storage)
    const listed = store.list()
    assert.equal(listed.length, 2)
    assert.equal(listed[0].id, 's1')
    assert.equal(listed[0].name, 'Semana 1')
    assert.equal(listed[1].id, 's2')
    assert.equal(listed[1].jogSec, 45)
    const persisted = JSON.parse(storage.getItem(STORAGE_KEYS.routines))
    assert.equal(persisted.length, 2)
    assert.equal(persisted[0].id, 's1')
  }
  const absent = createStore(memory())
  assert.doesNotThrow(() => absent.list())
  assert.equal(absent.list().length, 2)
})

test('X5 no se puede eliminar la última rutina', () => {
  const store = createStore(memory())
  assert.equal(store.remove('s2').ok, true)
  const rejected = store.remove('s1')
  assert.equal(rejected.ok, false)
  assert.equal(rejected.error, 'No se puede eliminar la última rutina')
  assert.equal(store.list().length, 1)
  assert.equal(store.get('s1').name, 'Semana 1')
})

test('B6 al borrar la rutina seleccionada queda la primera restante', () => {
  const store = createStore(memory())
  const created = store.create(valid({ name: 'Propia' }))
  store.saveSettings({ selectedRoutineId: created.routine.id })
  assert.equal(store.remove(created.routine.id).ok, true)
  assert.equal(store.getSettings().selectedRoutineId, 's1')

  store.saveSettings({ selectedRoutineId: 's1' })
  assert.equal(store.remove('s1').ok, true)
  assert.equal(store.getSettings().selectedRoutineId, store.list()[0].id)
  assert.equal(store.getSettings().selectedRoutineId, 's2')
})

test('B7 resetSeeds restaura s1 y s2 y conserva las rutinas propias', () => {
  const store = createStore(memory())
  const created = store.create(valid({ name: 'Mía', jogSec: 20 }))
  assert.equal(store.update('s1', valid({ name: 'Cambiada', jogSec: 60 })).ok, true)
  assert.equal(store.remove('s2').ok, true)
  store.resetSeeds()
  const list = store.list()
  const s1 = list.find((routine) => routine.id === 's1')
  const s2 = list.find((routine) => routine.id === 's2')
  assert.deepEqual(s1, SEED_ROUTINES[0])
  assert.deepEqual(s2, SEED_ROUTINES[1])
  const own = list.find((routine) => routine.id === created.routine.id)
  assert.equal(own.name, 'Mía')
  assert.equal(own.jogSec, 20)
  assert.equal(SEED_ROUTINES[0].name, 'Semana 1')
})

test('los ajustes sanean modo, volumen y rutina seleccionada', () => {
  const storage = memory({
    [STORAGE_KEYS.settings]: JSON.stringify({
      audioMode: 'loud',
      volume: 4,
      selectedRoutineId: 'no-existe',
    }),
  })
  const store = createStore(storage)
  const settings = store.getSettings()
  assert.deepEqual(settings, {
    audioMode: 'playback',
    volume: 1,
    selectedRoutineId: 's1',
    engine: 'webaudio',
  })

  const transient = store.saveSettings({ audioMode: 'transient', volume: -0.2 })
  assert.equal(transient.audioMode, 'transient')
  assert.equal(transient.volume, 0)
  assert.equal(transient.selectedRoutineId, 's1')

  const missing = store.saveSettings({ volume: 'alto', audioMode: 'otro' })
  assert.equal(missing.audioMode, 'playback')
  assert.equal(missing.volume, 0.8)

  const kept = store.saveSettings({ volume: 0.25, selectedRoutineId: 's2' })
  assert.equal(kept.volume, 0.25)
  assert.equal(kept.audioMode, 'playback')
  assert.equal(kept.selectedRoutineId, 's2')

  const corrupt = memory({ [STORAGE_KEYS.settings]: '{no' })
  const clean = createStore(corrupt).getSettings()
  assert.equal(clean.audioMode, 'playback')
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
  const persisted = JSON.parse(storage.getItem(STORAGE_KEYS.settings))
  assert.equal(persisted.audioMode, 'transient')
  assert.equal(persisted.volume, 0.4)
  assert.equal(persisted.selectedRoutineId, 's2')
  assert.equal(persisted.engine, 'webaudio')

  const invalid = store.saveSettings({ engine: 'x' })
  assert.equal(invalid.engine, 'webaudio')
  assert.equal(invalid.audioMode, 'transient')
  assert.equal(invalid.volume, 0.4)
  assert.equal(invalid.selectedRoutineId, 's2')
})

test('E22 saveSettings persiste audioMode playback', () => {
  const storage = memory()
  const store = createStore(storage)
  const saved = store.saveSettings({ audioMode: 'playback' })
  assert.equal(saved.audioMode, 'playback')
  assert.equal(store.getSettings().audioMode, 'playback')
  const persisted = JSON.parse(storage.getItem(STORAGE_KEYS.settings))
  assert.equal(persisted.audioMode, 'playback')
})

test('B13 audioMode ambient se sanea a playback', () => {
  const storage = memory({
    [STORAGE_KEYS.settings]: JSON.stringify({
      audioMode: 'ambient',
      volume: 0.5,
      selectedRoutineId: 's1',
      engine: 'webaudio',
    }),
  })
  const store = createStore(storage)
  const settings = store.getSettings()
  assert.equal(settings.audioMode, 'playback')
  assert.equal(settings.volume, 0.5)
  assert.equal(settings.selectedRoutineId, 's1')
  const persisted = JSON.parse(storage.getItem(STORAGE_KEYS.settings))
  assert.equal(persisted.audioMode, 'playback')
})
