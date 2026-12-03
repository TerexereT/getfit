import { test } from 'node:test'
import assert from 'node:assert/strict'
import { META_KEY, ONBOARDING_KEY, STORAGE_KEYS, accountSpaceId, keysFor } from '../src/config.js'
import { createStore } from '../src/store.js'
import { listSessions, saveSession } from '../src/history.js'
import { GENERIC_PLAN, snapshotPlan } from '../src/plan.js'
import { seedFor } from '../src/routineConfig.js'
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
  copyProfileDomain,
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

test('migración: claves globales van a un perfil local sin semillas', () => {
  const routines = [{ id: 'r-old', name: 'Vieja', warmupSec: 10, jogSec: 20, walkSec: 30, blocks: 2, cooldownSec: null }]
  const history = [{ id: 'h-old', savedAt: 1, feel: 'comfortable', status: 'complete' }]
  const storage = memory({
    [STORAGE_KEYS.routines]: JSON.stringify(routines),
    [STORAGE_KEYS.history]: JSON.stringify(history),
  })
  const meta = migrateLegacyIfNeeded(storage)
  assert.equal(meta.activeUserId, 'local')
  assert.deepEqual(meta.users.map((user) => user.id), ['local'])
  assert.equal(meta.users[0].name, 'Mi perfil')
  const local = keysFor('local')
  assert.deepEqual(JSON.parse(storage.getItem(local.routines)), routines)
  assert.deepEqual(JSON.parse(storage.getItem(local.history)), history)
  assert.equal(storage.getItem(STORAGE_KEYS.routines), null)
  assert.equal(storage.getItem(STORAGE_KEYS.history), null)
  assert.equal(storage.getItem(local.routineConfig), null)
  assert.equal(storage.getItem(local.plan), null)
})

test('install limpio no crea perfiles', () => {
  const storage = memory()
  const meta = migrateLegacyIfNeeded(storage)
  assert.equal(meta.activeUserId, null)
  assert.deepEqual(meta.users, [])
  assert.deepEqual(loadMeta(storage), { activeUserId: null, users: [] })
  assert.deepEqual(JSON.parse(storage.getItem(ONBOARDING_KEY)), { seen: false })
  assert.equal(storage.getItem(keysFor('local').routineConfig), null)
  assert.equal(storage.getItem(keysFor('local').plan), null)
  assert.equal(storage.getItem(STORAGE_KEYS.routines), null)
  const again = migrateLegacyIfNeeded(storage)
  assert.deepEqual(again, { activeUserId: null, users: [] })
})

test('meta existente no se borra por el nombre del perfil', () => {
  const storage = memory({
    [META_KEY]: JSON.stringify({
      activeUserId: 'demo',
      users: [{ id: 'demo', name: 'Demo', updatedAt: 1, theme: 'lima' }],
    }),
    [keysFor('demo').routines]: JSON.stringify([{ id: 's1', name: 'Intervalos 30/90' }]),
  })
  const meta = migrateLegacyIfNeeded(storage)
  assert.equal(meta.activeUserId, 'demo')
  assert.deepEqual(meta.users.map((user) => user.id), ['demo'])
  assert.equal(JSON.parse(storage.getItem(keysFor('demo').routines))[0].id, 's1')
})

test('createUser recibe GENERIC_PLAN y cfg neutra, no el catálogo Armando', () => {
  const storage = memory()
  const created = createUser(storage, 'Ana')
  assert.equal(created.ok, true)
  assert.equal(created.user.id, 'ana')
  const keys = keysFor(created.user.id)
  assert.deepEqual(JSON.parse(storage.getItem(keys.routineConfig)), seedFor())
  const plan = JSON.parse(storage.getItem(keys.plan))
  assert.deepEqual(plan, JSON.parse(JSON.stringify(GENERIC_PLAN)))
  const names = [
    ...plan.strength.upper,
    ...plan.strength.lower.semana1,
    ...plan.strength.lower.semana2,
  ].map((item) => item.name)
  assert.ok(names.includes('Flexiones'))
  assert.ok(names.includes('Sentadilla'))
  assert.ok(names.includes('Plancha'))
  assert.equal(names.includes('Dominada asistida'), false)
  assert.equal(names.includes('Fondos en paralelas'), false)
  assert.equal(names.includes('Remo australiano'), false)
  const ids = [
    ...plan.strength.upper,
    ...plan.strength.lower.semana1,
    ...plan.strength.lower.semana2,
  ].map((item) => item.id)
  assert.equal(ids.includes('assisted-pullup'), false)
  assert.equal(ids.includes('pushup'), false)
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
  assert.deepEqual(again.users.map((user) => user.id), ['local'])
  assert.equal(again.users.filter((user) => user.id === 'local').length, 1)
  assert.deepEqual(JSON.parse(storage.getItem(keysFor('local').routines)), routines)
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
    planSnapshot: snapshotPlan(GENERIC_PLAN),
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
  const created = createUser(storage, 'Ana')
  const before = storage.getItem(META_KEY)
  const result = deleteUser(storage, created.user.id)
  assert.equal(result.ok, false)
  assert.ok(result.error)
  assert.equal(storage.getItem(META_KEY), before)
  assert.deepEqual(loadMeta(storage).users.map((user) => user.id), [created.user.id])
})

