/** HTML/helpers de asistencia Exercise API (sheet, buscador, chip). Sin JSON del ref en UI. */

import { EXERCISEAPI_PROVIDER, canonicalFromAlias, resolveLookup } from './exerciseMatch.js'
import { cacheKeyDetail, cacheKeyRef } from './exerciseCache.js'
import { quotaBarHtml, quotaBlockedCopy } from './exerciseQuota.js'

export const HELP_TIP = 'Cómo se hace'
export const HELP_BRIEF_CTA = 'Ver más detalle'
export const HELP_SUMMARY_SCHEMA = 'getfit.helpSummary.v1'
export const HELP_HOW_TO_MAX = 4
export const HELP_OVERVIEW_MAX = 400
export const SEARCH_DEBOUNCE_MS = 250
export const EXERCISE_API_DOCS_URL = 'https://exerciseapi.dev/docs'
export const EXERCISE_API_UPGRADE_URL = 'https://exerciseapi.dev/dashboard/billing'

export const SEARCH_FILTERS = Object.freeze({
  category: Object.freeze([
    'all', 'calisthenics', 'strength', 'yoga', 'mobility', 'stretching',
    'pilates', 'plyometrics', 'conditioning', 'physical_therapy',
    'olympic_weightlifting', 'powerlifting', 'strongman',
  ]),
  level: Object.freeze(['all', 'beginner', 'intermediate', 'advanced']),
  muscle: Object.freeze([
    'all', 'back', 'chest', 'shoulders', 'arms', 'core', 'legs', 'glutes', 'calves',
  ]),
  equipment: Object.freeze([
    'all', 'body only', 'dumbbell', 'barbell', 'kettlebell', 'cable', 'machine', 'resistance band', 'other',
  ]),
})

export const FILTER_LABELS_ES = Object.freeze({
  category: Object.freeze({
    all: 'Todas',
    calisthenics: 'Calistenia',
    strength: 'Fuerza',
    yoga: 'Yoga',
    mobility: 'Movilidad',
    stretching: 'Estiramiento',
    pilates: 'Pilates',
    plyometrics: 'Pliometría',
    conditioning: 'Acondicionamiento',
    physical_therapy: 'Fisioterapia',
    olympic_weightlifting: 'Halterofilia',
    powerlifting: 'Powerlifting',
    strongman: 'Strongman',
  }),
  level: Object.freeze({
    all: 'Todas',
    beginner: 'Principiante',
    intermediate: 'Intermedio',
    advanced: 'Avanzado',
  }),
  muscle: Object.freeze({
    all: 'Todas',
    back: 'Espalda',
    chest: 'Pecho',
    shoulders: 'Hombros',
    arms: 'Brazos',
    core: 'Core',
    legs: 'Piernas',
    glutes: 'Glúteos',
    calves: 'Pantorrillas',
  }),
  equipment: Object.freeze({
    all: 'Todas',
    'body only': 'Peso corporal',
    dumbbell: 'Mancuerna',
    barbell: 'Barra',
    kettlebell: 'Pesa rusa',
    cable: 'Polea',
    machine: 'Máquina',
    'resistance band': 'Banda',
    other: 'Otro',
  }),
})

function nonEmptyString(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : ''
}

export function escapeHelpHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export function linkedProviderName(ref, provider = EXERCISEAPI_PROVIDER) {
  if (!ref || typeof ref !== 'object') return ''
  const entry = ref.providers?.[provider]
  return nonEmptyString(entry?.name) || nonEmptyString(ref.canonicalName)
}

export function hasExerciseLink(ref, provider = EXERCISEAPI_PROVIDER) {
  return Boolean(nonEmptyString(ref?.providers?.[provider]?.id))
}

/** true solo si el pick actual ya está persistido con el mismo provider id. */
export function isPickLinked(ref, pick, provider = EXERCISEAPI_PROVIDER) {
  const persisted = nonEmptyString(ref?.providers?.[provider]?.id)
  const pickId = nonEmptyString(pick?.id)
  return Boolean(persisted && pickId && persisted === pickId)
}

export function defaultSearchQuery(local) {
  return canonicalFromAlias(local) || nonEmptyString(local?.name)
}

export function listKeyForExercise(exercise, legsWeek) {
  if (exercise?.group === 'upper') return 'upper'
  return Number(legsWeek) === 2 ? 'semana2' : 'semana1'
}

export function firstVideo(detail) {
  const list = Array.isArray(detail?.videos) ? detail.videos : []
  const raw = list[0]
  if (typeof raw === 'string' && raw.trim()) {
    return { url: raw.trim(), aspectRatio: '16:9' }
  }
  if (raw && typeof raw === 'object') {
    const url = nonEmptyString(raw.url) || nonEmptyString(raw.src)
    if (!url) return null
    return { url, aspectRatio: nonEmptyString(raw.aspectRatio) || '16:9' }
  }
  const fallback = nonEmptyString(detail?.videoUrl) || nonEmptyString(detail?.video)
  return fallback ? { url: fallback, aspectRatio: '16:9' } : null
}

