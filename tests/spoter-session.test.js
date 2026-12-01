import { test } from 'node:test'
import assert from 'node:assert/strict'
import { keysFor, STORAGE_KEYS } from '../src/config.js'
import { snapshotPlan } from '../src/plan.js'
import { confirmSet, createStrengthState, omitExercise, setsDone } from '../src/strength.js'
import { listSessions, saveSession } from '../src/history.js'
import {
  broSessionPayload,
  createBroStrength,
  joinSpoterMidSession,
  personExerciseIndex,
  resolveSpoterSaveBroId,
} from '../src/spoterSession.js'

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

function threePlan() {
  return snapshotPlan({
    levelId: 2,
    legsWeek: 1,
    strength: {
      upper: [
        { id: 'a', name: 'A', sets: 3, repsMin: 5, repsMax: 5, restSec: 60 },
        { id: 'b', name: 'B', sets: 2, repsMin: 5, repsMax: 5, restSec: 60 },
        { id: 'c', name: 'C', sets: 2, repsMin: 5, repsMax: 5, restSec: 60 },
      ],
      lower: { semana1: [], semana2: [] },
    },
  })
}

function emptyClock() {
  return { running: false, setStartedAt: null, restEndsAt: null, deadStartedAt: null, marks: [] }
}

test('14 createBroStrength + confirmSet deja estados independientes', () => {
  const plan = threePlan()
  const owner = createStrengthState({ planSnapshot: plan, legsWeek: 1 })
  const bro = createBroStrength({ planSnapshot: plan, legsWeek: 1, broId: 'bro' })
  assert.equal(owner.exercises.length, 3)
  assert.equal(bro.state.exercises.length, 3)
  assert.equal(bro.broId, 'bro')
  assert.equal(bro.startIndex, 0)
  const ownerAfter = confirmSet(owner, 'a')
  const broAfter = confirmSet(bro.state, 'a')
  assert.equal(owner.exercises[0].sets.length, 0)
  assert.equal(bro.state.exercises[0].sets.length, 0)
  assert.equal(ownerAfter.exercises[0].sets.length, 1)
  assert.equal(broAfter.exercises[0].sets.length, 1)
  assert.equal(ownerAfter.exercises[0].sets[0].reps, 5)
  assert.notEqual(ownerAfter.exercises[0].sets[0], broAfter.exercises[0].sets[0])
})

test('15 broSessionPayload filtra marks y saveSession escribe en el perfil del partner', () => {
  const plan = threePlan()
  let bro = createBroStrength({ planSnapshot: plan, legsWeek: 1, broId: 'bro' })
  bro = { ...bro, state: confirmSet(confirmSet(bro.state, 'a', null, {
    startedAt: 1_000,
    now: 9_000,
  }), 'a', null, {
    startedAt: 10_000,
    now: 16_000,
  }) }
  const marks = [
    { who: 'owner', kind: 'set', sec: 12 },
    { who: 'bro', kind: 'set', sec: 8 },
    { who: 'bro', kind: 'set', sec: 6 },
    { who: 'dead', kind: 'dead', sec: 4 },
  ]
  const payload = broSessionPayload({
    bro,
    planSnapshot: plan,
    startedAt: 1_000,
    endedAt: 20_000,
    marks,
  })
  assert.ok(payload)
  assert.equal(payload.cardio.mode, 'strength-only')
  assert.equal(payload.feel, 'comfortable')
  assert.equal(payload.discomfort, false)
  assert.equal(payload.levelId, 2)
  assert.equal(payload.legsWeek, 1)
  assert.equal(payload.strength.reduce((n, row) => n + row.sets.length, 0), 2)
  assert.deepEqual(payload.spoterMarks, [
    { who: 'bro', kind: 'set', sec: 8 },
    { who: 'bro', kind: 'set', sec: 6 },
  ])
  const storage = memory()
  const broKeys = keysFor('bro')
  saveSession(storage, payload, broKeys)
  assert.equal(listSessions(storage, STORAGE_KEYS).length, 0)
  assert.equal(listSessions(storage, keysFor('owner')).length, 0)
  const saved = listSessions(storage, broKeys)
  assert.equal(saved.length, 1)
  assert.equal(saved[0].cardio.mode, 'strength-only')
  assert.equal(saved[0].strength[0].sets.length, 2)
  assert.equal(saved[0].spoterMarks.length, 2)
  assert.equal(saved[0].spoterMarks.every((mark) => mark.who === 'bro'), true)
})

