/**
 * Sesión inmutable. El tiempo se deriva de timestamps; las pausas no cuentan.
 * Quien llama persiste el JSON en localStorage['getfit.session.v1'].
 */

export function start(routineId, now) {
  return {
    routineId,
    startedAt: now,
    pausedAt: null,
    pausedTotalMs: 0,
  }
}

export function pause(state, now) {
  if (state.pausedAt != null) return { ...state }
  return { ...state, pausedAt: now }
}

export function resume(state, now) {
  if (state.pausedAt == null) return { ...state }
  return {
    ...state,
    pausedAt: null,
    pausedTotalMs: state.pausedTotalMs + (now - state.pausedAt),
  }
}

export function elapsed(state, now) {
  const end = state.pausedAt != null ? state.pausedAt : now
  return (end - state.startedAt) - state.pausedTotalMs
}

export function serialize(state) {
  return JSON.stringify(state)
}

export function restore(str) {
  let data
  try {
    data = JSON.parse(str)
  } catch {
    return null
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null
  if (typeof data.routineId !== 'string') return null
  if (!isFiniteNumber(data.startedAt)) return null
  if (data.pausedAt !== null && !isFiniteNumber(data.pausedAt)) return null
  if (!isFiniteNumber(data.pausedTotalMs)) return null
  return {
    routineId: data.routineId,
    startedAt: data.startedAt,
    pausedAt: data.pausedAt,
    pausedTotalMs: data.pausedTotalMs,
  }
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value)
}
