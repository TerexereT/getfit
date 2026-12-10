import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { EXERCISE_REF_SCHEMA, EXERCISEAPI_PROVIDER, buildExerciseRef } from '../src/exerciseMatch.js'
import { createExerciseCache } from '../src/exerciseCache.js'
import { GENERIC_PLAN, replaceStrengthList, snapshotPlan } from '../src/plan.js'
import { createStrengthState } from '../src/strength.js'
import {
  HELP_BRIEF_CTA,
  HELP_SUMMARY_SCHEMA,
  HELP_TIP,
  SEARCH_DEBOUNCE_MS,
  cloneHelpSummary,
  compactHelpSummary,
  defaultSearchQuery,
  editorLinkHtml,
  firstVideo,
  hasExerciseLink,
  helpSummaryFor,
  isExpiredHelpSummary,
  isHelpSummary,
  isPickLinked,
  isExerciseCacheCold,
  linkedProviderName,
  listKeyForExercise,
  matchConfirmHtml,
  peekFreshExerciseDetail,
  FILTER_LABELS_ES,
  SEARCH_FILTERS,
  searchHits,
  searchPanelHtml,
  sheetBriefHtml,
  sheetEmptyHtml,
  sheetLoadingHtml,
  sheetNotFoundHtml,
  sheetRateHtml,
  sheetRichHtml,
} from '../src/exerciseHelp.js'

const FETCHED = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()

test('tooltip y debounce del buscador son los del plan', () => {
  assert.equal(HELP_TIP, 'Cómo se hace')
  assert.equal(SEARCH_DEBOUNCE_MS, 250)
})

test('firstVideo usa videos[0].url; sin clip no inventa placeholder en el sheet', () => {
  assert.equal(firstVideo({ videos: [] }), null)
  assert.equal(firstVideo({}), null)
  const clip = firstVideo({
    videos: [{ url: 'https://cdn.exerciseapi.dev/v1/demo.mp4', aspectRatio: '9:16' }],
  })
  assert.equal(clip.url, 'https://cdn.exerciseapi.dev/v1/demo.mp4')
  assert.equal(clip.aspectRatio, '9:16')
  assert.equal(firstVideo({ videos: ['https://cdn.example/a.mp4'] }).url, 'https://cdn.example/a.mp4')
  assert.equal(firstVideo({ videos: ['https://cdn.example/a.mp4'] }).aspectRatio, '16:9')
  const empty = sheetRichHtml({
    local: { id: 'x', name: 'Sin clip' },
    detail: { name: 'Sin clip', overview: 'Solo texto', videos: [] },
  })
  assert.doesNotMatch(empty, /demo-video/)
  assert.doesNotMatch(empty, /Video no disponible/)
  assert.match(empty, /Solo texto/)
})

test('E7 video sin ratio usa 16:9', () => {
  assert.equal(firstVideo({ videos: [{ url: 'https://x/v.mp4' }] }).aspectRatio, '16:9')
})

test('E6 imagen en la hoja y en la vista previa, sin video', () => {
  const detail = { name: 'Push', images: ['https://x/a.jpg'], videos: [], instructions: ['Bajá'] }
  const html = sheetRichHtml({ detail })
  assert.match(html, /id="exercise-help-image"/)
  assert.match(html, /class="demo-img"/)
  assert.match(html, /https:\/\/x\/a\.jpg/)
  assert.doesNotMatch(html, /demo-video/)
  assert.match(html, /Bajá/)
  const preview = matchConfirmHtml({
    local: { name: 'Push' },
    pick: { id: 'Push', name: 'Push' },
    detail,
  })
  assert.match(preview, /id="exercise-help-image"/)
  assert.doesNotMatch(preview, /demo-video/)
})

test('X2 url de imagen insegura no pinta el bloque y deja las instrucciones', () => {
  const http = sheetRichHtml({
    detail: { name: 'Push', images: ['http://x/a.jpg'], videos: [], instructions: ['Bajá'] },
  })
  assert.doesNotMatch(http, /exercise-help-image/)
  assert.doesNotMatch(http, /http:\/\/x\/a\.jpg/)
  assert.match(http, /Bajá/)
  const longUrl = `https://x/${'a'.repeat(500)}.jpg`
  const long = sheetRichHtml({
    detail: { name: 'Push', images: [longUrl], videos: [], instructions: ['Subí'] },
  })
  assert.doesNotMatch(long, /exercise-help-image/)
  assert.match(long, /Subí/)
})

