import { GUEST_SPACE, onboardingKeyFor, readSpaceId } from './config.js'

function spaceOf(storage, spaceId) {
  return spaceId == null ? readSpaceId(storage) : spaceId
}

export function readOnboarding(storage, spaceId) {
  if (!storage || typeof storage.getItem !== 'function') return { seen: false }
  const key = onboardingKeyFor(spaceOf(storage, spaceId))
  try {
    const raw = storage.getItem(key)
    if (raw == null || String(raw).trim() === '') return { seen: false }
    const data = JSON.parse(raw)
    return { seen: data?.seen === true }
  } catch {
    return { seen: false }
  }
}

export function isOnboardingSeen(storage, spaceId) {
  return readOnboarding(storage, spaceId).seen === true
}

export function markOnboardingSeen(storage, spaceId) {
  if (!storage || typeof storage.setItem !== 'function') return
  const key = onboardingKeyFor(spaceOf(storage, spaceId))
  storage.setItem(key, JSON.stringify({ seen: true }))
}

/** Tutorial una vez por dispositivo (clave de invitado), antes del acceso. */
export function shouldShowOnboarding(storage) {
  return !isOnboardingSeen(storage, GUEST_SPACE)
}
