import { test } from 'node:test'
import assert from 'node:assert/strict'
import { accessState, nextActiveWeekId, trainingState, weekHasRoutineDay } from '../src/appState.js'

const base = {
  signedIn: false,
  accountSpace: false,
  pull: 'ok',
  profiles: [],
  activeId: null,
  guestImportable: false,
  importDismissed: false,
  bootResolved: true,
  authBusy: false,
}

test('acceso: sin cuenta, boot resuelto', () => {
  assert.equal(accessState(base), 'acceso')
})

test('entrar o registrar pasa a cargando', () => {
  assert.equal(accessState({ ...base, authBusy: true }), 'cargando')
  assert.equal(accessState({ ...base, bootResolved: false, pull: 'pending' }), 'cargando')
})

test('pull ok con perfiles entra a la app sin elegir si hay activo o uno solo', () => {
  assert.equal(accessState({
    ...base,
    signedIn: true,
    accountSpace: true,
    pull: 'ok',
    profiles: [{ id: 'ana' }],
  }), 'app')
  assert.equal(accessState({
    ...base,
    signedIn: true,
    accountSpace: true,
    profiles: [{ id: 'ana' }, { id: 'leo' }],
    activeId: 'leo',
  }), 'app')
})

test('más de un perfil sin activo pide elegir', () => {
  assert.equal(accessState({
    ...base,
    signedIn: true,
    accountSpace: true,
    profiles: [{ id: 'ana' }, { id: 'leo' }],
    activeId: null,
  }), 'elegir-perfil')
  assert.equal(accessState({
    ...base,
    signedIn: true,
    accountSpace: true,
    profiles: [{ id: 'ana' }, { id: 'leo' }],
    activeId: 'nadie',
  }), 'elegir-perfil')
})

test('con perfiles locales no espera la red', () => {
  assert.equal(accessState({
    ...base,
    signedIn: true,
    accountSpace: true,
    pull: 'pending',
    profiles: [{ id: 'ana' }],
    bootResolved: false,
  }), 'app')
  assert.equal(accessState({
    ...base,
    signedIn: false,
    accountSpace: true,
    pull: 'failed',
    profiles: [{ id: 'ana' }],
    activeId: 'ana',
  }), 'app')
})

test('sin perfiles locales no hay crear-perfil hasta un pull ok', () => {
  const empty = {
    ...base,
    signedIn: true,
    accountSpace: true,
    profiles: [],
  }
  assert.equal(accessState({ ...empty, pull: 'pending' }), 'cargando')
  assert.equal(accessState({ ...empty, pull: 'failed' }), 'sin-conexion')
  assert.equal(accessState({ ...empty, pull: 'ok' }), 'crear-perfil')
})

test('primer ingreso sin red y sin perfiles locales es sin-conexion', () => {
  assert.equal(accessState({
    ...base,
    signedIn: false,
    accountSpace: true,
    pull: 'failed',
    profiles: [],
  }), 'sin-conexion')
})

test('reintentar desde sin-conexion vuelve a cargando', () => {
  assert.equal(accessState({
    ...base,
    signedIn: true,
    accountSpace: true,
    pull: 'pending',
    profiles: [],
  }), 'cargando')
})

test('cuenta sin perfiles e importables ofrece importar; descartar pasa a crear-perfil', () => {
  const row = {
    ...base,
    signedIn: true,
    accountSpace: true,
    pull: 'ok',
    profiles: [],
    guestImportable: true,
  }
  assert.equal(accessState(row), 'importar')
  assert.equal(accessState({ ...row, importDismissed: true }), 'crear-perfil')
  assert.equal(accessState({ ...row, pull: 'failed' }), 'sin-conexion')
  assert.equal(accessState({ ...row, pull: 'pending' }), 'cargando')
})

test('salir o sesión inválida vuelve a acceso', () => {
  assert.equal(accessState({
    ...base,
    signedIn: false,
    accountSpace: false,
    pull: 'ok',
    profiles: [{ id: 'ana' }],
  }), 'acceso')
  assert.equal(accessState({
    ...base,
    signedIn: false,
    accountSpace: false,
    pull: 'failed',
  }), 'acceso')
})

test('entrenamiento: vacío, plantilla sin semana, semana lista y salida', () => {
  assert.equal(trainingState({ routines: [], week: null, sessionOpen: false }), 'sin-rutinas')
  assert.equal(trainingState({
    routines: [{ id: 's1' }],
    week: null,
    sessionOpen: false,
  }), 'sin-semana')
  assert.equal(trainingState({
    routines: [{ id: 's1' }],
    week: { id: 'w-seed', assignments: {} },
    sessionOpen: false,
  }), 'sin-semana')
  assert.equal(weekHasRoutineDay({ assignments: { 1: 'fantasma' } }, ['s1']), false)
  assert.equal(trainingState({
    routines: [{ id: 's1' }],
    week: { id: 'w1', assignments: { 1: 'fantasma' } },
    sessionOpen: false,
  }), 'sin-semana')
  assert.equal(trainingState({
    routines: [{ id: 's1' }],
    week: { id: 'w1', assignments: { 1: 's1' } },
    sessionOpen: false,
  }), 'listo')
  assert.equal(trainingState({
    routines: [{ id: 's1' }],
    week: { id: 'w1', assignments: { 1: 's1' } },
    sessionOpen: true,
  }), 'en-salida')
})

test('semana nueva queda activa si la actual no tiene días', () => {
  const vacia = { weeks: [{ id: 'w-seed', assignments: {} }], activeWeekId: 'w-seed' }
  assert.equal(nextActiveWeekId(vacia, 'w-2', ['s1']), 'w-2')
  assert.equal(nextActiveWeekId({ weeks: [], activeWeekId: null }, 'w-2', ['s1']), 'w-2')
  const conDias = {
    weeks: [{ id: 'w1', assignments: { 1: 's1' } }],
    activeWeekId: 'w1',
  }
  assert.equal(nextActiveWeekId(conDias, 'w-2', ['s1']), 'w1')
})
