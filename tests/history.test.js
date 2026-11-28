import { test } from 'node:test'
import assert from 'node:assert/strict'
import { STORAGE_KEYS } from '../src/config.js'
import { SEED_PLAN, snapshotPlan } from '../src/plan.js'
import { suggestNext } from '../src/progression.js'
import {
  createStrengthState,
  bumpReps,
  confirmSet,
  setVariant,
  setEccentrics,
  countedStrength,
  attachRest,
} from '../src/strength.js'
import {
  seedFor,
  resolveRoutine,
  applyResolvedDose,
  startGapRun,
  finishGapRun,
} from '../src/routineConfig.js'
import {
  saveSession,
  editSession,
  deleteSession,
  listSessions,
  getSession,
  summaries,
  acceptLevel,
} from '../src/history.js'

function memory(initial = {}) {
  const data = new Map(Object.entries(initial))
  return {
    getItem(key) {
      return data.has(key) ? data.get(key) : null
    },
    setItem(key, value) {
      data.set(key, String(value))
    },
    removeItem(key) {
      data.delete(key)
    },
  }
}

function lungeState() {
  let state = createStrengthState({ planSnapshot: snapshotPlan(SEED_PLAN), legsWeek: 1 })
  state = confirmSet(state, 'reverse-lunge', 'L')
  state = bumpReps(state, 'reverse-lunge', -1, 'R')
  state = confirmSet(state, 'reverse-lunge', 'R')
  return state
}

function pushupState() {
  let state = createStrengthState({ planSnapshot: snapshotPlan(SEED_PLAN), legsWeek: 1 })
  state = bumpReps(state, 'pushup', -1)
  state = confirmSet(state, 'pushup')
  state = bumpReps(state, 'pushup', -1)
  state = confirmSet(state, 'pushup')
  state = bumpReps(state, 'pushup', 1)
  state = confirmSet(state, 'pushup')
  return state
}

test('E4 history guarda zancada L/R separados y no suma 9 de un lado', () => {
  const storage = memory()
  const saved = saveSession(storage, {
    planSnapshot: snapshotPlan(SEED_PLAN),
    levelId: 1,
    cardio: { actualJogMs: 60000 },
    strength: countedStrength(lungeState()),
    feel: 'comfortable',
    discomfort: false,
    status: 'complete',
  })
  const lunge = saved.strength.find((item) => item.exerciseId === 'reverse-lunge')
  const left = lunge.sets.filter((set) => set.side === 'L')
  const right = lunge.sets.filter((set) => set.side === 'R')
  assert.equal(left.length, 1)
  assert.equal(right.length, 1)
  assert.equal(left[0].reps, 5)
  assert.equal(right[0].reps, 4)
  assert.equal(lunge.sets.some((set) => set.side === 'L' && set.reps === 9), false)
  assert.equal(lunge.sets.some((set) => set.reps === 9), false)
  const listed = getSession(storage, saved.id).strength.find((item) => item.exerciseId === 'reverse-lunge')
  assert.deepEqual(
    listed.sets.map((set) => ({ side: set.side, reps: set.reps })),
    [
      { side: 'L', reps: 5 },
      { side: 'R', reps: 4 },
    ],
  )
  const summary = summaries(storage).variants.filter((row) => row.exerciseId === 'reverse-lunge')
  assert.equal(summary.length, 2)
  assert.equal(summary.find((row) => row.side === 'L').totalReps, 5)
  assert.equal(summary.find((row) => row.side === 'R').totalReps, 4)
})

