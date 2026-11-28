import { test } from 'node:test'
import assert from 'node:assert/strict'
import { META_KEY, STORAGE_KEYS, accountSpaceId, keysFor } from '../src/config.js'
import { createStore } from '../src/store.js'
import { listSessions, saveSession } from '../src/history.js'
import { snapshotPlan, SEED_PLAN } from '../src/plan.js'
import {
  migrateLegacyIfNeeded,
  loadMeta,
  listUsers,
  createUser,
  deleteUser,
  setActiveUser,
  setAccountContext,
  setGuestContext,
  updateProfile,
  removeLocalProfile,
  listTombstones,
} from '../src/users.js'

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

function validRoutine(overrides = {}) {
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

test('keysFor namespacia sufijos de dominio y omite installSkip', () => {
  const keys = keysFor('armando')
  assert.equal(keys.routines, 'getfit.u.armando.routines.v1')
  assert.equal(keys.settings, 'getfit.u.armando.settings.v1')
  assert.equal(keys.plan, 'getfit.u.armando.plan.v1')
  assert.equal(keys.calendar, 'getfit.u.armando.calendar.v1')
  assert.equal(keys.history, 'getfit.u.armando.history.v1')
  assert.equal(keys.session, 'getfit.u.armando.session.v1')
  assert.equal(keys.live, 'getfit.u.armando.live.v1')
  assert.equal(keys.routineConfig, 'getfit.u.armando.routineConfig.v1')
  assert.equal(keys.gaps, 'getfit.u.armando.gaps.v1')
  assert.equal(keys.spoter, 'getfit.u.armando.spoter.v1')
  assert.equal('installSkip' in keys, false)
})

test('migración: claves globales van a armando y se crea novia', () => {
  const routines = [{ id: 'r-old', name: 'Vieja', warmupSec: 10, jogSec: 20, walkSec: 30, blocks: 2, cooldownSec: null }]
  const history = [{ id: 'h-old', savedAt: 1, feel: 'comfortable', status: 'complete' }]
  const storage = memory({
    [STORAGE_KEYS.routines]: JSON.stringify(routines),
    [STORAGE_KEYS.history]: JSON.stringify(history),
  })
  const meta = migrateLegacyIfNeeded(storage)
  assert.equal(meta.activeUserId, 'armando')
  assert.deepEqual(meta.users.map((user) => user.id), ['armando', 'novia'])
  assert.equal(meta.users.find((user) => user.id === 'armando').name, 'Armando')
  assert.equal(meta.users.find((user) => user.id === 'novia').name, 'Novia')
  const armando = keysFor('armando')
  assert.deepEqual(JSON.parse(storage.getItem(armando.routines)), routines)
  assert.deepEqual(JSON.parse(storage.getItem(armando.history)), history)
  assert.equal(storage.getItem(STORAGE_KEYS.routines), null)
  assert.equal(storage.getItem(STORAGE_KEYS.history), null)
  assert.equal(storage.getItem(keysFor('novia').history), null)
  assert.deepEqual(listSessions(storage, keysFor('novia')), [])
})

test('migración: storage vacío solo crea armando', () => {
  const storage = memory()
  const meta = migrateLegacyIfNeeded(storage)
  assert.equal(meta.activeUserId, 'armando')
  assert.deepEqual(meta.users.map((user) => user.id), ['armando'])
  assert.equal(meta.users.some((user) => user.id === 'novia'), false)
  assert.equal(storage.getItem(STORAGE_KEYS.routines), null)
  assert.equal(storage.getItem(keysFor('armando').routines), null)
})

test('re-migración: meta existente no copia residual ni duplica armando', () => {
  const routines = [{ id: 'r-old', name: 'Original' }]
  const storage = memory({
    [STORAGE_KEYS.routines]: JSON.stringify(routines),
    [STORAGE_KEYS.history]: JSON.stringify([{ id: 'h-old' }]),
  })
  migrateLegacyIfNeeded(storage)
  storage.setItem(STORAGE_KEYS.routines, JSON.stringify([{ id: 'r-residual' }]))
  const again = migrateLegacyIfNeeded(storage)
  assert.deepEqual(again.users.map((user) => user.id), ['armando', 'novia'])
  assert.equal(again.users.filter((user) => user.id === 'armando').length, 1)
  assert.deepEqual(JSON.parse(storage.getItem(keysFor('armando').routines)), routines)
  assert.deepEqual(JSON.parse(storage.getItem(STORAGE_KEYS.routines)), [{ id: 'r-residual' }])
})

test('aislamiento: rutina e historial de A no se ven en B', () => {
  const storage = memory()
  const createdA = createUser(storage, 'Ana')
  const createdB = createUser(storage, 'Beto')
  assert.equal(createdA.ok, true)
  assert.equal(createdB.ok, true)
  const keysA = keysFor(createdA.user.id)
  const keysB = keysFor(createdB.user.id)
  const storeA = createStore(storage, keysA)
  const made = storeA.create(validRoutine({ name: 'Rutina A' }))
  assert.equal(made.ok, true)
  saveSession(storage, {
    planSnapshot: snapshotPlan(SEED_PLAN),
    levelId: 1,
    cardio: { actualJogMs: 1000 },
    strength: [],
    feel: 'comfortable',
    discomfort: false,
    status: 'complete',
  }, keysA)
  const storeB = createStore(storage, keysB)
  assert.equal(storeB.list().some((routine) => routine.id === made.routine.id), false)
  assert.equal(storeB.list().some((routine) => routine.name === 'Rutina A'), false)
  assert.equal(listSessions(storage, keysB).length, 0)
  assert.equal(listSessions(storage, keysA).length, 1)
})

test('borrar el último perfil no toca storage', () => {
  const storage = memory()
  migrateLegacyIfNeeded(storage)
  const before = storage.getItem(META_KEY)
  const result = deleteUser(storage, 'armando')
  assert.equal(result.ok, false)
  assert.ok(result.error)
  assert.equal(storage.getItem(META_KEY), before)
  assert.deepEqual(loadMeta(storage).users.map((user) => user.id), ['armando'])
})

test('borrar otro perfil elimina solo sus claves', () => {
  const storage = memory()
  migrateLegacyIfNeeded(storage)
  const created = createUser(storage, 'Invitado')
  const keys = keysFor(created.user.id)
  storage.setItem(keys.history, JSON.stringify([{ id: 'h-other' }]))
  storage.setItem(keys.routines, JSON.stringify([{ id: 'r-other' }]))
  const armandoHistory = keysFor('armando').history
  storage.setItem(armandoHistory, JSON.stringify([{ id: 'h-keep' }]))
  const result = deleteUser(storage, created.user.id)
  assert.equal(result.ok, true)
  assert.equal(storage.getItem(keys.history), null)
  assert.equal(storage.getItem(keys.routines), null)
  assert.deepEqual(JSON.parse(storage.getItem(armandoHistory)), [{ id: 'h-keep' }])
  assert.equal(listUsers(storage).some((user) => user.id === created.user.id), false)
})

test('el nombre se puede repetir; el id no', () => {
  const storage = memory()
  const first = createUser(storage, 'Armando')
  const second = createUser(storage, 'Armando')
  assert.equal(first.ok, true)
  assert.equal(second.ok, true)
  assert.equal(first.user.name, 'Armando')
  assert.equal(second.user.name, 'Armando')
  assert.notEqual(first.user.id, second.user.id)
  assert.equal(listUsers(storage).filter((user) => user.id === first.user.id).length, 1)
})

test('setActiveUser cambia el activo y rechaza ids desconocidos', () => {
  const storage = memory()
  migrateLegacyIfNeeded(storage)
  createUser(storage, 'Novia')
  const ok = setActiveUser(storage, 'novia')
  assert.equal(ok.ok, true)
  assert.equal(loadMeta(storage).activeUserId, 'novia')
  const missing = setActiveUser(storage, 'nadie')
  assert.equal(missing.ok, false)
  assert.equal(loadMeta(storage).activeUserId, 'novia')
})

test('perfil guarda theme lima por defecto; city/sex opcionales; nombre requerido', () => {
  const storage = memory()
  const empty = createUser(storage, '   ')
  assert.equal(empty.ok, false)
  const lima = createUser(storage, 'Ana')
  assert.equal(lima.ok, true)
  assert.equal(lima.user.theme, 'lima')
  assert.equal('city' in lima.user, false)
  const rosa = createUser(storage, 'Beto', { theme: 'rosa', city: 'CABA', sex: 'm' })
  assert.equal(rosa.user.theme, 'rosa')
  assert.equal(rosa.user.city, 'CABA')
  assert.equal(rosa.user.sex, 'm')
  const fallback = createUser(storage, 'Cata', { theme: 'oceano' })
  assert.equal(fallback.user.theme, 'lima')
  const updated = updateProfile(storage, rosa.user.id, { theme: 'azul', city: '' })
  assert.equal(updated.ok, true)
  assert.equal(updated.user.theme, 'azul')
  assert.equal('city' in updated.user, false)
  const nameless = updateProfile(storage, lima.user.id, { name: '  ' })
  assert.equal(nameless.ok, false)
})

test('removeLocalProfile no escribe tombstone', () => {
  const storage = memory()
  setAccountContext(storage, 'uid-1')
  createUser(storage, 'Armando')
  createUser(storage, 'Michelle')
  const result = removeLocalProfile(storage, 'michelle')
  assert.equal(result.ok, true)
  assert.equal(listUsers(storage).some((user) => user.id === 'michelle'), false)
  assert.equal(listTombstones(storage).length, 0)
})

test('pending de cuenta se oculta al volver a invitados', () => {
  const storage = memory()
  createUser(storage, 'Invitado')
  assert.deepEqual(listUsers(storage).map((user) => user.id), ['invitado'])
  setAccountContext(storage, 'uid-1')
  createUser(storage, 'Armando')
  assert.equal(accountSpaceId('uid-1'), 'acct.uid-1')
  assert.deepEqual(listUsers(storage).map((user) => user.id), ['armando'])
  assert.equal(keysFor('armando', accountSpaceId('uid-1')).history.includes('acct.uid-1'), true)
  setGuestContext(storage)
  assert.deepEqual(listUsers(storage).map((user) => user.id), ['invitado'])
  assert.equal(loadMeta(storage).users.some((user) => user.id === 'armando'), false)
})
