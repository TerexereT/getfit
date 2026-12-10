import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  APPLY_BATCH,
  BASE_DATA_URL,
  DUE_LIMIT,
  EXERCISE_ID_RE,
  IMAGE_BASE,
  MUSCLE_GROUP_OF,
  MUSCLE_GROUPS,
  REQUEST_PAUSE_MS,
  SYNC_BUDGET_MS,
  SYNC_CUTOFF_MS,
  UPSTREAM_BASE,
  UPSTREAM_TIMEOUT_MS,
  USER_AGENT,
  VIDEO_FIELDS,
  chunk,
  contentHashOf,
  createServiceDb,
  handleSyncRequest,
  mapApiExercise,
  mapBaseExercise,
  muscleGroupOf,
  normalizeSearchText,
  slugifyFacet,
  tokensMatch,
} from '../supabase/functions/exercise-sync/catalog.js'

const sample = JSON.parse(readFileSync(new URL('./fixtures/catalog.sample.json', import.meta.url), 'utf8'))

const LIVE_MUSCLES = [
  'adductor longus',
  'adductor magnus',
  'biceps brachii long head',
  'biceps brachii short head',
  'biceps femoris',
  'brachialis',
  'brachioradialis',
  'deltoid anterior',
  'deltoid lateral',
  'deltoid posterior',
  'erector spinae',
  'gastrocnemius',
  'gluteus maximus',
  'gluteus medius',
  'gluteus minimus',
  'gracilis',
  'hamstrings',
  'hip flexors',
  'iliopsoas',
  'infraspinatus',
  'intercostals',
  'latissimus dorsi',
  'levator scapulae',
  'neck extensors',
  'obliques external',
  'obliques internal',
  'pectoralis major clavicular head',
  'pectoralis major sternal head',
  'pectoralis minor',
  'quadratus lumborum',
  'quadriceps',
  'rectus abdominis',
  'rectus femoris',
  'rhomboids',
  'rotator cuff',
  'semimembranosus',
  'semitendinosus',
  'serratus anterior',
  'soleus',
  'sternocleidomastoid',
  'tensor fasciae latae',
  'teres major',
  'teres minor',
  'tibialis anterior',
  'transverse abdominis',
  'trapezius lower',
  'trapezius middle',
  'trapezius upper',
  'triceps brachii lateral head',
  'triceps brachii long head',
  'triceps brachii medial head',
  'vastus intermedius',
  'vastus lateralis',
  'vastus medialis',
  'wrist extensors',
  'wrist flexors',
]

const esPress = {
  name: 'Flexión de muestra',
  instructions: ['Paso uno de la muestra.', 'Paso dos de la muestra.'],
}

function jsonResponse(status, body, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  })
}

test('normalizeSearchText quita tildes y colapsa espacios', () => {
  assert.equal(normalizeSearchText('Flexión'), 'flexion')
  assert.equal(normalizeSearchText('FLEXION'), 'flexion')
  assert.equal(normalizeSearchText('  flexion  '), 'flexion')
  assert.equal(normalizeSearchText('flexión  de   brazos'), 'flexion de brazos')
})

test('slugifyFacet usa guion bajo', () => {
  assert.equal(slugifyFacet('olympic weightlifting'), 'olympic_weightlifting')
  assert.equal(slugifyFacet('olympic_weightlifting'), 'olympic_weightlifting')
})

test('los músculos de la API y de free-exercise-db tienen grupo y uno nuevo cae en other', () => {
  assert.equal(LIVE_MUSCLES.length, 56)
  assert.equal(new Set(LIVE_MUSCLES).size, 56)
  const known = new Set([...LIVE_MUSCLES, ...BASE_MUSCLES])
  assert.equal(BASE_MUSCLES.length, 17)
  assert.equal(Object.keys(MUSCLE_GROUP_OF).length, known.size)
  const allowed = new Set(MUSCLE_GROUPS)
  for (const name of known) {
    const group = MUSCLE_GROUP_OF[name]
    assert.ok(allowed.has(group), `${name} sin grupo`)
    assert.notEqual(group, 'other', `${name} no debe caer en other`)
    assert.equal(muscleGroupOf(name.toUpperCase()), group)
  }
  for (const name of Object.keys(MUSCLE_GROUP_OF)) {
    assert.ok(known.has(name), `músculo de más: ${name}`)
  }
  assert.equal(muscleGroupOf('brand new muscle'), 'other')
  assert.equal(muscleGroupOf(''), 'other')
})

