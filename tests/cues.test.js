import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cueTones } from '../src/cues.js'

function gaps(tones) {
  const found = []
  for (let i = 1; i < tones.length; i++) {
    found.push(tones[i].offsetMs - (tones[i - 1].offsetMs + tones[i - 1].durMs))
  }
  return found
}

test('E10 paleta compartida: toJog, toCooldown y tick', () => {
  const jog = cueTones('toJog')
  const cool = cueTones('toCooldown')
  const tick = cueTones('tick')
  assert.deepEqual(jog, [
    { freq: 660, offsetMs: 0, durMs: 120 },
    { freq: 990, offsetMs: 160, durMs: 120 },
  ])
  assert.deepEqual(cool, [
    { freq: 660, offsetMs: 0, durMs: 120 },
    { freq: 880, offsetMs: 160, durMs: 120 },
    { freq: 990, offsetMs: 320, durMs: 120 },
  ])
  assert.deepEqual(tick, [{ freq: 880, offsetMs: 0, durMs: 120 }])
  assert.deepEqual(gaps(jog), [40])
  assert.deepEqual(gaps(cool), [40, 40])
  assert.deepEqual(cueTones('toWalk'), [
    { freq: 990, offsetMs: 0, durMs: 120 },
    { freq: 660, offsetMs: 160, durMs: 120 },
  ])
  assert.deepEqual(cueTones('end'), cool)
})
