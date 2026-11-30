const COMMUTE = ['none', 'home_work', 'home_gym', 'home_park', 'work_gym']
const COMMUTE_MODE = ['walk', 'jog']
const CARDIO = ['none', 'outdoor_intervals', 'outdoor_steady', 'machine']
const STRENGTH = ['none', 'bars', 'gym', 'bodyweight']
const ORDER = [
  'cardio_then_strength',
  'strength_then_cardio',
  'commute_only',
  'strength_only',
  'cardio_only',
]
const INTENSITY = ['easy', 'firm']
const SOURCE = ['config', 'manual']
const TIME_BUDGETS = [20, 30, 45, 60]

const PLACE = {
  home: 'Casa',
  work: 'Trabajo',
  gym: 'Gym',
  park: 'Parque',
  bars: 'Barras',
  machine: 'Cinta',
}

const COMMUTE_MAP = {
  home_work: { from: 'home', to: 'work' },
  home_gym: { from: 'home', to: 'gym' },
  home_park: { from: 'home', to: 'park' },
  work_gym: { from: 'work', to: 'gym' },
}

const STRENGTH_LABEL = {
  bars: 'Fuerza · barras',
  gym: 'Fuerza · gym',
  bodyweight: 'Fuerza · peso corporal',
}

const FALLBACK_LEVEL = { warmupSec: 300, jogSec: 30, walkSec: 90 }

const NEUTRAL = {
  commute: 'none',
  commuteMode: 'walk',
  cardio: 'outdoor_intervals',
  strength: 'bars',
  order: 'cardio_then_strength',
  timeBudgetMin: 30,
  intensity: 'easy',
  daysPerWeek: 3,
  source: 'config',
}

const SEEDS = {
  armando: {
    commute: 'home_park',
    commuteMode: 'walk',
    cardio: 'outdoor_intervals',
    strength: 'bars',
    order: 'cardio_then_strength',
    timeBudgetMin: 30,
    intensity: 'easy',
    daysPerWeek: 3,
    source: 'config',
  },
  novia: {
    commute: 'home_work',
    commuteMode: 'walk',
    cardio: 'none',
    strength: 'none',
    order: 'cardio_then_strength',
    timeBudgetMin: 20,
    intensity: 'easy',
    daysPerWeek: 5,
    source: 'config',
  },
}

function pick(value, allowed, fallback) {
  return allowed.includes(value) ? value : fallback
}

function catalogFor(levels, levelId) {
  const list = Array.isArray(levels) ? levels : []
  const found = list.find((row) => row && row.id === levelId)
    || list.find((row) => row && row.id === 1)
    || list[0]
  if (!found) return { ...FALLBACK_LEVEL }
  return {
    warmupSec: Number.isFinite(found.warmupSec) ? found.warmupSec : FALLBACK_LEVEL.warmupSec,
    jogSec: Number.isFinite(found.jogSec) ? found.jogSec : FALLBACK_LEVEL.jogSec,
    walkSec: Number.isFinite(found.walkSec) ? found.walkSec : FALLBACK_LEVEL.walkSec,
  }
}

function venueOf(stage) {
  if (stage.kind === 'commute') return stage.to
  if (stage.kind === 'cardio') return stage.place
  if (stage.kind === 'strength') return stage.venue === 'bars' ? 'bars' : stage.venue
  return null
}

function transferLabel(from, to) {
  if (from === 'park' && to === 'bars') return 'Caminá hasta las barras'
  if (to === 'gym') return 'Llegá al gym'
  if (to === 'machine') return 'Pasá a la cinta'
  return `Traslado · ${PLACE[from] || from} → ${PLACE[to] || to}`
}

function blocksFor(timeBudgetMin) {
  if (timeBudgetMin <= 20) return 3
  if (timeBudgetMin <= 30) return 4
  if (timeBudgetMin <= 45) return 5
  return 6
}

function dayPatternFor(nDays) {
  const dayPattern = Array(7).fill(0)
  if (nDays >= 7) {
    dayPattern.fill(1)
    return dayPattern
  }
  if (nDays === 1) {
    dayPattern[0] = 1
    return dayPattern
  }
  for (let i = 0; i < nDays; i += 1) {
    dayPattern[Math.round((i * 6) / (nDays - 1))] = 1
  }
  return dayPattern
}

/** `armando`/`novia` solo para esos ids (migración/import titular). Cualquier otro perfil: NEUTRAL. */
export function seedFor(userId) {
  const seed = SEEDS[userId] || NEUTRAL
  return { ...seed }
}