test('E6 saveSession lista las 3 series de flexiones igual que el conteo', () => {
  const storage = memory()
  const state = pushupState()
  const counted = countedStrength(state).find((item) => item.exerciseId === 'pushup')
  assert.deepEqual(
    counted.sets.map(({ setIndex, reps }) => ({ setIndex, reps })),
    [
      { setIndex: 1, reps: 5 },
      { setIndex: 2, reps: 4 },
      { setIndex: 3, reps: 5 },
    ],
  )
  const saved = saveSession(storage, {
    planSnapshot: snapshotPlan(SEED_PLAN),
    levelId: 1,
    cardio: { actualJogMs: 120000 },
    strength: countedStrength(state),
    feel: 'comfortable',
    discomfort: false,
    status: 'complete',
  })
  const listed = saved.strength.find((item) => item.exerciseId === 'pushup').sets
  assert.deepEqual(
    listed.map(({ setIndex, reps }) => ({ setIndex, reps })),
    [
      { setIndex: 1, reps: 5 },
      { setIndex: 2, reps: 4 },
      { setIndex: 3, reps: 5 },
    ],
  )
  const restored = listSessions(storage)[0].strength.find((item) => item.exerciseId === 'pushup').sets
  assert.deepEqual(
    restored.map(({ setIndex, reps }) => ({ setIndex, reps })),
    [
      { setIndex: 1, reps: 5 },
      { setIndex: 2, reps: 4 },
      { setIndex: 3, reps: 5 },
    ],
  )
  const pushSummary = summaries(storage).variants.find((row) => row.exerciseId === 'pushup')
  assert.equal(pushSummary.seriesReps, '5+4+5')
  assert.equal(pushSummary.setCount, 3)
  assert.equal(pushSummary.totalReps, 14)
})

test('E5 walk-only + 1 serie dominada negativa persiste y restore la conserva', () => {
  const storage = memory()
  let state = createStrengthState({ planSnapshot: snapshotPlan(SEED_PLAN), legsWeek: 1 })
  state = setVariant(state, 'assisted-pullup', 'negative')
  state = setEccentrics(state, 'assisted-pullup', 4)
  state = confirmSet(state, 'assisted-pullup')
  const saved = saveSession(storage, {
    planSnapshot: snapshotPlan(SEED_PLAN),
    levelId: 1,
    cardio: { mode: 'walk-only', actualJogMs: 0 },
    strength: countedStrength(state),
    feel: 'comfortable',
    discomfort: false,
    status: 'walk-only',
  })
  assert.equal(saved.status, 'walk-only')
  const raw = storage.getItem(STORAGE_KEYS.history)
  const restored = JSON.parse(raw)
  assert.equal(restored.length, 1)
  assert.equal(restored[0].status, 'walk-only')
  assert.equal(restored[0].cardio.mode, 'walk-only')
  const pull = restored[0].strength.find((item) => item.exerciseId === 'assisted-pullup')
  assert.equal(pull.sets.length, 1)
  assert.equal(pull.sets[0].variant, 'negative')
  assert.equal(pull.sets[0].eccentricsSec, 4)
  assert.equal(getSession(storage, saved.id).strength[0].sets[0].variant, 'negative')
})

test('discomfort o too_hard no ofrecen subida via suggestNext', () => {
  const storage = memory()
  saveSession(storage, {
    planSnapshot: snapshotPlan(SEED_PLAN),
    levelId: 1,
    cardio: { actualJogMs: 60000 },
    strength: [],
    feel: 'comfortable',
    discomfort: true,
    status: 'complete',
  })
  const withPain = suggestNext({ level: 1, recentSessions: listSessions(storage) })
  assert.notEqual(withPain.action, 'offer-level')
  assert.equal(withPain.action, 'none')

  const hardStore = memory()
  saveSession(hardStore, {
    planSnapshot: snapshotPlan(SEED_PLAN),
    levelId: 1,
    cardio: { actualJogMs: 60000 },
    strength: [],
    feel: 'too_hard',
    discomfort: false,
    status: 'complete',
  })
  const tooHard = suggestNext({ level: 1, recentSessions: listSessions(hardStore) })
  assert.notEqual(tooHard.action, 'offer-level')
  assert.equal(tooHard.action, 'repeat')
})

test('acceptLevel no incrementa legsWeek', () => {
  const fromWeek1 = acceptLevel({ activeLevelId: 1, legsWeek: 1 }, 2)
  assert.equal(fromWeek1.activeLevelId, 2)
  assert.equal(fromWeek1.legsWeek, 1)
  const keepWeek2 = acceptLevel({ activeLevelId: 2, legsWeek: 2 }, 3)
  assert.equal(keepWeek2.activeLevelId, 3)
  assert.equal(keepWeek2.legsWeek, 2)
})

test('R1 JSON de history corrupto lista vacía y no lanza', () => {
  for (const broken of ['{no json', '', 'null', '{"a":1}', '0']) {
    const storage = memory({ [STORAGE_KEYS.history]: broken })
    assert.doesNotThrow(() => listSessions(storage))
    assert.deepEqual(listSessions(storage), [])
    assert.equal(summaries(storage).sessionsDone, 0)
  }
})

