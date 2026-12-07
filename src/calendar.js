/** Salidas suaves en la zona del dispositivo. No toca intervalos ni dosis de piernas. */

function deviceTimeZone() {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
    if (typeof zone === 'string' && zone.trim()) return zone.trim()
  } catch {
    /* sin ICU */
  }
  return 'UTC'
}

export const TIME_ZONE = deviceTimeZone()

const DEFAULT_TIME = { hour: 16, minute: 30 }
const LOOKAHEAD_DAYS = 60

function pad2(value) {
  return String(value).padStart(2, '0')
}

export function ymdKey(year, month, day) {
  return `${year}-${pad2(month)}-${pad2(day)}`
}

function partsInZone(date, timeZone) {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  })
  const map = {}
  for (const part of fmt.formatToParts(date)) {
    if (part.type !== 'literal') map[part.type] = part.value
  }
  return map
}

function offsetMs(date, timeZone) {
  const parts = partsInZone(date, timeZone)
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  )
  return asUtc - date.getTime()
}

/** ISO UTC del instante que, en `timeZone`, es year-month-day hour:minute. */
export function zonedIso(year, month, day, hour, minute, timeZone = TIME_ZONE) {
  const utcGuess = Date.UTC(year, month - 1, day, hour, minute, 0)
  let instant = utcGuess - offsetMs(new Date(utcGuess), timeZone)
  instant = utcGuess - offsetMs(new Date(instant), timeZone)
  return new Date(instant).toISOString()
}

export function localYmd(iso, timeZone = TIME_ZONE) {
  const parts = partsInZone(new Date(iso), timeZone)
  return ymdKey(Number(parts.year), Number(parts.month), Number(parts.day))
}

export function localTime(iso, timeZone = TIME_ZONE) {
  const parts = partsInZone(new Date(iso), timeZone)
  return { hour: Number(parts.hour), minute: Number(parts.minute) }
}

function parseTime(value) {
  if (typeof value !== 'string') return { ...DEFAULT_TIME }
  const match = value.trim().match(/^(\d{1,2}):(\d{2})$/)
  if (!match) return { ...DEFAULT_TIME }
  const hour = Number(match[1])
  const minute = Number(match[2])
  if (hour > 23 || minute > 59) return { ...DEFAULT_TIME }
  return { hour, minute }
}

function resolveNow(clock) {
  if (clock == null) return Date.now()
  if (typeof clock === 'number' && Number.isFinite(clock)) return clock
  if (typeof clock.now === 'function') return clock.now()
  if (typeof clock.now === 'number' && Number.isFinite(clock.now)) return clock.now
  return Date.now()
}

function resolveZone(clock) {
  if (clock && typeof clock.timeZone === 'string' && clock.timeZone) return clock.timeZone
  return TIME_ZONE
}

function dayNumber(ymd) {
  const [year, month, day] = ymd.split('-').map(Number)
  return Date.UTC(year, month - 1, day) / 86400000
}

function addDays(ymd, days) {
  const [year, month, day] = ymd.split('-').map(Number)
  const next = new Date(Date.UTC(year, month - 1, day + days))
  return ymdKey(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate())
}

function splitYmd(ymd) {
  const [year, month, day] = ymd.split('-').map(Number)
  return { year, month, day }
}

function isAdjacent(a, b) {
  return Math.abs(dayNumber(a) - dayNumber(b)) === 1
}

function isSafeDay(ymd, occupied) {
  if (occupied.has(ymd)) return false
  for (const other of occupied) {
    if (isAdjacent(ymd, other)) return false
  }
  return true
}

function softDays(dates) {
  return (Array.isArray(dates) ? dates : []).filter((item) => item && item.kind === 'soft' && typeof item.atIso === 'string')
}

function occupiedKeys(dates, timeZone) {
  return new Set(softDays(dates).map((item) => localYmd(item.atIso, timeZone)))
}

