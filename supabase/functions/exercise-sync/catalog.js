/**
 * Lógica pura de exercise-sync. Sin APIs de Deno: la importan index.ts y node --test.
 * El hash usa node:crypto (builtin en Node y en el runtime de Supabase Edge).
 */

import { createHash } from 'node:crypto'

export const IMAGE_BASE = 'https://raw.githubusercontent.com/yuhonas/free-exercise-db/main/exercises/'
export const UPSTREAM_BASE = 'https://api.exerciseapi.dev/v1'
export const USER_AGENT = 'getfit-sync/1.0'
export const REQUEST_PAUSE_MS = 1100
export const APPLY_BATCH = 10
export const BASE_BATCH = 100
/** Peticiones por corrida. La cuenta Free permite 100 al día y 200 ejercicios distintos cada 30. */
export const DUE_LIMIT = 60
/** Fallos seguidos (5xx, red, JSON) antes de dar la corrida por perdida. */
export const MAX_CONSECUTIVE_FAILURES = 3
export const UPSTREAM_TIMEOUT_MS = 20_000
/** Presupuesto de pared que pide el plan. El corte es antes, para dejar sitio al timeout. */
export const SYNC_BUDGET_MS = 120_000
export const SYNC_CUTOFF_MS = 95_000
/** free-exercise-db (Unlicense, dominio público), fijado a un commit. */
export const BASE_DATA_URL = 'https://raw.githubusercontent.com/yuhonas/free-exercise-db/1932bd844ae839ec2d9bcdc95be43f49636ee0d4/dist/exercises.json'
export const EXERCISE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,199}$/
export const VIDEO_FIELDS = Object.freeze(['url', 'aspectRatio', 'durationSeconds', 'generatedAt'])
export const MUSCLE_GROUPS = Object.freeze([
  'chest',
  'back',
  'shoulders',
  'arms',
  'core',
  'legs',
  'glutes',
  'calves',
  'neck',
  'other',
])

/**
 * Unión live de la Fase 1: 50 primaryMuscles + 6 que solo aparecen como secundarios,
 * más los nombres genéricos que usa free-exercise-db.
 * Un nombre que no está acá cae en `other` (no se inventa un grupo nuevo).
 */
export const MUSCLE_GROUP_OF = Object.freeze({
  chest: 'chest',
  lats: 'back',
  'lower back': 'back',
  'middle back': 'back',
  traps: 'back',
  shoulders: 'shoulders',
  biceps: 'arms',
  forearms: 'arms',
  triceps: 'arms',
  abdominals: 'core',
  abductors: 'legs',
  adductors: 'legs',
  glutes: 'glutes',
  calves: 'calves',
  neck: 'neck',

  'pectoralis major clavicular head': 'chest',
  'pectoralis major sternal head': 'chest',
  'pectoralis minor': 'chest',

  'erector spinae': 'back',
  'latissimus dorsi': 'back',
  'levator scapulae': 'back',
  rhomboids: 'back',
  'teres major': 'back',
  'trapezius lower': 'back',
  'trapezius middle': 'back',
  'trapezius upper': 'back',

  'deltoid anterior': 'shoulders',
  'deltoid lateral': 'shoulders',
  'deltoid posterior': 'shoulders',
  infraspinatus: 'shoulders',
  'rotator cuff': 'shoulders',
  'serratus anterior': 'shoulders',
  'teres minor': 'shoulders',

  'biceps brachii long head': 'arms',
  'biceps brachii short head': 'arms',
  brachialis: 'arms',
  brachioradialis: 'arms',
  'triceps brachii lateral head': 'arms',
  'triceps brachii long head': 'arms',
  'triceps brachii medial head': 'arms',
  'wrist extensors': 'arms',
  'wrist flexors': 'arms',

  intercostals: 'core',
  'obliques external': 'core',
  'obliques internal': 'core',
  'quadratus lumborum': 'core',
  'rectus abdominis': 'core',
  'transverse abdominis': 'core',

  'adductor longus': 'legs',
  'adductor magnus': 'legs',
  'biceps femoris': 'legs',
  gracilis: 'legs',
  hamstrings: 'legs',
  'hip flexors': 'legs',
  iliopsoas: 'legs',
  quadriceps: 'legs',
  'rectus femoris': 'legs',
  semimembranosus: 'legs',
  semitendinosus: 'legs',
  'tensor fasciae latae': 'legs',
  'tibialis anterior': 'legs',
  'vastus intermedius': 'legs',
  'vastus lateralis': 'legs',
  'vastus medialis': 'legs',

  'gluteus maximus': 'glutes',
  'gluteus medius': 'glutes',
  'gluteus minimus': 'glutes',

  gastrocnemius: 'calves',
  soleus: 'calves',

  'neck extensors': 'neck',
  sternocleidomastoid: 'neck',
})