test('B3 la fila guarda planSnapshot original aunque cambie el plan en otra clave', () => {
  const storage = memory()
  const snap = snapshotPlan(SEED_PLAN)
  const originJog = snap.levels[0].jogSec
  const saved = saveSession(storage, {
    planSnapshot: snap,
    levelId: 1,
    cardio: { actualJogMs: 60000 },
    strength: [],
    feel: 'comfortable',
    discomfort: false,
    status: 'complete',
  })
  storage.setItem(STORAGE_KEYS.plan, JSON.stringify({
    version: 1,
    levels: [{ id: 1, jogSec: 99, walkSec: 90, blocks: 4, warmupSec: 300, maxJogSec: 120 }],
  }))
  const row = getSession(storage, saved.id)
  assert.equal(row.planSnapshot.levels[0].jogSec, originJog)
  assert.equal(JSON.parse(storage.getItem(STORAGE_KEYS.plan)).levels[0].jogSec, 99)
})

test('status omitted con arrivedAt default adapted; recoveryNote y edit/delete', () => {
  const storage = memory()
  const saved = saveSession(storage, {
    planSnapshot: snapshotPlan(SEED_PLAN),
    levelId: 1,
    cardio: { arrivedAt: 1234, actualJogMs: 60000 },
    strength: [],
    feel: 'ok',
    discomfort: false,
  })
  assert.equal(saved.status, 'adapted')
  const noted = editSession(storage, saved.id, { recoveryNote: 'piernas cargadas' })
  assert.equal(noted.recoveryNote, 'piernas cargadas')
  assert.equal(noted.planSnapshot.levels[0].jogSec, 30)
  const patched = editSession(storage, saved.id, {
    strength: [{ exerciseId: 'pushup', variant: 'standard', sets: [{ setIndex: 1, reps: 6, variant: 'standard' }] }],
  })
  assert.equal(patched.strength[0].sets[0].reps, 6)
  assert.equal(getSession(storage, saved.id).recoveryNote, 'piernas cargadas')
  deleteSession(storage, saved.id)
  assert.equal(listSessions(storage).length, 0)
  assert.equal(summaries(storage).sessionsDone, 0)
})

test('summaries acumula salidas hechas, trote total y series×reps por variante', () => {
  const storage = memory()
  saveSession(storage, {
    planSnapshot: snapshotPlan(SEED_PLAN),
    levelId: 1,
    cardio: { actualJogMs: 60000 },
    strength: countedStrength(pushupState()),
    feel: 'comfortable',
    discomfort: false,
    status: 'complete',
  })
  saveSession(storage, {
    planSnapshot: snapshotPlan(SEED_PLAN),
    levelId: 1,
    cardio: { actualJogMs: 45000 },
    strength: countedStrength(pushupState()),
    feel: 'comfortable',
    discomfort: false,
    status: 'complete',
  })
  const summary = summaries(storage)
  assert.equal(summary.sessionsDone, 2)
  assert.equal(summary.totalJogMs, 105000)
  const push = summary.variants.find((row) => row.exerciseId === 'pushup')
  assert.equal(push.setCount, 6)
  assert.equal(push.totalReps, 28)
})

test('saveSession persiste startedAt/endedAt; edit de sensación no los toca', () => {
  const storage = memory()
  const saved = saveSession(storage, {
    planSnapshot: snapshotPlan(SEED_PLAN),
    levelId: 1,
    startedAt: 100,
    endedAt: 500,
    cardio: { actualJogMs: 60000 },
    strength: [],
    feel: 'comfortable',
    discomfort: false,
    status: 'complete',
  })
  assert.equal(saved.startedAt, 100)
  assert.equal(saved.endedAt, 500)
  const listed = getSession(storage, saved.id)
  assert.equal(listed.startedAt, 100)
  assert.equal(listed.endedAt, 500)
  const edited = editSession(storage, saved.id, {
    feel: 'ok',
    startedAt: 1,
    endedAt: 2,
    strengthStartedAt: 99,
    gapsRun: [],
  })
  assert.equal(edited.feel, 'ok')
  assert.equal(edited.startedAt, 100)
  assert.equal(edited.endedAt, 500)
  assert.equal(edited.strengthStartedAt, undefined)
})