test('EXERCISE_ID_RE coincide con el del cliente', () => {
  const src = readFileSync(new URL('../src/exerciseApi.js', import.meta.url), 'utf8')
  assert.match(src, /const EXERCISE_ID_RE = \/\^\[A-Za-z0-9\]\[A-Za-z0-9_.-\]\{0,199\}\$/)
  assert.equal(String(EXERCISE_ID_RE), '/^[A-Za-z0-9][A-Za-z0-9_.-]{0,199}$/')
  assert.equal(EXERCISE_ID_RE.test('Sample_Press'), true)
  assert.equal(EXERCISE_ID_RE.test('not valid'), false)
  assert.equal(EXERCISE_ID_RE.test(`A${'b'.repeat(199)}`), true)
  assert.equal(EXERCISE_ID_RE.test(`A${'b'.repeat(200)}`), false)
})

test('mapApiExercise mapea el fixture sintético', () => {
  assert.equal(sample.length, 5)
  const items = sample.slice(0, 4).map((raw) => mapApiExercise(raw, raw.id === 'Sample_Press' ? esPress : null))
  assert.equal(mapApiExercise(sample[4], null), null)

  const press = items[0]
  assert.equal(press.providerExerciseId, 'Sample_Press')
  assert.equal(press.slug, 'Sample_Press')
  assert.equal(press.titleEn, 'Sample Press')
  assert.equal(press.titleEs, 'Flexión de muestra')
  assert.deepEqual(press.instructionsEs, esPress.instructions)
  assert.equal(press.category, 'olympic_weightlifting')
  assert.equal(press.level, 'beginner')
  assert.equal(press.force, 'push')
  assert.equal(press.mechanic, 'compound')
  assert.equal(press.equipment, 'body only')
  assert.deepEqual(press.primaryMuscles, [
    { name: 'pectoralis major sternal head', groupSlug: 'chest' },
  ])
  assert.equal(press.secondaryMuscles[1].groupSlug, 'other')
  assert.deepEqual(press.images, [
    `${IMAGE_BASE}Sample_Press/0.jpg`,
    'https://cdn.example.test/sample-press.jpg',
  ])
  assert.ok(press.images.every((url) => url.startsWith('https://')))
  assert.deepEqual(Object.keys(press.videos[0]), [...VIDEO_FIELDS])
  assert.equal(press.videos[0].url, 'https://cdn.example.test/sample-press.mp4')
  assert.equal(press.videos[0].aspectRatio, '16:9')
  assert.equal(press.videos[0].durationSeconds, 5)
  assert.equal(press.videos[0].generatedAt, '2026-01-01T00:00:00Z')
  assert.equal('format' in press.videos[0], false)
  assert.equal('generatedWith' in press.videos[0], false)
  assert.match(press.searchText, /flexion de muestra/)
  assert.match(press.searchText, /sample press/)
  assert.match(press.contentHash, /^[a-f0-9]{64}$/)

  const row = items[1]
  assert.deepEqual(row.videos, [])
  assert.equal(row.equipment, null)
  assert.deepEqual(row.primaryMuscles, [{ name: 'latissimus dorsi', groupSlug: 'back' }])

  const curl = items[2]
  assert.equal(curl.images[0], `${IMAGE_BASE}Sample_Curl/0.jpg`)
  assert.equal(curl.safety, null)

  const hold = items[3]
  assert.equal(hold.images[0], 'https://cdn.example.test/sample-hold.jpg')
  assert.deepEqual(Object.keys(hold.videos[0]), [...VIDEO_FIELDS])
  assert.equal(hold.secondaryMuscles[0].groupSlug, 'neck')
})

