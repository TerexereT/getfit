function tone(freq, durMs, offsetMs = 0) {
  return { freq, offsetMs, durMs }
}

const COUNT = () => [tone(880, 100)]
const START = () => [tone(1200, 180)]
const FINISH = () => [tone(440, 520)]

/**
 * Paleta de pitidos. Puro: no toca audio ni el reloj.
 * count: 3 y 2. start: el «1» hacia trote o caminata. finish: el «1» de cierre.
 * tick/toJog/toWalk/toCooldown/end son alias de compatibilidad.
 */
export function cueTones(type) {
  if (type === 'count' || type === 'tick') return COUNT()
  if (type === 'start' || type === 'toJog' || type === 'toWalk') return START()
  if (type === 'finish' || type === 'toCooldown' || type === 'end') return FINISH()
  return []
}