test('borrar otro perfil elimina solo sus claves', () => {
  const storage = memory()
  const armando = createUser(storage, 'Armando')
  const created = createUser(storage, 'Invitado')
  const keys = keysFor(created.user.id)
  storage.setItem(keys.history, JSON.stringify([{ id: 'h-other' }]))
  storage.setItem(keys.routines, JSON.stringify([{ id: 'r-other' }]))
  const armandoHistory = keysFor(armando.user.id).history
  storage.setItem(armandoHistory, JSON.stringify([{ id: 'h-keep' }]))
  const result = deleteUser(storage, created.user.id)
  assert.equal(result.ok, true)
  assert.equal(storage.getItem(keys.history), null)
  assert.equal(storage.getItem(keys.routines), null)
  assert.deepEqual(JSON.parse(storage.getItem(armandoHistory)), [{ id: 'h-keep' }])
  assert.equal(listUsers(storage).some((user) => user.id === created.user.id), false)
})

test('recrear un id de cuenta limpia el tombstone pendiente', () => {
  const storage = memory()
  const spaceId = setAccountContext(storage, 'uid-1')
  createUser(storage, 'Ana', {}, spaceId)
  createUser(storage, 'Beto', {}, spaceId)
  const removed = deleteUser(storage, 'ana', spaceId)
  assert.equal(removed.ok, true)
  assert.ok(listTombstones(storage, spaceId).some((row) => row.profile_id === 'ana'))
  const again = createUser(storage, 'Ana', {}, spaceId)
  assert.equal(again.ok, true)
  assert.equal(again.user.id, 'ana')
  assert.equal(listTombstones(storage, spaceId).some((row) => row.profile_id === 'ana'), false)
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
  createUser(storage, 'Armando')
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
  assert.equal(lima.user.isDefault, true)
  assert.equal('city' in lima.user, false)
  const rosa = createUser(storage, 'Beto', { theme: 'rosa', city: 'CABA', sex: 'm' })
  assert.equal(rosa.user.theme, 'rosa')
  assert.equal(rosa.user.city, 'CABA')
  assert.equal(rosa.user.sex, 'm')
  assert.equal('isDefault' in rosa.user, false)
  const fallback = createUser(storage, 'Cata', { theme: 'oceano' })
  assert.equal(fallback.user.theme, 'lima')
  const updated = updateProfile(storage, rosa.user.id, { theme: 'azul', city: '' })
  assert.equal(updated.ok, true)
  assert.equal(updated.user.theme, 'azul')
  assert.equal('city' in updated.user, false)
  const nameless = updateProfile(storage, lima.user.id, { name: '  ' })
  assert.equal(nameless.ok, false)
})

test('perfil externo guarda correo; el Default es el primero local', () => {
  const storage = memory()
  const local = createUser(storage, 'Casa')
  assert.equal(local.user.isDefault, true)
  const bad = createUser(storage, 'Invitado', { email: 'malo' })
  assert.equal(bad.ok, false)
  const ext = createUser(storage, 'Partner', { email: '  Partner@Mail.com ', theme: 'azul' })
  assert.equal(ext.ok, true)
  assert.equal(ext.user.email, 'partner@mail.com')
  assert.equal(ext.user.theme, 'azul')
  assert.equal('isDefault' in ext.user, false)
  assert.equal(listUsers(storage).find((user) => user.id === local.user.id).isDefault, true)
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

test('copyProfileDomain no pisa plan titular con GENERIC del guest', () => {
  const storage = memory()
  const src = keysFor('armando')
  const destKeep = keysFor('armando', accountSpaceId('uid-keep'))
  const destEmpty = keysFor('armando', accountSpaceId('uid-empty'))
  const titular = { version: 2, levels: [{ id: 9, jogSec: 12, walkSec: 40, blocks: 2, warmupSec: 60, maxJogSec: 30 }] }
  storage.setItem(src.plan, JSON.stringify(GENERIC_PLAN))
  storage.setItem(destKeep.plan, JSON.stringify(titular))
  copyProfileDomain(storage, src, destKeep)
  assert.deepEqual(JSON.parse(storage.getItem(destKeep.plan)), titular)
  copyProfileDomain(storage, src, destEmpty)
  assert.deepEqual(
    JSON.parse(storage.getItem(destEmpty.plan)),
    JSON.parse(JSON.stringify(GENERIC_PLAN)),
  )
})

test('entrar a una cuenta no borra el perfil sin cuenta del teléfono', () => {
  const storage = memory()
  const guest = createUser(storage, 'Mi perfil')
  assert.equal(guest.ok, true)
  const keys = keysFor(guest.user.id)
  storage.setItem(keys.routines, JSON.stringify([{ id: 'r1', name: 'Local' }]))
  storage.setItem(keys.history, JSON.stringify([{ id: 'h1' }]))
  setAccountContext(storage, 'uid-nueva')
  assert.equal(listUsers(storage).length, 0)
  setGuestContext(storage)
  const again = listUsers(storage)
  assert.deepEqual(again.map((user) => user.id), [guest.user.id])
  assert.equal(JSON.parse(storage.getItem(keys.routines)).length, 1)
  assert.equal(JSON.parse(storage.getItem(keys.history)).length, 1)
})
