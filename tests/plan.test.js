import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SEED_PLAN, snapshotPlan, plannedJogSec, replaceStrengthList, blankStrengthExercise } from '../src/plan.js'
import { EXERCISE_REF_SCHEMA, EXERCISEAPI_PROVIDER, buildExerciseRef } from '../src/exerciseMatch.js'

test('nivel 1 suma 120 s de trote planeado', () => {
  const level1 = SEED_PLAN.levels.find((level) => level.id === 1)
  assert.equal(level1.jogSec, 30)
  assert.equal(level1.walkSec, 90)
  assert.equal(level1.blocks, 4)
  assert.equal(level1.warmupSec, 300)
  assert.equal(level1.maxJogSec, 120)
  assert.equal(plannedJogSec(level1), 120)
  assert.equal(level1.blocks * level1.jogSec, 120)
})

test('niveles 2 y 3 alineados a 45/90/4 y 60/90/4', () => {
  const level2 = SEED_PLAN.levels.find((level) => level.id === 2)
  const level3 = SEED_PLAN.levels.find((level) => level.id === 3)
  assert.equal(level2.jogSec, 45)
  assert.equal(level2.walkSec, 90)
  assert.equal(level2.blocks, 4)
  assert.equal(level2.warmupSec, 300)
  assert.equal(level2.maxJogSec, 180)
  assert.equal(plannedJogSec(level2), 180)
  assert.equal(level3.jogSec, 60)
  assert.equal(level3.walkSec, 90)
  assert.equal(level3.blocks, 4)
  assert.equal(level3.warmupSec, 300)
  assert.equal(level3.maxJogSec, 240)
  assert.equal(plannedJogSec(level3), 240)
})

test('SEED_PLAN v1 trae fuerza superior fija e inferior semana1/semana2', () => {
  assert.equal(SEED_PLAN.version, 1)
  assert.ok(Array.isArray(SEED_PLAN.strength.upper))
  assert.ok(SEED_PLAN.strength.upper.length >= 4)
  assert.ok(Array.isArray(SEED_PLAN.strength.lower.semana1))
  assert.ok(Array.isArray(SEED_PLAN.strength.lower.semana2))
  const squat1 = SEED_PLAN.strength.lower.semana1.find((item) => item.id === 'box-squat')
  const squat2 = SEED_PLAN.strength.lower.semana2.find((item) => item.id === 'box-squat')
  assert.equal(squat1.sets, 1)
  assert.equal(squat2.sets, 2)
})

test('snapshotPlan es inmutable y no muta el origen', () => {
  const origin = {
    version: 1,
    levels: [{ id: 1, jogSec: 30, walkSec: 90, blocks: 4, warmupSec: 300, maxJogSec: 120 }],
    extra: { nested: { n: 1 } },
  }
  const snap = snapshotPlan(origin)
  assert.throws(() => {
    snap.levels[0].jogSec = 99
  })
  assert.throws(() => {
    snap.extra.nested.n = 2
  })
  assert.equal(origin.levels[0].jogSec, 30)
  origin.levels[0].jogSec = 7
  origin.extra.nested.n = 8
  assert.equal(snap.levels[0].jogSec, 30)
  assert.equal(snap.extra.nested.n, 1)
  assert.equal(SEED_PLAN.levels[0].jogSec, 30)
})

test('exerciseRef v1 sobrevive replaceStrengthList', () => {
  const plan = snapshotPlan(SEED_PLAN)
  const local = plan.strength.upper.find((item) => item.id === 'assisted-pullup')
  const ref = buildExerciseRef({
    local,
    pick: { id: 'Assisted_Pull_Up', name: 'Assisted Pull-up', canonicalName: 'assisted pull-up' },
    matchMethod: 'alias',
    now: '2026-11-29T15:30:00.000Z',
  })
  const upper = plan.strength.upper.map((item) => (
    item.id === 'assisted-pullup' ? { ...item, exerciseRef: ref } : item
  ))
  const saved = replaceStrengthList(plan, 'upper', upper)
  assert.equal(saved.ok, true)
  const pull = saved.plan.strength.upper.find((item) => item.id === 'assisted-pullup')
  assert.equal(pull.exerciseRef.schema, EXERCISE_REF_SCHEMA)
  assert.deepEqual(pull.exerciseRef, ref)

  const renamed = replaceStrengthList(saved.plan, 'upper', saved.plan.strength.upper.map((item) => (
    item.id === 'assisted-pullup' ? { ...item, name: 'Dominada casa' } : item
  )))
  const again = renamed.plan.strength.upper.find((item) => item.id === 'assisted-pullup')
  assert.equal(renamed.ok, true)
  assert.equal(again.name, 'Dominada casa')
  assert.deepEqual(again.exerciseRef, ref)
  assert.equal(again.exerciseRef.providers[EXERCISEAPI_PROVIDER].id, 'Assisted_Pull_Up')
})

test('exerciseRef inválido o sin match no inventa provider id', () => {
  const plan = snapshotPlan(SEED_PLAN)
  const invalidUpper = plan.strength.upper.map((item) => (
    item.id === 'pushup'
      ? { ...item, exerciseRef: { schema: 'otro', providers: { [EXERCISEAPI_PROVIDER]: { id: 'Push_Up' } } } }
      : item
  ))
  const dropped = replaceStrengthList(plan, 'upper', invalidUpper)
  assert.equal(dropped.ok, true)
  const push = dropped.plan.strength.upper.find((item) => item.id === 'pushup')
  assert.equal(push.exerciseRef, undefined)

  const extra = blankStrengthExercise(plan.strength)
  extra.name = 'Combo de living'
  const withCustom = replaceStrengthList(plan, 'upper', [...plan.strength.upper, extra])
  assert.equal(withCustom.ok, true)
  const added = withCustom.plan.strength.upper.at(-1)
  assert.equal(added.exerciseRef, undefined)
  assert.equal(added.name, 'Combo de living')

  const unmatched = buildExerciseRef({
    local: { id: extra.id, name: extra.name },
    matchMethod: 'name',
    now: '2026-11-29T15:30:00.000Z',
  })
  assert.deepEqual(unmatched.providers, {})
  const withCanonicalOnly = replaceStrengthList(plan, 'upper', plan.strength.upper.map((item) => (
    item.id === 'pushup' ? { ...item, exerciseRef: {
      schema: EXERCISE_REF_SCHEMA,
      localId: 'pushup',
      localName: 'Flexiones',
      canonicalName: 'push-up',
      providers: {},
    } } : item
  )))
  const linked = withCanonicalOnly.plan.strength.upper.find((item) => item.id === 'pushup')
  assert.deepEqual(linked.exerciseRef.providers, {})
  assert.equal(linked.exerciseRef.canonicalName, 'push-up')
})
