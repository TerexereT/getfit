/** Reloj `m:ss`. Los minutos no se recortan a 59. */
export function formatClock(sec) {
  const total = Number.isFinite(sec) ? Math.max(0, Math.floor(sec)) : 0
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

/** Una línea de resumen. Omite el calentamiento si dura 0. */
export function routineSummary(routine) {
  const parts = []
  if (routine.warmupSec > 0) parts.push(`${formatClock(routine.warmupSec)} calentamiento`)
  parts.push(`${routine.blocks} × (${formatClock(routine.jogSec)} trote + ${formatClock(routine.walkSec)} caminata)`)
  if (routine.cooldownSec == null) parts.push('enfriamiento libre')
  else parts.push(`enfriamiento ${formatClock(routine.cooldownSec)}`)
  return parts.join(' · ')
}

/**
 * Tiempo fijo (sin enfriamiento libre), trote acumulado y cantidad de bloques.
 * Semana 1 → 780 s, 120 s, 4.
 */
export function routineTotals(routine) {
  const blocks = routine.blocks
  const jogTotalSec = blocks * routine.jogSec
  const cooldown = routine.cooldownSec == null ? 0 : routine.cooldownSec
  const fixedSec = routine.warmupSec + blocks * (routine.jogSec + routine.walkSec) + cooldown
  return { fixedSec, jogTotalSec, blocks }
}
