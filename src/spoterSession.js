/** Estado puro del partner en fuerza: sesión propia, payload e ingreso a mitad. */

import {
  countedStrength,
  createStrengthState,
  isExerciseComplete,
} from './strength.js'

function emptySpoterClock() {
  return { running: false, setStartedAt: null, restEndsAt: null, deadStartedAt: null, marks: [] }
}

function setSec(set) {
  if (!Number.isFinite(set?.startedAt) || !Number.isFinite(set?.endedAt)) return 1
  return Math.max(1, Math.round((set.endedAt - set.startedAt) / 1000))
}

function soloRestOpen(rest, now) {
  return Boolean(
    rest
    && rest.endedAt == null
    && Number.isFinite(rest.endsAt)
    && rest.endsAt > now,
  )
}

export function createBroStrength({ planSnapshot, legsWeek, broId, startIndex = 0 } = {}) {
  return {
    state: createStrengthState({ planSnapshot, legsWeek }),
    broId,
    startIndex: Number.isInteger(startIndex) ? startIndex : 0,
  }
}

/** Primer ejercicio no completo con índice ≥ startIndex; si no hay, -1. */
export function personExerciseIndex(state, startIndex = 0) {
  if (!state || !Array.isArray(state.exercises)) return -1
  const from = Number.isInteger(startIndex) && startIndex > 0 ? startIndex : 0
  for (let i = from; i < state.exercises.length; i += 1) {
    if (!isExerciseComplete(state.exercises[i])) return i
  }
  return -1
}

/** Perfil destino: solo live.bro.broId, y solo si coincide con el partner actual. */
export function resolveSpoterSaveBroId({ cfg, bro, users } = {}) {
  const broId = typeof bro?.broId === 'string' && bro.broId ? bro.broId : null
  if (!cfg || cfg.on !== true || cfg.broCanSave !== true || !broId) return null
  if (cfg.broId !== broId) return null
  const list = Array.isArray(users) ? users : []
  if (!list.some((user) => user && user.id === broId)) return null
  return broId
}

export function broSessionPayload({ bro, planSnapshot, startedAt, endedAt, marks } = {}) {
  const strength = countedStrength(bro?.state)
  if (!strength.length) return null
  const broId = bro?.broId
  const spoterMarks = Array.isArray(marks)
    ? marks.filter((mark) => mark && mark.who === broId)
    : []
  return {
    startedAt,
    endedAt,
    planSnapshot,
    levelId: planSnapshot?.levelId,
    legsWeek: bro?.state?.legsWeek ?? planSnapshot?.legsWeek,
    cardio: { mode: 'strength-only' },
    strength,
    feel: 'comfortable',
    discomfort: false,
    spoterMarks,
  }
}

export function joinSpoterMidSession({
  strength,
  rest,
  ownerId,
  broId,
  focusIndex,
  planSnapshot,
  legsWeek,
  now,
} = {}) {
  if (!broId || broId === ownerId) return null
  const at = Number.isFinite(now) ? now : Date.now()
  const keepRest = soloRestOpen(rest, at)
  const marks = []
  const exercises = Array.isArray(strength?.exercises) ? strength.exercises : []
  for (const exercise of exercises) {
    const sets = Array.isArray(exercise?.sets) ? exercise.sets : []
    for (const set of sets) {
      marks.push({ who: ownerId, kind: 'set', sec: setSec(set) })
    }
  }
  const ownerClock = emptySpoterClock()
  ownerClock.marks = marks
  if (keepRest) ownerClock.restEndsAt = rest.endsAt
  return {
    spoter: {
      nextId: ownerId,
      focusId: null,
      [ownerId]: ownerClock,
      [broId]: emptySpoterClock(),
      _dead: emptySpoterClock(),
    },
    bro: createBroStrength({
      planSnapshot,
      legsWeek,
      broId,
      startIndex: focusIndex,
    }),
    endSoloRest: keepRest,
  }
}
