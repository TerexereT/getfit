const TONE_MS = 120
const GAP_MS = 40

function tone(freq, offsetMs) {
  return { freq, offsetMs, durMs: TONE_MS }
}

/** Paleta de pitidos. Puro: no toca audio ni el reloj. */
export function cueTones(type) {
  const step = TONE_MS + GAP_MS
  if (type === 'tick') return [tone(880, 0)]
  if (type === 'toJog') return [tone(660, 0), tone(990, step)]
  if (type === 'toWalk') return [tone(990, 0), tone(660, step)]
  if (type === 'toCooldown' || type === 'end') {
    return [tone(660, 0), tone(880, step), tone(990, step * 2)]
  }
  return []
}
