import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SEED_PLAN, snapshotPlan } from '../src/plan.js'
import { suggestNext } from '../src/progression.js'

test('E3 dos sesiones level1 comfortable ofrecen nivel 2 y el plan no muta', () => {
  const plan = snapshotPlan(SEED_PLAN)
  const originJog = SEED_PLAN.levels[0].jogSec
  const result = suggestNext({
    level: 1,
    recentSessions: [
      { level: 1, feel: 'comfortable', discomfort: false },
      { level: 1, feel: 'comfortable', discomfort: false },
    ],
  })
  assert.equal(result.action, 'offer-level')
  assert.equal(result.level, 2)
  assert.equal(typeof result.reason, 'string')
  assert.equal(SEED_PLAN.levels[0].jogSec, originJog)
  assert.equal(plan.levels[0].jogSec, 30)
  assert.throws(() => {
    plan.levels[0].jogSec = 99
  })
})

test('dos sesiones level2 comfortable ofrecen nivel 3', () => {
  const result = suggestNext({
    level: 2,
    recentSessions: [
      { level: 2, feel: 'comfortable', discomfort: false },
      { levelId: 2, feel: 'comfortable', discomfort: false },
    ],
  })
  assert.equal(result.action, 'offer-level')
  assert.equal(result.level, 3)
})

test('R3 discomfort true no ofrece subida aunque haya 2 salidas', () => {
  const result = suggestNext({
    level: 1,
    recentSessions: [
      { level: 1, feel: 'comfortable', discomfort: false },
      { level: 1, feel: 'comfortable', discomfort: true },
    ],
  })
  assert.equal(result.action, 'none')
  assert.equal(result.level, undefined)
  assert.equal(result.reason, 'discomfort')
})

test('esfuerzo too_hard no ofrece subida', () => {
  const result = suggestNext({
    level: 1,
    recentSessions: [
      { level: 1, feel: 'comfortable', discomfort: false },
      { level: 1, feel: 'too_hard', discomfort: false },
    ],
  })
  assert.notEqual(result.action, 'offer-level')
  assert.equal(result.action, 'repeat')
  assert.equal(result.reason, 'too_hard')
  assert.equal(result.level, undefined)
})

test('una sola salida cómoda no ofrece subida', () => {
  const result = suggestNext({
    level: 1,
    recentSessions: [{ level: 1, feel: 'comfortable', discomfort: false }],
  })
  assert.equal(result.action, 'repeat')
  assert.equal(result.level, undefined)
})
