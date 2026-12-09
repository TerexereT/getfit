/**
 * Lógica pura de exercise-sync. Sin APIs de Deno: la importan index.ts y node --test.
 * El hash usa node:crypto (builtin en Node y en el runtime de Supabase Edge).
 */

import { createHash } from 'node:crypto'

export const IMAGE_BASE = 'https://raw.githubusercontent.com/yuhonas/free-exercise-db/main/exercises/'
export const UPSTREAM_BASE = 'https://api.exerciseapi.dev/v1'
export const USER_AGENT = 'getfit-sync/1.0'
export const PAGE_LIMIT = 100
export const PAGE_PAUSE_MS = 1100
export const APPLY_BATCH = 50
export const UPSTREAM_TIMEOUT_MS = 20_000
/** Presupuesto de pared que pide el plan. El corte es antes, para dejar sitio al timeout. */
export const SYNC_BUDGET_MS = 120_000
export const SYNC_CUTOFF_MS = 95_000
export const SKIP_WINDOW_MS = 7 * 24 * 60 * 60 * 1000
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
 * Unión live de la Fase 1: 50 primaryMuscles + 6 que solo aparecen como secundarios.
 * Un nombre que no está acá cae en `other` (no se inventa un grupo nuevo).
 */
export const MUSCLE_GROUP_OF = Object.freeze({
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

export function mapApiPage(rows, esById = {}) {
  const items = []
  const seen = new Set()
  let omitted = 0
  for (const raw of Array.isArray(rows) ? rows : []) {
    const id = raw && typeof raw === 'object' ? raw.id : null
    const es = id != null && esById && Object.prototype.hasOwnProperty.call(esById, id)
      ? esById[id]
      : null
    const item = mapApiExercise(raw, es)
    if (!item) {
      omitted += 1
      continue
    }
    if (seen.has(item.providerExerciseId)) continue
    seen.add(item.providerExerciseId)
    items.push(item)
  }
  return { items, omitted }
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

function readDataVersion(body) {
  if (!body || typeof body !== 'object') return null
  const top = body.dataVersion
  const nested = body.data && typeof body.data === 'object' ? body.data.dataVersion : null
  const value = typeof top === 'string' && top.trim() ? top.trim() : nested
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function readTotal(body) {
  if (!body || typeof body !== 'object') return null
  const total = body.total
  if (typeof total === 'number' && Number.isFinite(total)) return total
  if (typeof total === 'string' && /^\d+$/.test(total)) return Number(total)
  return null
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

async function upstreamError(res) {
  const body = await readJson(res)
  const code = body?.error?.code || body?.code || ''
  return code ? `${res.status} ${code}` : String(res.status)
}

function exercisesUrl(offset) {
  const query = new URLSearchParams({
    limit: String(PAGE_LIMIT),
    offset: String(offset),
  })
  return `${UPSTREAM_BASE}/exercises?${query}`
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

function runStamp(run, now) {
  const stamp = run?.finished_at || run?.started_at || null
  if (!stamp) return null
  const ms = Date.parse(stamp)
  return Number.isFinite(ms) ? now - ms : null
}

/**
 * POST de la función. 401 no escribe fila. 403/429 y el corte por tiempo no retiran.
 * La fila `ok` se cierra antes de `gf_catalog_purge_stale`.
 */
export async function handleSyncRequest(req, deps) {
  if (!req || req.method !== 'POST') {
    return json(405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'Solo POST' } }, { Allow: 'POST' })
  }

  const provided = req.headers?.get?.('x-sync-token') ?? ''
  if (!tokensMatch(provided, deps.syncToken ?? '')) {
    return json(401, { error: { code: 'UNAUTHORIZED', message: 'Token inválido' } })
  }

  const url = new URL(req.url)
  const force = url.searchParams.get('force') === '1'
  const now = () => (typeof deps.now === 'function' ? deps.now() : Date.now())
  const startedAt = now()
  const startedIso = new Date(startedAt).toISOString()

  let runId
  try {
    const row = await deps.db.insertRun({
      status: 'running',
      started_at: startedIso,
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

  const acc = {
    pages: 0,
    inserted: 0,
    updated: 0,
    unchanged: 0,
    omitted: 0,
    apiRequests: 0,
    seen: [],
    dataVersion: null,
  }
  const seen = new Set()

  const close = async (patch) => {
    const finished = new Date(now()).toISOString()
    await deps.db.updateRun(runId, {
      finished_at: finished,
      data_version: acc.dataVersion,
      pages: acc.pages,
      inserted: acc.inserted,
      updated: acc.updated,
      unchanged: acc.unchanged,
      retired: 0,
      skipped: acc.omitted,
      api_requests: acc.apiRequests,
      error: null,
      ...patch,
    })
  }

  const fail = async (error, httpStatus = 502) => {
    try {
      await close({ status: 'error', error, retired: 0 })
    } catch {
      /* la fila puede quedar en running si la DB cayó */
    }
    return json(httpStatus, {
      status: 'error',
      error,
      pages: acc.pages,
      inserted: acc.inserted,
      updated: acc.updated,
      unchanged: acc.unchanged,
      retired: 0,
      skipped: acc.omitted,
      apiRequests: acc.apiRequests,
    })
  }

  try {
    if (!deps.apiKey) return await fail('MISSING_API_KEY', 500)

    acc.apiRequests += 1
    let statsRes
    try {
      statsRes = await apiGet(`${UPSTREAM_BASE}/stats`, deps)
    } catch {
      return await fail('UPSTREAM_UNAVAILABLE')
    }
    if (statsRes.status === 403 || statsRes.status === 429 || !statsRes.ok) {
      return await fail(await upstreamError(statsRes))
    }
    const statsBody = await readJson(statsRes)
    if (!statsBody) return await fail('BAD_JSON')
    acc.dataVersion = readDataVersion(statsBody)

    if (!force && acc.dataVersion) {
      const last = await deps.db.lastOkRun()
      const age = runStamp(last, now())
      if (last && last.data_version === acc.dataVersion && age != null && age >= 0 && age < SKIP_WINDOW_MS) {
        await close({ status: 'skipped', error: null })
        return json(200, {
          status: 'skipped',
          dataVersion: acc.dataVersion,
          apiRequests: acc.apiRequests,
          pages: 0,
        })
      }
    }

    let offset = 0
    let total = null
    while (true) {
      if (now() - startedAt >= SYNC_CUTOFF_MS) {
        await close({ status: 'partial', error: null, retired: 0 })
        return json(200, summary('partial', acc))
      }
      if (acc.pages > 0) {
        if (now() + PAGE_PAUSE_MS - startedAt >= SYNC_CUTOFF_MS) {
          await close({ status: 'partial', error: null, retired: 0 })
          return json(200, summary('partial', acc))
        }
        await deps.sleep(PAGE_PAUSE_MS)
      }

      acc.apiRequests += 1
      let pageRes
      try {
        pageRes = await apiGet(exercisesUrl(offset), deps)
      } catch {
        return await fail('UPSTREAM_UNAVAILABLE')
      }
      if (pageRes.status === 403 || pageRes.status === 429 || !pageRes.ok) {
        return await fail(await upstreamError(pageRes))
      }
      const pageBody = await readJson(pageRes)
      if (!pageBody || !Array.isArray(pageBody.data)) return await fail('BAD_PAGE')
      const pageTotal = readTotal(pageBody)
      if (pageTotal == null) return await fail('BAD_PAGE')
      total = pageTotal
      if (total === 0) return await fail('EMPTY_CATALOG')
      if (pageBody.data.length === 0) {
        if (offset < total) return await fail('SHORT_PAGE')
        break
      }

      const mapped = mapApiPage(pageBody.data, deps.es ?? {})
      acc.omitted += mapped.omitted
      const fresh = []
      for (const item of mapped.items) {
        if (seen.has(item.providerExerciseId)) continue
        seen.add(item.providerExerciseId)
        fresh.push(item)
        acc.seen.push(item.providerExerciseId)
      }
      for (const batch of chunk(fresh, APPLY_BATCH)) {
        const applied = await deps.db.apply(batch)
        acc.inserted += Number(applied?.inserted) || 0
        acc.updated += Number(applied?.updated) || 0
        acc.unchanged += Number(applied?.unchanged) || 0
      }
      acc.pages += 1
      // Cubierto = offset de esta página + filas recibidas (no PAGE_LIMIT).
      // Si la página es corta y aún no llegamos a total → SHORT_PAGE, sin retire.
      const coveredEnd = offset + pageBody.data.length
      offset += PAGE_LIMIT
      if (coveredEnd >= total) break
      if (pageBody.data.length < PAGE_LIMIT) return await fail('SHORT_PAGE')
    }

    if (acc.seen.length === 0) return await fail('NO_EXERCISES')

    const retiredRow = await deps.db.retire(acc.seen)
    const retired = Number(retiredRow?.retired) || 0
    await close({ status: 'ok', retired, error: null })
    let purgeError = null
    try {
      await deps.db.purgeStale()
    } catch (err) {
      purgeError = sanitize(err)
      try {
        await deps.db.updateRun(runId, { error: purgeError })
      } catch {
        /* la fila ok ya existe; el purge falló al anotarse */
      }
    }
    const body = { ...summary('ok', acc), retired }
    if (purgeError) body.purgeError = purgeError
    return json(200, body)
  } catch (err) {
    return await fail(sanitize(err))
  }
}

function summary(status, acc) {
  return {
    status,
    dataVersion: acc.dataVersion,
    pages: acc.pages,
    inserted: acc.inserted,
    updated: acc.updated,
    unchanged: acc.unchanged,
    retired: 0,
    skipped: acc.omitted,
    apiRequests: acc.apiRequests,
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
      lastOkRun: fail,
      apply: fail,
      retire: fail,
      purgeStale: fail,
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
    async lastOkRun() {
      const data = await rest(
        fetchImpl,
        base,
        key,
        'GET',
        '/rest/v1/exercise_sync_runs?status=eq.ok&select=data_version,finished_at,started_at&order=finished_at.desc.nullslast&limit=1',
      )
      if (!Array.isArray(data) || !data[0]) return null
      return data[0]
    },
    async apply(items) {
      const data = await rest(fetchImpl, base, key, 'POST', '/rest/v1/rpc/gf_catalog_apply', { p_items: items })
      return {
        inserted: Number(data?.inserted) || 0,
        updated: Number(data?.updated) || 0,
        unchanged: Number(data?.unchanged) || 0,
      }
    },
    async retire(keepIds) {
      const data = await rest(fetchImpl, base, key, 'POST', '/rest/v1/rpc/gf_catalog_retire', {
        p_keep_ids: keepIds,
      })
      return { retired: Number(data?.retired) || 0 }
    },
    async purgeStale() {
      return rest(fetchImpl, base, key, 'POST', '/rest/v1/rpc/gf_catalog_purge_stale', {})
    },
  }
}