function makeSoft(ymd, hour, minute, timeZone) {
  const { year, month, day } = splitYmd(ymd)
  return {
    id: `soft-${ymd}`,
    atIso: zonedIso(year, month, day, hour, minute, timeZone),
    kind: 'soft',
  }
}

function normalizeCandidate(candidate, clock, timeZone) {
  if (typeof candidate === 'string') {
    return { atIso: candidate, ymd: localYmd(candidate, timeZone), ...localTime(candidate, timeZone) }
  }
  if (candidate && typeof candidate.atIso === 'string') {
    return { atIso: candidate.atIso, ymd: localYmd(candidate.atIso, timeZone), ...localTime(candidate.atIso, timeZone) }
  }
  const time = candidate && candidate.hour != null
    ? { hour: Number(candidate.hour), minute: Number(candidate.minute ?? 0) }
    : parseTime(clock?.time)
  const year = Number(candidate?.year)
  const month = Number(candidate?.month)
  const day = Number(candidate?.day)
  const atIso = zonedIso(year, month, day, time.hour, time.minute, timeZone)
  return { atIso, ymd: ymdKey(year, month, day), hour: time.hour, minute: time.minute }
}

function findAlternative(occupied, fromYmd, hour, minute, timeZone, now) {
  for (let offset = 1; offset <= LOOKAHEAD_DAYS; offset += 1) {
    const ymd = addDays(fromYmd, offset)
    if (!isSafeDay(ymd, occupied)) continue
    const proposed = makeSoft(ymd, hour, minute, timeZone)
    if (new Date(proposed.atIso).getTime() < now) continue
    return proposed
  }
  return null
}

/**
 * Agrega un día suave si no queda contiguo a otro trote.
 * No muta `dates` ni toca intervalos/piernas.
 * Reloj inyectable: `{ now, timeZone, time }`.
 * @returns {{ok:boolean, dates:object[], added?:object, alternative?:object|null, reason?:string}}
 */
export function addSoftDay(dates, candidate, clock = {}) {
  const timeZone = resolveZone(clock)
  const now = resolveNow(clock)
  const current = softDays(dates).map((item) => ({
    id: item.id,
    atIso: item.atIso,
    kind: 'soft',
  }))
  const occupied = occupiedKeys(current, timeZone)
  const want = normalizeCandidate(candidate, clock, timeZone)

  if (occupied.has(want.ymd)) {
    return {
      ok: false,
      reason: 'duplicate',
      dates: current,
      alternative: findAlternative(occupied, want.ymd, want.hour, want.minute, timeZone, now),
    }
  }

  if (!isSafeDay(want.ymd, occupied)) {
    return {
      ok: false,
      reason: 'consecutive',
      dates: current,
      alternative: findAlternative(occupied, want.ymd, want.hour, want.minute, timeZone, now),
    }
  }

  const added = makeSoft(want.ymd, want.hour, want.minute, timeZone)
  const next = [...current, added].sort((a, b) => a.atIso.localeCompare(b.atIso))
  return { ok: true, dates: next, added }
}

function ymdFromMs(ms, timeZone) {
  const parts = partsInZone(new Date(ms), timeZone)
  return ymdKey(Number(parts.year), Number(parts.month), Number(parts.day))
}

/** Días 0–6 enteros. Lista vacía o inválida → conjunto vacío. */
function scheduleDaySet(scheduleDays) {
  if (!Array.isArray(scheduleDays) || scheduleDays.length === 0) return new Set()
  const days = new Set()
  for (const day of scheduleDays) {
    if (Number.isInteger(day) && day >= 0 && day <= 6) days.add(day)
  }
  return days
}

/**
 * Salidas derivadas de los días de la semana y la hora, en `timeZone`.
 * Un slot por día local cuyo instante a esa hora cae en [fromMs, toMs].
 * No muta los argumentos.
 * @returns {{id:string, atIso:string, kind:'soft'}[]}
 */
