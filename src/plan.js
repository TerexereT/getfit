/** Plan versionado de trote suave y dosis de fuerza prescrita (catálogo, no ejecución). */

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    if (Array.isArray(value)) {
      for (const item of value) deepFreeze(item)
    } else {
      for (const key of Object.keys(value)) deepFreeze(value[key])
    }
    Object.freeze(value)
  }
  return value
}

const UPPER = [
  {
    id: 'assisted-pullup',
    name: 'Dominada asistida',
    sets: 3,
    repsMin: 3,
    repsMax: 5,
    restSec: 150,
    variants: ['assisted', 'negative', 'row'],
    cue: '3×3–5 con apoyo estable de pies',
  },
  {
    id: 'dips',
    name: 'Fondos en paralelas',
    sets: 2,
    repsMin: 3,
    repsMax: 3,
    restSec: 150,
    variants: ['assisted', 'omit-shoulder', 'incline-pushup'],
    cue: '2×3; no bajar más allá del rango cómodo',
  },
  {
    id: 'pushup',
    name: 'Flexiones',
    sets: 2,
    repsMin: 6,
    repsMax: 6,
    restSec: 90,
    variants: ['standard', 'incline'],
    cue: '2×6; quedarse en 5 si la sexta se fuerza',
  },
  {
    id: 'australian-row',
    name: 'Remo australiano',
    sets: 2,
    repsMin: 6,
    repsMax: 10,
    restSec: 90,
    variants: ['bent-knees', 'more-upright', 'omit'],
    cue: '2×6–10; rodillas flexionadas o más vertical al inicio',
  },
]

const LOWER_WEEK1 = [
  {
    id: 'box-squat',
    name: 'Sentadilla a banco',
    sets: 1,
    repsMin: 8,
    repsMax: 8,
    restSec: 75,
    side: null,
    cue: '1×8; sentarse y levantarse con control',
  },
  {
    id: 'reverse-lunge',
    name: 'Zancada hacia atrás con apoyo',
    sets: 1,
    repsMin: 5,
    repsMax: 5,
    restSec: 75,
    side: 'LR',
    cue: '1×5 por lado; no sumar L y R',
  },
  {
    id: 'glute-bridge',
    name: 'Puente de glúteos',
    sets: 1,
    repsMin: 10,
    repsMax: 10,
    restSec: 75,
    side: null,
    cue: '1×10',
  },
  {
    id: 'calf-raise',
    name: 'Elevación de talones',
    sets: 1,
    repsMin: 10,
    repsMax: 10,
    restSec: 75,
    side: null,
    cue: '1×10 ambos pies',
  },
]

const LOWER_WEEK2 = [
  {
    id: 'box-squat',
    name: 'Sentadilla a banco',
    sets: 2,
    repsMin: 8,
    repsMax: 8,
    restSec: 75,
    side: null,
    cue: '2×8 si recuperó bien',
  },
  {
    id: 'reverse-lunge',
    name: 'Zancada hacia atrás con apoyo',
    sets: 1,
    repsMin: 6,
    repsMax: 6,
    restSec: 75,
    side: 'LR',
    cue: '1×6 por lado',
  },
  {
    id: 'glute-bridge',
    name: 'Puente de glúteos',
    sets: 2,
    repsMin: 10,
    repsMax: 10,
    restSec: 75,
    side: null,
    cue: '2×10',
  },
  {
    id: 'calf-raise',
    name: 'Elevación de talones',
    sets: 1,
    repsMin: 12,
    repsMax: 12,
    restSec: 75,
    side: null,
    cue: '1×12',
  },
]

export const SEED_PLAN = deepFreeze({
  version: 1,
  levels: [
    { id: 1, jogSec: 30, walkSec: 90, blocks: 4, warmupSec: 300, maxJogSec: 120 },
    { id: 2, jogSec: 45, walkSec: 90, blocks: 4, warmupSec: 300, maxJogSec: 180 },
    { id: 3, jogSec: 60, walkSec: 90, blocks: 4, warmupSec: 300, maxJogSec: 240 },
  ],
  strength: {
    upper: UPPER,
    lower: {
      semana1: LOWER_WEEK1,
      semana2: LOWER_WEEK2,
    },
  },
})

/** Trote planeado de un nivel: bloques × segundos de jog por tramo. */
export function plannedJogSec(level) {
  return level.blocks * level.jogSec
}

/**
 * Copia profunda inmutable. Mutar el snapshot no altera el origen
 * (y el snapshot queda frozen).
 */
export function snapshotPlan(plan) {
  const clone = structuredClone(plan ?? SEED_PLAN)
  return deepFreeze(clone)
}