function asStringList(value) {
  if (Array.isArray(value)) {
    return value.map((item) => {
      if (typeof item === 'string') return item.trim()
      if (item && typeof item === 'object') {
        return nonEmptyString(item.name) || nonEmptyString(item.hint) || nonEmptyString(item.text)
      }
      return ''
    }).filter(Boolean)
  }
  const single = nonEmptyString(value)
  return single ? [single] : []
}

export function searchHits(envelope) {
  if (Array.isArray(envelope)) return envelope.filter((row) => row && typeof row === 'object')
  if (Array.isArray(envelope?.data)) return envelope.data.filter((row) => row && typeof row === 'object')
  return []
}

export function isExerciseCacheCold(cache, local) {
  return !peekFreshExerciseDetail(cache, local)
}

function freshCacheHit(cache, key) {
  if (!key || !cache || typeof cache.get !== 'function') return null
  const hit = cache.get(key)
  if (!hit?.fresh || !hit.value || typeof hit.value !== 'object' || Array.isArray(hit.value)) {
    return null
  }
  return hit
}

/** Detail fresco en caché (ref o provider). No pega a la red ni cuenta cupo. */
export function peekFreshExerciseDetail(cache, local) {
  if (!cache || typeof cache.get !== 'function') return null
  const lookup = resolveLookup(local)
  if (lookup.method === 'none' || !lookup.query) return null
  const fromRef = freshCacheHit(cache, cacheKeyRef(lookup))
  if (fromRef) return { detail: fromRef.value, storedAt: fromRef.storedAt }
  if (lookup.method === 'provider') {
    const fromDetail = freshCacheHit(cache, cacheKeyDetail(lookup.providerId || lookup.query))
    if (fromDetail) return { detail: fromDetail.value, storedAt: fromDetail.storedAt }
  }
  return null
}

const NAME_MAX_HELP = 80
const VIDEO_URL_MAX = 500

function safeVideoUrl(value) {
  const url = nonEmptyString(value)
  if (!url || url.length > VIDEO_URL_MAX) return ''
  if (!url.startsWith('https:')) return ''
  return url
}

export function isHelpSummary(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  if (value.schema !== HELP_SUMMARY_SCHEMA) return false
  if (!nonEmptyString(value.name)) return false
  if (!nonEmptyString(value.fetchedAt)) return false
  if (!Array.isArray(value.howTo)) return false
  return true
}

/** Los términos del proveedor no dejan conservar su contenido más de 30 días sin refrescarlo. */
const HELP_MAX_AGE_MS = 29 * 24 * 60 * 60 * 1000

export function isExpiredHelpSummary(value, now = Date.now()) {
  if (!nonEmptyString(value?.providerId)) return false
  const fetched = Date.parse(value.fetchedAt)
  return !Number.isFinite(fetched) || now - fetched > HELP_MAX_AGE_MS
}

export function cloneHelpSummary(value) {
  if (!isHelpSummary(value) || isExpiredHelpSummary(value)) return undefined
  const howTo = value.howTo
    .filter((item) => typeof item === 'string' && item.trim())
    .map((item) => item.trim().slice(0, HELP_OVERVIEW_MAX))
    .slice(0, HELP_HOW_TO_MAX)
  const summary = {
    schema: HELP_SUMMARY_SCHEMA,
    name: value.name.trim().slice(0, NAME_MAX_HELP),
    overview: nonEmptyString(value.overview).slice(0, HELP_OVERVIEW_MAX),
    howTo,
    fetchedAt: value.fetchedAt.trim(),
  }
  const providerId = nonEmptyString(value.providerId)
  if (providerId) summary.providerId = providerId
  const videoUrl = safeVideoUrl(value.videoUrl)
  if (videoUrl) summary.videoUrl = videoUrl
  return summary
}

function isoFrom(value) {
  if (typeof value === 'string' && value.trim()) return value.trim()
  if (typeof value === 'number' && Number.isFinite(value)) {
    const date = new Date(value)
    if (!Number.isNaN(date.valueOf())) return date.toISOString()
  }
  if (value instanceof Date && !Number.isNaN(value.valueOf())) return value.toISOString()
  return new Date().toISOString()
}

/** Compacta un detail de API: howTo corto y videoUrl https opcional. */
export function compactHelpSummary(detail, extras = {}) {
  if (!detail || typeof detail !== 'object' || Array.isArray(detail)) return undefined
  const name = nonEmptyString(detail.name) || nonEmptyString(extras.name)
  if (!name) return undefined
  const howTo = asStringList(detail.instructions || detail.howTo)
    .map((item) => item.slice(0, HELP_OVERVIEW_MAX))
    .slice(0, HELP_HOW_TO_MAX)
  const summary = {
    schema: HELP_SUMMARY_SCHEMA,
    name: name.slice(0, NAME_MAX_HELP),
    overview: nonEmptyString(detail.overview).slice(0, HELP_OVERVIEW_MAX),
    howTo,
    // La edad cuenta desde la copia del servidor, no desde esta lectura.
    fetchedAt: isoFrom(nonEmptyString(detail.syncedAt) || extras.fetchedAt),
  }
  const providerId = nonEmptyString(extras.providerId) || nonEmptyString(detail.id)
  if (providerId) summary.providerId = providerId
  const videoUrl = firstVideo(detail)?.url
  if (videoUrl) summary.videoUrl = videoUrl
  return cloneHelpSummary(summary)
}