test('sheetBriefHtml no muestra el subtítulo Cómo se hace y deja la dosis', () => {
  const html = sheetBriefHtml({
    local: { name: 'Flexiones', sets: 3, repsMin: 8 },
  })
  assert.doesNotMatch(html, /Cómo se hace/)
  assert.match(html, /id="exercise-help-dose"/)
  assert.match(html, /3 × 8/)
})

test('el panel del editor es el mismo buscador y ofrece Agregar sin filas', () => {
  const empty = searchPanelHtml({
    idPrefix: 'editor',
    headingId: 'dlg-ex-search-t',
    showLocal: false,
    q: 'flexion',
    rows: [],
    customName: 'flexion',
  })
  assert.match(empty, /id="dlg-ex-search-t"/)
  assert.match(empty, /id="editor-search-q"/)
  assert.match(empty, /data-filter="category"/)
  assert.match(empty, /data-filter="level"/)
  assert.match(empty, /data-filter="muscle"/)
  assert.match(empty, /data-filter="equipment"/)
  assert.match(empty, /Agregar «flexion»/)
  assert.match(empty, /Ejercicio propio con ese nombre/)
  assert.match(empty, /0 resultados/)
  assert.doesNotMatch(empty, /local-inline/)
  const loading = searchPanelHtml({
    idPrefix: 'editor',
    q: 'flexion',
    rows: [{ id: 'Pushups', name: 'Flexiones' }],
    message: 'Buscando…',
    customName: 'flexion',
  })
  assert.match(loading, /Buscando…/)
  assert.match(loading, /Flexiones/)
  assert.doesNotMatch(loading, /Agregar «/)
})

test('searchHits lee envelope data', () => {
  const rows = searchHits({ data: [{ id: 'Pull_Up', name: 'Pull-up' }], limit: 20 })
  assert.equal(rows.length, 1)
  assert.equal(rows[0].id, 'Pull_Up')
  assert.equal(searchHits(null).length, 0)
})

test('chip de vínculo muestra nombre y nunca el JSON del ref', () => {
  const ref = buildExerciseRef({
    local: { id: 'assisted-pullup', name: 'Dominada asistida' },
    pick: { id: 'Assisted_Pull_Up', name: 'Assisted Pull-up', canonicalName: 'assisted pull-up' },
    matchMethod: 'search',
  })
  assert.equal(hasExerciseLink(ref), true)
  assert.equal(linkedProviderName(ref), 'Assisted Pull-up')
  const html = editorLinkHtml(ref)
  assert.match(html, /Vinculado · Assisted Pull-up/)
  assert.doesNotMatch(html, /getfit\.exerciseRef\.v1/)
  assert.doesNotMatch(html, /"providers"/)
  assert.doesNotMatch(editorLinkHtml(undefined), /Vinculado/)
  assert.match(editorLinkHtml(undefined), /Buscá el ejercicio en la biblioteca/)
  assert.match(editorLinkHtml(undefined), />Buscar guía</)
  assert.doesNotMatch(editorLinkHtml(undefined), /Sin match/)
})

test('sheet rico pone video primero y campos de la API, sin JSON', () => {
  const local = {
    id: 'assisted-pullup',
    name: 'Dominada asistida',
    exerciseRef: {
      schema: EXERCISE_REF_SCHEMA,
      localId: 'assisted-pullup',
      localName: 'Dominada asistida',
      canonicalName: 'assisted pull-up',
      providers: {
        [EXERCISEAPI_PROVIDER]: {
          id: 'Assisted_Pull_Up',
          name: 'Assisted Pull-up',
          matchedAt: '2026-11-29T15:30:00.000Z',
          matchMethod: 'search',
        },
      },
    },
  }
  const html = sheetRichHtml({
    local,
    detail: {
      id: 'Assisted_Pull_Up',
      name: 'Assisted Pull-up',
      category: 'calisthenics',
      level: 'beginner',
      overview: 'Builds pulling strength.',
      instructions: ['Hang', 'Pull'],
      exerciseTips: ['Lead with elbows'],
      commonMistakes: ['Kipping'],
      safetyInfo: 'Secure the band.',
      variations: ['Chin-Up'],
      videos: [{ url: 'https://cdn.exerciseapi.dev/v1/x.mp4', aspectRatio: '9:16' }],
    },
  })
  const videoAt = html.indexOf('demo-video')
  const overviewAt = html.indexOf('Builds pulling strength.')
  assert.ok(videoAt >= 0 && overviewAt > videoAt, 'video antes que overview')
  assert.match(html, /Instrucciones/)
  assert.match(html, /Lead with elbows/)
  assert.match(html, /Kipping/)
  assert.match(html, /Secure the band/)
  assert.match(html, /Chin-Up/)
  assert.doesNotMatch(html, /"providers"/)
  assert.match(html, /data-ex-help-back/)
  assert.match(html, /sheet-head-nav/)
  assert.match(sheetLoadingHtml(local, { back: true }), /data-ex-help-back/)
  assert.match(sheetLoadingHtml(local), /exercise-help-skel/)
  assert.doesNotMatch(sheetLoadingHtml(local), /data-ex-help-back/)
  assert.match(sheetEmptyHtml(local), /exercise-help-open-search/)
  assert.match(sheetNotFoundHtml(local), /exercise-help-404/)
  assert.match(sheetRateHtml({ code: 'RATE_LIMIT_EXCEEDED', upgradeUrl: 'https://exerciseapi.dev/dashboard/billing' }), /exercise-help-upgrade/)
})