test('contentHash es estable y cambia con una instrucción o con es', () => {
  const raw = sample[0]
  const first = mapApiExercise(raw, esPress)
  const second = mapApiExercise(raw, esPress)
  assert.equal(first.contentHash, second.contentHash)
  assert.equal(first.contentHash, contentHashOf(first, esPress))

  const changed = structuredClone(raw)
  changed.instructions = [...raw.instructions]
  changed.instructions[0] = 'A different synthetic step.'
  const next = mapApiExercise(changed, esPress)
  assert.notEqual(next.contentHash, first.contentHash)

  const otherEs = { ...esPress, instructions: ['Otro paso.', 'Paso dos de la muestra.'] }
  assert.notEqual(mapApiExercise(raw, otherEs).contentHash, first.contentHash)

  const extraVideo = structuredClone(raw)
  extraVideo.videos = [{ ...raw.videos[0], generatedWith: 'other-tool', format: 'webm' }]
  assert.equal(mapApiExercise(extraVideo, esPress).contentHash, first.contentHash)

  const otherRatio = structuredClone(raw)
  otherRatio.videos = [{ ...raw.videos[0], aspectRatio: '4:3' }]
  assert.notEqual(mapApiExercise(otherRatio, esPress).contentHash, first.contentHash)

  const flipped = {}
  for (const key of Object.keys(raw).reverse()) flipped[key] = raw[key]
  assert.equal(mapApiExercise(flipped, esPress).contentHash, first.contentHash)
})

test('chunk parte en lotes sin mutar el origen', () => {
  const items = Array.from({ length: 120 }, (_, i) => i)
  const parts = chunk(items, 50)
  assert.equal(APPLY_BATCH, 10)
  assert.deepEqual(parts.map((part) => part.length), [50, 50, 20])
  assert.equal(items.length, 120)
  assert.deepEqual(chunk(['a', 'b', 'c'], 2), [['a', 'b'], ['c']])
})

test('tokensMatch no acepta secreto vacío ni largos distintos', () => {
  assert.equal(tokensMatch('test-token', 'test-token'), true)
  assert.equal(tokensMatch('test-token', 'test-tokem'), false)
  assert.equal(tokensMatch('short', 'test-token'), false)
  assert.equal(tokensMatch('', 'test-token'), false)
  assert.equal(tokensMatch('test-token', ''), false)
  assert.equal(tokensMatch('', ''), false)
})

const BASE_MUSCLES = [
  'abdominals', 'abductors', 'adductors', 'biceps', 'calves', 'chest', 'forearms', 'glutes', 'hamstrings',
  'lats', 'lower back', 'middle back', 'neck', 'quadriceps', 'shoulders', 'traps', 'triceps',
]

const NOW = 1_700_000_000_000

function syncDb(due = []) {
  const calls = []
  const db = {
    async insertRun(row) {
      calls.push(['insert', row])
      return { id: 'run-1' }
    },
    async updateRun(id, patch) {
      calls.push(['update', patch])
    },
    async apply(items) {
      calls.push(['apply', items])
      return { inserted: 0, updated: items.length, unchanged: 0 }
    },
    async loadBase(items) {
      calls.push(['loadBase', items])
      return { loaded: items.length }
    },
    async pinsRefresh() {
      calls.push(['pinsRefresh'])
      return { added: 0 }
    },
    async due(limit) {
      calls.push(['due', limit])
      return due.slice(0, limit)
    },
  }
  return { db, calls }
}

function post(path, token = 'test-token') {
  const headers = new Headers()
  if (token != null) headers.set('X-Sync-Token', token)
  return new Request(`https://example.test/functions/v1/exercise-sync${path}`, {
    method: 'POST',
    headers,
  })
}

function sampleRow(id, extra = {}) {
  return {
    id,
    name: `Synthetic ${id}`,
    keywords: [],
    primaryMuscles: ['rectus abdominis'],
    secondaryMuscles: [],
    equipment: 'body only',
    force: 'static',
    level: 'beginner',
    mechanic: 'isolation',
    category: 'strength',
    instructions: [`Do the synthetic ${id}.`],
    exerciseTips: [],
    commonMistakes: [],
    safetyInfo: null,
    overview: 'Synthetic overview.',
    variations: [],
    images: [],
    videos: [],
    ...extra,
  }
}