function fillVideoUrl(summary, local, cache) {
  if (!summary || summary.videoUrl) return summary
  const peek = peekFreshExerciseDetail(cache, local)
  const videoUrl = safeVideoUrl(firstVideo(peek?.detail)?.url)
  if (videoUrl) summary.videoUrl = videoUrl
  return summary
}

/** Resumen persistido, o derivado de caché fresca. No pega a la red. */
export function helpSummaryFor(local, cache) {
  const stored = cloneHelpSummary(local?.helpSummary)
  if (stored) return fillVideoUrl(stored, local, cache)
  const peek = peekFreshExerciseDetail(cache, local)
  if (!peek) return null
  const providerId = nonEmptyString(local?.exerciseRef?.providers?.[EXERCISEAPI_PROVIDER]?.id)
  return compactHelpSummary(peek.detail, {
    name: local?.name,
    providerId,
    fetchedAt: peek.storedAt,
  }) || null
}

function localDoseLine(local) {
  const sets = Number(local?.prescribedSets ?? local?.sets)
  const min = Number(local?.repsMin)
  const max = Number(local?.repsMax)
  if (!Number.isInteger(sets) || sets <= 0) return ''
  if (local?.side === 'LR' && Number.isInteger(min) && min > 0) return `${sets} × ${min} por lado`
  if (Number.isInteger(min) && Number.isInteger(max) && max !== min) return `${sets} × ${min}–${max}`
  if (Number.isInteger(min) && min > 0) return `${sets} × ${min}`
  return ''
}

function joinList(values) {
  return asStringList(values).join(', ')
}

function cssAspect(ratio) {
  const raw = nonEmptyString(ratio) || '16:9'
  return raw.replace(':', ' / ')
}

export function editorLinkHtml(ref) {
  const linked = hasExerciseLink(ref)
  const name = linkedProviderName(ref)
  const chip = linked
    ? `<span class="ex-chip ok">Vinculado · ${escapeHelpHtml(name)}</span>`
    : '<span class="set-help">Buscá el ejercicio en la biblioteca para asociar una guía.</span>'
  const actions = linked
    ? `<button class="btn" type="button" data-ex-change>Cambiar guía</button>
       <button class="btn ghost" type="button" data-ex-unlink>Quitar guía</button>`
    : `<button class="btn" type="button" data-ex-search>Buscar guía</button>`
  return `<div class="ex-link-row">${chip}<div class="ex-link-actions">${actions}</div></div>`
}

function videoBlockHtml(detail) {
  const video = firstVideo(detail)
  const url = safeVideoUrl(video?.url)
  if (!url) return ''
  const ratio = cssAspect(video.aspectRatio)
  return `<div class="demo-video" id="exercise-help-video" style="aspect-ratio:${escapeHelpHtml(ratio)}">
    <video src="${escapeHelpHtml(url)}" muted loop playsinline autoplay controls aria-label="Demo del movimiento"></video>
    <div class="vid-fallback" hidden>
      <div class="play-orb" aria-hidden="true">▶</div>
      <div>No se pudo reproducir el video</div>
    </div>
    <span class="vid-badge">Demo · loop</span>
  </div>`
}

function firstImageUrl(detail) {
  const list = Array.isArray(detail?.images) ? detail.images : []
  for (const raw of list) {
    const url = typeof raw === 'string'
      ? raw
      : (raw && typeof raw === 'object' ? (nonEmptyString(raw.url) || nonEmptyString(raw.src)) : '')
    const safe = safeVideoUrl(url)
    if (safe) return safe
  }
  return ''
}

function imageBlockHtml(detail) {
  const url = firstImageUrl(detail)
  if (!url) return ''
  const alt = nonEmptyString(detail?.name) || 'Ejercicio'
  return `<figure class="demo-img" id="exercise-help-image"><img src="${escapeHelpHtml(url)}" alt="${escapeHelpHtml(alt)}" loading="lazy" decoding="async" onerror="this.closest('figure')&&(this.closest('figure').hidden=true)"></figure>`
}

function mediaBlockHtml(detail) {
  return videoBlockHtml(detail) || imageBlockHtml(detail)
}

