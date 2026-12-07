import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  buildOutingSummary,
  buildOutingTimeline,
  buildOutingPartner,
  setRestSec,
  setWorkSec,
  outingSetColumns,
} from '../src/outing.js'

const baseCardioStrength = {
  id: 't1',
  startedAt: 1_000_000,
  endedAt: 1_000_000 + 600_000,
  strengthStartedAt: 1_000_000 + 180_000,
  cardio: { mode: 'intervals', actualJogMs: 120_000, arrivedAt: 1_000_000 + 150_000 },
  gapsRun: [{
    label: 'Caminá hasta las barras',
    startedAt: 1_000_000 + 150_000,
    endedAt: 1_000_000 + 180_000,
  }],
  strength: [
    {
      exerciseId: 'a',
      variant: 'standard',
      sets: [
        { reps: 5, startedAt: 1_100_000, endedAt: 1_100_030_000 },
        { reps: 4, startedAt: 1_110_000, endedAt: 1_110_020_000 },
        { reps: 3, startedAt: 1_120_000, endedAt: 1_120_015_000 },
      ],
    },
    {
      exerciseId: 'b',
      variant: 'standard',
      sets: [
        { reps: 6, startedAt: 1_130_000, endedAt: 1_130_040_000 },
        { reps: 5, startedAt: 1_140_000, endedAt: 1_140_030_000 },
        { reps: 4, startedAt: 1_150_000, endedAt: 1_150_020_000 },
      ],
    },
  ],
  feel: 'comfortable',
  discomfort: false,
}

test('1 resumen cardio+fuerza', () => {
  const s = buildOutingSummary(baseCardioStrength)
  assert.equal(s.totalSec, 600)
  assert.equal(s.cardioSec, 120)
  assert.equal(s.setCount, 6)
  assert.equal(s.repCount, 5 + 4 + 3 + 6 + 5 + 4)
  assert.equal(s.exerciseCount, 2)
  assert.equal(s.feel, 'comfortable')
})

test('2 línea de tiempo ordenada cardio → gap → fuerza', () => {
  const stages = buildOutingTimeline(baseCardioStrength)
  assert.deepEqual(stages.map((x) => x.kind), ['cardio', 'gap', 'strength'])
  assert.ok(stages[0].startMs <= stages[1].startMs)
  assert.ok(stages[1].startMs <= stages[2].startMs)
  assert.equal(stages[1].label, 'Caminá hasta las barras')
})

test('3 strength-only sin etapa cardio', () => {
  const row = {
    ...baseCardioStrength,
    cardio: { mode: 'strength-only', actualJogMs: 0 },
    gapsRun: [],
  }
  const s = buildOutingSummary(row)
  assert.equal(s.cardioSec, 0)
  const stages = buildOutingTimeline(row)
  assert.equal(stages.some((x) => x.kind === 'cardio'), false)
  assert.equal(stages[0]?.kind, 'strength')
})

test('4 fila vacía/nula no lanza', () => {
  assert.doesNotThrow(() => buildOutingSummary(null))
  assert.doesNotThrow(() => buildOutingSummary({}))
  assert.doesNotThrow(() => buildOutingTimeline(null))
  assert.deepEqual(buildOutingTimeline({}), [])
  const empty = buildOutingSummary({})
  assert.equal(empty.totalSec, 0)
  assert.equal(empty.setCount, 0)
})

test('5 tiempos no numéricos no producen NaN', () => {
  const s = buildOutingSummary({
    startedAt: 'x',
    endedAt: 'y',
    cardio: { actualJogMs: 'nope' },
    strength: [{ sets: [{ reps: 2, startedAt: null, endedAt: null }] }],
  })
  assert.equal(Number.isNaN(s.totalSec), false)
  assert.equal(Number.isNaN(s.cardioSec), false)
  assert.equal(s.setCount, 1)
  assert.equal(s.repCount, 2)
  const stages = buildOutingTimeline({
    startedAt: 'x',
    strengthStartedAt: null,
    strength: [{ sets: [] }],
  })
  for (const st of stages) {
    assert.equal(st.durSec == null || Number.isFinite(st.durSec), true)
  }
})

test('6 sesión vieja sin startedAt usa actualJogMs', () => {
  const s = buildOutingSummary({
    savedAt: 99,
    cardio: { mode: 'intervals', actualJogMs: 90_000 },
  })
  assert.equal(s.totalSec, 90)
  assert.equal(s.cardioSec, 90)
  const stages = buildOutingTimeline({
    savedAt: 99,
    cardio: { mode: 'intervals', actualJogMs: 90_000 },
  })
  assert.equal(stages[0]?.kind, 'cardio')
  assert.equal(stages[0]?.startMs, null)
  assert.equal(stages[0]?.durSec, 90)
})

test('7 ejercicio omitido sin series', () => {
  const s = buildOutingSummary({
    strength: [
      { exerciseId: 'a', omitted: true, sets: [] },
      { exerciseId: 'b', sets: [{ reps: 3 }] },
    ],
  })
  assert.equal(s.exerciseCount, 2)
  assert.equal(s.omittedExerciseCount, 1)
  assert.equal(s.setCount, 1)
  assert.equal(s.repCount, 3)
})

