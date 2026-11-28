import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { cueTones, countdownCue } from '../src/cues.js'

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
  assert.equal(spanMs(start), spanMs(finish))
})

test('X11 un tipo de cue desconocido no tiene tonos', () => {
  assert.deepEqual(cueTones('nope'), [])
  assert.deepEqual(cueTones(undefined), [])
})

test('countdownCue ventanas 3-2-1, cola y soltar', () => {
  assert.equal(countdownCue(3001, 'start'), null)
  assert.deepEqual(countdownCue(3000, 'start'), { type: 'count', label: '3' })
  assert.deepEqual(countdownCue(2000.1, 'finish'), { type: 'count', label: '3' })
  assert.deepEqual(countdownCue(2000, 'start'), { type: 'count', label: '2' })
  assert.deepEqual(countdownCue(1000.1, 'start'), { type: 'count', label: '2' })
  assert.deepEqual(countdownCue(1000, 'start'), { type: 'start', label: '1' })
  assert.deepEqual(countdownCue(1, 'finish'), { type: 'finish', label: '1' })
  assert.deepEqual(countdownCue(0, 'start'), { type: null, label: null })
  assert.deepEqual(countdownCue(-499.9, 'finish'), { type: null, label: null })
  assert.equal(countdownCue(-500, 'start'), null)
  assert.equal(countdownCue(-800, 'finish'), null)
  assert.equal(countdownCue(Number.NaN, 'start'), null)
})

test('countdownCue no importa ni llama cuesFor', () => {
  const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../src/cues.js'), 'utf8')
  assert.doesNotMatch(src, /cuesFor/)
  assert.doesNotMatch(src, /from ['"]\.\/routine\.js['"]/)
})