function matchBannerHtml(local, detail) {
  const localName = nonEmptyString(local?.name) || nonEmptyString(local?.localName)
  const apiName = nonEmptyString(detail?.name)
  if (!localName || !apiName) return ''
  return `<div class="match-banner" id="exercise-help-match">
    <span>${escapeHelpHtml(localName)}</span>
    <span class="arrow">→</span>
    <span>${escapeHelpHtml(apiName)}</span>
  </div>`
}

function calloutHtml(kind, title, items) {
  const list = asStringList(items)
  if (!list.length) return ''
  return `<div class="callout ${escapeHelpHtml(kind)}">
    <h4>${escapeHelpHtml(title)}</h4>
    <ul>${list.map((item) => `<li>${escapeHelpHtml(item)}</li>`).join('')}</ul>
  </div>`
}

function sheetChrome(title, extra = '', { back = false } = {}) {
  const close = `<button class="icon-btn" type="button" data-close id="exercise-help-close" aria-label="Cerrar"><svg aria-hidden="true"><use href="#i-x"/></svg></button>`
  if (back) {
    return `<div class="sheet-handle" aria-hidden="true"></div>
    <div class="sheet-head sheet-head-nav">
      <button class="back" type="button" data-ex-help-back id="exercise-help-back" aria-label="Volver al resumen">
        <svg aria-hidden="true"><use href="#i-back"/></svg>Volver
      </button>
      <div class="sheet-head-main">
        <h2 id="dlg-exercise-help-t">${escapeHelpHtml(title)}</h2>
        ${extra}
      </div>
      ${close}
    </div>`
  }
  return `<div class="sheet-handle" aria-hidden="true"></div>
    <div class="sheet-head">
      <div>
        <p class="eyebrow">Asistencia</p>
        <h2 id="dlg-exercise-help-t">${escapeHelpHtml(title)}</h2>
        ${extra}
      </div>
      ${close}
    </div>`
}

export function sheetLoadingHtml(local, { back = false } = {}) {
  const title = nonEmptyString(local?.name) || 'Ejercicio'
  return `${sheetChrome(title, '', { back })}
    <div class="sheet-body" id="exercise-help-body">
      <div class="skel" id="exercise-help-skel" aria-busy="true" aria-label="Cargando">
        <div class="bone video"></div>
        <div class="bone lg"></div>
        <div class="bone" style="width:40%"></div>
        <div class="bone"></div>
        <div class="bone" style="width:85%"></div>
        <div class="bone block"></div>
      </div>
    </div>`
}

export function sheetEmptyHtml(local, { back = false } = {}) {
  const name = nonEmptyString(local?.name) || 'este ejercicio'
  return `${sheetChrome(name, '', { back })}
    <div class="sheet-body" id="exercise-help-body">
      <div class="empty" id="exercise-help-empty">
        <h3>Sin match</h3>
        <p>«${escapeHelpHtml(name)}» no está vinculado. Buscá por nombre, categoría, nivel o músculo y elegí el ejercicio correcto.</p>
        <button class="btn primary block" type="button" data-open-search id="exercise-help-open-search">Abrir buscador</button>
      </div>
    </div>`
}

export function sheetNotFoundHtml(local, { back = false } = {}) {
  const name = nonEmptyString(local?.name) || 'Ejercicio'
  return `${sheetChrome(name, '', { back })}
    <div class="sheet-body" id="exercise-help-body">
      <div class="empty" id="exercise-help-404">
        <h3>No está en la biblioteca</h3>
        <p>No encontramos ese movimiento. Probá el buscador con otro nombre o filtro.</p>
        <button class="btn primary block" type="button" data-open-search id="exercise-help-open-search">Abrir buscador</button>
      </div>
    </div>`
}

export function sheetRateHtml(error, { back = false } = {}) {
  const retry = Number(error?.retryAfter)
  const wait = Number.isFinite(retry) && retry > 0 ? ` Reintentá en ~${Math.ceil(retry)} s.` : ''
  const hint = nonEmptyString(error?.hint)
  const upgrade = nonEmptyString(error?.upgradeUrl) || EXERCISE_API_UPGRADE_URL
  const code = nonEmptyString(error?.code) || 'RATE_LIMIT_EXCEEDED'
  return `${sheetChrome('Biblioteca', '', { back })}
    <div class="sheet-body" id="exercise-help-body">
      <div class="upgrade" id="exercise-help-429">
        <h4>Límite de la API</h4>
        <p>${escapeHelpHtml(code)} · ${escapeHelpHtml(error?.message || 'Free tier 100 req/day.')}${escapeHelpHtml(wait)}${hint ? ` ${escapeHelpHtml(hint)}` : ''}</p>
        <a class="btn primary block" id="exercise-help-upgrade" href="${escapeHelpHtml(upgrade)}" target="_blank" rel="noopener noreferrer">Ver planes / upgrade</a>
      </div>
      <p class="muted" style="font-size:12px;margin:0">docs → ${escapeHelpHtml(EXERCISE_API_DOCS_URL)}</p>
    </div>`
}

