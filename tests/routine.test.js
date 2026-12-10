import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SEED_ROUTINES, buildTimeline, buildWalkOnlyTimeline, totalFixedMs, positionAt, cuesFor, kindOf, cardioOf, sessionModeOf, orderOf, ROUTINE_ORDERS } from '../src/routine.js'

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

test('E6 Semana 1 produce 36 cues únicas y la última es finish', () => {
  const tl = buildTimeline(s1)
  const cues = cuesFor(tl)
  assert.equal(cues.length, 36)
  assert.equal(new Set(cues.map((cue) => cue.id)).size, 36)
  for (let i = 1; i < cues.length; i += 1) {
    assert.ok(cues[i].atMs >= cues[i - 1].atMs)
  }
  assert.equal(cues.filter((cue) => cue.type === 'count').length, 27)
  assert.equal(cues.filter((cue) => cue.type === 'start').length, 4)
  assert.equal(cues.filter((cue) => cue.type === 'finish').length, 5)
  const ends = new Set(tl.filter((segment) => segment.durationMs != null).map((segment) => segment.startMs + segment.durationMs))
  assert.equal(cues.filter((cue) => cue.type === 'finish' || cue.type === 'start').every((cue) => ends.has(cue.atMs)), true)
  assert.equal(cues.at(-1).type, 'finish')
  assert.equal(cues.at(-1).id, '8-finish-0')
  assert.equal(cues.at(-1).atMs, 780000)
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

test('B3 un trote de 5 s cabe con count×3 y finish en el 0', () => {
  const routine = {
    id: 'b3', name: 'Mínimo', warmupSec: 0, jogSec: 5, walkSec: 90, blocks: 1, cooldownSec: null,
  }
  const tl = buildTimeline(routine)
  const cues = cuesFor(tl)
  const delJog = cues.filter((cue) => cue.id.startsWith('0-'))
  assert.equal(delJog.length, 4)
  assert.deepEqual(delJog.map((cue) => cue.atMs), [2000, 3000, 4000, 5000])
  assert.deepEqual(delJog.map((cue) => cue.type), ['count', 'count', 'count', 'finish'])
  assert.equal(cues.some((cue) => cue.atMs === 5000), true)
  for (const cue of cues) {
    const index = Number(cue.id.split('-')[0])
    assert.ok(cue.atMs >= tl[index].startMs)
  }
})

test('el cooldown fijo cuenta en totalFixedMs y cierra con finish', () => {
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
  const cues = cuesFor(tl)
  assert.equal(cues.at(-1).type, 'finish')
  assert.equal(cues.at(-1).atMs, total)
  assert.equal(cues.some((cue) => cue.atMs === total), true)
})

test('E20 el calentamiento cierra con count×3 y start en el 0', () => {
  const tl = buildTimeline({
    id: 'e20', name: 'Corta', warmupSec: 10, jogSec: 30, walkSec: 30, blocks: 1, cooldownSec: null,
  })
  const warmup = cuesFor(tl).filter((cue) => cue.id.startsWith('0-'))
  assert.deepEqual(warmup, [
    { id: '0-count-3', atMs: 7000, type: 'count' },
    { id: '0-count-2', atMs: 8000, type: 'count' },
    { id: '0-count-1', atMs: 9000, type: 'count' },
    { id: '0-start-0', atMs: 10000, type: 'start' },
  ])
  assert.equal(warmup.some((cue) => cue.atMs === 10000), true)
})

test('E21 el «1» es finish hacia enfriamiento o si no hay segmento siguiente', () => {
  const open = buildTimeline({
    id: 'e21a', name: 'Libre', warmupSec: 0, jogSec: 30, walkSec: 30, blocks: 1, cooldownSec: null,
  })
  const walk = cuesFor(open).filter((cue) => cue.id.startsWith('1-'))
  assert.equal(walk.at(-1).type, 'finish')
  assert.equal(walk.at(-1).atMs, open[1].startMs + open[1].durationMs)

  const fixed = buildTimeline({
    id: 'e21b', name: 'Fijo', warmupSec: 0, jogSec: 30, walkSec: 30, blocks: 1, cooldownSec: 20,
  })
  const cues = cuesFor(fixed)
  const cooldown = fixed.at(-1)
  assert.equal(cues.at(-1).type, 'finish')
  assert.equal(cues.at(-1).atMs, cooldown.startMs + cooldown.durationMs)
  assert.equal(cues.some((cue) => cue.atMs === totalFixedMs(fixed)), true)
})

test('walk-only timeline es warmup + cooldown open-ended, sin kind jog', () => {
  const tl = buildWalkOnlyTimeline({ warmupSec: 300 })
  assert.equal(tl.some((segment) => segment.kind === 'jog'), false)
  assert.equal(tl.length, 2)
  assert.deepEqual(tl[0], { kind: 'warmup', block: null, startMs: 0, durationMs: 300000 })
  assert.deepEqual(tl[1], { kind: 'cooldown', block: null, startMs: 300000, durationMs: null })
})

test('B12 un trote de 2 s solo emite los cues que caben desde su inicio', () => {
  const routine = {
    id: 'b12', name: 'Corto', warmupSec: 0, jogSec: 2, walkSec: 5, blocks: 1, cooldownSec: null,
  }
  const tl = buildTimeline(routine)
  const cues = cuesFor(tl)
  const jog = cues.filter((cue) => cue.id.startsWith('0-'))
  assert.deepEqual(jog.map((cue) => cue.atMs), [0, 1000, 2000])
  assert.deepEqual(jog.map((cue) => cue.type), ['count', 'count', 'finish'])
  assert.equal(cues.some((cue) => cue.atMs === 2000), true)
  for (const cue of cues) {
    const index = Number(cue.id.split('-')[0])
    assert.ok(cue.atMs >= tl[index].startMs)
  }
})

test('seeds s1 y s2 son cardio-only con strength null', () => {
  assert.equal(SEED_ROUTINES.length, 2)
  for (const seed of SEED_ROUTINES) {
    assert.equal(seed.strength, null)
    assert.ok(seed.cardio)
    assert.equal(kindOf(seed), 'cardio')
    assert.deepEqual(cardioOf(seed), {
      warmupSec: seed.warmupSec,
      jogSec: seed.jogSec,
      walkSec: seed.walkSec,
      blocks: seed.blocks,
      cooldownSec: seed.cooldownSec,
    })
  }
  assert.equal(s1.cardio.jogSec, 30)
  assert.equal(s2.cardio.jogSec, 45)
})

test('kindOf de s1 es cardio', () => {
  assert.equal(kindOf(s1), 'cardio')
  assert.equal(s1.strength, null)
})

test('kindOf mixed si hay cardio y strength', () => {
  assert.equal(kindOf({
    id: 'm1',
    name: 'Mixta',
    cardio: { warmupSec: 300, jogSec: 30, walkSec: 90, blocks: 4, cooldownSec: null },
    strength: { venues: ['bars'], usePlan: true },
  }), 'mixed')
})

test('kindOf strength-only y buildTimeline vacío si cardio null', () => {
  const strengthOnly = {
    id: 'f1',
    name: 'Solo fuerza',
    cardio: null,
    strength: { venues: ['bars'], usePlan: true },
    warmupSec: 300,
    jogSec: 30,
    walkSec: 90,
    blocks: 4,
    cooldownSec: null,
  }
  assert.equal(kindOf(strengthOnly), 'strength')
  assert.equal(cardioOf(strengthOnly), null)
  assert.deepEqual(buildTimeline(strengthOnly), [])
  assert.equal(sessionModeOf(strengthOnly), 'strength-only')
  assert.equal(sessionModeOf(s1), 'intervals')
})

const mixed = {
  name: 'M',
  cardio: { warmupSec: 10, jogSec: 10, walkSec: 20, blocks: 2, cooldownSec: null },
  strength: { venues: ['bars'], usePlan: true },
}

test('orderOf es strength-first solo en mixta con ese literal', () => {
  assert.deepEqual(ROUTINE_ORDERS, ['cardio-first', 'strength-first'])
  assert.equal(orderOf({ ...mixed, order: 'strength-first' }), 'strength-first')
  assert.equal(orderOf(mixed), 'cardio-first')
  assert.equal(orderOf({ ...mixed, order: 'cardio-first' }), 'cardio-first')
  assert.equal(orderOf({ ...mixed, order: 'x' }), 'cardio-first')
  assert.equal(orderOf({ ...s1, order: 'strength-first' }), 'cardio-first')
  assert.equal(orderOf(null), 'cardio-first')
})