export function plannedSlots({ scheduleDays, scheduleTime, fromMs, toMs, timeZone = TIME_ZONE } = {}) {
  const zone = typeof timeZone === 'string' && timeZone ? timeZone : TIME_ZONE
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || toMs < fromMs) return []
  const wanted = scheduleDaySet(scheduleDays)
  const { hour, minute } = parseTime(scheduleTime)
  const startYmd = ymdFromMs(fromMs, zone)
  const endYmd = ymdFromMs(toMs, zone)
  const span = dayNumber(endYmd) - dayNumber(startYmd)
  if (!Number.isFinite(span) || span < 0) return []
  const slots = []
  const seen = new Set()
  for (let offset = 0; offset <= span; offset += 1) {
    const ymd = addDays(startYmd, offset)
    if (seen.has(ymd)) continue
    const { year, month, day } = splitYmd(ymd)
    if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) continue
    const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay()
    if (!wanted.has(weekday)) continue
    const atIso = zonedIso(year, month, day, hour, minute, zone)
    const atMs = Date.parse(atIso)
    if (!Number.isFinite(atMs) || atMs < fromMs || atMs > toMs) continue
    seen.add(ymd)
    slots.push({ id: `slot-${ymd}`, atIso, kind: 'soft' })
  }
  slots.sort((a, b) => a.atIso.localeCompare(b.atIso))
  return slots
}

const MS_PER_DAY = 24 * 60 * 60 * 1000

/**
 * Misma regla que `sessionDateMs` de history.js (`startedAt`, si no `savedAt`).
 * No se importa history.js: ese módulo ya importa calendar.js.
 */
function sessionStartMs(row) {
  if (Number.isFinite(row?.startedAt)) return row.startedAt
  if (Number.isFinite(row?.savedAt)) return row.savedAt
  return null
}

function zoneOf(timeZone) {
  return typeof timeZone === 'string' && timeZone ? timeZone : TIME_ZONE
}

function isoMs(iso) {
  if (typeof iso !== 'string') return null
  const ms = Date.parse(iso)
  return Number.isFinite(ms) ? ms : null
}

function localDayOfMs(ms, timeZone) {
  return localYmd(new Date(ms).toISOString(), timeZone)
}

function skipSet(skipped) {
  const ids = new Set()
  if (!Array.isArray(skipped)) return ids
  for (const id of skipped) {
    if (typeof id === 'string') ids.add(id)
  }
  return ids
}

function latestSessionMs(sessions) {
  if (!Array.isArray(sessions)) return null
  let max = null
  for (const row of sessions) {
    if (row?.plannedFor === 'libre') continue
    const ms = sessionStartMs(row)
    if (!Number.isFinite(ms)) continue
    if (max == null || ms > max) max = ms
  }
  return max
}

function sessionCoversDay(session, ymd, timeZone) {
  if (!session || typeof session !== 'object') return false
  if (typeof session.plannedFor === 'string') {
    const ms = isoMs(session.plannedFor)
    if (ms == null) return false
    return localDayOfMs(ms, timeZone) === ymd
  }
  const ms = sessionStartMs(session)
  if (!Number.isFinite(ms)) return false
  return localDayOfMs(ms, timeZone) === ymd
}

function dayCovered(sessions, ymd, timeZone) {
  if (!Array.isArray(sessions)) return false
  return sessions.some((row) => sessionCoversDay(row, ymd, timeZone))
}

/**
 * La salida pasada más reciente de la ventana, sin cubrir, no omitida
 * y posterior al inicio de la última sesión. Las sesiones con
 * `plannedFor` `'libre'` no cuentan como última sesión. Sin sesiones con
 * `startedAt`/`savedAt` válido, null. Una sola, o null.
 * No usa Date.now ni muta los argumentos.
 */