export function sheetQuotaHtml(status, { back = false } = {}) {
  const copy = quotaBlockedCopy(status)
  const upgradeBtn = copy.upgrade
    ? `<button class="btn primary block" type="button" data-quota-upgrade id="exercise-help-quota-upgrade">${escapeHelpHtml(copy.cta || 'Pasar a registrado (3)')}</button>`
    : (copy.cta
      ? `<button class="btn primary block" type="button" data-quota-account id="exercise-help-quota-account">${escapeHelpHtml(copy.cta)}</button>`
      : '')
  return `${sheetChrome(copy.title || 'Biblioteca', '', { back })}
    <div class="sheet-body" id="exercise-help-body">
      ${quotaBarHtml(status)}
      <div class="empty" id="exercise-help-quota" style="padding-top:8px">
        <h3>${escapeHelpHtml(copy.title)}</h3>
        <p>${escapeHelpHtml(copy.body)}</p>
        <div class="stack">${upgradeBtn}</div>
      </div>
    </div>`
}

export function sheetBriefHtml({ local, summary } = {}) {
  const title = nonEmptyString(summary?.name) || nonEmptyString(local?.name) || 'Ejercicio'
  const overview = nonEmptyString(summary?.overview) || nonEmptyString(local?.cue)
  const howTo = asStringList(summary?.howTo).slice(0, HELP_HOW_TO_MAX)
  const dose = localDoseLine(local)
  const showDose = dose && dose !== overview
  return `${sheetChrome(title)}
    <div class="sheet-body" id="exercise-help-body">
      ${showDose ? `<p class="muscle" id="exercise-help-dose">${escapeHelpHtml(dose)}</p>` : ''}
      ${overview ? `<p class="overview" id="exercise-help-overview">${escapeHelpHtml(overview)}</p>` : ''}
      ${howTo.length ? `<p class="section-title">Cómo hacerlo</p><ol class="ex-help-steps" id="exercise-help-howto">${howTo.map((step) => `<li>${escapeHelpHtml(step)}</li>`).join('')}</ol>` : ''}
      <div class="stack" style="margin-top:8px">
        <button class="btn primary block" type="button" data-ex-help-more id="exercise-help-more">${escapeHelpHtml(HELP_BRIEF_CTA)}</button>
      </div>
    </div>`
}

export function sheetRichHtml({ local, detail } = {}) {
  const data = detail && typeof detail === 'object' ? detail : {}
  const title = nonEmptyString(data.name) || nonEmptyString(local?.name) || 'Ejercicio'
  const canonical = nonEmptyString(local?.exerciseRef?.canonicalName) || nonEmptyString(data.name)
  const tips = data.exerciseTips || data.tips
  const mistakes = data.commonMistakes || data.mistakes
  const safety = data.safetyInfo || data.safety
  const variations = asStringList(data.variations)
  const primary = joinList(data.primaryMuscles || data.primary)
  const secondary = joinList(data.secondaryMuscles || data.secondary)
  const chips = [data.category, data.level, data.equipment].filter((value) => nonEmptyString(value))
  const overview = nonEmptyString(data.overview)
  const instructions = asStringList(data.instructions)
  return `${sheetChrome(title, canonical ? `<p class="muted">${escapeHelpHtml(canonical)}</p>` : '', { back: true })}
    <div class="sheet-body" id="exercise-help-body">
      ${matchBannerHtml(local, data)}
      ${mediaBlockHtml(data)}
      ${chips.length ? `<div class="meta-row">${chips.map((chip) => `<span class="ex-chip">${escapeHelpHtml(chip)}</span>`).join('')}</div>` : ''}
      ${overview ? `<p class="overview">${escapeHelpHtml(overview)}</p>` : ''}
      ${primary || secondary ? `<p class="muscle">${primary ? `<strong>Primarios:</strong> ${escapeHelpHtml(primary)}` : ''}${primary && secondary ? '<br>' : ''}${secondary ? `<strong>Secundarios:</strong> ${escapeHelpHtml(secondary)}` : ''}</p>` : ''}
      ${instructions.length ? `<p class="section-title">Instrucciones</p><ol class="ex-help-steps">${instructions.map((step) => `<li>${escapeHelpHtml(step)}</li>`).join('')}</ol>` : ''}
      ${calloutHtml('tips', 'Tips', tips)}
      ${calloutHtml('mistakes', 'Errores comunes', mistakes)}
      ${safety ? `<div class="callout safety"><h4>Seguridad</h4><p>${escapeHelpHtml(safety)}</p></div>` : ''}
      ${variations.length ? `<p class="section-title">Variaciones</p>
        <div class="vars" id="exercise-help-vars">
          ${variations.map((name) => `<button type="button" class="var-card" data-search-q="${escapeHelpHtml(name)}"><b>${escapeHelpHtml(name)}</b><span>variación</span></button>`).join('')}
        </div>` : ''}
    </div>`
}

