import { test } from 'node:test'
import assert from 'node:assert/strict'
import { start, pause, resume, elapsed, serialize, restore, skipSegment, arrive, rebase } from '../src/session.js'
import { SEED_ROUTINES, buildTimeline, positionAt } from '../src/routine.js'

const s1 = SEED_ROUTINES.find((routine) => routine.id === 's1')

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

test('start y restore conservan modo strength-only y el snapshot', () => {
  const snap = { version: 1, strength: { upper: [{ id: 'pushup', name: 'Flexiones' }] } }
  const started = start('level-1', 2000, { mode: 'strength-only', planSnapshot: snap })
  assert.equal(started.mode, 'strength-only')
  assert.equal(started.planSnapshot.strength.upper[0].name, 'Flexiones')
  const restored = restore(serialize(started))
  assert.deepEqual(restored, started)
  assert.equal(restored.mode, 'strength-only')
})

test('restore back-compat: sesión vieja sin campos nuevos recibe defaults', () => {
  const restored = restore(JSON.stringify({
    routineId: 's1', startedAt: 1000, pausedAt: null, pausedTotalMs: 0,
  }))
  assert.equal(restored.routineId, 's1')
  assert.equal(restored.startedAt, 1000)
  assert.equal(restored.pausedAt, null)
  assert.equal(restored.pausedTotalMs, 0)
  assert.equal(restored.skippedMs, 0)
  assert.equal(restored.mode, 'intervals')
  assert.equal(restored.planSnapshot, null)
  assert.deepEqual(restored.phaseLog, [])
  assert.equal(restored.arrivedAt, null)
  assert.equal(restored.actualJogMs, 0)
  assert.equal(restored.jogEstimated, false)
  assert.equal(elapsed(restored, 6000), 5000)
})

test('E2 Llegué tras 2 jogs completos de 30 s → actualJogMs===60000', () => {
  const tl = buildTimeline(s1)
  const warmupMs = tl.find((segment) => segment.kind === 'warmup').durationMs
  const jogMs = tl.find((segment) => segment.kind === 'jog').durationMs
  const walkMs = tl.find((segment) => segment.kind === 'walk').durationMs
  const startedAt = 1000
  const state = start('s1', startedAt)
  const now = startedAt + warmupMs + 2 * (jogMs + walkMs)
  const arrived = arrive(state, tl, now)
  assert.equal(arrived.actualJogMs, 60000)
  assert.equal(arrived.arrivedAt, now)
  assert.notEqual(state, arrived)
  assert.equal(state.arrivedAt, null)
})

test('B1 skip a 12 s de un jog de 30 → actualJogMs += 12000 y positionAt pasa a walk', () => {
  const tl = buildTimeline(s1)
  const firstJog = tl.find((segment) => segment.kind === 'jog')
  const startedAt = 1000
  const state = start('s1', startedAt)
  const now = startedAt + firstJog.startMs + 12000
  assert.equal(positionAt(tl, elapsed(state, now)).segment.kind, 'jog')
  const skipped = skipSegment(state, tl, now)
  assert.equal(skipped.actualJogMs, (state.actualJogMs ?? 0) + 12000)
  const pos = positionAt(tl, elapsed(skipped, now))
  assert.equal(pos.segment.kind, 'walk')
  assert.equal(pos.inSegmentMs, 0)
  const jogSkip = skipped.phaseLog.find((entry) => entry.kind === 'jog' && entry.endedBy === 'skip')
  assert.equal(jogSkip.actualMs, 12000)
  assert.notEqual(state, skipped)
})

test('S5 start copia plannedFor y restore lo conserva', () => {
  const plannedFor = '2026-11-30T19:30:00.000Z'
  const started = start('level-1', 1000, { plannedFor, mode: 'intervals' })
  assert.equal(started.plannedFor, plannedFor)
  const restored = restore(serialize(started))
  assert.equal(restored.plannedFor, plannedFor)
  assert.deepEqual(restored, started)
})

test('E3 plannedFor que no es string queda en null', () => {
  const started = start('level-1', 1000, { plannedFor: 5 })
  assert.equal(started.plannedFor, null)
  assert.equal(restore(serialize(started)).plannedFor, null)
})

test('E4 rebase reinicia el reloj y conserva rutina, modo y snapshot', () => {
  const snap = { version: 1, levelId: 2 }
  const state = {
    ...start('s1', 1000, { mode: 'intervals', planSnapshot: snap }),
    pausedAt: 4000,
    pausedTotalMs: 900,
    skippedMs: 40,
    phaseLog: [{ kind: 'jog', actualMs: 1000, endedBy: 'complete' }],
    arrivedAt: 8000,
    actualJogMs: 12000,
  }
  const next = rebase(state, 5000)
  assert.equal(next.startedAt, 5000)
  assert.equal(next.pausedAt, null)
  assert.equal(next.pausedTotalMs, 0)
  assert.equal(next.skippedMs, 0)
  assert.deepEqual(next.phaseLog, [])
  assert.equal(next.arrivedAt, null)
  assert.equal(next.actualJogMs, 0)
  assert.equal(next.routineId, 's1')
  assert.equal(next.mode, 'intervals')
  assert.equal(next.planSnapshot, snap)
  assert.equal(state.pausedTotalMs, 900)
  assert.notEqual(next, state)
})