export function pendingSlot({ slots, sessions, now, skipped = [], lookbackDays = 7, timeZone = TIME_ZONE } = {}) {
  if (!Number.isFinite(now)) return null
  const latest = latestSessionMs(sessions)
  if (latest == null) return null
  const zone = zoneOf(timeZone)
  const list = Array.isArray(slots) ? slots : []
  const skippedIds = skipSet(skipped)
  const days = Number.isFinite(lookbackDays) ? lookbackDays : 7
  const windowStart = now - days * MS_PER_DAY
  let best = null
  let bestMs = -Infinity
  for (const slot of list) {
    if (!slot || typeof slot.id !== 'string' || typeof slot.atIso !== 'string') continue
    const atMs = isoMs(slot.atIso)
    if (atMs == null || atMs > now || atMs < windowStart) continue
    if (skippedIds.has(slot.id)) continue
    if (latest != null && atMs <= latest) continue
    let ymd
    try {
      ymd = localYmd(slot.atIso, zone)
    } catch {
      continue
    }
    if (dayCovered(sessions, ymd, zone)) continue
    if (atMs > bestMs) {
      best = slot
      bestMs = atMs
    }
  }
  return best
}

function slotOnLocalDay(list, ymd, zone) {
  for (const slot of list) {
    if (!slot || typeof slot.atIso !== 'string') continue
    if (isoMs(slot.atIso) == null) continue
    let slotYmd
    try {
      slotYmd = localYmd(slot.atIso, zone)
    } catch {
      continue
    }
    if (slotYmd === ymd) return slot
  }
  return null
}

function earliestFutureUncovered(list, sessions, now, zone) {
  let best = null
  let bestMs = Infinity
  for (const slot of list) {
    if (!slot || typeof slot.atIso !== 'string') continue
    const atMs = isoMs(slot.atIso)
    if (atMs == null || atMs <= now) continue
    let ymd
    try {
      ymd = localYmd(slot.atIso, zone)
    } catch {
      continue
    }
    if (dayCovered(sessions, ymd, zone)) continue
    if (atMs < bestMs) {
      best = slot
      bestMs = atMs
    }
  }
  return best
}

/**
 * Próxima salida para «Hoy»: el slot de hoy si el día no está cubierto
 * (aunque la hora haya pasado y aunque esté en skippedSlots);
 * si no, el primero con atMs > now en un día no cubierto; si no, null.
 * No muta los argumentos. No filtra skippedSlots.
 * @returns {{slot: object|null, todayDone: boolean}}
 */
export function nextOutingSlot({ slots, sessions, now, timeZone = TIME_ZONE } = {}) {
  const zone = zoneOf(timeZone)
  const list = Array.isArray(slots) ? slots : []
  if (!Number.isFinite(now)) return { slot: null, todayDone: false }
  let today
  try {
    today = localDayOfMs(now, zone)
  } catch {
    return { slot: null, todayDone: false }
  }
  const todayDone = dayCovered(sessions, today, zone)
  if (!todayDone) {
    const todays = slotOnLocalDay(list, today, zone)
    if (todays) return { slot: todays, todayDone }
  }
  return { slot: earliestFutureUncovered(list, sessions, now, zone), todayDone }
}

/**
 * Al empezar: el ISO de la salida de hoy si está libre (también antes de su hora,
 * y aunque esté en skippedSlots); si no, el de la pendiente; si no, null.
 * Los omitidos de días anteriores siguen fuera vía pendingSlot.
 */
export function plannedForStart({ slots, sessions, now, skipped = [], timeZone = TIME_ZONE } = {}) {
  if (!Number.isFinite(now)) return null
  const zone = zoneOf(timeZone)
  const list = Array.isArray(slots) ? slots : []
  let today
  try {
    today = localDayOfMs(now, zone)
  } catch {
    return null
  }
  const todays = slotOnLocalDay(list, today, zone)
  if (todays && !dayCovered(sessions, today, zone)) return todays.atIso
  return pendingSlot({ slots: list, sessions, now, skipped, timeZone: zone })?.atIso ?? null
}

function assignedRoutineId(week, day) {
  const assignments = week?.assignments
  if (!assignments || typeof assignments !== 'object' || Array.isArray(assignments)) return null
  if (!Number.isInteger(day) || day < 0 || day > 6) return null
  const value = assignments[day] ?? assignments[String(day)]
  return typeof value === 'string' && value ? value : null
}