function filterChipsHtml(key, values, current) {
  const labels = FILTER_LABELS_ES[key] || {}
  return values.map((value) => {
    const label = labels[value] || (value === 'all' ? 'Todas' : value.replace(/_/g, ' '))
    const pressed = (current || 'all') === value
    return `<button type="button" class="filter-chip" data-filter="${escapeHelpHtml(key)}" data-value="${escapeHelpHtml(value)}" aria-pressed="${pressed}">${escapeHelpHtml(label)}</button>`
  }).join('')
}

function activeFilterCount(filters = {}) {
  let n = 0
  for (const key of ['category', 'level', 'muscle', 'equipment']) {
    const value = filters[key]
    if (value && value !== 'all') n += 1
  }
  return n
}

function customExerciseRowHtml(name) {
  const label = nonEmptyString(name).slice(0, 40)
  if (!label) return ''
  return `<button type="button" class="addn" data-editor-custom="${escapeHelpHtml(label)}"><svg aria-hidden="true"><use href="#i-pencil"/></svg><span><span>Agregar «${escapeHelpHtml(label)}»</span><small>Ejercicio propio con ese nombre</small></span></button>`
}

export function searchPanelHtml({
  local,
  q = '',
  filters = {},
  rows = [],
  status,
  message = '',
  filtersOpen = false,
  idPrefix = 'exercise',
  showLocal = true,
  headingId = '',
  customName = '',
} = {}) {
  const prefix = idPrefix === 'editor' ? 'editor' : 'exercise'
  const headId = headingId || (prefix === 'editor' ? 'dlg-ex-search-t' : 'dlg-exercise-search-t')
  const localName = nonEmptyString(local?.name) || 'ejercicio'
  const linked = hasExerciseLink(local?.exerciseRef)
  const linkedName = linkedProviderName(local?.exerciseRef)
  const count = rows.length
  const activeFilters = activeFilterCount(filters)
  const quotaHtml = status ? quotaBarHtml(status) : ''
  const filterLabel = activeFilters > 0 ? `Filtros · ${activeFilters}` : 'Filtros'
  const loading = message === 'Buscando…'
  const localLine = showLocal
    ? `<p class="local-inline" id="${prefix}-search-local">
          <span class="ex-chip ${linked ? 'ok' : 'warn'}">${linked ? `Vinculado · ${escapeHelpHtml(linkedName)}` : 'Sin match'}</span>
          <b>${escapeHelpHtml(localName)}</b>
        </p>`
    : ''
  const custom = !loading && count === 0 ? customExerciseRowHtml(customName) : ''
  const emptyCard = message
    ? ''
    : `<div class="empty" id="${prefix}-search-empty" style="padding:18px 8px"><h3>Nada con esos filtros</h3><p>Probá otra categoría o borrá el texto.</p></div>`
  const hits = rows.map((row) => {
    const meta = [row.category, row.level, row.equipment].filter((value) => nonEmptyString(value)).join(' · ')
    const name = nonEmptyString(row.name) || nonEmptyString(row.id)
    const nameEn = nonEmptyString(row.nameEn)
    const enLine = nameEn && nameEn !== name
      ? `<span class="hit-en">${escapeHelpHtml(nameEn)}</span>`
      : ''
    return `<button type="button" class="hit" data-pick-id="${escapeHelpHtml(row.id)}">
              <span class="hit-copy"><b>${escapeHelpHtml(name)}</b>${enLine}<span class="result-meta">${escapeHelpHtml(meta)}</span></span>
              <span class="ex-chip ok">Elegir</span>
            </button>`
  }).join('')
  return `<div class="sheet-handle" aria-hidden="true"></div>
    <div class="sheet-head">
      <div>
        <h2 id="${headId}">Buscar ejercicio</h2>
        ${localLine}
      </div>
      <button class="icon-btn" type="button" data-close id="${prefix}-search-close" aria-label="Cerrar"><svg aria-hidden="true"><use href="#i-x"/></svg></button>
    </div>
    <div class="sheet-body" id="${prefix}-search-body">
      ${quotaHtml ? `<div id="${prefix}-search-quota">${quotaHtml}</div>` : `<div id="${prefix}-search-quota" hidden></div>`}
      <div class="search-toolbar">
        <div class="field search-field">
          <label class="sr-only" for="${prefix}-search-q">Buscar</label>
          <input class="input" id="${prefix}-search-q" value="${escapeHelpHtml(q)}" placeholder="pullup, bench, squat…" autocomplete="off" enterkeyhint="search">
        </div>
        <button class="icon-btn search-filters-btn" type="button" id="${prefix}-search-filters-toggle" data-toggle-filters aria-label="${escapeHelpHtml(filterLabel)}" title="${escapeHelpHtml(filterLabel)}" aria-expanded="${filtersOpen ? 'true' : 'false'}" aria-controls="${prefix}-search-filters"><svg aria-hidden="true"><use href="#i-filter"/></svg></button>
      </div>
      <div id="${prefix}-search-filters" class="search-filters" ${filtersOpen ? '' : 'hidden'}>
        <div class="filter-row">
          <label>Categoría</label>
          <div class="ex-filters">${filterChipsHtml('category', SEARCH_FILTERS.category, filters.category)}</div>
        </div>
        <div class="filter-row">
          <label>Nivel</label>
          <div class="ex-filters">${filterChipsHtml('level', SEARCH_FILTERS.level, filters.level)}</div>
        </div>
        <div class="filter-row">
          <label>Músculo</label>
          <div class="ex-filters">${filterChipsHtml('muscle', SEARCH_FILTERS.muscle, filters.muscle)}</div>
        </div>
        <div class="filter-row">
          <label>Equipo</label>
          <div class="ex-filters">${filterChipsHtml('equipment', SEARCH_FILTERS.equipment, filters.equipment)}</div>
        </div>
      </div>
      <p class="muted" id="${prefix}-search-count" style="margin:0 0 6px;font-size:13px">${message || `${count} resultado${count === 1 ? '' : 's'}`}</p>
      <div class="result-list" id="${prefix}-search-results">
        ${count === 0 ? `${emptyCard}${custom}` : hits}
      </div>
    </div>`
}

