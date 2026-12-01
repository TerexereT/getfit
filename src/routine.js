/** Semillas de rutina. cooldownSec null = enfriamiento libre («Caminá hasta llegar»).
 * s1 mapea a nivel 1 (30 s), s2 a nivel 2 (45 s). */
export const SEED_ROUTINES = [
  { id: 's1', name: 'Semana 1', warmupSec: 300, jogSec: 30, walkSec: 90, blocks: 4, cooldownSec: null },
  { id: 's2', name: 'Semana 2', warmupSec: 300, jogSec: 45, walkSec: 90, blocks: 4, cooldownSec: null },
]

/**
 * @param {{warmupSec:number, jogSec:number, walkSec:number, blocks:number, cooldownSec:number|null}} routine
 * @returns {{kind:'warmup'|'jog'|'walk'|'cooldown', block:number|null, startMs:number, durationMs:number|null}[]}
 */
export function buildTimeline(routine) {
  const timeline = []
  let cursor = 0

  const push = (kind, block, durationSec) => {
    const durationMs = durationSec == null ? null : durationSec * 1000
    timeline.push({ kind, block, startMs: cursor, durationMs })
    if (durationMs != null) cursor += durationMs
  }

  if (routine.warmupSec !== 0) push('warmup', null, routine.warmupSec)
  for (let block = 1; block <= routine.blocks; block += 1) {
    push('jog', block, routine.jogSec)
    push('walk', block, routine.walkSec)
  }
  push('cooldown', null, routine.cooldownSec)
  return timeline
}

/** Warmup + cooldown open-ended, sin jogs. `blocks: 0` omite el for de intervalos. */
export function buildWalkOnlyTimeline({ warmupSec }) {
  return buildTimeline({
    warmupSec,
    jogSec: 0,
    walkSec: 0,
    blocks: 0,
    cooldownSec: null,
  })
}

/** Suma los segmentos con duración fija. El enfriamiento libre no cuenta. */
export function totalFixedMs(timeline) {
  let total = 0
  for (const segment of timeline) {
    if (segment.durationMs != null) total += segment.durationMs
  }
  return total
}

/**
 * El instante exacto de un límite pertenece al segmento siguiente.
 * elapsedMs negativo se trata como 0.
 * Si todo es fijo y el tiempo pasa del final, el último queda con remainingMs 0.
 */
export function positionAt(timeline, elapsedMs) {
  const elapsed = elapsedMs < 0 ? 0 : elapsedMs
  const fixed = totalFixedMs(timeline)
  if (timeline.length === 0) {
    return {
      index: -1,
      segment: null,
      remainingMs: 0,
      inSegmentMs: 0,
      openEnded: false,
      totalFixedMs: fixed,
    }
  }

  for (let index = 0; index < timeline.length; index += 1) {
    const segment = timeline[index]
    const isLast = index === timeline.length - 1
    if (segment.durationMs == null) {
      return {
        index,
        segment,
        remainingMs: null,
        inSegmentMs: elapsed - segment.startMs,
        openEnded: true,
        totalFixedMs: fixed,
      }
    }
    const end = segment.startMs + segment.durationMs
    if (elapsed < end || isLast) {
      const pastEnd = elapsed >= end
      return {
        index,
        segment,
        remainingMs: pastEnd ? 0 : end - elapsed,
        inSegmentMs: pastEnd ? segment.durationMs : elapsed - segment.startMs,
        openEnded: false,
        totalFixedMs: fixed,
      }
    }
  }
}

/**
 * Conteo 3-2-1-0 al cierre de cada segmento fijo, solo si el instante cae
 * dentro del segmento (el «0» va en el límite). Empieza a −3 s: tres count
 * y el cierre es start|finish en el 0.
 */
export function cuesFor(timeline) {
  const cues = []
  for (let index = 0; index < timeline.length; index += 1) {
    const segment = timeline[index]
    if (segment.durationMs == null) continue
    const end = segment.startMs + segment.durationMs
    const next = timeline[index + 1]
    const closing = segment.kind === 'jog'
      ? 'finish'
      : (next?.kind === 'jog' || next?.kind === 'walk' ? 'start' : 'finish')
    const marks = [
      { seconds: 3, type: 'count' },
      { seconds: 2, type: 'count' },
      { seconds: 1, type: 'count' },
      { seconds: 0, type: closing },
    ]
    for (const mark of marks) {
      const atMs = end - mark.seconds * 1000
      if (atMs >= segment.startMs) {
        cues.push({ id: `${index}-${mark.type}-${mark.seconds}`, atMs, type: mark.type })
      }
    }
  }
  cues.sort((a, b) => a.atMs - b.atMs)
  return cues
}
