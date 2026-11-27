import { test } from 'node:test'
import assert from 'node:assert/strict'
import { planCues } from '../src/schedule.js'
import { capabilities, requestWakeLock, releaseWakeLock, vibrate } from '../src/device.js'

const ventana = { windowMs: 1500, lateMs: 300 }

test('B4 un salto de 600000 ms descarta lo vencido más de 300 ms y agenda solo la ventana', () => {
  const elapsedMs = 600000
  const cues = [
    { id: 'viejo', atMs: 1000, type: 'tick' },
    { id: 'justo-tarde', atMs: elapsedMs - 301, type: 'tick' },
    { id: 'en-tolerancia', atMs: elapsedMs - 300, type: 'tick' },
    { id: 'ahora', atMs: elapsedMs, type: 'toJog' },
    { id: 'borde-ventana', atMs: elapsedMs + 1500, type: 'toWalk' },
    { id: 'fuera', atMs: elapsedMs + 1501, type: 'tick' },
    { id: 'futuro', atMs: elapsedMs + 600000, type: 'end' },
  ]
  const { toSchedule, expired } = planCues(cues, elapsedMs, new Set(), ventana)
  assert.deepEqual(expired, ['viejo', 'justo-tarde'])
  assert.deepEqual(toSchedule.map((item) => item.cue.id), ['en-tolerancia', 'ahora', 'borde-ventana'])
  assert.deepEqual(toSchedule.map((item) => item.delayMs), [-300, 0, 1500])
  const ids = new Set([...expired, ...toSchedule.map((item) => item.cue.id)])
  assert.equal(ids.has('fuera'), false)
  assert.equal(ids.has('futuro'), false)
})

test('B5 dos ticks en la misma ventana agendan cada cue una sola vez', () => {
  const cues = [
    { id: 'a', atMs: 1000, type: 'tick' },
    { id: 'b', atMs: 1200, type: 'toJog' },
  ]
  const scheduled = new Set()
  const first = planCues(cues, 0, scheduled, ventana)
  assert.deepEqual(first.toSchedule.map((item) => item.cue.id), ['a', 'b'])
  for (const item of first.toSchedule) scheduled.add(item.cue.id)
  const second = planCues(cues, 0, scheduled, ventana)
  assert.deepEqual(second.toSchedule, [])
  assert.deepEqual(second.expired, [])
  assert.equal(scheduled.size, 2)
})

test('X3 capabilities en Node sin globals', async () => {
  // Node 24 define navigator como getter configurable y vacío. El caso X3
  // pide el resultado sin globals de navegador, así que se retira solo aquí.
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  delete globalThis.navigator
  try {
    assert.equal(typeof navigator, 'undefined')
    assert.equal(typeof document, 'undefined')
    assert.deepEqual(capabilities(), {
      audioSession: false,
      wakeLock: false,
      vibrate: false,
    })
    let failed = false
    await requestWakeLock({ onFail() { failed = true } })
    await releaseWakeLock()
    assert.equal(failed, false)
    assert.equal(vibrate([200, 100, 200]), false)
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'navigator', descriptor)
  }
})
