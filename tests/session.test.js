import { test } from 'node:test'
import assert from 'node:assert/strict'
import { start, pause, resume, elapsed, serialize, restore } from '../src/session.js'

test('E7 la pausa no cuenta: start 1000, pause 5000, resume 9000 → elapsed 5000 a los 10000', () => {
  const started = start('s1', 1000)
  const paused = pause(started, 5000)
  const resumed = resume(paused, 9000)
  assert.equal(elapsed(resumed, 10000), 5000)
  assert.equal(started.pausedAt, null)
  assert.equal(paused.pausedAt, 5000)
  assert.notEqual(started, paused)
  assert.notEqual(paused, resumed)
})

test('E8 restaurar la sesión conserva el elapsed para el mismo now', () => {
  let state = start('s1', 1000)
  state = pause(state, 5000)
  state = resume(state, 9000)
  const now = 12000
  const restored = restore(serialize(state))
  assert.deepEqual(restored, state)
  assert.equal(elapsed(restored, now), elapsed(state, now))
})

test('restore devuelve null si el texto no es una sesión válida', () => {
  assert.equal(restore('no-json'), null)
  assert.equal(restore('null'), null)
  assert.equal(restore('[]'), null)
  assert.equal(restore(JSON.stringify({ routineId: 1, startedAt: 0, pausedAt: null, pausedTotalMs: 0 })), null)
  assert.equal(restore(JSON.stringify({ routineId: 's1', startedAt: 0, pausedAt: 'x', pausedTotalMs: 0 })), null)
})
