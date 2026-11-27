import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cueTones } from '../src/cues.js'

function spanMs(tones) {
  return tones.reduce((max, tone) => Math.max(max, tone.offsetMs + tone.durMs), 0)
}

test('E10 alias tick/toJog/toWalk/toCooldown/end sobre la paleta nueva', () => {
  assert.deepEqual(cueTones('tick'), cueTones('count'))
  assert.deepEqual(cueTones('toJog'), cueTones('start'))
  assert.deepEqual(cueTones('toWalk'), cueTones('start'))
  assert.deepEqual(cueTones('toCooldown'), cueTones('finish'))
  assert.deepEqual(cueTones('end'), cueTones('finish'))
})

test('E19 paleta count, start y finish', () => {
  const count = cueTones('count')
  const start = cueTones('start')
  const finish = cueTones('finish')
  assert.equal(count.length, 1)
  assert.equal(count[0].freq, 880)
  assert.ok(count[0].durMs <= 120)
  const sameAsCount = start.length === count.length
    && start.every((tone, index) => tone.freq === count[index].freq && tone.durMs === count[index].durMs)
  assert.equal(sameAsCount, false)
  const finishFreq = Math.min(...finish.map((tone) => tone.freq))
  const startFreq = Math.max(...start.map((tone) => tone.freq))
  assert.ok(finishFreq < startFreq)
  assert.ok(spanMs(finish) > spanMs(start))
})

test('X11 un tipo de cue desconocido no tiene tonos', () => {
  assert.deepEqual(cueTones('nope'), [])
  assert.deepEqual(cueTones(undefined), [])
})
