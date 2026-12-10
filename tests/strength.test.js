import { test } from 'node:test'
import assert from 'node:assert/strict'
import { snapshotPlan } from '../src/plan.js'
import { SEED_PLAN } from './fixtures/plan-completo.js'
import {
  createStrengthState,
  ownedExercisesOf,
  bumpReps,
  confirmSet,
  editSet,
  undoLastSet,
  omitExercise,
  setVariant,
  setEccentrics,
  countedStrength,
  isExerciseComplete,
  currentExerciseIndex,
  setsDone,
  attachRest,
  REST_TAIL_MS,
  restClosedAt,
  restNextSetAt,
  restNextUp,
  variantLabel,
} from '../src/strength.js'

const FETCHED = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()

function exercise(state, id) {
  return state.exercises.find((item) => item.id === id)
}

function setList(state, id) {
  return exercise(state, id).sets.map(({ setIndex, reps }) => ({ setIndex, reps }))
}

test('stepper inicial usa reps prescritas del catálogo, no ceros', () => {
  const state = createStrengthState({ planSnapshot: snapshotPlan(SEED_PLAN), legsWeek: 1 })
  const pushup = exercise(state, 'pushup')
  assert.equal(pushup.currentReps, SEED_PLAN.strength.upper.find((item) => item.id === 'pushup').repsMin)
  assert.equal(pushup.sets.length, 0)
  const lunge = exercise(state, 'reverse-lunge')
  assert.equal(lunge.currentRepsL, 5)
  assert.equal(lunge.currentRepsR, 5)
})

test('createStrengthState copia exerciseRef del catálogo a la sesión', () => {
  const catalog = structuredClone(SEED_PLAN.strength)
  const ref = {
    schema: 'getfit.exerciseRef.v1',
    localId: 'assisted-pullup',
    localName: 'Dominada asistida',
    canonicalName: 'assisted pull-up',
    providers: {},
  }
  catalog.upper = catalog.upper.map((item) => (
    item.id === 'assisted-pullup' ? { ...item, exerciseRef: ref } : item
  ))
  const state = createStrengthState({ catalog, legsWeek: 1 })
  assert.deepEqual(exercise(state, 'assisted-pullup').exerciseRef, ref)
  assert.equal(exercise(state, 'pushup').exerciseRef, undefined)
})

test('createStrengthState copia helpSummary del catálogo a la sesión', () => {
  const catalog = structuredClone(SEED_PLAN.strength)
  const summary = {
    schema: 'getfit.helpSummary.v1',
    name: 'Push Up',
    overview: 'Builds pushing strength.',
    howTo: ['Hands under shoulders'],
    fetchedAt: FETCHED,
    providerId: 'Push_Up',
  }
  catalog.upper = catalog.upper.map((item) => (
    item.id === 'pushup' ? { ...item, helpSummary: summary } : item
  ))
  const state = createStrengthState({ catalog, legsWeek: 1 })
  assert.deepEqual(exercise(state, 'pushup').helpSummary, summary)
  assert.equal(exercise(state, 'assisted-pullup').helpSummary, undefined)
})

test('ids del estado coinciden con SEED_PLAN.strength (sin duplicar catálogo)', () => {
  const state = createStrengthState({ catalog: SEED_PLAN.strength, legsWeek: 1 })
  assert.deepEqual(
    state.exercises.filter((item) => item.group === 'upper').map((item) => item.id),
    SEED_PLAN.strength.upper.map((item) => item.id),
  )
  assert.deepEqual(
    state.exercises.filter((item) => item.group === 'lower').map((item) => item.id),
    SEED_PLAN.strength.lower.semana1.map((item) => item.id),
  )
})

test('E4 zancada 5 izq / 4 der son series distintas y no suman un lado', () => {
  let state = createStrengthState({ planSnapshot: snapshotPlan(SEED_PLAN), legsWeek: 1 })
  const origin = state
  state = confirmSet(state, 'reverse-lunge', 'L')
  state = bumpReps(state, 'reverse-lunge', -1, 'R')
  state = confirmSet(state, 'reverse-lunge', 'R')
  const sets = exercise(state, 'reverse-lunge').sets
  const left = sets.filter((set) => set.side === 'L')
  const right = sets.filter((set) => set.side === 'R')
  assert.equal(left.length, 1)
  assert.equal(right.length, 1)
  assert.equal(left[0].reps, 5)
  assert.equal(right[0].reps, 4)
  assert.equal(left[0].reps + right[0].reps, 9)
  assert.equal(sets.some((set) => set.reps === 9), false)
  assert.equal(left[0].setIndex === right[0].setIndex, false)
  assert.equal(origin.exercises.find((item) => item.id === 'reverse-lunge').sets.length, 0)
})

