import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SEED_ROUTINES } from '../src/routine.js'
import { formatClock, routineSummary, routineTotals } from '../src/format.js'

const s1 = SEED_ROUTINES[0]
const s2 = SEED_ROUTINES[1]

test('formatClock escribe m:ss', () => {
  assert.equal(formatClock(0), '0:00')
  assert.equal(formatClock(5), '0:05')
  assert.equal(formatClock(30), '0:30')
  assert.equal(formatClock(65), '1:05')
  assert.equal(formatClock(90), '1:30')
  assert.equal(formatClock(300), '5:00')
  assert.equal(formatClock(780), '13:00')
})

test('routineSummary describe calentamiento, bloques y enfriamiento', () => {
  assert.equal(
    routineSummary(s1),
    '5:00 calentamiento · 4 × (0:30 trote + 1:30 caminata) · enfriamiento libre',
  )
  assert.equal(
    routineSummary(s2),
    '5:00 calentamiento · 4 × (0:45 trote + 1:30 caminata) · enfriamiento libre',
  )
  assert.equal(
    routineSummary({ warmupSec: 0, jogSec: 30, walkSec: 90, blocks: 4, cooldownSec: 120 }),
    '4 × (0:30 trote + 1:30 caminata) · enfriamiento 2:00',
  )
})

test('routineTotals de Semana 1 es 780 s, 120 s y 4 bloques', () => {
  assert.deepEqual(routineTotals(s1), { fixedSec: 780, jogTotalSec: 120, blocks: 4 })
  assert.deepEqual(routineTotals(s2), { fixedSec: 840, jogTotalSec: 180, blocks: 4 })
  assert.deepEqual(
    routineTotals({ warmupSec: 0, jogSec: 30, walkSec: 90, blocks: 4, cooldownSec: 120 }),
    { fixedSec: 600, jogTotalSec: 120, blocks: 4 },
  )
})
