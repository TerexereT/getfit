import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SEED_ROUTINES, buildTimeline, totalFixedMs, positionAt, cuesFor } from '../src/routine.js'

const s1 = SEED_ROUTINES.find((routine) => routine.id === 's1')
const s2 = SEED_ROUTINES.find((routine) => routine.id === 's2')

test('E1 timeline de Semana 1: 10 segmentos y 780000 ms fijos', () => {
  const tl = buildTimeline(s1)
  assert.equal(tl.length, 10)
  assert.deepEqual(tl[0], { kind: 'warmup', block: null, startMs: 0, durationMs: 300000 })
  const starts = [300000, 330000, 420000, 450000, 540000, 570000, 660000, 690000]
  for (let block = 1; block <= 4; block += 1) {
    const jog = tl[1 + (block - 1) * 2]
    const walk = tl[2 + (block - 1) * 2]
    assert.equal(jog.kind, 'jog')
    assert.equal(jog.block, block)
    assert.equal(jog.durationMs, 30000)
    assert.equal(jog.startMs, starts[(block - 1) * 2])
    assert.equal(walk.kind, 'walk')
    assert.equal(walk.block, block)
    assert.equal(walk.durationMs, 90000)
    assert.equal(walk.startMs, starts[(block - 1) * 2 + 1])
  }
  assert.deepEqual(tl[9], { kind: 'cooldown', block: null, startMs: 780000, durationMs: null })
  assert.equal(totalFixedMs(tl), 780000)
})

test('E2 timeline de Semana 2 suma 840000 ms fijos', () => {
  const tl = buildTimeline(s2)
  assert.equal(s2.jogSec, 45)
  assert.equal(tl[1].kind, 'jog')
  assert.equal(tl[1].durationMs, 45000)
  assert.equal(tl.at(-1).durationMs, null)
  assert.equal(totalFixedMs(tl), 840000)
})

test('E3 en el instante 0 está el calentamiento con 300000 ms restantes', () => {
  const tl = buildTimeline(s1)
  const pos = positionAt(tl, 0)
  assert.equal(pos.index, 0)
  assert.equal(pos.segment.kind, 'warmup')
  assert.equal(pos.remainingMs, 300000)
  assert.equal(pos.inSegmentMs, 0)
  assert.equal(pos.openEnded, false)
  assert.equal(pos.totalFixedMs, 780000)
})

test('E4 el límite de 300000 ms pertenece al trote del bloque 1', () => {
  const tl = buildTimeline(s1)
  const pos = positionAt(tl, 300000)
  assert.equal(pos.segment.kind, 'jog')
  assert.equal(pos.segment.block, 1)
  assert.equal(pos.remainingMs, 30000)
  assert.equal(pos.inSegmentMs, 0)
  assert.equal(pos.openEnded, false)
})

test('E5 a los 845000 ms el enfriamiento libre lleva 65000 ms', () => {
  const tl = buildTimeline(s1)
  const pos = positionAt(tl, 845000)
  assert.equal(pos.segment.kind, 'cooldown')
  assert.equal(pos.openEnded, true)
  assert.equal(pos.inSegmentMs, 65000)
  assert.equal(pos.remainingMs, null)
  assert.equal(pos.totalFixedMs, 780000)
})

test('E6 Semana 1 produce 36 cues únicas y la última es toCooldown', () => {
  const tl = buildTimeline(s1)
  const cues = cuesFor(tl)
  assert.equal(cues.length, 36)
  assert.equal(new Set(cues.map((cue) => cue.id)).size, 36)
  for (let i = 1; i < cues.length; i += 1) {
    assert.ok(cues[i].atMs >= cues[i - 1].atMs)
  }
  const transitions = cues.filter((cue) => cue.type !== 'tick')
  assert.equal(transitions.length, 9)
  for (let i = 0; i < transitions.length - 1; i += 1) {
    assert.equal(transitions[i].type, i % 2 === 0 ? 'toJog' : 'toWalk')
  }
  assert.equal(transitions.at(-1).type, 'toCooldown')
  assert.equal(cues.at(-1).type, 'toCooldown')
  assert.equal(cues.at(-1).id, '8-transition')
})

test('B1 sin calentamiento el primer segmento es el trote y no hay cue en t=0', () => {
  const routine = {
    id: 'b1', name: 'Sin calentamiento', warmupSec: 0, jogSec: 30, walkSec: 90, blocks: 4, cooldownSec: null,
  }
  const tl = buildTimeline(routine)
  assert.equal(tl[0].kind, 'jog')
  assert.equal(tl[0].block, 1)
  assert.equal(tl[0].startMs, 0)
  assert.equal(tl.some((segment) => segment.kind === 'warmup'), false)
  const cues = cuesFor(tl)
  assert.equal(cues.some((cue) => cue.atMs === 0), false)
  assert.ok(cues.every((cue) => cue.atMs > 0))
})

test('B2 un tiempo negativo equivale al instante 0', () => {
  const tl = buildTimeline(s1)
  assert.deepEqual(positionAt(tl, -500), positionAt(tl, 0))
})

test('B3 un trote de 5 s cabe con 3 ticks y la transición, sin cues previos al segmento', () => {
  const routine = {
    id: 'b3', name: 'Mínimo', warmupSec: 0, jogSec: 5, walkSec: 90, blocks: 1, cooldownSec: null,
  }
  const tl = buildTimeline(routine)
  const cues = cuesFor(tl)
  const delJog = cues.filter((cue) => cue.id.startsWith('0-'))
  assert.equal(delJog.length, 4)
  assert.deepEqual(delJog.map((cue) => cue.atMs), [2000, 3000, 4000, 5000])
  assert.deepEqual(delJog.map((cue) => cue.type), ['tick', 'tick', 'tick', 'toWalk'])
  for (const cue of cues) {
    const index = Number(cue.id.split('-')[0])
    assert.ok(cue.atMs >= tl[index].startMs)
  }
})

test('el cooldown fijo cuenta en totalFixedMs y cierra con end', () => {
  const routine = {
    id: 'fija', name: 'Fija', warmupSec: 0, jogSec: 30, walkSec: 90, blocks: 1, cooldownSec: 60,
  }
  const tl = buildTimeline(routine)
  const total = totalFixedMs(tl)
  assert.equal(total, 180000)
  assert.equal(tl.at(-1).kind, 'cooldown')
  assert.equal(tl.at(-1).durationMs, 60000)
  const pos = positionAt(tl, total + 5000)
  assert.equal(pos.segment.kind, 'cooldown')
  assert.equal(pos.remainingMs, 0)
  assert.equal(pos.openEnded, false)
  assert.equal(pos.inSegmentMs, 60000)
  assert.equal(cuesFor(tl).at(-1).type, 'end')
})