test('E6 confirmSet×3 reps 5,4,5 en flexiones conserva series distintas', () => {
  let state = createStrengthState({ planSnapshot: snapshotPlan(SEED_PLAN), legsWeek: 1 })
  state = bumpReps(state, 'pushup', -1)
  state = confirmSet(state, 'pushup')
  state = bumpReps(state, 'pushup', -1)
  state = confirmSet(state, 'pushup')
  state = bumpReps(state, 'pushup', 1)
  state = confirmSet(state, 'pushup')
  assert.deepEqual(setList(state, 'pushup'), [
    { setIndex: 1, reps: 5 },
    { setIndex: 2, reps: 4 },
    { setIndex: 3, reps: 5 },
  ])
  const counted = countedStrength(state).find((item) => item.exerciseId === 'pushup')
  assert.deepEqual(
    counted.sets.map(({ setIndex, reps }) => ({ setIndex, reps })),
    [
      { setIndex: 1, reps: 5 },
      { setIndex: 2, reps: 4 },
      { setIndex: 3, reps: 5 },
    ],
  )
})

test('bumpReps no baja de 0 y no muta el estado anterior', () => {
  const start = createStrengthState({ catalog: SEED_PLAN.strength, legsWeek: 1 })
  const before = exercise(start, 'pushup').currentReps
  const bumped = bumpReps(start, 'pushup', -100)
  assert.equal(exercise(start, 'pushup').currentReps, before)
  assert.equal(exercise(bumped, 'pushup').currentReps, 0)
  assert.notEqual(start, bumped)
})

test('editSet, undoLastSet y omitExercise son puros', () => {
  let state = createStrengthState({ catalog: SEED_PLAN.strength, legsWeek: 1 })
  state = confirmSet(state, 'pushup')
  state = confirmSet(state, 'pushup')
  const two = state
  state = editSet(state, 'pushup', 1, { reps: 8, variant: 'incline' })
  assert.equal(exercise(two, 'pushup').sets[0].reps, 6)
  assert.equal(exercise(state, 'pushup').sets[0].reps, 8)
  assert.equal(exercise(state, 'pushup').sets[0].variant, 'incline')
  const undone = undoLastSet(state, 'pushup')
  assert.equal(exercise(state, 'pushup').sets.length, 2)
  assert.equal(exercise(undone, 'pushup').sets.length, 1)
  const omitted = omitExercise(undone, 'dips')
  assert.equal(exercise(undone, 'dips').omitted, false)
  assert.equal(exercise(omitted, 'dips').omitted, true)
  assert.equal(countedStrength(omitted).some((item) => item.exerciseId === 'dips' && item.omitted === true), true)
})

test('isExerciseComplete y currentExerciseIndex avanzan por series prescritas', () => {
  let state = createStrengthState({ catalog: SEED_PLAN.strength, legsWeek: 1 })
  assert.equal(currentExerciseIndex(state), 0)
  assert.equal(isExerciseComplete(exercise(state, 'assisted-pullup')), false)
  state = confirmSet(state, 'assisted-pullup')
  state = confirmSet(state, 'assisted-pullup')
  state = confirmSet(state, 'assisted-pullup')
  assert.equal(isExerciseComplete(exercise(state, 'assisted-pullup')), true)
  assert.equal(currentExerciseIndex(state), 1)
  state = omitExercise(state, 'dips')
  assert.equal(currentExerciseIndex(state), 2)
  let lunge = createStrengthState({ catalog: SEED_PLAN.strength, legsWeek: 1 })
  lunge = confirmSet(lunge, 'reverse-lunge', 'L')
  assert.equal(setsDone(exercise(lunge, 'reverse-lunge'), 'L'), 1)
  assert.equal(isExerciseComplete(exercise(lunge, 'reverse-lunge')), false)
  lunge = confirmSet(lunge, 'reverse-lunge', 'R')
  assert.equal(isExerciseComplete(exercise(lunge, 'reverse-lunge')), true)
})

test('confirmSet sin clock no pone startedAt ni endedAt', () => {
  let state = createStrengthState({ catalog: SEED_PLAN.strength, legsWeek: 1 })
  state = confirmSet(state, 'pushup')
  const set = exercise(state, 'pushup').sets[0]
  assert.equal('startedAt' in set, false)
  assert.equal('endedAt' in set, false)
  const counted = countedStrength(state).find((item) => item.exerciseId === 'pushup')
  assert.equal('startedAt' in counted.sets[0], false)
  assert.equal('endedAt' in counted.sets[0], false)
})