const idOf = (url) => decodeURIComponent(String(url).split('/exercises/')[1])
const okFor = (url) => jsonResponse(200, { data: sampleRow(idOf(url)) })
const ids = (n) => Array.from({ length: n }, (_, i) => `Sample_${i}`)

async function runSync(path, { db, fetch, now = () => NOW, sleep = async () => {}, es = {}, apiKey = 'test-api-key' }) {
  const res = await handleSyncRequest(post(path), { es, syncToken: 'test-token', apiKey, fetch, now, sleep, db })
  return { res, body: await res.json() }
}

const lastUpdate = (calls) => calls.filter((call) => call[0] === 'update').at(-1)[1]
const applied = (calls) => calls.filter((call) => call[0] === 'apply').map((call) => call[1].length)

test('POST sin token o con otro token responde 401 y no abre corrida', async () => {
  for (const req of [post('', null), post('?action=load-base', 'otro-token'), new Request('https://example.test/exercise-sync', { method: 'GET' })]) {
    const { db, calls } = syncDb()
    const res = await handleSyncRequest(req, {
      es: {},
      syncToken: 'test-token',
      apiKey: 'test-api-key',
      fetch: async () => { throw new Error('no debía haber red') },
      now: () => 0,
      sleep: async () => {},
      db,
    })
    if (req.method === 'GET') {
      assert.equal(res.status, 405)
    } else {
      assert.equal(res.status, 401)
      const body = await res.json()
      assert.equal(body.error.code, 'UNAUTHORIZED')
    }
    assert.deepEqual(calls, [])
  }
})

test('una acción desconocida responde 400 y no abre corrida', async () => {
  const { db, calls } = syncDb()
  const { res, body } = await runSync('?action=otra', { db, fetch: async () => { throw new Error('sin red') } })
  assert.equal(res.status, 400)
  assert.equal(body.error.code, 'UNKNOWN_ACTION')
  assert.deepEqual(calls, [])
})

test('sin fijados pendientes queda skipped con 0 peticiones', async () => {
  const { db, calls } = syncDb([])
  const { res, body } = await runSync('', { db, fetch: async () => { throw new Error('no debía haber red') } })
  assert.equal(res.status, 200)
  assert.equal(body.status, 'skipped')
  assert.equal(body.apiRequests, 0)
  assert.deepEqual(calls.map((call) => call[0]), ['insert', 'pinsRefresh', 'due', 'update'])
  assert.equal(calls[2][1], DUE_LIMIT)
  assert.equal(lastUpdate(calls).status, 'skipped')
})

test('sin EXERCISEAPI_KEY no consulta nada', async () => {
  const { db, calls } = syncDb(['Sample_A'])
  const { res, body } = await runSync('', { db, apiKey: '', fetch: async () => { throw new Error('sin red') } })
  assert.equal(res.status, 500)
  assert.equal(body.error, 'MISSING_API_KEY')
  assert.equal(calls.some((call) => call[0] === 'due'), false)
})

test('refresca por id con pausa de 1,1 s y aplica de a 10', async () => {
  const { db, calls } = syncDb(ids(23))
  const fetches = []
  const sleeps = []
  const { body } = await runSync('', {
    db,
    es: { Sample_0: esPress },
    fetch: async (url, init) => {
      fetches.push({ url: String(url), init })
      return okFor(url)
    },
    sleep: async (ms) => { sleeps.push(ms) },
  })
  assert.equal(body.status, 'ok')
  assert.equal(body.apiRequests, 23)
  assert.equal(body.updated, 23)
  assert.deepEqual(applied(calls), [APPLY_BATCH, APPLY_BATCH, 3])
  assert.equal(sleeps.length, 22)
  assert.ok(sleeps.every((ms) => ms === REQUEST_PAUSE_MS))
  assert.equal(fetches[0].url, `${UPSTREAM_BASE}/exercises/Sample_0`)
  assert.equal(fetches[0].init.headers['X-API-Key'], 'test-api-key')
  assert.equal(fetches[0].init.headers['User-Agent'], USER_AGENT)
  const first = calls.find((call) => call[0] === 'apply')[1][0]
  assert.equal(first.titleEs, esPress.name)
  assert.equal('contentSource' in first, false)
  assert.ok(SYNC_CUTOFF_MS + UPSTREAM_TIMEOUT_MS <= SYNC_BUDGET_MS)
})