export function sanitizeConfig(raw) {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const days = Math.trunc(Number(source.daysPerWeek))
  const time = Number(source.timeBudgetMin)
  return {
    commute: pick(source.commute, COMMUTE, NEUTRAL.commute),
    commuteMode: pick(source.commuteMode, COMMUTE_MODE, NEUTRAL.commuteMode),
    cardio: pick(source.cardio, CARDIO, NEUTRAL.cardio),
    strength: pick(source.strength, STRENGTH, NEUTRAL.strength),
    order: pick(source.order, ORDER, NEUTRAL.order),
    timeBudgetMin: TIME_BUDGETS.includes(time) ? time : NEUTRAL.timeBudgetMin,
    intensity: pick(source.intensity, INTENSITY, NEUTRAL.intensity),
    daysPerWeek: Number.isFinite(days) ? Math.min(7, Math.max(1, days)) : NEUTRAL.daysPerWeek,
    source: pick(source.source, SOURCE, NEUTRAL.source),
  }
}

/**
 * Compone etapas y dosis a partir de la config. Puro.
 * `source:'manual'` no se aplica acá: lo hace quien arma la salida.
 */
export function resolveRoutine(config, levels) {
  const cfg = sanitizeConfig(config)
  let levelId = 1
  if (cfg.intensity === 'firm') levelId = 2
  if (cfg.cardio === 'outdoor_intervals' && cfg.intensity === 'firm' && cfg.timeBudgetMin >= 45) {
    levelId = 3
  }
  const cat = catalogFor(levels, levelId)
  const blocks = blocksFor(cfg.timeBudgetMin)

  const raw = []
  const pushCommute = () => {
    if (cfg.commute === 'none') return
    const map = COMMUTE_MAP[cfg.commute]
    if (!map) return
    raw.push({
      kind: 'commute',
      from: map.from,
      to: map.to,
      mode: cfg.commuteMode,
      label: `${PLACE[map.from]} → ${PLACE[map.to]} · ${cfg.commuteMode === 'jog' ? 'trote' : 'caminata'}`,
    })
  }
  const pushCardio = () => {
    if (cfg.cardio === 'none') return
    if (cfg.cardio === 'outdoor_intervals') {
      raw.push({
        kind: 'cardio',
        style: 'intervals',
        place: 'park',
        label: `Intervalos afuera · niv. ${levelId}`,
        warmupSec: cat.warmupSec,
        jogSec: cat.jogSec,
        walkSec: cat.walkSec,
        blocks,
      })
      return
    }
    if (cfg.cardio === 'outdoor_steady') {
      raw.push({
        kind: 'cardio',
        style: 'steady',
        place: 'park',
        label: 'Cardio continuo afuera',
        minutes: Math.max(10, cfg.timeBudgetMin - (cfg.strength !== 'none' ? 15 : 0)),
      })
      return
    }
    if (cfg.cardio === 'machine') {
      raw.push({
        kind: 'cardio',
        style: 'machine',
        place: 'machine',
        label: 'Cinta / máquina',
        minutes: Math.max(8, Math.round(cfg.timeBudgetMin * 0.35)),
      })
    }
  }
  const pushStrength = () => {
    if (cfg.strength === 'none') return
    raw.push({
      kind: 'strength',
      venue: cfg.strength,
      label: STRENGTH_LABEL[cfg.strength] || 'Fuerza',
    })
  }

  if (cfg.order === 'commute_only') {
    pushCommute()
  } else if (cfg.order === 'strength_only') {
    pushCommute()
    pushStrength()
  } else if (cfg.order === 'cardio_only') {
    pushCommute()
    pushCardio()
  } else if (cfg.order === 'strength_then_cardio') {
    pushCommute()
    pushStrength()
    pushCardio()
  } else {
    pushCommute()
    pushCardio()
    pushStrength()
  }

  const stages = []
  const gaps = []
  raw.forEach((st, i) => {
    if (i > 0) {
      const prev = raw[i - 1]
      const from = venueOf(prev)
      const to = venueOf(st)
      if (from && to && from !== to) {
        const label = transferLabel(from, to)
        const cta = st.kind === 'strength' ? 'Empezar fuerza' : 'Continuar'
        stages.push({
          kind: 'transfer',
          from,
          to,
          label,
          mode: 'libre',
          cta,
        })
        gaps.push({
          id: `g-${from}-${to}`,
          after: prev.kind === 'cardio' ? 'cardio' : prev.kind,
          label,
          cta,
          mode: 'libre',
        })
      }
    }
    stages.push(st)
  })

  const interval = stages.find((stage) => stage.kind === 'cardio' && stage.style === 'intervals')
  const cardioSec = interval
    ? interval.warmupSec + interval.blocks * (interval.jogSec + interval.walkSec)
    : (stages.find((stage) => stage.kind === 'cardio')?.minutes || 0) * 60
  const titleBits = stages.filter((stage) => stage.kind !== 'transfer').map((stage) => stage.label.split(' · ')[0])

  return {
    stages,
    gaps,
    meta: { levelId },
    levelId,
    blocks: interval?.blocks || blocks,
    warmupSec: interval?.warmupSec || cat.warmupSec,
    jogSec: interval?.jogSec || cat.jogSec,
    walkSec: interval?.walkSec || cat.walkSec,
    cardioSec,
    daysPerWeek: cfg.daysPerWeek,
    dayPattern: dayPatternFor(cfg.daysPerWeek),
    title: titleBits.slice(0, 3).join(' + ') || 'Sin etapas',
    hasIntervals: Boolean(interval),
  }
}