const MUSCLE_GROUP_SET = new Set(MUSCLE_GROUPS)

export function normalizeSearchText(s) {
  return String(s ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export function slugifyFacet(s) {
  return normalizeSearchText(s).replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')
}

export function muscleGroupOf(name) {
  const key = normalizeSearchText(name)
  if (!key) return 'other'
  const group = MUSCLE_GROUP_OF[key]
  return group && MUSCLE_GROUP_SET.has(group) ? group : 'other'
}

export function chunk(items, size = APPLY_BATCH) {
  const list = Array.isArray(items) ? items : []
  const n = Number.isFinite(size) && size > 0 ? Math.floor(size) : APPLY_BATCH
  const out = []
  for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n))
  return out
}

/** Comparación de largo fijo sobre el secreto. Secreto vacío nunca coincide. */
export function tokensMatch(provided, expected) {
  const a = new TextEncoder().encode(String(provided ?? ''))
  const b = new TextEncoder().encode(String(expected ?? ''))
  if (b.length === 0) return false
  let diff = a.length === b.length ? 0 : 1
  for (let i = 0; i < b.length; i++) diff |= (a[i] ?? 0) ^ b[i]
  return diff === 0
}

function textOrNull(value) {
  if (value == null) return null
  const s = String(value).trim()
  return s || null
}

function textList(value, { keepEmpty = false } = {}) {
  if (value == null) return []
  const arr = Array.isArray(value) ? value : [value]
  const out = []
  for (const entry of arr) {
    if (entry == null) continue
    const s = String(entry).trim()
    if (!s && !keepEmpty) continue
    out.push(s)
  }
  return out
}