test('confirmSet con clock y editSet de reps no reescribe fechas', () => {
  let state = createStrengthState({ catalog: SEED_PLAN.strength, legsWeek: 1 })
  state = confirmSet(state, 'pushup', undefined, { startedAt: 1000, now: 2500 })
  const origin = state
  const set = exercise(state, 'pushup').sets[0]
  assert.equal(set.startedAt, 1000)
  assert.equal(set.endedAt, 2500)
  state = editSet(state, 'pushup', 1, { reps: 9, variant: 'incline' })
  assert.equal(exercise(origin, 'pushup').sets[0].startedAt, 1000)
  assert.equal(exercise(origin, 'pushup').sets[0].reps, 6)
  assert.equal(exercise(state, 'pushup').sets[0].reps, 9)
  assert.equal(exercise(state, 'pushup').sets[0].variant, 'incline')
  assert.equal(exercise(state, 'pushup').sets[0].startedAt, 1000)
  assert.equal(exercise(state, 'pushup').sets[0].endedAt, 2500)
  const counted = countedStrength(state).find((item) => item.exerciseId === 'pushup')
  assert.equal(counted.sets[0].startedAt, 1000)
  assert.equal(counted.sets[0].endedAt, 2500)
})

test('descanso completo dura endsAt-startedAt; skip a 20s no guarda 90; cola 500 no suma', () => {
  const startedAt = 10_000
  const endsAt = startedAt + 90_000
  assert.equal(restClosedAt({ endsAt, now: endsAt + 12, skipped: false }) - startedAt, 90_000)
  assert.equal(restNextSetAt({ endsAt, now: endsAt, skipped: false }) - endsAt, REST_TAIL_MS)
  const skipNow = startedAt + 20_000
  assert.equal(restClosedAt({ endsAt, now: skipNow, skipped: true }) - startedAt, 20_000)
  assert.equal(restNextSetAt({ endsAt, now: skipNow, skipped: true }), skipNow)
  let state = createStrengthState({ catalog: SEED_PLAN.strength, legsWeek: 1 })
  state = confirmSet(state, 'pushup', undefined, { startedAt: 1000, now: 4000 })
  const skipped = attachRest(state, 'pushup', { startedAt: 4000, endedAt: 24_000 })
  const skipSet = countedStrength(skipped).find((item) => item.exerciseId === 'pushup').sets[0]
  assert.equal(skipSet.endedAt - skipSet.startedAt, 3000)
  assert.equal(skipSet.rest.endedAt - skipSet.rest.startedAt, 20_000)
  const full = attachRest(state, 'pushup', { startedAt: 4000, endedAt: 94_000 })
  const fullSet = countedStrength(full).find((item) => item.exerciseId === 'pushup').sets[0]
  assert.equal(fullSet.rest.endedAt - fullSet.rest.startedAt, 90_000)
  assert.equal(exercise(state, 'pushup').sets[0].rest, undefined)
})

test('restNextUp: 2 de 3 series hechas → siguiente serie', () => {
  const state = {
    legsWeek: 1,
    exercises: [
      {
        id: 'a',
        name: 'Flexiones',
        prescribedSets: 3,
        omitted: false,
        sets: [{ setIndex: 1, reps: 8 }, { setIndex: 2, reps: 8 }],
      },
      { id: 'b', name: 'Dominada negativa', prescribedSets: 3, omitted: false, sets: [] },
    ],
  }
  assert.deepEqual(restNextUp(state, 'a'), {
    kind: 'set',
    name: 'Flexiones',
    setNumber: 3,
    totalSets: 3,
  })
})

test('restNextUp: ejercicio completo → siguiente pendiente', () => {
  const state = {
    legsWeek: 1,
    exercises: [
      {
        id: 'a',
        name: 'Flexiones',
        prescribedSets: 2,
        omitted: false,
        sets: [{ setIndex: 1, reps: 8 }, { setIndex: 2, reps: 8 }],
      },
      { id: 'b', name: 'Dominada negativa', prescribedSets: 3, omitted: false, sets: [] },
    ],
  }
  assert.deepEqual(restNextUp(state, 'a'), {
    kind: 'exercise',
    name: 'Dominada negativa',
    totalSets: 3,
  })
})