test('16 joinSpoterMidSession siembra marks del dueño y conserva el descanso', () => {
  const plan = threePlan()
  let strength = createStrengthState({ planSnapshot: plan, legsWeek: 1 })
  strength = confirmSet(strength, 'a', null, { startedAt: 1_000, now: 4_000 })
  strength = confirmSet(strength, 'a', null, { startedAt: 5_000, now: 11_000 })
  const rest = { startedAt: 11_000, endsAt: 50_000, endedAt: null }
  const frozenRest = structuredClone(rest)
  const frozenStrength = structuredClone(strength)
  const result = joinSpoterMidSession({
    strength,
    rest,
    ownerId: 'owner',
    broId: 'bro',
    focusIndex: 1,
    planSnapshot: plan,
    legsWeek: 1,
    now: 20_000,
  })
  assert.ok(result)
  assert.equal(result.endSoloRest, true)
  assert.equal(result.bro.startIndex, 1)
  assert.equal(result.bro.broId, 'bro')
  assert.equal(result.spoter.nextId, 'owner')
  assert.deepEqual(result.spoter.owner.marks, [
    { who: 'owner', kind: 'set', sec: 3 },
    { who: 'owner', kind: 'set', sec: 6 },
  ])
  assert.equal(result.spoter.owner.restEndsAt, 50_000)
  assert.deepEqual(result.spoter.bro, emptyClock())
  assert.deepEqual(result.spoter._dead, emptyClock())
  assert.deepEqual(rest, frozenRest)
  assert.deepEqual(strength, frozenStrength)
})

test('17 personExerciseIndex con startIndex saltea el anterior vacío', () => {
  const state = createStrengthState({ planSnapshot: threePlan(), legsWeek: 1 })
  assert.equal(state.exercises[0].sets.length, 0)
  assert.equal(personExerciseIndex(state, 1), 1)
  assert.notEqual(personExerciseIndex(state, 1), 0)
})

test('error 4 joinSpoterMidSession sin partner válido no cambia el estado', () => {
  const plan = threePlan()
  let strength = createStrengthState({ planSnapshot: plan, legsWeek: 1 })
  strength = confirmSet(strength, 'a')
  const rest = { startedAt: 1, endsAt: 9_000, endedAt: null }
  const beforeStrength = structuredClone(strength)
  const beforeRest = structuredClone(rest)
  const args = {
    strength,
    rest,
    ownerId: 'owner',
    focusIndex: 0,
    planSnapshot: plan,
    legsWeek: 1,
    now: 2_000,
  }
  assert.equal(joinSpoterMidSession({ ...args, broId: null }), null)
  assert.equal(joinSpoterMidSession({ ...args, broId: 'owner' }), null)
  assert.deepEqual(strength, beforeStrength)
  assert.deepEqual(rest, beforeRest)
})

test('error 6 broSessionPayload sin series contadas es null', () => {
  const plan = threePlan()
  const bro = createBroStrength({ planSnapshot: plan, legsWeek: 1, broId: 'bro' })
  assert.equal(countedEmpty(bro), true)
  assert.equal(broSessionPayload({
    bro,
    planSnapshot: plan,
    startedAt: 1,
    endedAt: 2,
    marks: [{ who: 'bro', kind: 'set', sec: 3 }],
  }), null)
})

function countedEmpty(bro) {
  return bro.state.exercises.every((exercise) => exercise.sets.length === 0 && !exercise.omitted)
}

test('save: cfg.broId distinto de live.bro.broId no escribe series de A en perfil B', () => {
  const plan = threePlan()
  let bro = createBroStrength({ planSnapshot: plan, legsWeek: 1, broId: 'A' })
  bro = { ...bro, state: confirmSet(bro.state, 'a') }
  const users = [{ id: 'A' }, { id: 'B' }]
  const dest = resolveSpoterSaveBroId({
    cfg: { on: true, broCanSave: true, broId: 'B' },
    bro,
    users,
  })
  assert.equal(dest, null)
  const payload = broSessionPayload({
    bro,
    planSnapshot: plan,
    startedAt: 1,
    endedAt: 2,
    marks: [{ who: 'A', kind: 'set', sec: 8 }],
  })
  assert.ok(payload)
  const storage = memory()
  if (dest) saveSession(storage, payload, keysFor(dest))
  assert.equal(listSessions(storage, keysFor('B')).length, 0)
  assert.equal(listSessions(storage, keysFor('A')).length, 0)
  const aligned = resolveSpoterSaveBroId({
    cfg: { on: true, broCanSave: true, broId: 'A' },
    bro,
    users,
  })
  assert.equal(aligned, 'A')
  saveSession(storage, payload, keysFor(aligned))
  assert.equal(listSessions(storage, keysFor('A')).length, 1)
  assert.equal(listSessions(storage, keysFor('B')).length, 0)
})

test('n/N del tablero es setsDone del ejercicio actual, no marks acumulados', () => {
  const plan = threePlan()
  let bro = createBroStrength({ planSnapshot: plan, legsWeek: 1, broId: 'bro' })
  for (let i = 0; i < 3; i += 1) {
    bro = { ...bro, state: confirmSet(bro.state, 'a') }
  }
  assert.equal(personExerciseIndex(bro.state, 0), 1)
  const current = bro.state.exercises[1]
  assert.equal(setsDone(current), 0)
  assert.equal(current.prescribedSets, 2)
  const marks = 3
  const n = Math.min(setsDone(current) + 1, current.prescribedSets)
  assert.equal(n, 1)
  assert.notEqual(n, marks + 1)
})

test('borde 8 personExerciseIndex es -1 si desde startIndex está todo hecho', () => {
  const plan = threePlan()
  let state = createStrengthState({ planSnapshot: plan, legsWeek: 1 })
  state = omitExercise(state, 'b')
  state = omitExercise(state, 'c')
  assert.equal(state.exercises[0].sets.length, 0)
  assert.equal(personExerciseIndex(state, 1), -1)
})
