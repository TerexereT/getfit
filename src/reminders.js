/**
 * Recordatorios de horario de salidas. Puro: reloj y schedule/cancel inyectados.
 * No usa Notification ni DOM. Off si `enabled !== true` (default del producto).
 * Solo programa salidas con `id` + `atIso` futuros; ignora cues de fase de sesión.
 */

function resolveNow(now) {
  if (now == null) return Date.now()
  if (typeof now === 'number' && Number.isFinite(now)) return now
  if (now instanceof Date && Number.isFinite(now.getTime())) return now.getTime()
  if (typeof now === 'function') return resolveNow(now())
  if (typeof now.now === 'function') return resolveNow(now.now())
  if (typeof now.now === 'number' && Number.isFinite(now.now)) return now.now
  return Date.now()
}

function resolvePermission(permission, notification) {
  if (typeof permission === 'string') return permission
  if (notification && typeof notification.permission === 'string') {
    return notification.permission
  }
  return 'default'
}

function normalizeIds(ids) {
  if (ids == null) return []
  const list = Array.isArray(ids) ? ids : [ids]
  const out = []
  const seen = new Set()
  for (const item of list) {
    let id = null
    if (typeof item === 'string' && item) id = item
    else if (item && typeof item.id === 'string' && item.id) id = item.id
    else if (item && typeof item.tag === 'string' && item.tag) id = item.tag
    if (id && !seen.has(id)) {
      seen.add(id)
      out.push(id)
    }
  }
  return out
}

function futureSalidas(dates, nowMs) {
  const list = Array.isArray(dates) ? dates : []
  const byId = new Map()
  for (const item of list) {
    if (!item || typeof item.id !== 'string' || !item.id) continue
    if (typeof item.atIso !== 'string' || !item.atIso) continue
    const fireAtMs = Date.parse(item.atIso)
    if (!Number.isFinite(fireAtMs) || fireAtMs <= nowMs) continue
    byId.set(item.id, { id: item.id, atIso: item.atIso, fireAtMs })
  }
  return [...byId.values()]
}

/**
 * Calcula qué avisos de salida programar o cancelar.
 * @param {object} [input]
 * @param {Array<{id:string, atIso:string, kind?:string}>} [input.dates]
 * @param {boolean} [input.enabled]
 * @param {string} [input.permission]
 * @param {number|Date|Function|{now:number|Function}} [input.now]
 * @param {Array<string|{id?:string, tag?:string}>} [input.scheduledIds]
 * @param {{permission?:string}} [input.notification]
 * @returns {{toSchedule:Array<{id:string, atIso:string, fireAtMs:number}>, toCancel:string[], mode:'scheduled'|'manual'|'off', reason?:string}}
 */
export function planReminders({
  dates,
  enabled,
  permission,
  now,
  scheduledIds,
  notification,
} = {}) {
  const nowMs = resolveNow(now)
  const toCancel = normalizeIds(scheduledIds)
  const perm = resolvePermission(permission, notification)

  if (enabled !== true) {
    return { toSchedule: [], toCancel, mode: 'off' }
  }

  if (perm !== 'granted') {
    return {
      toSchedule: [],
      toCancel,
      mode: 'manual',
      reason: 'no-permission',
    }
  }

  return {
    toSchedule: futureSalidas(dates, nowMs),
    toCancel,
    mode: 'scheduled',
  }
}

/**
 * Aplica un plan con schedule/cancel inyectados (tag = id de salida).
 * Cancela primero y después programa, para que un mismo id tome el horario nuevo.
 */
export function applyReminders(plan, { schedule, cancel } = {}) {
  const toCancel = Array.isArray(plan?.toCancel) ? plan.toCancel : []
  const toSchedule = Array.isArray(plan?.toSchedule) ? plan.toSchedule : []
  const cancelFn = typeof cancel === 'function' ? cancel : () => {}
  const scheduleFn = typeof schedule === 'function' ? schedule : () => {}
  for (const tag of toCancel) cancelFn(tag)
  for (const item of toSchedule) scheduleFn(item.id, item.fireAtMs)
  return {
    scheduled: toSchedule.slice(),
    cancelled: toCancel.slice(),
    mode: plan?.mode,
    reason: plan?.reason,
  }
}

/**
 * Planifica y aplica con deps inyectadas (reloj, permiso, schedule/cancel).
 */
export function syncReminders(options = {}) {
  const { schedule, cancel, ...rest } = options
  const plan = planReminders(rest)
  const applied = applyReminders(plan, { schedule, cancel })
  return { ...plan, ...applied }
}

/**
 * Al cambiar horario: cancela ids/handles previos y programa solo salidas futuras.
 */
export function reschedule(prevIds, nextDates, options = {}) {
  return syncReminders({
    ...options,
    dates: nextDates,
    scheduledIds: prevIds,
  })
}
