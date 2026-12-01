function tone(freq, durMs, offsetMs = 0) {
  return { freq, offsetMs, durMs }
}

const COUNT = () => [tone(880, 100)]
const START = () => [tone(1200, 520)]
const FINISH = () => [tone(440, 520)]

/**
 * Paleta de pitidos. Puro: no toca audio ni el reloj.
 * count: 3, 2 y 1. start/finish: el «0» de arranque o cierre.
 * tick/toJog/toWalk/toCooldown/end son alias de compatibilidad.
 */
export function cueTones(type) {
  if (type === 'count' || type === 'tick') return COUNT()
  if (type === 'start' || type === 'toJog' || type === 'toWalk') return START()
  if (type === 'finish' || type === 'toCooldown' || type === 'end') return FINISH()
  return []
}

/**
 * Cuenta 3-2-1-0 + cola de 0,5 s. Puro: no toca audio ni la paleta de cardio.
 * closing es el tipo del «0» (`start` o `finish`).
 * (2000, 3000] → count «3»; (1000, 2000] → count «2»; (0, 1000] → count «1»;
 * (−500, 0] → closing «0»; <= −500 o > 3000 → null (soltar / idle).
 */
export function countdownCue(remainingMs, closing) {
  if (!Number.isFinite(remainingMs)) return null
  if (remainingMs > 3000) return null
  if (remainingMs > 2000) return { type: 'count', label: '3' }
  if (remainingMs > 1000) return { type: 'count', label: '2' }
  if (remainingMs > 0) return { type: 'count', label: '1' }
  if (remainingMs > -500) return { type: closing, label: '0' }
  return null
}