export function searchRateHtml(error) {
  const retry = Number(error?.retryAfter)
  const wait = Number.isFinite(retry) && retry > 0 ? ` Reintentá en ~${Math.ceil(retry)} s.` : ''
  const upgrade = nonEmptyString(error?.upgradeUrl) || EXERCISE_API_UPGRADE_URL
  const code = nonEmptyString(error?.code) || 'RATE_LIMIT_EXCEEDED'
  return `<div class="sheet-handle" aria-hidden="true"></div>
    <div class="sheet-head">
      <div>
        <p class="eyebrow">Biblioteca</p>
        <h2 id="dlg-exercise-search-t">Límite de la API</h2>
      </div>
      <button class="icon-btn" type="button" data-close id="exercise-search-close" aria-label="Cerrar"><svg aria-hidden="true"><use href="#i-x"/></svg></button>
    </div>
    <div class="sheet-body" id="exercise-search-body">
      <div class="upgrade" id="exercise-search-429">
        <h4>Límite de la API</h4>
        <p>${escapeHelpHtml(code)} · ${escapeHelpHtml(error?.message || 'Free tier 100 req/day.')}${escapeHelpHtml(wait)}</p>
        <a class="btn primary block" id="exercise-search-upgrade" href="${escapeHelpHtml(upgrade)}" target="_blank" rel="noopener noreferrer">Ver planes / upgrade</a>
      </div>
    </div>`
}

export function searchQuotaHtml(status) {
  const copy = quotaBlockedCopy(status)
  const upgradeBtn = copy.upgrade
    ? `<button class="btn primary block" type="button" data-quota-upgrade id="exercise-search-quota-upgrade">${escapeHelpHtml(copy.cta || 'Pasar a registrado (3)')}</button>`
    : (copy.cta
      ? `<button class="btn primary block" type="button" data-quota-account id="exercise-search-quota-account">${escapeHelpHtml(copy.cta)}</button>`
      : '')
  return `<div class="sheet-handle" aria-hidden="true"></div>
    <div class="sheet-head">
      <div>
        <p class="eyebrow">Biblioteca</p>
        <h2 id="dlg-exercise-search-t">${escapeHelpHtml(copy.title)}</h2>
      </div>
      <button class="icon-btn" type="button" data-close id="exercise-search-close" aria-label="Cerrar"><svg aria-hidden="true"><use href="#i-x"/></svg></button>
    </div>
    <div class="sheet-body" id="exercise-search-body">
      <div id="exercise-search-quota">${quotaBarHtml(status)}</div>
      <div class="empty" id="exercise-search-blocked">
        <h3>${escapeHelpHtml(copy.title)}</h3>
        <p>${escapeHelpHtml(copy.body)}</p>
        <div class="stack">${upgradeBtn}</div>
      </div>
    </div>`
}