/** Play de fuerza sin cardio: orden `strength_only` o etapas sin cardio y con fuerza. */
export function resolveRunMode(config, levels) {
  const cfg = sanitizeConfig(config)
  if (cfg.order === 'strength_only') return 'strength-only'
  const resolved = resolveRoutine(cfg, levels)
  const hasCardio = resolved.stages.some((stage) => stage.kind === 'cardio')
  const hasStrength = resolved.stages.some((stage) => stage.kind === 'strength')
  if (hasStrength && !hasCardio) return 'strength-only'
  return 'intervals'
}

/** Pisa bloques y el nivel (pin o meta) cuando `source!=='manual'`. */
export function applyResolvedDose(plan, { settings, resolved, source } = {}) {
  const next = structuredClone(plan && typeof plan === 'object' ? plan : {})
  const src = source === 'manual' ? 'manual' : 'config'
  next.source = src
  next.legsWeek = settings?.legsWeek === 2 ? 2 : 1
  if (src === 'manual') {
    const id = settings?.activeLevelId
    next.levelId = id === 2 || id === 3 ? id : 1
    return next
  }
  const pinned = settings?.levelPinned === true
  const proposed = resolved?.meta?.levelId ?? resolved?.levelId
  let levelId
  if (pinned) {
    const id = settings?.activeLevelId
    levelId = id === 2 || id === 3 ? id : 1
  } else if (proposed === 1 || proposed === 2 || proposed === 3) {
    levelId = proposed
  } else {
    const id = settings?.activeLevelId
    levelId = id === 2 || id === 3 ? id : 1
  }
  next.levelId = levelId
  const level = Array.isArray(next.levels) ? next.levels.find((row) => row.id === levelId) : null
  if (level && Number.isFinite(resolved?.blocks)) level.blocks = resolved.blocks
  return next
}

export function gapAfterCardio(gaps) {
  if (!Array.isArray(gaps)) return null
  return gaps.find((gap) => gap && gap.after === 'cardio') ?? null
}

export function startGapRun(gap, arrivedAt) {
  if (!gap) return { strengthStartedAt: arrivedAt, pendingGap: null }
  return {
    strengthStartedAt: null,
    pendingGap: { ...gap, startedAt: arrivedAt },
  }
}

export function finishGapRun(pendingGap, endedAt) {
  if (!pendingGap) return { gapRun: null, strengthStartedAt: endedAt }
  const run = {
    id: pendingGap.id,
    after: pendingGap.after,
    label: pendingGap.label,
    mode: pendingGap.mode,
    cta: pendingGap.cta,
    startedAt: pendingGap.startedAt,
    endedAt,
  }
  if (pendingGap.seconds != null) run.seconds = pendingGap.seconds
  return { gapRun: run, strengthStartedAt: endedAt }
}

/** Candidatos de `resolveRoutine` con el mapa guardado `{ items, dismissed }`. */
export function effectiveGaps(resolved, saved) {
  const candidates = Array.isArray(resolved?.gaps) ? resolved.gaps : []
  const items = Array.isArray(saved?.items) ? saved.items : []
  const dismissed = new Set(Array.isArray(saved?.dismissed) ? saved.dismissed : [])
  const overlayById = new Map()
  for (const item of items) {
    if (item && typeof item === 'object' && typeof item.id === 'string') {
      overlayById.set(item.id, item)
    }
  }
  const next = []
  for (const gap of candidates) {
    if (!gap || typeof gap.id !== 'string' || dismissed.has(gap.id)) continue
    const overlay = overlayById.get(gap.id)
    if (!overlay) {
      next.push({ ...gap })
      continue
    }
    const patched = { ...gap }
    if (overlay.label != null) patched.label = overlay.label
    if (overlay.cta != null) patched.cta = overlay.cta
    if (overlay.mode === 'libre' || overlay.mode === 'timed') patched.mode = overlay.mode
    if (overlay.seconds != null) patched.seconds = overlay.seconds
    next.push(patched)
  }
  return next
}
