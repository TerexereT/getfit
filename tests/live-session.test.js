import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { keysFor } from '../src/config.js'
import { createStrengthState } from '../src/strength.js'
import { GENERIC_PLAN, snapshotPlan } from '../src/plan.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const appSrc = readFileSync(join(root, 'src/app.js'), 'utf8')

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

function fnBody(name) {
  const re = new RegExp(`function ${name}\\([^)]*\\)\\s*\\{`)
  const start = appSrc.search(re)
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

function emptyLive() {
  return { strength: null, view: null, scheduledIds: [], focusIndex: 0 }
}

function readLiveShape(raw) {
  try {
    if (!raw) return emptyLive()
    const data = JSON.parse(raw)
    if (!data || typeof data !== 'object') return emptyLive()
    const next = {
      strength: data.strength ?? null,
      view: data.view ?? null,
      scheduledIds: Array.isArray(data.scheduledIds) ? data.scheduledIds : [],
      focusIndex: Number.isInteger(data.focusIndex) ? data.focusIndex : 0,
    }
    if (data.rest && typeof data.rest === 'object') next.rest = data.rest
    if (Number.isFinite(data.strengthStartedAt)) next.strengthStartedAt = data.strengthStartedAt
    if (Array.isArray(data.gapsRun)) next.gapsRun = data.gapsRun
    if (data.spoter != null) next.spoter = data.spoter
    if (Number.isFinite(data.setStartedAt)) next.setStartedAt = data.setStartedAt
    if (data.pendingGap && typeof data.pendingGap === 'object') next.pendingGap = data.pendingGap
    if (typeof data.restingExerciseId === 'string') next.restingExerciseId = data.restingExerciseId
    return next
  } catch {
    return emptyLive()
  }
}

test('round-trip live con series confirmadas y rest.endsAt', () => {
  const keys = keysFor('u1')
  const plan = snapshotPlan(GENERIC_PLAN, { legsWeek: 1 })
  const strength = createStrengthState({ planSnapshot: plan, legsWeek: 1 })
  const ex = strength.exercises[0]
  assert.ok(ex, 'plan genérico trae al menos un ejercicio')
  ex.sets = [{ reps: 8, at: 1_700_000_000_000 }]
  const endsAt = Date.now() + 60_000
  const live = {
    strength,
    view: 'fuerza',
    scheduledIds: [],
    focusIndex: 0,
    rest: { startedAt: Date.now() - 5_000, endsAt, endedAt: null },
    restingExerciseId: ex.id,
    strengthStartedAt: Date.now() - 120_000,
    setStartedAt: Date.now() - 30_000,
  }
  const store = memory()
  store.setItem(keys.live, JSON.stringify(live))
  const restored = readLiveShape(store.getItem(keys.live))
  assert.equal(restored.view, 'fuerza')
  assert.equal(restored.focusIndex, 0)
  assert.equal(restored.restingExerciseId, ex.id)
  assert.equal(restored.rest.endsAt, endsAt)
  assert.equal(restored.rest.endedAt, null)
  assert.deepEqual(restored.strength.exercises[0].sets, [{ reps: 8, at: 1_700_000_000_000 }])
})

test('live corrupto cae a emptyLive sin lanzar', () => {
  assert.deepEqual(readLiveShape('{no-json'), emptyLive())
  assert.deepEqual(readLiveShape('null'), emptyLive())
  assert.deepEqual(readLiveShape('"x"'), emptyLive())
})

test('onVisible reanuda fuerza: no early-return ciego en strength-only', () => {
  const body = fnBody('onVisible')
  const resumeAt = body.indexOf('resumeRestIfNeeded')
  const returnAt = body.indexOf("mode === 'strength-only') return")
  assert.ok(resumeAt >= 0, 'debe llamar resumeRestIfNeeded')
  assert.ok(returnAt > resumeAt, 'el return strength-only va después de reanudar')
  assert.match(body, /ensureLiveSpoter\s*\(/)
  assert.match(body, /ensureSpoterTick\s*\(/)
  assert.match(body, /renderStrength\s*\(/)
})

test('visibilitychange y pagehide flushean live+session', () => {
  assert.match(appSrc, /document\.addEventListener\('visibilitychange',\s*onVisibilityChange\)/)
  assert.match(appSrc, /window\.addEventListener\('pagehide',\s*flushLiveSession\)/)
  const flush = fnBody('flushLiveSession')
  assert.match(flush, /writeLive\s*\(/)
  assert.match(flush, /writeSession\s*\(/)
  const change = fnBody('onVisibilityChange')
  assert.match(change, /visibilityState === 'hidden'/)
  assert.match(change, /flushLiveSession\s*\(/)
  assert.match(change, /onVisible\s*\(/)
})
