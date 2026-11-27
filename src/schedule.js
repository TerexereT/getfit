/**
 * Ventana de agenda del scheduler, pura (sin Web Audio).
 * Un cue con atMs < elapsedMs - lateMs está vencido y no se reproduce.
 * La ventana incluye hasta elapsedMs + windowMs.
 * alreadyScheduled es un Set o una lista de ids; no se muta.
 */
export function planCues(cues, elapsedMs, alreadyScheduled, options = {}) {
  const windowMs = options.windowMs ?? 1500
  const lateMs = options.lateMs ?? 300
  const seen = alreadyScheduled instanceof Set
    ? alreadyScheduled
    : new Set(alreadyScheduled ?? [])
  const earliest = elapsedMs - lateMs
  const latest = elapsedMs + windowMs
  const toSchedule = []
  const expired = []

  for (const cue of cues) {
    if (seen.has(cue.id)) continue
    if (cue.atMs < earliest) {
      expired.push(cue.id)
    } else if (cue.atMs <= latest) {
      toSchedule.push({ cue, delayMs: cue.atMs - elapsedMs })
    }
  }

  return { toSchedule, expired }
}