test('403, 429 y 401 cortan, aplican lo traído y cierran error', async () => {
  for (const [status, code] of [[403, 'FORBIDDEN'], [429, 'RATE_LIMIT_EXCEEDED'], [401, 'INVALID_API_KEY']]) {
    const { db, calls } = syncDb(ids(10))
    let fetches = 0
    const { res, body } = await runSync('', {
      db,
      fetch: async (url) => {
        fetches += 1
        return fetches <= 3 ? okFor(url) : jsonResponse(status, { error: { code } })
      },
    })
    assert.equal(res.status, 502, code)
    assert.equal(body.error, `${status} ${code}`)
    assert.equal(fetches, 4)
    assert.deepEqual(applied(calls), [3])
    assert.equal(lastUpdate(calls).status, 'error')
    assert.equal(lastUpdate(calls).api_requests, 4)
    assert.equal(lastUpdate(calls).updated, 3)
  }
})

test('404 e ids que no coinciden se omiten sin cortar', async () => {
  const { db, calls } = syncDb(['Gone', 'Sample_Ok', 'Other', 'Sample_Two'])
  const { body } = await runSync('', {
    db,
    fetch: async (url) => {
      const id = idOf(url)
      if (id === 'Gone') return jsonResponse(404, { error: { code: 'NOT_FOUND' } })
      if (id === 'Other') return jsonResponse(200, { data: sampleRow('Distinto') })
      return okFor(url)
    },
  })
  assert.equal(body.status, 'ok')
  assert.equal(body.skipped, 2)
  assert.deepEqual(calls.find((call) => call[0] === 'apply')[1].map((item) => item.slug), ['Sample_Ok', 'Sample_Two'])
})

test('tres fallos seguidos de red o 5xx dan la corrida por perdida', async () => {
  const { db, calls } = syncDb(ids(10))
  let fetches = 0
  const { res, body } = await runSync('', {
    db,
    fetch: async (url) => {
      fetches += 1
      if (fetches === 1) return okFor(url)
      if (fetches === 2) throw new Error('socket')
      return jsonResponse(500, {})
    },
  })
  assert.equal(res.status, 502)
  assert.equal(body.error, '500')
  assert.equal(fetches, 4)
  assert.deepEqual(applied(calls), [1])
})

test('el corte por tiempo deja partial y aplica lo traído', async () => {
  let clock = NOW
  const { db, calls } = syncDb(ids(10))
  const { res, body } = await runSync('', {
    db,
    now: () => clock,
    fetch: async (url) => {
      clock = NOW + SYNC_CUTOFF_MS
      return okFor(url)
    },
    sleep: async () => { throw new Error('no debía pedir otro') },
  })
  assert.equal(res.status, 200)
  assert.equal(body.status, 'partial')
  assert.deepEqual(applied(calls), [1])
  assert.equal(lastUpdate(calls).status, 'partial')
})

const baseRow = {
  id: 'Base_Swing',
  name: 'Base Swing',
  force: 'pull',
  level: 'expert',
  mechanic: 'compound',
  equipment: 'kettlebells',
  primaryMuscles: ['lower back'],
  secondaryMuscles: ['abdominals'],
  instructions: ['Swing it.'],
  category: 'cardio',
  images: ['Base_Swing/0.jpg'],
  overview: 'no es de la base',
  videos: [{ url: 'https://cdn.example.test/x.mp4' }],
}