function weekdayOfIso(iso, timeZone) {
  let ymd
  try {
    ymd = localYmd(iso, timeZone)
  } catch {
    return null
  }
  const [year, month, day] = ymd.split('-').map(Number)
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay()
}

/** Día 0–6 del slot si la semana lo asigna. `week` null no filtra. */
function suggestionDay(week, slot, timeZone) {
  if (!slot || typeof slot.atIso !== 'string' || isoMs(slot.atIso) == null) return null
  const day = weekdayOfIso(slot.atIso, timeZone)
  if (day == null) return null
  if (week != null && !assignedRoutineId(week, day)) return null
  return day
}

/**
 * Rutina a ofrecer al empezar.
 * Orden: hoy si toca y no está hecha → pendiente → próxima salida → libre (✓).
 * No muta los argumentos. No usa Date.now.
 * @returns {{day: number|null, reason: 'hoy'|'pendiente'|'proxima'|'libre'}}
 */
export function suggestStart({ week = null, slots, sessions, now, skipped = [], timeZone = TIME_ZONE } = {}) {
  if (!Number.isFinite(now)) return { day: null, reason: 'libre' }
  const zone = zoneOf(timeZone)
  const list = Array.isArray(slots) ? slots : []
  let today
  try {
    today = localDayOfMs(now, zone)
  } catch {
    return { day: null, reason: 'libre' }
  }
  const todays = slotOnLocalDay(list, today, zone)
  const todayDay = suggestionDay(week, todays, zone)
  if (todayDay != null && !dayCovered(sessions, today, zone)) {
    return { day: todayDay, reason: 'hoy' }
  }
  const pending = pendingSlot({ slots: list, sessions, now, skipped, timeZone: zone })
  const pendingDay = suggestionDay(week, pending, zone)
  if (pendingDay != null) return { day: pendingDay, reason: 'pendiente' }
  const next = earliestFutureUncovered(list, sessions, now, zone)
  const nextDay = suggestionDay(week, next, zone)
  if (nextDay != null) return { day: nextDay, reason: 'proxima' }
  return { day: null, reason: 'libre' }
}

/**
 * `plannedFor` de la sesión según la rutina elegida.
 * Hoy libre y es su rutina → ISO de hoy; si no, la pendiente si es su rutina;
 * si había salida de hoy o pendiente y no es su rutina → `'libre'`;
 * día libre sin pendiente → null.
 * `preferPending` (Retomar) cumple la pendiente aunque la misma rutina también sea la de hoy.
 * No muta los argumentos. No usa Date.now.
 * @returns {string|null}
 */
export function plannedForRoutine({
  week = null,
  routineId,
  slots,
  sessions,
  now,
  skipped = [],
  timeZone = TIME_ZONE,
  preferPending = false,
} = {}) {
  if (!Number.isFinite(now)) return null
  const zone = zoneOf(timeZone)
  const list = Array.isArray(slots) ? slots : []
  const chosen = typeof routineId === 'string' ? routineId : ''
  let today
  try {
    today = localDayOfMs(now, zone)
  } catch {
    return null
  }
  const todays = slotOnLocalDay(list, today, zone)
  const todayDay = todays ? weekdayOfIso(todays.atIso, zone) : null
  const todayFree = Boolean(todays) && todayDay != null && !dayCovered(sessions, today, zone)
  const todayMatch = todayFree && chosen !== '' && assignedRoutineId(week, todayDay) === chosen
  const pending = pendingSlot({ slots: list, sessions, now, skipped, timeZone: zone })
  const pendingDay = pending ? weekdayOfIso(pending.atIso, zone) : null
  const pendingMatch = Boolean(pending) && pendingDay != null && chosen !== '' && assignedRoutineId(week, pendingDay) === chosen
  if (preferPending && pendingMatch) return pending.atIso
  if (todayMatch) return todays.atIso
  if (pendingMatch) return pending.atIso
  if (todayFree || pending) return 'libre'
  return null
}
