/**
 * Sugerencias de nivel. Nunca muta el plan: solo lee `level` y sesiones recientes.
 * Ofrece subida 1→2 o 2→3 si hay ≥2 salidas del nivel actual con
 * feel:'comfortable' y discomfort:false. Molestias o esfuerzo alto no ofrecen.
 */

function levelOf(session) {
  return session.level ?? session.levelId
}

function isStrengthOnlySession(session) {
  return session?.mode === 'strength-only'
    || session?.cardio?.mode === 'strength-only'
}

function countableSessions(sessions) {
  return sessions.filter((session) => !isStrengthOnlySession(session))
}

/**
 * @param {{level:number, recentSessions?:object[]}} input
 * @returns {{action:'offer-level'|'repeat'|'none', level?:number, reason:string}}
 */
export function suggestNext({ level, recentSessions } = {}) {
  const sessions = countableSessions(Array.isArray(recentSessions) ? recentSessions : [])
  const atLevel = sessions.filter((session) => levelOf(session) === level)

  if (level >= 3) {
    return { action: 'none', reason: 'max-level' }
  }
  if (level !== 1 && level !== 2) {
    return { action: 'none', reason: 'unknown-level' }
  }

  const last = atLevel.at(-1)
  if (last?.discomfort === true) {
    return { action: 'none', reason: 'discomfort' }
  }
  if (atLevel.some((session) => session.discomfort === true)) {
    return { action: 'none', reason: 'discomfort' }
  }
  if (last?.feel === 'too_hard' || atLevel.some((session) => session.feel === 'too_hard')) {
    return { action: 'repeat', reason: 'too_hard' }
  }

  const ready = atLevel.filter((session) => session.feel === 'comfortable' && session.discomfort === false)
  if (ready.length >= 2) {
    return { action: 'offer-level', level: level + 1, reason: 'two-comfortable' }
  }
  if (atLevel.length > 0) {
    return { action: 'repeat', reason: 'not-enough-comfortable' }
  }
  return { action: 'none', reason: 'no-sessions' }
}