test('buscador pinta chips y no el JSON; confirmar match tampoco', () => {
  const local = { id: 'pushup', name: 'Flexiones' }
  const panel = searchPanelHtml({
    local,
    q: 'push',
    filters: { category: 'calisthenics', level: 'all', muscle: 'all', equipment: 'all' },
    rows: [{ id: 'Push_Up', name: 'Push Up', category: 'calisthenics', level: 'beginner' }],
  })
  assert.match(panel, /id="exercise-search-q"/)
  assert.match(panel, /data-toggle-filters/)
  assert.match(panel, /id="exercise-search-filters"/)
  assert.match(panel, /data-filter="category"/)
  assert.match(panel, /Sin match/)
  assert.match(panel, /local-inline/)
  assert.match(panel, /hit-copy/)
  assert.match(panel, /ex-chip ok">Elegir/)
  assert.doesNotMatch(panel, /eyebrow/)
  assert.doesNotMatch(panel, /getfit\.exerciseRef/)
  const closed = searchPanelHtml({ local, q: '', filters: {}, rows: [], filtersOpen: false })
  assert.match(closed, /id="exercise-search-filters"[^>]*hidden/)
  assert.match(closed, /data-toggle-filters[^>]*aria-label="Filtros"/)
  assert.match(closed, /href="#i-filter"/)
  const open = searchPanelHtml({ local, q: '', filters: { category: 'calisthenics' }, rows: [], filtersOpen: true })
  assert.match(open, /aria-label="Filtros · 1"/)
  assert.match(open, /aria-expanded="true"/)
  assert.doesNotMatch(open, /id="exercise-search-filters"[^>]*hidden/)
  assert.doesNotMatch(open, />Filtros · 1</)
  const confirm = matchConfirmHtml({
    local,
    pick: { id: 'Push_Up', name: 'Push Up', category: 'calisthenics' },
  })
  assert.match(confirm, /exercise-match-save/)
  assert.doesNotMatch(confirm, /"schema"/)
})

test('Cambiar match: linked solo si el pick es el mismo provider id', () => {
  const ref = buildExerciseRef({
    local: { id: 'assisted-pullup', name: 'Dominada asistida' },
    pick: { id: 'Assisted_Pull_Up', name: 'Assisted Pull-up', canonicalName: 'assisted pull-up' },
    matchMethod: 'search',
  })
  const local = { id: 'assisted-pullup', name: 'Dominada asistida', exerciseRef: ref }
  assert.equal(isPickLinked(ref, { id: 'Assisted_Pull_Up' }), true)
  assert.equal(isPickLinked(ref, { id: 'Pull_Up' }), false)
  assert.equal(isPickLinked(undefined, { id: 'Pull_Up' }), false)
  const other = matchConfirmHtml({ local, pick: { id: 'Pull_Up', name: 'Pull-up' } })
  assert.match(other, /exercise-match-save/)
  assert.doesNotMatch(other, /exercise-match-done/)
  const same = matchConfirmHtml({ local, pick: { id: 'Assisted_Pull_Up', name: 'Assisted Pull-up' } })
  assert.match(same, /exercise-match-done/)
  assert.match(same, /Vinculado · Assisted Pull-up/)
})

test('match con detail muestra video y ficha antes de confirmar', () => {
  const local = { id: 'pushup', name: 'Flexiones', cue: 'Cuerpo recto' }
  const detail = {
    name: 'Push Up',
    category: 'calisthenics',
    level: 'beginner',
    overview: 'Empuje de pecho.',
    instructions: ['Manos al ancho', 'Bajá controlado', 'Empujá'],
    primaryMuscles: ['chest'],
    videos: [{ url: 'https://cdn.example/push.mp4', aspectRatio: '16:9' }],
  }
  const loading = matchConfirmHtml({ local, pick: { id: 'Push_Up', name: 'Push Up' }, loading: true })
  assert.match(loading, /exercise-match-skel/)
  assert.match(loading, /Cargando/)
  assert.match(loading, /exercise-match-back/)
  assert.doesNotMatch(loading, /exercise-match-save/)
  assert.doesNotMatch(loading, /eyebrow/)
  const preview = matchConfirmHtml({
    local,
    pick: { id: 'Push_Up', name: 'Push Up' },
    detail,
  })
  assert.match(preview, /demo-video/)
  assert.match(preview, /cdn\.example\/push\.mp4/)
  assert.match(preview, /Empuje de pecho/)
  assert.match(preview, /Manos al ancho/)
  assert.match(preview, /exercise-match-save/)
  assert.match(preview, /exercise-match-back/)
  assert.match(preview, /sheet-foot/)
  assert.match(preview, /sheet-head-main[\s\S]*?<h2[^>]*>Push Up<\/h2>/)
  assert.doesNotMatch(preview, /eyebrow/)
  assert.doesNotMatch(preview, /match-pair/)
  assert.doesNotMatch(preview, /exercise-match-other/)
})

test('prefetch cold: sin cache fresco; listKey según grupo', () => {
  const cache = createExerciseCache({ storage: { getItem() { return null }, setItem() {} } })
  const local = {
    id: 'assisted-pullup',
    name: 'Dominada asistida',
    exerciseRef: {
      schema: EXERCISE_REF_SCHEMA,
      localId: 'assisted-pullup',
      localName: 'Dominada asistida',
      canonicalName: 'assisted pull-up',
      providers: {
        [EXERCISEAPI_PROVIDER]: {
          id: 'Assisted_Pull_Up',
          name: 'Assisted Pull-up',
          matchedAt: '2026-11-29T15:30:00.000Z',
          matchMethod: 'search',
        },
      },
    },
  }
  assert.equal(isExerciseCacheCold(cache, local), true)
  assert.equal(listKeyForExercise({ group: 'upper' }, 1), 'upper')
  assert.equal(listKeyForExercise({ group: 'lower' }, 2), 'semana2')
  assert.equal(defaultSearchQuery({ id: 'assisted-pullup', name: 'Dominada asistida' }), 'assisted pull-up')
})

test('filtros del catálogo en español y nameEn solo si difiere', () => {
  assert.deepEqual(
    [...SEARCH_FILTERS.muscle],
    ['all', 'back', 'chest', 'shoulders', 'arms', 'core', 'legs', 'glutes', 'calves'],
  )
  assert.deepEqual(
    [...SEARCH_FILTERS.equipment],
    ['all', 'body only', 'dumbbell', 'barbell', 'kettlebell', 'cable', 'machine', 'resistance band', 'other'],
  )
  for (const key of ['category', 'level', 'muscle', 'equipment']) {
    for (const value of SEARCH_FILTERS[key]) {
      assert.equal(typeof FILTER_LABELS_ES[key][value], 'string', `${key}.${value}`)
      assert.ok(FILTER_LABELS_ES[key][value], `${key}.${value}`)
    }
  }
  const panel = searchPanelHtml({
    local: { id: 'pushup', name: 'Flexiones' },
    filters: { category: 'strength', muscle: 'back', equipment: 'body only' },
    filtersOpen: true,
    rows: [{
      id: 'Pushups',
      name: 'Flexiones',
      nameEn: 'Pushups',
      category: 'calisthenics',
      level: 'beginner',
      equipment: 'body only',
    }],
  })
  assert.match(panel, /data-value="back"[^>]*>Espalda</)
  assert.match(panel, /data-value="body only"[^>]*>Peso corporal</)
  assert.match(panel, /data-value="strength"[^>]*>Fuerza</)
  assert.match(panel, /data-value="arms"/)
  assert.match(panel, /data-value="kettlebell"/)
  assert.match(panel, /data-value="resistance band"/)
  assert.doesNotMatch(panel, /data-value="biceps"/)
  assert.doesNotMatch(panel, /data-value="triceps"/)
  assert.doesNotMatch(panel, /data-value="quads"/)
  assert.doesNotMatch(panel, /data-value="hamstrings"/)
  assert.doesNotMatch(panel, /data-value="bands"/)
  assert.match(panel, /<b>Flexiones<\/b><span class="hit-en">Pushups<\/span>/)
  const same = searchPanelHtml({
    local: { id: 'burpees', name: 'Burpees' },
    rows: [{ id: 'Burpees', name: 'Burpees', nameEn: 'Burpees' }],
  })
  assert.match(same, /<b>Burpees<\/b><span class="result-meta">/)
  assert.doesNotMatch(same, /hit-en/)
})

test('app.js cablea ? circular, biblioteca sin cupo y prefetch', () => {
  const appSrc = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'src/app.js'), 'utf8')
  assert.match(appSrc, /className = 'help-q'/)
  assert.match(appSrc, /dataset\.tip = HELP_TIP/)
  assert.match(appSrc, /getExerciseLibrary\(\)/)
  assert.doesNotMatch(appSrc, /getExerciseApi\(/)
  assert.doesNotMatch(appSrc, /consumeExerciseQuota/)
  assert.doesNotMatch(appSrc, /searchQuotaHtml/)
  assert.doesNotMatch(appSrc, /sheetQuotaHtml/)
  assert.match(appSrc, /prefetchFocusHelp\(exercise\)/)
  assert.match(appSrc, /SEARCH_DEBOUNCE_MS/)
  assert.match(appSrc, /persistExerciseRef\(/)
  assert.doesNotMatch(appSrc, /editorLinkHtml\(/)
  assert.match(appSrc, /isPickLinked\(searchCtx\.local\.exerciseRef, searchCtx\.pick\)/)
})

const PUSH_DETAIL = {
  id: 'Push_Up',
  name: 'Push Up',
  overview: 'Builds pushing strength.',
  instructions: ['Hands under shoulders', 'Lower with control', 'Press up', 'Lock elbows', 'Extra step dropped'],
  videos: [{ url: 'https://cdn.exerciseapi.dev/v1/x.mp4', aspectRatio: '9:16' }],
  exerciseTips: ['Keep a straight line'],
}

function memoryStore() {
  const data = new Map()
  return {
    getItem(key) { return data.has(key) ? data.get(key) : null },
    setItem(key, value) { data.set(key, String(value)) },
    removeItem(key) { data.delete(key) },
  }
}

function linkedPushLocal(extra = {}) {
  return {
    id: 'demo-flexion-suelo',
    name: 'Flexiones',
    cue: '2×6; cuerpo alineado',
    sets: 2,
    repsMin: 6,
    repsMax: 6,
    exerciseRef: {
      schema: EXERCISE_REF_SCHEMA,
      localId: 'demo-flexion-suelo',
      localName: 'Flexiones',
      canonicalName: 'push-up',
      providers: {
        [EXERCISEAPI_PROVIDER]: {
          id: 'Push_Up',
          name: 'Push Up',
          matchedAt: '2026-11-29T15:30:00.000Z',
          matchMethod: 'search',
        },
      },
    },
    ...extra,
  }
}

test('compactHelpSummary conserva videoUrl https y recorta howTo; sheet breve no pega a la red', () => {
  const summary = compactHelpSummary(PUSH_DETAIL, { fetchedAt: FETCHED })
  assert.equal(summary.schema, HELP_SUMMARY_SCHEMA)
  assert.equal(summary.providerId, 'Push_Up')
  assert.equal(summary.name, 'Push Up')
  assert.equal(summary.overview, 'Builds pushing strength.')
  assert.deepEqual(summary.howTo, ['Hands under shoulders', 'Lower with control', 'Press up', 'Lock elbows'])
  assert.equal(summary.fetchedAt, FETCHED)
  assert.equal(summary.videoUrl, 'https://cdn.exerciseapi.dev/v1/x.mp4')
  assert.equal('videos' in summary, false)
  assert.equal('exerciseTips' in summary, false)
  const html = sheetBriefHtml({
    local: { id: 'demo-flexion-suelo', name: 'Flexiones', cue: '2×6; cuerpo alineado', sets: 2, repsMin: 6, repsMax: 6 },
    summary,
  })
  assert.match(html, /Push Up/)
  assert.match(html, /Builds pushing strength/)
  assert.match(html, /Hands under shoulders/)
  assert.match(html, /data-ex-help-more/)
  assert.match(html, new RegExp(HELP_BRIEF_CTA))
  assert.doesNotMatch(html, /data-ex-video/)
  assert.doesNotMatch(html, /cdn\.exerciseapi/)
  assert.doesNotMatch(html, /demo-video/)
  const localOnly = sheetBriefHtml({
    local: { id: 'demo-flexion-suelo', name: 'Flexiones', cue: '2×6; cuerpo alineado', sets: 2, repsMin: 6, repsMax: 6 },
  })
  assert.match(localOnly, /Flexiones/)
  assert.match(localOnly, /2×6; cuerpo alineado/)
  assert.match(localOnly, /data-ex-help-more/)
})

test('videoUrl https sobrevive compact → plan → snapshot → createStrengthState', () => {
  const summary = compactHelpSummary(PUSH_DETAIL, { fetchedAt: FETCHED })
  assert.equal(cloneHelpSummary(summary).videoUrl, summary.videoUrl)
  const plan = snapshotPlan(GENERIC_PLAN)
  const upper = plan.strength.upper.map((item) => (
    item.id === 'demo-flexion-suelo' ? { ...item, helpSummary: summary } : item
  ))
  const saved = replaceStrengthList(plan, 'upper', upper)
  assert.equal(saved.ok, true)
  const snap = snapshotPlan(saved.plan)
  const flex = snap.strength.upper.find((item) => item.id === 'demo-flexion-suelo')
  assert.equal(flex.helpSummary.videoUrl, 'https://cdn.exerciseapi.dev/v1/x.mp4')
  const state = createStrengthState({ planSnapshot: snap, legsWeek: 1 })
  const live = state.exercises.find((item) => item.id === 'demo-flexion-suelo')
  assert.equal(live.helpSummary.videoUrl, 'https://cdn.exerciseapi.dev/v1/x.mp4')
})

test('sheetBriefHtml no muestra Ver video; el clip queda para Ver más detalle', () => {
  const summary = compactHelpSummary(PUSH_DETAIL, { fetchedAt: FETCHED })
  const html = sheetBriefHtml({ local: linkedPushLocal(), summary })
  assert.doesNotMatch(html, /data-ex-video/)
  assert.doesNotMatch(html, />Ver video</)
  assert.doesNotMatch(html, /demo-video/)
  assert.match(html, /data-ex-help-more/)
  const rich = sheetRichHtml({ local: linkedPushLocal(), detail: PUSH_DETAIL })
  assert.match(rich, /demo-video/)
  assert.match(rich, /cdn\.exerciseapi\.dev\/v1\/x\.mp4/)
})

test('helpSummaryFor completa videoUrl desde caché si el resumen guardado no lo trae', () => {
  const local = linkedPushLocal()
  const stored = compactHelpSummary({ ...PUSH_DETAIL, videos: [] }, { fetchedAt: FETCHED })
  assert.equal('videoUrl' in stored, false)
  const cache = createExerciseCache({ storage: memoryStore() })
  cache.set('detail:Push_Up', PUSH_DETAIL)
  cache.set(`ref:${EXERCISEAPI_PROVIDER}:Push_Up`, PUSH_DETAIL)
  const filled = helpSummaryFor({ ...local, helpSummary: stored }, cache)
  assert.equal(filled.videoUrl, 'https://cdn.exerciseapi.dev/v1/x.mp4')
  assert.equal(isHelpSummary(stored), true)
})

test('videoUrl inseguro se descarta; sheet rico solo pinta https', () => {
  const base = compactHelpSummary({ ...PUSH_DETAIL, videos: [] }, { fetchedAt: FETCHED })
  const http = cloneHelpSummary({ ...base, videoUrl: 'http://cdn.example/x.mp4' })
  const js = cloneHelpSummary({ ...base, videoUrl: 'javascript:alert(1)' })
  const tooLong = cloneHelpSummary({ ...base, videoUrl: `https://cdn.example/${'a'.repeat(500)}.mp4` })
  assert.equal(http.videoUrl, undefined)
  assert.equal(js.videoUrl, undefined)
  assert.equal(tooLong.videoUrl, undefined)
  assert.equal('videoUrl' in http, false)

  const badRich = sheetRichHtml({
    local: linkedPushLocal(),
    detail: { ...PUSH_DETAIL, videos: [{ url: 'http://cdn.example/x.mp4' }] },
  })
  assert.doesNotMatch(badRich, /demo-video/)
  assert.doesNotMatch(badRich, /cdn\.example/)

  const brief = sheetBriefHtml({
    local: linkedPushLocal(),
    summary: compactHelpSummary(PUSH_DETAIL, { fetchedAt: FETCHED }),
  })
  assert.doesNotMatch(brief, /data-ex-video/)
  assert.doesNotMatch(brief, /cdn\.exerciseapi/)
})

test('resumen viejo sin videoUrl sigue siendo isHelpSummary', () => {
  const old = {
    schema: HELP_SUMMARY_SCHEMA,
    name: 'Push Up',
    overview: 'Builds pushing strength.',
    howTo: ['Hands under shoulders'],
    fetchedAt: FETCHED,
    providerId: 'Push_Up',
  }
  assert.equal(isHelpSummary(old), true)
  const cloned = cloneHelpSummary(old)
  assert.equal('videoUrl' in cloned, false)
  assert.equal(isHelpSummary(cloned), true)
})

test('hoja sheet-modal respeta safe-area y --app-height', () => {
  const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'styles.css'), 'utf8')
  assert.match(css, /\.modal\.sheet-modal\s*\{[^}]*padding:\s*var\(--sat\)\s+0\s+0/)
  assert.match(css, /\.modal\.sheet-modal\s*\{[^}]*align-items:\s*stretch/)
  assert.match(css, /\.modal\.sheet-modal\s*\{[^}]*width:\s*auto/)
  assert.match(css, /\.modal\.sheet-modal \.sheet\s*\{[^}]*max-width:\s*100%/)
  assert.match(css, /\.modal\.sheet-modal \.sheet\s*\{[^}]*border-left:\s*0/)
  assert.match(css, /\.sheet-body\s*\{[^}]*overflow-x:\s*hidden/)
  assert.match(css, /max-height:\s*min\(/)
  assert.match(css, /100dvh\s*-\s*var\(--sat\)\s*-\s*var\(--sab\)/)
  assert.match(css, /var\(--app-height,\s*100dvh\)\s*-\s*var\(--sat\)\s*-\s*var\(--sab\)/)
  assert.match(css, /\.sheet-head\s*\{[^}]*flex:\s*none/)
  assert.match(css, /\.sheet \.demo-video/)
  assert.match(css, /\.demo-img/)
  assert.match(css, /aspect-ratio:\s*16\s*\/\s*9/)
  assert.match(css, /\.modal\.es-busqueda\s*\{[^}]*bottom:\s*var\(--kb/)
  assert.match(css, /\.modal\.es-busqueda \.sheet\s*\{[^}]*height:\s*100%/)
  assert.match(css, /\.buscador \.search-toolbar\s*\{[^}]*position:\s*sticky/)
  assert.match(css, /\.buscador \.local-inline \.ex-chip\s*\{[^}]*order:\s*1/)
  const viewportSrc = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'src/viewport.js'), 'utf8')
  assert.match(viewportSrc, /--kb/)
  assert.doesNotMatch(css, /#dlg-exercise-search \.sheet \{ max-height: 92%/)
  assert.doesNotMatch(css, /max-height:\s*min\(86%/)
})

test('resumen sin red: helpSummary persistido o caché fresca convertible', () => {
  const local = {
    id: 'demo-flexion-suelo',
    name: 'Flexiones',
    exerciseRef: {
      schema: EXERCISE_REF_SCHEMA,
      localId: 'demo-flexion-suelo',
      localName: 'Flexiones',
      canonicalName: 'push-up',
      providers: {
        [EXERCISEAPI_PROVIDER]: {
          id: 'Push_Up',
          name: 'Push Up',
          matchedAt: '2026-11-29T15:30:00.000Z',
          matchMethod: 'search',
        },
      },
    },
  }
  const stored = compactHelpSummary(PUSH_DETAIL, { fetchedAt: FETCHED })
  const fromPlan = helpSummaryFor({ ...local, helpSummary: stored }, createExerciseCache({ storage: memoryStore() }))
  assert.deepEqual(fromPlan, stored)

  const cache = createExerciseCache({ storage: memoryStore() })
  cache.set('detail:Push_Up', PUSH_DETAIL)
  cache.set(`ref:${EXERCISEAPI_PROVIDER}:Push_Up`, PUSH_DETAIL)
  assert.equal(isExerciseCacheCold(cache, local), false)
  const peek = peekFreshExerciseDetail(cache, local)
  assert.equal(peek.detail.name, 'Push Up')
  const derived = helpSummaryFor(local, cache)
  assert.equal(derived.name, 'Push Up')
  assert.equal(derived.overview, 'Builds pushing strength.')
  assert.equal('videos' in derived, false)
  assert.equal(helpSummaryFor(local, createExerciseCache({ storage: memoryStore() })), null)
})

test('app.js: Hoy toca clicable, brief sin cupo, Ver más con caché no vuelve a fetch', () => {
  const appSrc = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'src/app.js'), 'utf8')
  assert.match(appSrc, /exerciseId: exercise\.id/)
  assert.match(appSrc, /dataset\.exHelp = options\.exerciseId/)
  assert.match(appSrc, /sheetBriefHtml/)
  assert.match(appSrc, /openExerciseHelp\(exercise, source\)/)
  assert.match(appSrc, /findHelpExercise/)
  assert.match(appSrc, /closest\('#h-steps'\)/)
  assert.match(appSrc, /data-ex-help-more/)
  assert.match(appSrc, /data-ex-help-back/)
  assert.match(appSrc, /reopenHelpBrief/)
  assert.match(appSrc, /view:\s*'brief'/)
  assert.match(appSrc, /view:\s*'detail'/)
  assert.match(appSrc, /persistHelpSummaryFrom/)
  assert.match(appSrc, /function openExerciseHelpDetail/)
  assert.match(appSrc, /peekFreshExerciseDetail\(getExerciseLibrary\(\)\.cache, exercise\)/)
  const detailFn = appSrc.slice(appSrc.indexOf('async function openExerciseHelpDetail'))
  const peekAt = detailFn.indexOf('peekFreshExerciseDetail')
  const fetchAt = detailFn.indexOf('fetchExerciseCounted')
  assert.ok(peekAt >= 0 && fetchAt > peekAt, 'Ver más mira caché antes de fetch')
  assert.doesNotMatch(detailFn, /consumeExerciseQuota/)
  assert.doesNotMatch(detailFn, /canConsume/)
  assert.doesNotMatch(detailFn, /sheetQuotaHtml/)
  assert.match(appSrc, /status:\s*undefined/)
  // Abrir buscador respeta helpCtx.source (hoy ≠ session → no inventa live.strength)
  assert.match(appSrc, /openExerciseSearch\(\{ source: helpCtx\.source \|\| 'session'/)
  assert.match(appSrc, /if \(ctx\.source === 'session'\) renderStrength\(\)/)
  // 404 → sheetNotFound; plan no se toca ahí
  assert.match(appSrc, /function paintHelpResult[\s\S]*sheetNotFoundHtml\(local,\s*layer\)/)
  assert.match(appSrc, /function paintHelpResult[\s\S]*sheetEmptyHtml\(local,\s*layer\)/)
  assert.doesNotMatch(detailFn, /persistHelpSummaryFrom/)
})

const daysAgo = (days) => new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString()

test('un resumen del proveedor vence a los 29 días; uno propio no', () => {
  const summary = (extra) => ({ schema: HELP_SUMMARY_SCHEMA, name: 'Push Up', howTo: [], overview: '', ...extra })
  const fresh = summary({ providerId: 'Push_Up', fetchedAt: daysAgo(28) })
  const stale = summary({ providerId: 'Push_Up', fetchedAt: daysAgo(30) })
  assert.equal(isExpiredHelpSummary(fresh), false)
  assert.equal(isExpiredHelpSummary(stale), true)
  assert.equal(isExpiredHelpSummary(summary({ providerId: 'Push_Up', fetchedAt: 'ayer' })), true)
  assert.equal(isExpiredHelpSummary(summary({ fetchedAt: daysAgo(300) })), false)
  assert.equal(cloneHelpSummary(fresh).name, 'Push Up')
  assert.equal(cloneHelpSummary(stale), undefined)
  assert.equal(helpSummaryFor({ id: 'x', helpSummary: stale }, createExerciseCache({ storage: memoryStore() })), null)
})

test('compactHelpSummary fecha el resumen con la copia del servidor (syncedAt)', () => {
  const syncedAt = daysAgo(20)
  assert.equal(compactHelpSummary({ ...PUSH_DETAIL, syncedAt }, { fetchedAt: daysAgo(0) }).fetchedAt, syncedAt)
  const now = daysAgo(0)
  assert.equal(compactHelpSummary({ ...PUSH_DETAIL, syncedAt: null }, { fetchedAt: now }).fetchedAt, now)
  assert.equal(compactHelpSummary({ ...PUSH_DETAIL, syncedAt: daysAgo(30) }), undefined)
})
