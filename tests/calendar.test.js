import './helpers/tz.js'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  TIME_ZONE,
  addSoftDay,
  localYmd,
  localTime,
  zonedIso,
  plannedSlots,
  pendingSlot,
  plannedForStart,
  nextOutingSlot,
  suggestStart,
  plannedForRoutine,
} from '../src/calendar.js'

function partsOf(iso, timeZone = TIME_ZONE) {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
  const map = {}
  for (const part of fmt.formatToParts(new Date(iso))) {
    if (part.type !== 'literal') map[part.type] = part.value
  }
  return map
}

function assertLocal(iso, year, month, day, hour, minute) {
  const parts = partsOf(iso)
  assert.equal(parts.year, String(year))
  assert.equal(parts.month, String(month).padStart(2, '0'))
  assert.equal(parts.day, String(day).padStart(2, '0'))
  assert.equal(parts.hour, String(hour).padStart(2, '0'))
  assert.equal(parts.minute, String(minute).padStart(2, '0'))
}

const CLOCK = { now: () => Date.UTC(2026, 10, 1, 12, 0, 0), timeZone: TIME_ZONE }

function sampleDates() {
  return [
    [2026, 11, 30],
    [2026, 12, 3],
    [2026, 12, 7],
    [2026, 12, 10],
  ].map(([year, month, day]) => ({
    id: `soft-${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
    atIso: zonedIso(year, month, day, 16, 30),
    kind: 'soft',
  }))
}

test('TIME_ZONE es la zona del dispositivo y un instante 16:30 cae en esa zona', () => {
  assert.equal(TIME_ZONE, Intl.DateTimeFormat().resolvedOptions().timeZone)
  const dates = sampleDates()
  assert.equal(dates.length, 4)
  for (const day of dates) {
    assert.equal(day.kind, 'soft')
    assert.match(day.id, /^soft-\d{4}-\d{2}-\d{2}$/)
    assert.match(day.atIso, /^\d{4}-\d{2}-\d{2}T.*Z$/)
  }
  assertLocal(dates[0].atIso, 2026, 11, 30, 16, 30)
  assertLocal(dates[1].atIso, 2026, 12, 3, 16, 30)
  assertLocal(dates[2].atIso, 2026, 12, 7, 16, 30)
  assertLocal(dates[3].atIso, 2026, 12, 10, 16, 30)
  assert.equal(localYmd(dates[0].atIso), '2026-11-30')
  assert.deepEqual(localTime(dates[0].atIso), { hour: 16, minute: 30 })
  const rebuilt = zonedIso(2026, 11, 30, 16, 30)
  assert.equal(rebuilt, dates[0].atIso)
})

test('addSoftDay acepta un hueco no contiguo y no muta el arreglo original', () => {
  const dates = sampleDates()
  const copy = dates.map((day) => ({ ...day }))
  const result = addSoftDay(dates, { year: 2026, month: 12, day: 14, hour: 16, minute: 30 }, CLOCK)
  assert.equal(result.ok, true)
  assert.equal(result.added.kind, 'soft')
  assert.equal(localYmd(result.added.atIso), '2026-12-14')
  assert.equal(result.dates.length, 5)
  assert.equal(dates.length, 4)
  assert.deepEqual(dates, copy)
  assert.equal('jogSec' in result, false)
  assert.equal('legsWeek' in result, false)
})

test('B2 3.er día consecutivo propone otro día', () => {
  const dates = sampleDates()
  const result = addSoftDay(dates, { year: 2026, month: 12, day: 4, hour: 16, minute: 30 }, CLOCK)
  assert.equal(result.ok, false)
  assert.equal(result.reason, 'consecutive')
  assert.equal(result.dates.length, 4)
  assert.ok(result.alternative)
  assert.equal(result.alternative.kind, 'soft')
  const alt = localYmd(result.alternative.atIso)
  assert.notEqual(alt, '2026-12-04')
  const occupied = new Set(dates.map((day) => localYmd(day.atIso)))
  occupied.add(alt)
  const nums = [...occupied].map((ymd) => {
    const [y, m, d] = ymd.split('-').map(Number)
    return Date.UTC(y, m - 1, d) / 86400000
  }).sort((a, b) => a - b)
  for (let i = 1; i < nums.length; i += 1) {
    assert.notEqual(nums[i] - nums[i - 1], 1, `días consecutivos tras proponer ${alt}`)
  }
  assertLocal(result.alternative.atIso, ...alt.split('-').map(Number), 16, 30)
})

test('B2 tres días seguidos: el tercero se rechaza y se propone uno no contiguo', () => {
  const first = addSoftDay([], { year: 2026, month: 12, day: 1, hour: 16, minute: 30 }, CLOCK)
  const second = addSoftDay(first.dates, { year: 2026, month: 12, day: 2, hour: 16, minute: 30 }, CLOCK)
  assert.equal(second.ok, false)
  assert.equal(second.reason, 'consecutive')
  const thirdTry = addSoftDay(
    [
      { id: 'soft-2026-12-01', atIso: zonedIso(2026, 12, 1, 16, 30), kind: 'soft' },
      { id: 'soft-2026-12-02', atIso: zonedIso(2026, 12, 2, 16, 30), kind: 'soft' },
    ],
    { year: 2026, month: 12, day: 3, hour: 16, minute: 30 },
    CLOCK,
  )
  assert.equal(thirdTry.ok, false)
  assert.ok(thirdTry.alternative)
  const alt = localYmd(thirdTry.alternative.atIso)
  assert.notEqual(alt, '2026-12-03')
  assert.notEqual(alt, '2026-12-02')
  assert.notEqual(alt, '2026-12-01')
})

test('reloj inyectado: la alternativa no cae antes de now', () => {
  const dates = sampleDates()
  const now = new Date(zonedIso(2026, 12, 5, 18, 0)).getTime()
  const result = addSoftDay(dates, { year: 2026, month: 12, day: 4, hour: 16, minute: 30 }, { now: () => now })
  assert.equal(result.ok, false)
  assert.ok(result.alternative)
  assert.ok(new Date(result.alternative.atIso).getTime() >= now)
  const alt = localYmd(result.alternative.atIso)
  assert.notEqual(alt, '2026-12-04')
  assert.notEqual(alt, '2026-12-05')
})

const DAY_MS = 24 * 60 * 60 * 1000
const ZONE = 'America/Montevideo'

test('S1 slots lun/jue 16:30 entre el 11 y el 21 dic 2026', () => {
  const scheduleDays = [1, 4]
  const snapshot = scheduleDays.slice()
  const fromMs = Date.parse(zonedIso(2026, 12, 11, 0, 0, ZONE))
  const toMs = Date.parse(zonedIso(2026, 12, 21, 23, 59, ZONE))
  const slots = plannedSlots({
    scheduleDays,
    scheduleTime: '16:30',
    fromMs,
    toMs,
    timeZone: ZONE,
  })
  assert.deepEqual(scheduleDays, snapshot)
  assert.deepEqual(slots.map((slot) => slot.id), [
    'slot-2026-12-14',
    'slot-2026-12-17',
    'slot-2026-12-21',
  ])
  for (const slot of slots) {
    assert.equal(slot.kind, 'soft')
    assert.equal(slot.atIso, `${slot.id.slice('slot-'.length)}T19:30:00.000Z`)
  }
  const ordered = slots.map((slot) => slot.atIso)
  assert.deepEqual(ordered, [...ordered].sort())
  assert.equal(new Set(slots.map((slot) => slot.id)).size, slots.length)
})

test('S2 con reloj 2026-12-11 la próxima salida es el lun 14 a las 16:30', () => {
  const now = Date.parse('2026-12-11T15:00:00.000Z')
  const slots = plannedSlots({
    scheduleDays: [1, 4],
    scheduleTime: '16:30',
    fromMs: now - 7 * DAY_MS,
    toMs: now + 60 * DAY_MS,
    timeZone: ZONE,
  })
  const next = slots
    .filter((day) => Date.parse(day.atIso) >= now)
    .sort((a, b) => a.atIso.localeCompare(b.atIso))[0]
  assert.equal(next.id, 'slot-2026-12-14')
  assert.equal(next.atIso, '2026-12-14T19:30:00.000Z')
  assert.equal(localYmd(next.atIso, ZONE), '2026-12-14')
  assert.deepEqual(localTime(next.atIso, ZONE), { hour: 16, minute: 30 })
})

test('E1 scheduleDays inválido no inventa días; hora inválida sigue en 16:30', () => {
  const fromMs = Date.parse(zonedIso(2026, 12, 11, 0, 0))
  const toMs = Date.parse(zonedIso(2026, 12, 21, 23, 59))
  assert.deepEqual(plannedSlots({ scheduleDays: [], scheduleTime: '16:30', fromMs, toMs }), [])
  assert.deepEqual(plannedSlots({ scheduleDays: 'x', scheduleTime: '99:99', fromMs, toMs }), [])
  const slots = plannedSlots({ scheduleDays: [1], scheduleTime: '99:99', fromMs, toMs })
  assert.deepEqual(slots.map((slot) => slot.id), ['slot-2026-12-14', 'slot-2026-12-21'])
  assert.deepEqual(localTime(slots[0].atIso), { hour: 16, minute: 30 })
})

test('B1 a las 23:30 del 30/11 en Montevideo el slot de ese día sigue presente', () => {
  const now = Date.parse('2026-12-01T02:30:00.000Z')
  const slots = plannedSlots({
    scheduleDays: [1, 4],
    scheduleTime: '16:30',
    fromMs: now - 7 * DAY_MS,
    toMs: now,
    timeZone: ZONE,
  })
  const slot = slots.find((item) => item.id === 'slot-2026-11-30')
  assert.ok(slot)
  assert.equal(localYmd(slot.atIso, ZONE), '2026-11-30')
  assert.equal(slot.atIso, '2026-11-30T19:30:00.000Z')
})

test('B2 todos los días en 61 jornadas locales no repite slots', () => {
  const scheduleDays = [0, 1, 2, 3, 4, 5, 6]
  const snapshot = scheduleDays.slice()
  const fromMs = Date.parse(zonedIso(2026, 12, 1, 0, 0))
  const toMs = Date.parse(zonedIso(2027, 1, 30, 23, 59))
  const slots = plannedSlots({
    scheduleDays,
    scheduleTime: '16:30',
    fromMs,
    toMs,
  })
  assert.deepEqual(scheduleDays, snapshot)
  assert.equal(slots.length, 61)
  assert.equal(new Set(slots.map((slot) => slot.id)).size, 61)
  assert.equal(slots[0].id, 'slot-2026-12-01')
  assert.equal(slots[60].id, 'slot-2027-01-30')
  assert.equal(localYmd(slots[0].atIso), '2026-12-01')
  assert.equal(localYmd(slots[60].atIso), '2027-01-30')
  for (let i = 1; i < slots.length; i += 1) {
    assert.ok(slots[i - 1].atIso < slots[i].atIso)
  }
})

function softSlot(year, month, day, hour = 16, minute = 30) {
  const ymd = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
  return { id: `slot-${ymd}`, atIso: zonedIso(year, month, day, hour, minute), kind: 'soft' }
}

test('S3 con sesión anterior, lun 30/11 16:30 queda pendiente el mar 1/12 08:00', () => {
  const slot = softSlot(2026, 11, 30)
  const now = Date.parse(zonedIso(2026, 12, 1, 8, 0))
  const slots = [slot]
  const sessions = [{ startedAt: Date.parse(zonedIso(2026, 11, 20, 8, 0)) }]
  const pending = pendingSlot({ slots, sessions, now })
  assert.equal(pending.id, 'slot-2026-11-30')
  assert.equal(plannedForStart({ slots, sessions, now }), slot.atIso)
  assert.equal(slots.length, 1)
  assert.equal(sessions.length, 1)
})

test('sin sesiones pendingSlot es null y plannedForStart solo usa el slot de hoy', () => {
  const older = softSlot(2026, 11, 26)
  const newer = softSlot(2026, 11, 30)
  const today = softSlot(2026, 12, 1)
  const now = Date.parse(zonedIso(2026, 12, 1, 8, 0))
  assert.equal(pendingSlot({ slots: [older, newer], now }), null)
  assert.equal(plannedForStart({ slots: [older, newer], now }), null)
  assert.equal(plannedForStart({ slots: [older, newer, today], sessions: [], now }), today.atIso)
})

test('una sesión anterior a los slots de la ventana deja la pendiente más reciente', () => {
  const older = softSlot(2026, 11, 26)
  const newer = softSlot(2026, 11, 30)
  const now = Date.parse(zonedIso(2026, 12, 1, 8, 0))
  const sessions = [{ startedAt: Date.parse(zonedIso(2026, 11, 20, 8, 0)) }]
  const pending = pendingSlot({ slots: [older, newer], sessions, now })
  assert.equal(pending.id, 'slot-2026-11-30')
  assert.equal(pending.atIso, newer.atIso)
})

test('B1 a las 23:30 del 30/11 el slot de ese día es hoy, no el del 1/12', () => {
  const today = softSlot(2026, 11, 30)
  const utcDay = softSlot(2026, 12, 1)
  const now = Date.parse('2026-12-01T02:30:00.000Z')
  assert.equal(localYmd(new Date(now).toISOString()), '2026-11-30')
  assert.equal(plannedForStart({ slots: [utcDay, today], sessions: [], now }), today.atIso)
  assert.notEqual(plannedForStart({ slots: [utcDay, today], sessions: [], now }), utcDay.atIso)
})

test('B3 una sesión legado del 30/11 cubre el slot de ese día', () => {
  const slot = softSlot(2026, 11, 30)
  const now = Date.parse(zonedIso(2026, 12, 1, 8, 0))
  const pending = pendingSlot({
    slots: [slot],
    sessions: [{ startedAt: Date.parse(zonedIso(2026, 11, 30, 7, 0)) }],
    now,
  })
  assert.equal(pending, null)
})

test('B4 una sesión del jueves deja sin pendiente el lunes perdido', () => {
  const monday = softSlot(2026, 11, 30)
  const thursday = softSlot(2026, 12, 3)
  const now = Date.parse(zonedIso(2026, 12, 4, 8, 0))
  const pending = pendingSlot({
    slots: [monday, thursday],
    sessions: [{ startedAt: Date.parse(zonedIso(2026, 12, 3, 16, 45)) }],
    now,
  })
  assert.equal(pending, null)
})

test('B5 un slot de hace 8 días no queda pendiente', () => {
  const slot = softSlot(2026, 11, 30)
  const now = Date.parse(slot.atIso) + 8 * DAY_MS
  const sessions = [{ startedAt: Date.parse(zonedIso(2026, 11, 20, 8, 0)) }]
  assert.equal(pendingSlot({ slots: [slot], sessions, now }), null)
  assert.equal(plannedForStart({ slots: [slot], sessions, now }), null)
})

test('B6 un slot omitido no queda pendiente', () => {
  const slot = softSlot(2026, 11, 30)
  const now = Date.parse(zonedIso(2026, 12, 1, 8, 0))
  const skipped = [slot.id]
  const sessions = [{ startedAt: Date.parse(zonedIso(2026, 11, 20, 8, 0)) }]
  assert.equal(pendingSlot({ slots: [slot], sessions, now, skipped }), null)
  assert.equal(plannedForStart({ slots: [slot], sessions, now, skipped }), null)
})

test('B8 hoy sin cubrir gana a la pendiente de ayer, también antes de la hora', () => {
  const yesterday = softSlot(2026, 11, 30)
  const today = softSlot(2026, 12, 1)
  const now = Date.parse(zonedIso(2026, 12, 1, 8, 0))
  const sessions = [{ startedAt: Date.parse(zonedIso(2026, 11, 20, 8, 0)) }]
  assert.ok(Date.parse(today.atIso) > now)
  const pending = pendingSlot({ slots: [yesterday, today], sessions, now })
  assert.equal(pending.id, yesterday.id)
  assert.equal(plannedForStart({ slots: [yesterday, today], sessions, now }), today.atIso)
})

test('S1 nextOutingSlot con hora pasada y hoy libre queda el lunes', () => {
  const monday = softSlot(2026, 11, 30)
  const thursday = softSlot(2026, 12, 3)
  const slots = [monday, thursday]
  const sessions = []
  const now = Date.parse(zonedIso(2026, 11, 30, 18, 0))
  assert.ok(Date.parse(monday.atIso) < now)
  const result = nextOutingSlot({ slots, sessions, now })
  assert.equal(result.todayDone, false)
  assert.equal(result.slot.id, monday.id)
  assert.equal(result.slot.atIso, monday.atIso)
  assert.equal(slots.length, 2)
  assert.equal(sessions.length, 0)
})

test('S2 nextOutingSlot con hoy cubierto queda el jueves', () => {
  const monday = softSlot(2026, 11, 30)
  const thursday = softSlot(2026, 12, 3)
  const now = Date.parse(zonedIso(2026, 11, 30, 18, 0))
  const sessions = [{ startedAt: Date.parse(zonedIso(2026, 11, 30, 17, 0)) }]
  const result = nextOutingSlot({ slots: [monday, thursday], sessions, now })
  assert.equal(result.todayDone, true)
  assert.equal(result.slot.id, thursday.id)
  assert.equal(result.slot.atIso, thursday.atIso)
})

test('S3 plannedForStart con el slot de hoy omitido igual devuelve el ISO de hoy', () => {
  const today = softSlot(2026, 11, 30)
  const now = Date.parse(zonedIso(2026, 11, 30, 18, 0))
  const skipped = [today.id]
  assert.equal(plannedForStart({ slots: [today], sessions: [], now, skipped }), today.atIso)
})

test('E5 plannedForStart omitido de ayer y hoy sin slot es null', () => {
  const yesterday = softSlot(2026, 11, 30)
  const now = Date.parse(zonedIso(2026, 12, 1, 8, 0))
  const skipped = [yesterday.id]
  const sessions = [{ startedAt: Date.parse(zonedIso(2026, 11, 20, 8, 0)) }]
  assert.equal(pendingSlot({ slots: [yesterday], sessions, now, skipped }), null)
  assert.equal(plannedForStart({ slots: [yesterday], sessions, now, skipped }), null)
})

test('B1 nextOutingSlot a las 23:30 del día del slot sigue siendo hoy', () => {
  const today = softSlot(2026, 11, 30)
  const utcDay = softSlot(2026, 12, 1)
  const now = Date.parse('2026-12-01T02:30:00.000Z')
  assert.equal(localYmd(new Date(now).toISOString()), '2026-11-30')
  const result = nextOutingSlot({ slots: [utcDay, today], sessions: [], now })
  assert.equal(result.todayDone, false)
  assert.equal(result.slot.id, today.id)
  assert.notEqual(result.slot.id, utcDay.id)
})

function weekdayOf(year, month, day) {
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay()
}

function weekAssigning(entries) {
  const assignments = {}
  for (const [year, month, day, routineId] of entries) {
    assignments[weekdayOf(year, month, day)] = routineId
  }
  return { assignments }
}

test('suggestStart: hoy, pendiente, próxima y libre', () => {
  const monday = softSlot(2026, 11, 30)
  const tuesday = softSlot(2026, 12, 1)
  const thursday = softSlot(2026, 12, 3)
  const week = weekAssigning([
    [2026, 11, 30, 's1'],
    [2026, 12, 1, 's2'],
    [2026, 12, 3, 's1'],
  ])
  const prior = [{ startedAt: Date.parse(zonedIso(2026, 11, 20, 8, 0)) }]
  const tuesdayMorning = Date.parse(zonedIso(2026, 12, 1, 8, 0))
  const slots = [monday, tuesday, thursday]
  const copy = slots.map((slot) => ({ ...slot }))
  assert.deepEqual(
    suggestStart({ week, slots, sessions: prior, now: tuesdayMorning, skipped: [] }),
    { day: weekdayOf(2026, 12, 1), reason: 'hoy' },
  )
  assert.deepEqual(slots, copy)
  const wednesday = Date.parse(zonedIso(2026, 12, 2, 8, 0))
  assert.deepEqual(
    suggestStart({ week, slots: [monday, thursday], sessions: prior, now: wednesday, skipped: [] }),
    { day: weekdayOf(2026, 11, 30), reason: 'pendiente' },
  )
  assert.deepEqual(
    suggestStart({ week, slots: [thursday], sessions: [], now: wednesday, skipped: [] }),
    { day: weekdayOf(2026, 12, 3), reason: 'proxima' },
  )
  assert.deepEqual(
    suggestStart({ week, slots: [], sessions: [], now: wednesday, skipped: [] }),
    { day: null, reason: 'libre' },
  )
})

test('plannedFor libre no cubre el día ni borra la pendiente; la rutina programada sí cubre', () => {
  const monday = softSlot(2026, 11, 30)
  const tuesday = softSlot(2026, 12, 1)
  const now = Date.parse(zonedIso(2026, 12, 1, 8, 0))
  const week = weekAssigning([
    [2026, 11, 30, 's1'],
    [2026, 12, 1, 's2'],
  ])
  const libre = [
    { startedAt: Date.parse(zonedIso(2026, 11, 20, 8, 0)) },
    { startedAt: Date.parse(zonedIso(2026, 11, 30, 17, 0)), plannedFor: 'libre' },
  ]
  assert.equal(pendingSlot({ slots: [monday], sessions: libre, now }).id, monday.id)
  assert.equal(plannedForStart({ slots: [tuesday], sessions: [{ startedAt: Date.parse(zonedIso(2026, 12, 1, 7, 0)), plannedFor: 'libre' }], now }), tuesday.atIso)
  const covered = [{ startedAt: Date.parse(zonedIso(2026, 11, 20, 8, 0)), plannedFor: monday.atIso }]
  assert.equal(pendingSlot({ slots: [monday], sessions: covered, now }), null)
  const base = { week, slots: [monday, tuesday], sessions: libre, now, skipped: [] }
  assert.equal(plannedForRoutine({ ...base, routineId: 's2' }), tuesday.atIso)
  assert.equal(plannedForRoutine({ ...base, routineId: 's1' }), monday.atIso)
  assert.equal(plannedForRoutine({ ...base, routineId: 'otra' }), 'libre')
  const thursday = softSlot(2026, 12, 3)
  const freeDay = Date.parse(zonedIso(2026, 12, 2, 8, 0))
  assert.equal(plannedForRoutine({
    week: weekAssigning([[2026, 12, 3, 's1']]),
    routineId: 's1',
    slots: [thursday],
    sessions: [],
    now: freeDay,
  }), null)
})

test('Retomar cumple la pendiente aunque hoy también toque y sea la misma rutina', () => {
  const monday = softSlot(2026, 11, 30)
  const tuesday = softSlot(2026, 12, 1)
  const now = Date.parse(zonedIso(2026, 12, 1, 8, 0))
  const week = weekAssigning([
    [2026, 11, 30, 's2'],
    [2026, 12, 1, 's2'],
  ])
  const sessions = [{ startedAt: Date.parse(zonedIso(2026, 11, 20, 8, 0)) }]
  const args = { week, routineId: 's2', slots: [monday, tuesday], sessions, now, skipped: [] }
  assert.equal(plannedForRoutine(args), tuesday.atIso)
  assert.equal(plannedForRoutine({ ...args, preferPending: true }), monday.atIso)
  assert.equal(args.slots.length, 2)
  assert.equal(args.sessions.length, 1)
})

test('B2 nextOutingSlot sin slot hoy y con sesión libre hoy queda la próxima', () => {
  const thursday = softSlot(2026, 12, 3)
  const now = Date.parse(zonedIso(2026, 12, 1, 8, 0))
  const sessions = [{ startedAt: Date.parse(zonedIso(2026, 12, 1, 7, 0)) }]
  const result = nextOutingSlot({ slots: [thursday], sessions, now })
  assert.equal(result.todayDone, true)
  assert.equal(result.slot.id, thursday.id)
})