test('restNextUp: L/R usa el mínimo de lados + 1', () => {
  const state = {
    legsWeek: 1,
    exercises: [
      {
        id: 'lunge',
        name: 'Zancada',
        side: 'LR',
        prescribedSets: 3,
        omitted: false,
        sets: [
          { setIndex: 1, reps: 5, side: 'L' },
          { setIndex: 2, reps: 5, side: 'L' },
          { setIndex: 3, reps: 5, side: 'R' },
        ],
      },
    ],
  }
  assert.deepEqual(restNextUp(state, 'lunge'), {
    kind: 'set',
    name: 'Zancada',
    setNumber: 2,
    totalSets: 3,
  })
})

test('restNextUp: último ejercicio terminado → resumen', () => {
  const state = {
    legsWeek: 1,
    exercises: [
      {
        id: 'a',
        name: 'Flexiones',
        prescribedSets: 1,
        omitted: false,
        sets: [{ setIndex: 1, reps: 8 }],
      },
    ],
  }
  assert.equal(currentExerciseIndex(state), -1)
  assert.deepEqual(restNextUp(state, 'a'), { kind: 'summary' })
})

test('dominada negativa confirma variant y eccentricsSec opcionales', () => {
  let state = createStrengthState({ catalog: SEED_PLAN.strength, legsWeek: 1 })
  state = setVariant(state, 'assisted-pullup', 'negative')
  state = setEccentrics(state, 'assisted-pullup', 5)
  state = bumpReps(state, 'assisted-pullup', 0)
  state = confirmSet(state, 'assisted-pullup')
  const set = exercise(state, 'assisted-pullup').sets[0]
  assert.equal(set.variant, 'negative')
  assert.equal(set.eccentricsSec, 5)
  assert.equal(set.reps, SEED_PLAN.strength.upper.find((item) => item.id === 'assisted-pullup').repsMin)
})

test('variantLabel: variantes conocidas', () => {
  assert.equal(variantLabel('assisted'), 'Asistida')
  assert.equal(variantLabel('negative'), 'Negativa')
})

test('variantLabel: id de ejercicio no es etiqueta', () => {
  assert.equal(variantLabel('ex-mxk3a1-9qz0ab'), '')
  assert.equal(variantLabel('box-squat-f-s1'), '')
})

test('variantLabel: entrada inválida queda vacía', () => {
  assert.equal(variantLabel(undefined), '')
  assert.equal(variantLabel(null), '')
  assert.equal(variantLabel(42), '')
})

test('ownedExercisesOf devuelve la lista propia', () => {
  const a = { id: 'a', name: 'A', sets: 1, repsMin: 5 }
  const b = { id: 'b', name: 'B', sets: 1, repsMin: 5 }
  assert.deepEqual(ownedExercisesOf({ strength: { exercises: [a, b] } }), [a, b])
})

test('ownedExercisesOf: solo cardio, null y lista vacía', () => {
  assert.equal(ownedExercisesOf({ cardio: { blocks: 1 }, strength: null }), null)
  assert.equal(ownedExercisesOf(null), null)
  assert.equal(ownedExercisesOf({ strength: { exercises: [] } }), null)
  assert.equal(ownedExercisesOf({ strength: {} }), null)
})

test('restaurar con la lista propia coincide con el arranque y level-N cae al plan', () => {
  const owned = [
    { id: 'rut-b', name: 'Sentadilla de rutina', sets: 3, repsMin: 8, repsMax: 8, restSec: 60, group: 'lower' },
    { id: 'rut-a', name: 'Press de rutina', sets: 3, repsMin: 6, repsMax: 6, restSec: 60, group: 'upper' },
  ]
  const routine = { id: 'j-s2', strength: { exercises: owned, legsWeek: 1 } }
  const planSnapshot = snapshotPlan(SEED_PLAN)
  const started = createStrengthState({
    planSnapshot,
    legsWeek: 1,
    routineExercises: ownedExercisesOf(routine),
  })
  const restored = createStrengthState({
    planSnapshot,
    legsWeek: 1,
    routineExercises: ownedExercisesOf(routine),
  })
  const ids = (state) => state.exercises.map((item) => item.id)
  assert.deepEqual(ids(restored), ids(started))
  assert.deepEqual(ids(started), ['rut-b', 'rut-a'])
  const fromLevel = createStrengthState({
    planSnapshot,
    legsWeek: 1,
    routineExercises: ownedExercisesOf(null),
  })
  assert.deepEqual(ids(fromLevel), ids(createStrengthState({ planSnapshot, legsWeek: 1 })))
  assert.equal(ids(fromLevel).includes('rut-b'), false)
  assert.ok(ids(fromLevel).length > 0)
})