function matchPreviewBody(local, pick, detail) {
  const data = detail && typeof detail === 'object' ? detail : null
  if (!data) {
    const localName = nonEmptyString(local?.name) || 'Tu ejercicio'
    const cue = nonEmptyString(local?.cue)
    const pickName = nonEmptyString(pick?.name) || nonEmptyString(pick?.id)
    const meta = [pick?.category, pick?.level, pick?.equipment].filter((value) => nonEmptyString(value)).join(' · ')
    return `<div class="match-pair">
        <div class="match-card">
          <p class="who">Tu rutina (local)</p>
          <h3>${escapeHelpHtml(localName)}</h3>
          ${cue ? `<p>${escapeHelpHtml(cue)}</p>` : ''}
        </div>
        <div class="match-arrow">match</div>
        <div class="match-card api">
          <p class="who">${escapeHelpHtml(EXERCISEAPI_PROVIDER)}</p>
          <h3>${escapeHelpHtml(pickName)}</h3>
          ${meta ? `<p>${escapeHelpHtml(meta)}</p>` : ''}
        </div>
      </div>`
  }
  const chips = [data.category, data.level, data.equipment].filter((value) => nonEmptyString(value))
  const overview = nonEmptyString(data.overview)
  const instructions = asStringList(data.instructions).slice(0, HELP_HOW_TO_MAX)
  const primary = joinList(data.primaryMuscles || data.primary)
  const secondary = joinList(data.secondaryMuscles || data.secondary)
  return `${matchBannerHtml(local, data)}
      ${mediaBlockHtml(data)}
      ${chips.length ? `<div class="meta-row">${chips.map((chip) => `<span class="ex-chip">${escapeHelpHtml(chip)}</span>`).join('')}</div>` : ''}
      ${overview ? `<p class="overview">${escapeHelpHtml(overview)}</p>` : ''}
      ${primary || secondary ? `<p class="muscle">${primary ? `<strong>Primarios:</strong> ${escapeHelpHtml(primary)}` : ''}${primary && secondary ? '<br>' : ''}${secondary ? `<strong>Secundarios:</strong> ${escapeHelpHtml(secondary)}` : ''}</p>` : ''}
      ${instructions.length ? `<p class="section-title">Cómo hacerlo</p><ol class="ex-help-steps">${instructions.map((step) => `<li>${escapeHelpHtml(step)}</li>`).join('')}</ol>` : ''}`
}

export function matchConfirmHtml({ local, pick, detail, linked, loading = false } = {}) {
  const already = linked !== undefined ? Boolean(linked) : isPickLinked(local?.exerciseRef, pick)
  const pickName = nonEmptyString(detail?.name) || nonEmptyString(pick?.name) || nonEmptyString(pick?.id) || 'Ejercicio'
  const linkedName = (already && linkedProviderName(local?.exerciseRef)) || pickName
  const preview = loading
    ? `<div class="skel" id="exercise-match-skel" aria-busy="true" aria-label="Cargando detalle">
        <div class="bone video"></div>
        <div class="bone lg"></div>
        <div class="bone" style="width:40%"></div>
        <div class="bone"></div>
        <div class="bone" style="width:85%"></div>
      </div>`
    : matchPreviewBody(local, pick, detail)
  const foot = loading
    ? ''
    : already
      ? `<div class="sheet-foot" id="exercise-match-foot">
           <span class="ex-chip ok">Vinculado · ${escapeHelpHtml(linkedName)}</span>
           <button class="btn primary block" type="button" data-close id="exercise-match-done">Listo</button>
           <button class="btn ghost block" type="button" data-clear-ref id="exercise-match-clear">Quitar match</button>
         </div>`
      : `<div class="sheet-foot" id="exercise-match-foot">
           <button class="btn primary xl block" type="button" data-confirm-match id="exercise-match-save">Confirmar y guardar</button>
         </div>`
  return `<div class="sheet-handle" aria-hidden="true"></div>
    <div class="sheet-head sheet-head-nav">
      <button class="back" type="button" data-back-search id="exercise-match-back" aria-label="Volver a la lista">
        <svg aria-hidden="true"><use href="#i-back"/></svg>Lista
      </button>
      <div class="sheet-head-main">
        <h2 id="dlg-exercise-search-t">${loading ? 'Cargando…' : escapeHelpHtml(pickName)}</h2>
      </div>
      <button class="icon-btn" type="button" data-close id="exercise-search-close" aria-label="Cerrar"><svg aria-hidden="true"><use href="#i-x"/></svg></button>
    </div>
    <div class="sheet-body" id="exercise-search-body">
      <p class="muted" style="margin:0 0 12px;font-size:14px;line-height:1.45">Revisá el video y la ficha. Volvé a la lista con «Lista» arriba a la izquierda.</p>
      ${preview}
    </div>
    ${foot}`
}

export function searchLoadingHtml(local) {
  return searchPanelHtml({
    local,
    q: defaultSearchQuery(local),
    rows: [],
    message: 'Buscando…',
  }).replace(
    '<div class="result-list" id="exercise-search-results">',
    `<div class="result-list" id="exercise-search-results"><div class="skel" aria-busy="true" aria-label="Cargando"><div class="bone"></div><div class="bone" style="width:70%"></div><div class="bone block"></div></div>`,
  )
}

export function wireVideoFallback(root) {
  const wrap = root?.querySelector?.('.demo-video')
  const video = wrap?.querySelector('video')
  const fallback = wrap?.querySelector('.vid-fallback')
  if (video && fallback) {
    const showFallback = () => {
      video.hidden = true
      fallback.hidden = false
    }
    video.addEventListener('error', showFallback)
    const play = video.play?.()
    if (play && typeof play.catch === 'function') play.catch(() => {})
  }
  for (const img of root?.querySelectorAll?.('.demo-img img') || []) {
    img.addEventListener('error', () => {
      const figure = img.closest('figure')
      if (figure) figure.hidden = true
    })
  }
}
