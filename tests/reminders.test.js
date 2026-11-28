import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  planReminders,
  applyReminders,
  syncReminders,
  reschedule,
} from '../src/reminders.js'

const NOW = Date.parse('2026-12-05T12:00:00.000Z')

const PAST = {
  id: 'soft-2026-11-30',
  atIso: '2026-11-30T19:30:00.000Z',
  kind: 'soft',
}
const FUTURE_A = {
  id: 'soft-2026-12-07',
  atIso: '2026-12-07T19:30:00.000Z',
  kind: 'soft',
}
const FUTURE_B = {
  id: 'soft-2026-12-10',
  atIso: '2026-12-10T19:30:00.000Z',
  kind: 'soft',
}

function fakeApi() {
  const scheduled = []
  const cancelled = []
  return {
    scheduled,
    cancelled,
    schedule(tag, fireAtMs) {
      scheduled.push({ tag, fireAtMs })
    },
    cancel(tag) {
      cancelled.push(tag)
    },
  }
}

test('enabled false → toSchedule vacío, mode off', () => {
  const api = fakeApi()
  const plan = planReminders({
    dates: [FUTURE_A, FUTURE_B],
    enabled: false,
    permission: 'granted',
    now: NOW,
    scheduledIds: ['soft-2026-12-07'],
  })
  assert.deepEqual(plan.toSchedule, [])
  assert.equal(plan.mode, 'off')
  assert.equal('reason' in plan, false)
  const applied = applyReminders(plan, api)
  assert.equal(applied.scheduled.length, 0)
  assert.deepEqual(api.scheduled, [])
  assert.deepEqual(api.cancelled, ['soft-2026-12-07'])
})

test('R2 permission denied → no programa, mode manual', () => {
  const dates = [PAST, FUTURE_A, FUTURE_B]
  const denied = planReminders({
    dates,
    enabled: true,
    permission: 'denied',
    now: NOW,
    scheduledIds: ['soft-2026-11-30'],
  })
  assert.deepEqual(denied.toSchedule, [])
  assert.equal(denied.mode, 'manual')
  assert.equal(denied.reason, 'no-permission')

  const fallback = planReminders({
    dates,
    enabled: true,
    permission: 'default',
    now: NOW,
  })
  assert.deepEqual(fallback.toSchedule, [])
  assert.equal(fallback.mode, 'manual')
  assert.equal(fallback.reason, 'no-permission')

  const api = fakeApi()
  const applied = applyReminders(denied, api)
  assert.deepEqual(applied.scheduled, [])
  assert.equal(applied.mode, 'manual')
  assert.equal(applied.reason, 'no-permission')
  assert.deepEqual(api.scheduled, [])
  assert.deepEqual(api.cancelled, ['soft-2026-11-30'])
})

test('granted + fechas futuras → una por salida futura; pasadas se omiten', () => {
  const plan = planReminders({
    dates: [PAST, FUTURE_A, FUTURE_B],
    enabled: true,
    permission: 'granted',
    now: NOW,
  })
  assert.equal(plan.mode, 'scheduled')
  assert.equal(plan.toSchedule.length, 2)
  assert.deepEqual(
    plan.toSchedule.map((item) => item.id),
    ['soft-2026-12-07', 'soft-2026-12-10'],
  )
  assert.equal(plan.toSchedule.some((item) => item.id === PAST.id), false)
  assert.equal(plan.toSchedule[0].atIso, FUTURE_A.atIso)
  assert.equal(plan.toSchedule[0].fireAtMs, Date.parse(FUTURE_A.atIso))
  assert.ok(plan.toSchedule[0].fireAtMs > NOW)
  assert.ok(plan.toSchedule[1].fireAtMs > NOW)

  const api = fakeApi()
  syncReminders({
    dates: [PAST, FUTURE_A, FUTURE_B],
    enabled: true,
    permission: 'granted',
    now: () => NOW,
    schedule: api.schedule,
    cancel: api.cancel,
  })
  assert.equal(api.scheduled.length, 2)
  assert.deepEqual(api.cancelled, [])
})

test('cambio de hora: cancela ids previos y programa los nuevos futuros', () => {
  const prevIds = ['soft-2026-12-07', 'soft-2026-12-10']
  const nextDates = [
    { id: 'soft-2026-12-07', atIso: '2026-12-07T20:00:00.000Z', kind: 'soft' },
    { id: 'soft-2026-12-10', atIso: '2026-12-10T20:00:00.000Z', kind: 'soft' },
    { id: 'soft-2026-11-30', atIso: '2026-11-30T20:00:00.000Z', kind: 'soft' },
  ]
  const api = fakeApi()
  const result = reschedule(prevIds, nextDates, {
    enabled: true,
    permission: 'granted',
    now: NOW,
    schedule: api.schedule,
    cancel: api.cancel,
  })
  assert.equal(result.mode, 'scheduled')
  assert.deepEqual(api.cancelled, prevIds)
  assert.equal(api.scheduled.length, 2)
  assert.deepEqual(
    api.scheduled.map((item) => item.tag),
    ['soft-2026-12-07', 'soft-2026-12-10'],
  )
  assert.equal(api.scheduled[0].fireAtMs, Date.parse('2026-12-07T20:00:00.000Z'))
  assert.equal(api.scheduled[1].fireAtMs, Date.parse('2026-12-10T20:00:00.000Z'))
  assert.equal(result.toSchedule.some((item) => item.id === 'soft-2026-11-30'), false)
})

test('no programa fases de sesión (payload es por atIso de salida, no por cues)', () => {
  const cues = [
    { id: 'cue-warmup', atMs: 0, kind: 'warmup' },
    { id: 'cue-jog-1', atMs: 300_000, kind: 'jog' },
    { id: 'cue-walk-1', atMs: 330_000, kind: 'walk', delayMs: 1000 },
  ]
  const mixed = [
    ...cues,
    FUTURE_A,
    { id: 'phase-arrive', kind: 'arrive', endedBy: 'arrive' },
  ]
  const plan = planReminders({
    dates: mixed,
    enabled: true,
    permission: 'granted',
    now: NOW,
  })
  assert.equal(plan.mode, 'scheduled')
  assert.equal(plan.toSchedule.length, 1)
  assert.equal(plan.toSchedule[0].id, FUTURE_A.id)
  assert.equal(plan.toSchedule[0].atIso, FUTURE_A.atIso)
  assert.equal(
    plan.toSchedule.some((item) => item.id.startsWith('cue-') || item.id.startsWith('phase-')),
    false,
  )

  const api = fakeApi()
  applyReminders(plan, api)
  assert.deepEqual(api.scheduled.map((item) => item.tag), [FUTURE_A.id])
})
