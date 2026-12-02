import { ARMANDO_PLAN, ownedStrengthFromPlan } from './plan.js'

const CARDIO_KEYS = ['warmupSec', 'jogSec', 'walkSec', 'blocks', 'cooldownSec']

function cloneCardio(cardio) {
  if (!cardio || typeof cardio !== 'object' || Array.isArray(cardio)) return null
  return {
    warmupSec: cardio.warmupSec,
    jogSec: cardio.jogSec,
    walkSec: cardio.walkSec,
    blocks: cardio.blocks,
    cooldownSec: cardio.cooldownSec ?? null,
  }
}

function withCardioAliases(id, name, cardio, strength = null) {
  const block = cloneCardio(cardio)
  const base = { id, name, cardio: block, strength }
  return block ? { ...base, ...block } : base
}

const CARDIO_L1 = { warmupSec: 300, jogSec: 30, walkSec: 90, blocks: 4, cooldownSec: null }
const CARDIO_L2 = { warmupSec: 300, jogSec: 45, walkSec: 90, blocks: 4, cooldownSec: null }
const STRENGTH_S1 = ownedStrengthFromPlan(ARMANDO_PLAN, { legsWeek: 1 })
const STRENGTH_S2 = ownedStrengthFromPlan(ARMANDO_PLAN, { legsWeek: 2 })

/** Semillas genéricas (perfil nuevo). Cardio = niveles 1/2; ya no se llaman «Semana N». */
export const SEED_ROUTINES = [
  withCardioAliases('s1', 'Intervalos 30/90', CARDIO_L1),
  withCardioAliases('s2', 'Intervalos 45/90', CARDIO_L2),
]

/**
 * Plantilla de biblioteca personal (perfil Armando / bootstrap local vacío).
 * Es dato de usuario en `account_profiles.blob.routines`, no un merge forzado:
 * cualquier perfil puede crear el mismo esquema (cardio / fuerza / mixta) desde la UI.
 * Cardio = intervalos; Fuerza = venues + legsWeek del plan; Jornada = ambas.
 */
export const ARMANDO_SEED_ROUTINES = [
  withCardioAliases('s1', 'Intervalos 30/90', CARDIO_L1),
  withCardioAliases('s2', 'Intervalos 45/90', CARDIO_L2),
  withCardioAliases('f-s1', 'Fuerza S1', null, STRENGTH_S1),
  withCardioAliases('f-s2', 'Fuerza S2', null, STRENGTH_S2),
  withCardioAliases('j-s1', 'Jornada S1', CARDIO_L1, STRENGTH_S1),
  withCardioAliases('j-s2', 'Jornada S2', CARDIO_L2, STRENGTH_S2),
]

/** Semana personal plantilla: Lun/Jue → instancia `j-s1` de biblioteca. Notificaciones van en el editor de semana. */
export const ARMANDO_SEED_WEEK = Object.freeze({
  id: 'w-armando',
  name: 'Mi semana',
  goal: 'Lun y jue: jornada completa S1',
  scheduleTime: '16:30',
  assignments: Object.freeze({ 1: 'j-s1', 4: 'j-s1' }),
})

/** Solo biblioteca vacía: Armando arranca con la plantilla; el resto con Intervalos 30/90 y 45/90. */
export function seedRoutinesForProfile(profileId) {
  return profileId === 'armando' ? ARMANDO_SEED_ROUTINES : SEED_ROUTINES
}

/**
 * Bloque de intervalos: `routine.cardio` nested, o campos planos legacy.
 * `cardio: null` (fuerza-sola) no cae a aliases residuales.
 * @returns {{warmupSec:number, jogSec:number, walkSec:number, blocks:number, cooldownSec:number|null}|null}
 */
export function cardioOf(routine) {
  if (!routine || typeof routine !== 'object') return null
  if ('cardio' in routine) return cloneCardio(routine.cardio)
  if (CARDIO_KEYS.some((key) => key in routine)) {
    return cloneCardio({
      warmupSec: routine.warmupSec,
      jogSec: routine.jogSec,
      walkSec: routine.walkSec,
      blocks: routine.blocks,
      cooldownSec: routine.cooldownSec ?? null,
    })
  }
  return null
}

/** Vista plana del bloque de intervalos para `buildTimeline` / editor.
 * `null` = sin cardio (fuerza-sola); no cae al objeto rutina ni a aliases residuales. */
export function asIntervalRoutine(routine) {
  return cardioOf(routine)
}

/** True si la rutina declara parte de fuerza (venues del plan). */
export function hasStrengthPart(routine) {
  const strength = routine?.strength
  return strength != null && typeof strength === 'object' && !Array.isArray(strength)
}

/**
 * Kind derivado: `cardio` | `strength` | `mixed`. Sin partes → `null`.
 * @returns {'cardio'|'strength'|'mixed'|null}
 */
export function kindOf(routine) {
  const hasCardio = cardioOf(routine) != null
  const hasStrength = hasStrengthPart(routine)
  if (hasCardio && hasStrength) return 'mixed'
  if (hasStrength) return 'strength'
  if (hasCardio) return 'cardio'
  return null
}

/** Sesión: sin cardio → strength-only; con cardio → intervals (aunque no haya fuerza). */
export function sessionModeOf(routine) {
  return cardioOf(routine) == null ? 'strength-only' : 'intervals'
}

/**
 * @param {{warmupSec:number, jogSec:number, walkSec:number, blocks:number, cooldownSec:number|null}|{cardio?:object}} routine
 * @returns {{kind:'warmup'|'jog'|'walk'|'cooldown', block:number|null, startMs:number, durationMs:number|null}[]}
 */
export function buildTimeline(routine) {
  const timeline = []
  let cursor = 0
  const interval = asIntervalRoutine(routine)
  if (!interval) return timeline

  const push = (kind, block, durationSec) => {
    const durationMs = durationSec == null ? null : durationSec * 1000
    timeline.push({ kind, block, startMs: cursor, durationMs })
    if (durationMs != null) cursor += durationMs
  }

  if (interval.warmupSec !== 0) push('warmup', null, interval.warmupSec)
  for (let block = 1; block <= interval.blocks; block += 1) {
    push('jog', block, interval.jogSec)
    push('walk', block, interval.walkSec)
  }
  push('cooldown', null, interval.cooldownSec)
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