function toImageUrl(value) {
  if (typeof value !== 'string') return null
  const s = value.trim()
  if (!s || /[\s\\]/.test(s)) return null
  if (/^https:\/\//i.test(s)) return s
  if (/^[a-z][a-z0-9+.-]*:/i.test(s) || s.startsWith('//')) return null
  const path = s.replace(/^\/+/, '')
  if (!path || path.split('/').includes('..')) return null
  return IMAGE_BASE + path
}

function toVideo(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const url = typeof value.url === 'string' ? value.url.trim() : ''
  if (!/^https:\/\//i.test(url)) return null
  const duration = typeof value.durationSeconds === 'number' && Number.isFinite(value.durationSeconds)
    ? value.durationSeconds
    : null
  return {
    url,
    aspectRatio: value.aspectRatio == null || value.aspectRatio === '' ? null : String(value.aspectRatio),
    durationSeconds: duration,
    generatedAt: value.generatedAt == null || value.generatedAt === '' ? null : String(value.generatedAt),
  }
}

function mapMuscles(value) {
  if (!Array.isArray(value)) return []
  const out = []
  for (const entry of value) {
    const rawName = typeof entry === 'string'
      ? entry
      : (entry && typeof entry === 'object' ? (entry.name ?? entry.slug ?? '') : '')
    const name = String(rawName ?? '').trim().replace(/\s+/g, ' ')
    if (!name) continue
    out.push({ name, groupSlug: muscleGroupOf(name) })
  }
  return out
}

function stableStringify(value) {
  if (value === null) return 'null'
  const kind = typeof value
  if (kind === 'string' || kind === 'boolean') return JSON.stringify(value)
  if (kind === 'number') return Number.isFinite(value) ? JSON.stringify(value) : 'null'
  if (Array.isArray(value)) return `[${value.map((entry) => stableStringify(entry)).join(',')}]`
  if (kind === 'object') {
    const keys = Object.keys(value).sort()
    return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`
  }
  return 'null'
}

function hashPayload(item, es) {
  const translation = es && typeof es === 'object'
    ? {
      name: textOrNull(es.name),
      instructions: Array.isArray(es.instructions) ? textList(es.instructions, { keepEmpty: true }) : null,
    }
    : null
  return {
    providerExerciseId: item.providerExerciseId,
    slug: item.slug,
    titleEn: item.titleEn,
    titleEs: item.titleEs,
    overview: item.overview,
    instructionsEn: item.instructionsEn,
    instructionsEs: item.instructionsEs,
    tips: item.tips,
    mistakes: item.mistakes,
    safety: item.safety,
    variations: item.variations,
    keywords: item.keywords,
    category: item.category,
    level: item.level,
    force: item.force,
    mechanic: item.mechanic,
    equipment: item.equipment,
    primaryMuscles: item.primaryMuscles,
    secondaryMuscles: item.secondaryMuscles,
    images: item.images,
    videos: item.videos,
    searchText: item.searchText,
    es: translation,
  }
}

export function contentHashOf(item, es) {
  return createHash('sha256').update(stableStringify(hashPayload(item, es))).digest('hex')
}

function buildSearchText(item) {
  const muscles = [...item.primaryMuscles, ...item.secondaryMuscles].map((muscle) => muscle.name)
  return normalizeSearchText([
    item.titleEn,
    item.titleEs,
    item.overview,
    item.equipment,
    ...item.keywords,
    ...muscles,
  ].filter(Boolean).join(' '))
}

/**
 * @param {object} raw fila de /v1/exercises
 * @param {{ name?: string, instructions?: string[] } | null} es traducción de ese id, o null
 * @returns {object | null} null si el id no pasa EXERCISE_ID_RE
 */
export function mapApiExercise(raw, es = null) {
  if (!raw || typeof raw !== 'object') return null
  const id = String(raw.id ?? '').trim()
  if (!EXERCISE_ID_RE.test(id)) return null

  const titleEs = es && typeof es === 'object' ? textOrNull(es.name) : null
  const instructionsEs = es && typeof es === 'object' && Array.isArray(es.instructions)
    ? textList(es.instructions, { keepEmpty: true })
    : null
  const category = slugifyFacet(raw.category ?? '')
  const item = {
    providerExerciseId: id,
    slug: id,
    titleEn: textOrNull(raw.name) || id,
    titleEs,
    overview: textOrNull(raw.overview),
    instructionsEn: textList(raw.instructions, { keepEmpty: true }),
    instructionsEs,
    tips: textList(raw.exerciseTips ?? raw.tips),
    mistakes: textList(raw.commonMistakes ?? raw.mistakes),
    safety: textOrNull(raw.safetyInfo ?? raw.safety),
    variations: textList(raw.variations),
    keywords: textList(raw.keywords),
    category: category || null,
    level: normalizeSearchText(raw.level ?? '') || null,
    force: normalizeSearchText(raw.force ?? '') || null,
    mechanic: normalizeSearchText(raw.mechanic ?? '') || null,
    equipment: normalizeSearchText(raw.equipment ?? '') || null,
    primaryMuscles: mapMuscles(raw.primaryMuscles),
    secondaryMuscles: mapMuscles(raw.secondaryMuscles),
    images: textList(raw.images).map(toImageUrl).filter(Boolean),
    videos: (Array.isArray(raw.videos) ? raw.videos : []).map(toVideo).filter(Boolean),
    searchText: '',
    contentHash: '',
  }
  item.searchText = buildSearchText(item)
  item.contentHash = contentHashOf(item, es)
  return item
}

/** Valores de free-exercise-db que el proveedor nombra distinto: se usan los de los filtros. */
const BASE_CATEGORY = { cardio: 'conditioning' }
const BASE_LEVEL = { expert: 'advanced' }
const BASE_EQUIPMENT = {
  kettlebells: 'kettlebell',
  bands: 'resistance band',
  'e-z curl bar': 'ez curl bar',
  'foam roll': 'foam roller',
}

/**
 * Fila de free-exercise-db con la forma de mapApiExercise. Solo toma sus campos:
 * nada de lo que es propio del proveedor (overview, tips, videos…).
 */
export function mapBaseExercise(raw, es = null) {
  if (!raw || typeof raw !== 'object') return null
  const item = mapApiExercise({
    id: raw.id,
    name: raw.name,
    category: BASE_CATEGORY[raw.category] ?? raw.category,
    level: BASE_LEVEL[raw.level] ?? raw.level,
    force: raw.force,
    mechanic: raw.mechanic,
    equipment: BASE_EQUIPMENT[raw.equipment] ?? raw.equipment,
    primaryMuscles: raw.primaryMuscles,
    secondaryMuscles: raw.secondaryMuscles,
    instructions: raw.instructions,
    images: raw.images,
  }, es)
  return item ? { ...item, contentSource: 'base' } : null
}

function esFor(esById, id) {
  return esById && Object.prototype.hasOwnProperty.call(esById, id) ? esById[id] : null
}

function json(status, body, extra) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...extra,
    },
  })
}

function sanitize(err) {
  const msg = err && err.message ? String(err.message) : 'SYNC_FAILED'
  return msg.replace(/bearer\s+\S+/gi, 'bearer [redacted]').slice(0, 300)
}

async function readJson(res) {
  const text = await res.text()
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

function readError(body, status) {
  const code = body?.error?.code || body?.code || ''
  return code ? `${status} ${code}` : String(status)
}

async function apiGet(url, deps) {
  return deps.fetch(url, {
    method: 'GET',
    headers: {
      Accept: 'application/json',
      'X-API-Key': deps.apiKey,
      'User-Agent': USER_AGENT,
    },
    signal: AbortSignal.timeout(deps.timeoutMs ?? UPSTREAM_TIMEOUT_MS),
  })
}

function summary(status, acc) {
  return {
    status,
    pages: 0,
    inserted: acc.inserted,
    updated: acc.updated,
    unchanged: acc.unchanged,
    retired: 0,
    skipped: acc.omitted,
    apiRequests: acc.apiRequests,
  }
}

/** Carga free-exercise-db en exercise_base. No usa la key ni gasta cupo. */
async function loadBase(deps, acc) {
  const res = await deps.fetch(BASE_DATA_URL, {
    method: 'GET',
    headers: { Accept: 'application/json', 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(deps.timeoutMs ?? UPSTREAM_TIMEOUT_MS),
  })
  if (!res.ok) return { error: `BASE_${res.status}` }
  const rows = await readJson(res)
  if (!Array.isArray(rows)) return { error: 'BASE_BAD_JSON' }

  const items = []
  for (const raw of rows) {
    const es = esFor(deps.es, raw?.id)
    const item = es ? mapBaseExercise(raw, es) : null
    if (item) items.push(item)
    else acc.omitted += 1
  }
  if (items.length === 0) return { error: 'NO_EXERCISES' }

  for (const batch of chunk(items, BASE_BATCH)) {
    const loaded = await deps.db.loadBase(batch)
    acc.inserted += Number(loaded?.loaded) || 0
  }
  return { status: 'ok' }
}

/**
 * Refresca por id los fijados que están por vencer o ya vencieron.
 * Lo traído se aplica aunque la corrida termine mal.
 */
async function refreshDue(deps, acc, startedAt, now) {
  if (!deps.apiKey) return { error: 'MISSING_API_KEY', httpStatus: 500 }

  await deps.db.pinsRefresh()
  const ids = await deps.db.due(DUE_LIMIT)
  if (ids.length === 0) return { status: 'skipped' }

  let buffer = []
  const flush = async () => {
    if (buffer.length === 0) return
    const applied = await deps.db.apply(buffer)
    buffer = []
    acc.inserted += Number(applied?.inserted) || 0
    acc.updated += Number(applied?.updated) || 0
    acc.unchanged += Number(applied?.unchanged) || 0
  }
  const stop = async (result) => {
    await flush()
    return result
  }

  let failures = 0
  let quotaError = null
  for (const id of ids) {
    const pause = acc.apiRequests > 0 ? REQUEST_PAUSE_MS : 0
    if (now() + pause - startedAt >= SYNC_CUTOFF_MS) return stop(quotaError ? { error: quotaError } : { status: 'partial' })
    if (pause) await deps.sleep(pause)

    acc.apiRequests += 1
    let res = null
    let body = null
    try {
      res = await apiGet(`${UPSTREAM_BASE}/exercises/${encodeURIComponent(id)}`, deps)
      body = await readJson(res)
    } catch {
      /* red o timeout: cuenta como fallo */
    }

    // El tope de ejercicios distintos es por id: los ya vistos siguen cargando.
    if (res?.status === 403 && body?.error?.code === 'FREE_CATALOG_LIMIT_REACHED') {
      quotaError = readError(body, res.status)
      acc.omitted += 1
      failures = 0
      continue
    }
    // Límite de peticiones o key: insistir solo gasta peticiones.
    if (res && (res.status === 401 || res.status === 403 || res.status === 429)) {
      return stop({ error: readError(body, res.status) })
    }
    // No existe o responde otro ejercicio: es de ese id, no del servicio.
    if (res?.status === 404 || (res?.ok && body?.data?.id && body.data.id !== id)) {
      acc.omitted += 1
      failures = 0
      continue
    }

    const item = res?.ok && body?.data ? mapApiExercise(body.data, esFor(deps.es, id)) : null
    if (!item) {
      acc.omitted += 1
      failures += 1
      if (failures >= MAX_CONSECUTIVE_FAILURES) {
        return stop({ error: res && !res.ok ? readError(body, res.status) : 'UPSTREAM_UNAVAILABLE' })
      }
      continue
    }
    failures = 0
    buffer.push(item)
    if (buffer.length >= APPLY_BATCH) await flush()
  }
  return stop(quotaError ? { error: quotaError } : { status: 'ok' })
}

/**
 * POST de la función. 401 no escribe fila.
 * Sin `action` refresca los fijados; con `action=load-base` carga la base libre.
 * El vencimiento no pasa por acá: es `gf_catalog_expire` en pg_cron.
 */
export async function handleSyncRequest(req, deps) {
  if (!req || req.method !== 'POST') {
    return json(405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'Solo POST' } }, { Allow: 'POST' })
  }

  const provided = req.headers?.get?.('x-sync-token') ?? ''
  if (!tokensMatch(provided, deps.syncToken ?? '')) {
    return json(401, { error: { code: 'UNAUTHORIZED', message: 'Token inválido' } })
  }

  const action = new URL(req.url).searchParams.get('action')
  if (action && action !== 'load-base') {
    return json(400, { error: { code: 'UNKNOWN_ACTION', message: 'Acción desconocida' } })
  }

  const now = () => (typeof deps.now === 'function' ? deps.now() : Date.now())
  const startedAt = now()

  let runId
  try {
    const row = await deps.db.insertRun({
      status: 'running',
      started_at: new Date(startedAt).toISOString(),
      pages: 0,
      inserted: 0,
      updated: 0,
      unchanged: 0,
      retired: 0,
      skipped: 0,
      api_requests: 0,
    })
    runId = row?.id
    if (!runId) throw new Error('exercise_sync_runs sin id')
  } catch (err) {
    return json(500, { status: 'error', error: sanitize(err) })
  }

  const acc = { inserted: 0, updated: 0, unchanged: 0, omitted: 0, apiRequests: 0 }
  const close = (status, error = null) => deps.db.updateRun(runId, {
    status,
    error,
    finished_at: new Date(now()).toISOString(),
    inserted: acc.inserted,
    updated: acc.updated,
    unchanged: acc.unchanged,
    skipped: acc.omitted,
    api_requests: acc.apiRequests,
  })
  const fail = async (error, httpStatus = 502) => {
    try {
      await close('error', error)
    } catch {
      /* la fila puede quedar en running si la DB cayó */
    }
    return json(httpStatus, { ...summary('error', acc), error })
  }

  try {
    const result = action === 'load-base'
      ? await loadBase(deps, acc)
      : await refreshDue(deps, acc, startedAt, now)
    if (result.error) return await fail(result.error, result.httpStatus)
    await close(result.status)
    return json(200, summary(result.status, acc))
  } catch (err) {
    return await fail(sanitize(err))
  }
}

async function rest(fetchImpl, base, key, method, path, body, extraHeaders) {
  const headers = {
    apikey: key,
    Authorization: `Bearer ${key}`,
    Accept: 'application/json',
    ...extraHeaders,
  }
  const init = { method, headers }
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json'
    init.body = JSON.stringify(body)
  }
  const res = await fetchImpl(`${base}${path}`, init)
  const text = await res.text()
  let parsed = null
  if (text) {
    try {
      parsed = JSON.parse(text)
    } catch {
      parsed = null
    }
  }
  if (!res.ok) {
    const detail = parsed && typeof parsed === 'object'
      ? (parsed.message || parsed.error || parsed.code || '')
      : ''
    throw new Error(`db ${res.status} ${path.split('?')[0]}${detail ? `: ${detail}` : ''}`)
  }
  return parsed
}

/** Cliente PostgREST con la service role. No usa la key de exerciseapi.dev. */
export function createServiceDb(supabaseUrl, serviceKey, fetchImpl = globalThis.fetch) {
  const base = String(supabaseUrl ?? '').replace(/\/$/, '')
  const key = String(serviceKey ?? '')
  const fail = async () => {
    throw new Error('MISSING_SUPABASE')
  }
  if (!base || !key) {
    return {
      insertRun: fail,
      updateRun: fail,
      apply: fail,
      loadBase: fail,
      pinsRefresh: fail,
      due: fail,
    }
  }

  return {
    async insertRun(row) {
      const data = await rest(fetchImpl, base, key, 'POST', '/rest/v1/exercise_sync_runs', row, {
        Prefer: 'return=representation',
      })
      const rec = Array.isArray(data) ? data[0] : data
      if (!rec?.id) throw new Error('db insert exercise_sync_runs sin id')
      return rec
    },
    async updateRun(id, patch) {
      await rest(
        fetchImpl,
        base,
        key,
        'PATCH',
        `/rest/v1/exercise_sync_runs?id=eq.${encodeURIComponent(id)}`,
        patch,
        { Prefer: 'return=minimal' },
      )
    },
    async apply(items) {
      const data = await rest(fetchImpl, base, key, 'POST', '/rest/v1/rpc/gf_catalog_apply', { p_items: items })
      return {
        inserted: Number(data?.inserted) || 0,
        updated: Number(data?.updated) || 0,
        unchanged: Number(data?.unchanged) || 0,
      }
    },
    async loadBase(items) {
      const data = await rest(fetchImpl, base, key, 'POST', '/rest/v1/rpc/gf_catalog_load_base', { p_items: items })
      return { loaded: Number(data?.loaded) || 0 }
    },
    async pinsRefresh() {
      const data = await rest(fetchImpl, base, key, 'POST', '/rest/v1/rpc/gf_catalog_pins_refresh', {})
      return { added: Number(data?.added) || 0 }
    },
    async due(limit) {
      const data = await rest(fetchImpl, base, key, 'POST', '/rest/v1/rpc/gf_catalog_due', { p_limit: limit })
      return Array.isArray(data) ? data.filter((id) => EXERCISE_ID_RE.test(String(id))) : []
    },
  }
}