test('mapBaseExercise usa los valores de los filtros y nada del proveedor', () => {
  const item = mapBaseExercise(baseRow, { name: 'Balanceo', instructions: ['Balancéalo.'] })
  assert.equal(item.contentSource, 'base')
  assert.equal(item.category, 'conditioning')
  assert.equal(item.level, 'advanced')
  assert.equal(item.equipment, 'kettlebell')
  assert.equal(item.titleEs, 'Balanceo')
  assert.deepEqual(item.instructionsEs, ['Balancéalo.'])
  assert.deepEqual(item.images, [`${IMAGE_BASE}Base_Swing/0.jpg`])
  assert.deepEqual(item.primaryMuscles, [{ name: 'lower back', groupSlug: 'back' }])
  assert.deepEqual(item.secondaryMuscles, [{ name: 'abdominals', groupSlug: 'core' }])
  assert.equal(item.overview, null)
  assert.equal(item.safety, null)
  for (const key of ['tips', 'mistakes', 'variations', 'keywords', 'videos']) assert.deepEqual(item[key], [], key)
  assert.match(item.contentHash, /^[a-f0-9]{64}$/)
  for (const [from, to] of [['bands', 'resistance band'], ['e-z curl bar', 'ez curl bar'], ['foam roll', 'foam roller']]) {
    assert.equal(mapBaseExercise({ ...baseRow, equipment: from }).equipment, to)
  }
  assert.equal(mapBaseExercise({ ...baseRow, id: 'no vale' }), null)
})

test('load-base carga solo los traducidos, de a 100 y sin la key', async () => {
  const rows = Array.from({ length: 130 }, (_, i) => ({ ...baseRow, id: `Base_${i}` }))
  rows.push({ ...baseRow, id: 'Sin_Traduccion' })
  const es = Object.fromEntries(rows.slice(0, 130).map((row) => [row.id, { name: row.id, instructions: [] }]))
  const { db, calls } = syncDb()
  const fetches = []
  const { body } = await runSync('?action=load-base', {
    db,
    es,
    apiKey: '',
    fetch: async (url, init) => {
      fetches.push({ url: String(url), init })
      return jsonResponse(200, rows)
    },
  })
  assert.equal(body.status, 'ok')
  assert.equal(body.inserted, 130)
  assert.equal(body.skipped, 1)
  assert.equal(body.apiRequests, 0)
  assert.equal(fetches.length, 1)
  assert.equal(fetches[0].url, BASE_DATA_URL)
  assert.match(BASE_DATA_URL, /free-exercise-db\/[0-9a-f]{40}\/dist\/exercises\.json$/)
  assert.equal(fetches[0].init.headers['X-API-Key'], undefined)
  assert.deepEqual(calls.filter((call) => call[0] === 'loadBase').map((call) => call[1].length), [100, 30])
  assert.equal(calls.some((call) => call[0] === 'due'), false)
})

test('load-base con descarga fallida cierra error sin escribir', async () => {
  const { db, calls } = syncDb()
  const { res, body } = await runSync('?action=load-base', { db, fetch: async () => jsonResponse(404, {}) })
  assert.equal(res.status, 502)
  assert.equal(body.error, 'BASE_404')
  assert.equal(calls.some((call) => call[0] === 'loadBase'), false)
})