test('serie + rest van al objeto de saveSession; skip 20s no guarda 90', () => {
  const storage = memory()
  let state = createStrengthState({ planSnapshot: snapshotPlan(SEED_PLAN), legsWeek: 1 })
  state = confirmSet(state, 'pushup', undefined, { startedAt: 1000, now: 4000 })
  state = attachRest(state, 'pushup', { startedAt: 4000, endedAt: 24_000 })
  const payload = {
    planSnapshot: snapshotPlan(SEED_PLAN),
    levelId: 1,
    startedAt: 100,
    endedAt: 25_000,
    cardio: { actualJogMs: 60000 },
    strength: countedStrength(state),
    feel: 'comfortable',
    discomfort: false,
    status: 'complete',
  }
  const set = payload.strength.find((item) => item.exerciseId === 'pushup').sets[0]
  assert.equal(set.endedAt - set.startedAt, 3000)
  assert.equal(set.rest.endedAt - set.rest.startedAt, 20_000)
  const saved = saveSession(storage, payload)
  const listed = saved.strength.find((item) => item.exerciseId === 'pushup').sets[0]
  assert.equal(listed.endedAt - listed.startedAt, 3000)
  assert.equal(listed.rest.endedAt - listed.rest.startedAt, 20_000)
})

test('sin gap strengthStartedAt === arrivedAt; con gap la diferencia es el tramo', () => {
  const storage = memory()
  const arrivedAt = 5000
  const none = startGapRun(null, arrivedAt)
  assert.equal(none.strengthStartedAt, arrivedAt)
  const savedNone = saveSession(storage, {
    planSnapshot: snapshotPlan(SEED_PLAN),
    levelId: 1,
    cardio: { arrivedAt, actualJogMs: 60000 },
    strengthStartedAt: none.strengthStartedAt,
    strength: [],
    feel: 'comfortable',
    discomfort: false,
    status: 'adapted',
  })
  assert.equal(savedNone.strengthStartedAt, savedNone.cardio.arrivedAt)
  const started = startGapRun({
    id: 'g-park-bars',
    after: 'cardio',
    label: 'Caminá hasta las barras',
    mode: 'libre',
    cta: 'Empezar fuerza',
  }, arrivedAt)
  const done = finishGapRun(started.pendingGap, arrivedAt + 3 * 60 * 1000)
  assert.equal(done.strengthStartedAt - arrivedAt, 180_000)
  const saved = saveSession(storage, {
    planSnapshot: snapshotPlan(SEED_PLAN),
    levelId: 1,
    cardio: { arrivedAt, actualJogMs: 60000 },
    strengthStartedAt: done.strengthStartedAt,
    gapsRun: [done.gapRun],
    strength: [],
    feel: 'comfortable',
    discomfort: false,
    status: 'adapted',
  })
  assert.equal(saved.strengthStartedAt - saved.cardio.arrivedAt, 180_000)
  assert.equal(saved.gapsRun[0].endedAt - saved.gapsRun[0].startedAt, 180_000)
  const restored = getSession(storage, saved.id)
  assert.equal(restored.gapsRun[0].id, 'g-park-bars')
})

test('applyResolvedDose pisa bloques y nivel si source!==manual', () => {
  const resolved = resolveRoutine({ ...seedFor('armando'), timeBudgetMin: 20 }, SEED_PLAN.levels)
  const next = applyResolvedDose(SEED_PLAN, {
    settings: { activeLevelId: 2, levelPinned: false, legsWeek: 1 },
    resolved,
    source: 'config',
  })
  assert.equal(next.source, 'config')
  assert.equal(next.levelId, resolved.meta.levelId)
  assert.equal(next.levels.find((row) => row.id === next.levelId).blocks, 3)
  const pinned = applyResolvedDose(SEED_PLAN, {
    settings: { activeLevelId: 2, levelPinned: true, legsWeek: 1 },
    resolved,
    source: 'config',
  })
  assert.equal(pinned.levelId, 2)
  const manual = applyResolvedDose(SEED_PLAN, {
    settings: { activeLevelId: 1, legsWeek: 1 },
    resolved,
    source: 'manual',
  })
  assert.equal(manual.source, 'manual')
  assert.equal(manual.levels.find((row) => row.id === 1).blocks, 4)
})
