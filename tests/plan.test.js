import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SEED_PLAN, snapshotPlan, plannedJogSec } from '../src/plan.js'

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