test('createServiceDb habla con los RPC y no filtra la service role en el error', async () => {
  const seen = []
  const key = 'svc-test-key'
  const fetch = async (url, init) => {
    seen.push({ url: String(url), init })
    const href = String(url)
    if (href.endsWith('/exercise_sync_runs') && init.method === 'POST') {
      return jsonResponse(201, [{ id: 'run-db' }])
    }
    if (init.method === 'PATCH') return new Response(null, { status: 204 })
    if (href.endsWith('/rpc/gf_catalog_apply')) return jsonResponse(200, { inserted: 1, updated: 2, unchanged: 3 })
    if (href.endsWith('/rpc/gf_catalog_load_base')) return jsonResponse(200, { loaded: 4 })
    if (href.endsWith('/rpc/gf_catalog_pins_refresh')) return jsonResponse(200, { added: 5 })
    if (href.endsWith('/rpc/gf_catalog_due')) return jsonResponse(200, ['Sample_Ok', 'no vale'])
    return jsonResponse(500, { message: 'nope' })
  }
  const db = createServiceDb('https://db.example.test/', key, fetch)
  const inserted = await db.insertRun({ status: 'running' })
  assert.equal(inserted.id, 'run-db')
  await db.updateRun('run-db', { status: 'ok' })
  assert.deepEqual(await db.apply([{ providerExerciseId: 'Sample_Ok' }]), { inserted: 1, updated: 2, unchanged: 3 })
  assert.deepEqual(await db.loadBase([{ slug: 'Sample_Ok' }]), { loaded: 4 })
  assert.deepEqual(await db.pinsRefresh(), { added: 5 })
  assert.deepEqual(await db.due(60), ['Sample_Ok'])

  const paths = seen.map((call) => `${call.init.method} ${new URL(call.url).pathname}${new URL(call.url).search}`)
  assert.deepEqual(paths, [
    'POST /rest/v1/exercise_sync_runs',
    'PATCH /rest/v1/exercise_sync_runs?id=eq.run-db',
    'POST /rest/v1/rpc/gf_catalog_apply',
    'POST /rest/v1/rpc/gf_catalog_load_base',
    'POST /rest/v1/rpc/gf_catalog_pins_refresh',
    'POST /rest/v1/rpc/gf_catalog_due',
  ])
  for (const call of seen) {
    assert.equal(call.init.headers.apikey, key)
    assert.equal(call.init.headers.Authorization, `Bearer ${key}`)
    assert.equal(call.init.headers['X-API-Key'], undefined)
  }
  assert.equal(seen[0].init.headers.Prefer, 'return=representation')
  assert.deepEqual(JSON.parse(seen[2].init.body), { p_items: [{ providerExerciseId: 'Sample_Ok' }] })
  assert.deepEqual(JSON.parse(seen[3].init.body), { p_items: [{ slug: 'Sample_Ok' }] })
  assert.deepEqual(JSON.parse(seen[5].init.body), { p_limit: 60 })

  const broken = createServiceDb('https://db.example.test', key, async () => jsonResponse(401, { message: 'nope' }))
  await assert.rejects(() => broken.apply([]), (err) => {
    assert.match(err.message, /db 401/)
    assert.equal(err.message.includes(key), false)
    return true
  })
  const missing = createServiceDb('', '', fetch)
  await assert.rejects(() => missing.insertRun({}), /MISSING_SUPABASE/)
  await assert.rejects(() => missing.due(1), /MISSING_SUPABASE/)
})

test('el cupo de ejercicios distintos salta ese id, sigue y cierra error', async () => {
  const { db, calls } = syncDb(['Nuevo', 'Visto_A', 'Visto_B'])
  const { res, body } = await runSync('', {
    db,
    fetch: async (url) => (idOf(url) === 'Nuevo'
      ? jsonResponse(403, { error: { code: 'FREE_CATALOG_LIMIT_REACHED' } })
      : okFor(url)),
  })
  assert.equal(res.status, 502)
  assert.equal(body.error, '403 FREE_CATALOG_LIMIT_REACHED')
  assert.equal(body.apiRequests, 3)
  assert.deepEqual(calls.find((call) => call[0] === 'apply')[1].map((item) => item.slug), ['Visto_A', 'Visto_B'])
  assert.equal(lastUpdate(calls).status, 'error')
})

test('la migración deja las funciones y tablas nuevas solo para service_role', () => {
  const sql = readFileSync(new URL('../supabase/migrations/20261210_exercise_catalog_license.sql', import.meta.url), 'utf8')
  for (const fn of ['gf_catalog_apply(jsonb)', 'gf_catalog_load_base(jsonb)', 'gf_catalog_expire()', 'gf_catalog_pins_refresh()', 'gf_catalog_due(int)']) {
    assert.ok(sql.includes(`revoke all on function public.${fn} from public, anon, authenticated;`), `revoke ${fn}`)
    assert.ok(sql.includes(`grant execute on function public.${fn} to service_role;`), `grant ${fn}`)
  }
  for (const table of ['exercise_base', 'exercise_catalog_pins']) {
    assert.ok(sql.includes(`alter table public.${table} enable row level security;`), `rls ${table}`)
    assert.ok(sql.includes(`revoke all on table public.${table} from public, anon, authenticated;`), `revoke ${table}`)
  }
  assert.doesNotMatch(sql, /fetched_at::timestamptz/)
})

test('el proxy del cliente no lee la key del refresco', () => {
  const proxy = readFileSync(new URL('../supabase/functions/exercise-api/index.ts', import.meta.url), 'utf8')
  assert.doesNotMatch(proxy, /env\.get\('EXERCISEAPI_KEY'\)/)
})