test('8 serie con descanso y lado', () => {
  const set = {
    side: 'L',
    reps: 5,
    startedAt: 1000,
    endedAt: 4000,
    rest: { startedAt: 4000, endedAt: 19000 },
  }
  assert.equal(set.side, 'L')
  assert.equal(setWorkSec(set), 3)
  assert.equal(setRestSec(set), 15)
  const s = buildOutingSummary({ strength: [{ sets: [set] }] })
  assert.equal(s.setCount, 1)
  assert.equal(s.repCount, 5)
})

test('9 partner set y dead', () => {
  const p = buildOutingPartner({
    spoterMarks: [
      { who: 'Michelle', kind: 'set', sec: 95 },
      { who: 'Michelle', kind: 'set', sec: 88 },
      { who: 'Michelle', kind: 'dead', sec: 40 },
      { who: 'Armando', kind: 'set', sec: 70 },
    ],
  })
  assert.equal(p.deadSec, 40)
  assert.equal(p.people.length, 2)
  const michelle = p.people.find((x) => x.who === 'Michelle')
  assert.equal(michelle.sets, 2)
  assert.equal(michelle.sec, 95 + 88)
  const armando = p.people.find((x) => x.who === 'Armando')
  assert.equal(armando.sets, 1)
  assert.equal(armando.sec, 70)
})

test('outingSetColumns: negative con bajada', () => {
  assert.deepEqual(outingSetColumns({
    variant: 'negative',
    sets: [{ reps: 4, eccentricsSec: 4 }],
  }), { side: false, ecc: true })
})

test('outingSetColumns: sin sets oculta lado y bajada', () => {
  assert.deepEqual(
    outingSetColumns({ variant: 'standard', sets: [] }),
    { side: false, ecc: false },
  )
  assert.deepEqual(outingSetColumns({ variant: 'negative' }), { side: false, ecc: false })
  assert.deepEqual(outingSetColumns(null), { side: false, ecc: false })
})

test('outingSetColumns: negative sin dato mantiene Bajada', () => {
  assert.deepEqual(outingSetColumns({
    variant: 'negative',
    sets: [{ reps: 5 }, { reps: 4 }],
  }), { side: false, ecc: true })
})

test('outingSetColumns: un lado abre la columna', () => {
  assert.deepEqual(outingSetColumns({
    variant: 'standard',
    sets: [{ reps: 5, side: 'L' }],
  }), { side: true, ecc: false })
})

test('outingSetColumns: eccentricsSec finito abre Bajada sin ser negative', () => {
  assert.deepEqual(outingSetColumns({
    variant: 'assisted',
    sets: [{ reps: 6, eccentricsSec: 3 }],
  }), { side: false, ecc: true })
})

const appSrc = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'src/app.js'), 'utf8')

function fnBody(name) {
  const start = appSrc.search(new RegExp(`function ${name}\\([^)]*\\)\\s*\\{`))
  assert.ok(start >= 0, `no se encontró ${name}`)
  let i = appSrc.indexOf('{', start)
  let depth = 0
  for (; i < appSrc.length; i += 1) {
    const ch = appSrc[i]
    if (ch === '{') depth += 1
    else if (ch === '}') {
      depth -= 1
      if (depth === 0) return appSrc.slice(start, i + 1)
    }
  }
  throw new Error(`cuerpo incompleto de ${name}`)
}

test('portada: Foto abre el selector; Portada no; custom sigue el ciclo; cuota avisa', () => {
  assert.match(appSrc, /const COVER_CYCLE_UI = \['foto', 'lima', 'aurora', 'dusk', 'pista'\]/)
  assert.doesNotMatch(appSrc, /COVER_CYCLE_UI = \[[^\]]*custom/)

  const cycle = fnBody('cycleOutingCover')
  assert.match(cycle, /COVER_CYCLE_UI/)
  assert.match(cycle, /index < 0 \? 0 : index \+ 1/)
  assert.doesNotMatch(cycle, /outing-cover-file|\.click\(/)

  const open = fnBody('openOutingCoverFile')
  assert.match(open, /outing-cover-file/)
  assert.match(open, /input\.value = ''/)
  assert.match(open, /input\.click\(\)/)
  assert.doesNotMatch(open, /persistOutingCover|style:\s*'custom'/)

  const render = fnBody('renderJornada')
  const portadaAt = render.indexOf('<span>Portada</span>')
  const fotoAt = render.indexOf("textContent = 'Foto'")
  assert.ok(portadaAt >= 0 && fotoAt > portadaAt)
  const portada = render.slice(portadaAt, fotoAt)
  assert.match(portada, /cycleOutingCover\(\)/)
  assert.doesNotMatch(portada, /outing-cover-file|openOutingCoverFile/)
  assert.match(render.slice(fotoAt), /openOutingCoverFile\(\)/)

  const changeAt = appSrc.indexOf("el('outing-cover-file')?.addEventListener('change'")
  assert.ok(changeAt >= 0)
  const change = appSrc.slice(changeAt, changeAt + 900)
  assert.match(change, /target\.value = ''/)
  assert.match(change, /if \(!file \|\| !openOutingId\) return/)
  assert.match(change, /persistOutingCover\(openOutingId, \{ style: 'custom', dataUrl \}\)/)

  const persist = fnBody('persistOutingCover')
  assert.match(persist, /outing-cover-error/)
  assert.match(persist, /No se pudo guardar la portada\. Se mantiene la anterior\./)
})
