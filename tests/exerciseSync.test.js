import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  APPLY_BATCH,
  EXERCISE_ID_RE,
  IMAGE_BASE,
  MUSCLE_GROUP_OF,
  MUSCLE_GROUPS,
  PAGE_LIMIT,
  PAGE_PAUSE_MS,
  SKIP_WINDOW_MS,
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
  mapApiPage,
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

test('los 56 músculos live tienen grupo y uno nuevo cae en other', () => {
  assert.equal(LIVE_MUSCLES.length, 56)
  assert.equal(new Set(LIVE_MUSCLES).size, 56)
  assert.equal(Object.keys(MUSCLE_GROUP_OF).length, 56)
  const allowed = new Set(MUSCLE_GROUPS)
  for (const name of LIVE_MUSCLES) {
    const group = MUSCLE_GROUP_OF[name]
    assert.ok(allowed.has(group), `${name} sin grupo`)
    assert.notEqual(group, 'other', `${name} no debe caer en other`)
    assert.equal(muscleGroupOf(name.toUpperCase()), group)
  }
  for (const name of Object.keys(MUSCLE_GROUP_OF)) {
    assert.ok(LIVE_MUSCLES.includes(name), `músculo de más: ${name}`)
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
  const page = mapApiPage(sample, { Sample_Press: esPress })
  assert.equal(page.omitted, 1)
  assert.equal(page.items.length, 4)
  assert.equal(mapApiExercise(sample[4], null), null)

  const press = page.items[0]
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

  const row = page.items[1]
  assert.deepEqual(row.videos, [])
  assert.equal(row.equipment, null)
  assert.deepEqual(row.primaryMuscles, [{ name: 'latissimus dorsi', groupSlug: 'back' }])

  const curl = page.items[2]
  assert.equal(curl.images[0], `${IMAGE_BASE}Sample_Curl/0.jpg`)
  assert.equal(curl.safety, null)

  const hold = page.items[3]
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

test('chunk parte de a 50 sin mutar el origen', () => {
  const items = Array.from({ length: 120 }, (_, i) => i)
  const parts = chunk(items, 50)
  assert.equal(APPLY_BATCH, 50)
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

function syncDb(lastOk = null) {
  const calls = []
  const db = {
    async insertRun(row) {
      calls.push(['insert', row])
      return { id: 'run-1' }
    },
    async updateRun(id, patch) {
      calls.push(['update', patch])
    },
    async lastOkRun() {
      calls.push(['lastOk'])
      return lastOk
    },
    async apply(items) {
      calls.push(['apply', items])
      return { inserted: items.length, updated: 0, unchanged: 0 }
    },
    async retire(ids) {
      calls.push(['retire', ids])
      return { retired: 2 }
    },
    async purgeStale() {
      calls.push(['purge'])
      return { purged: false, retired: 0 }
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

test('POST sin token o con otro token responde 401 y no abre corrida', async () => {
  for (const req of [post('', null), post('', 'otro-token'), new Request('https://example.test/exercise-sync', { method: 'GET' })]) {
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

test('misma dataVersion con corrida ok de menos de 7 días queda skipped con 1 petición', async () => {
  const nowMs = 1_700_000_000_000
  const { db, calls } = syncDb({
    data_version: 'version-a',
    finished_at: new Date(nowMs - (SKIP_WINDOW_MS - 1)).toISOString(),
  })
  const fetches = []
  const res = await handleSyncRequest(post(''), {
    es: {},
    syncToken: 'test-token',
    apiKey: 'test-api-key',
    fetch: async (url, init) => {
      fetches.push({ url: String(url), init })
      return jsonResponse(200, { dataVersion: 'version-a', data: { totalExercises: 1, dataVersion: 'version-a' } })
    },
    now: () => nowMs,
    sleep: async () => { throw new Error('no debía pausar') },
    db,
  })
  const body = await res.json()
  assert.equal(res.status, 200)
  assert.equal(body.status, 'skipped')
  assert.equal(body.apiRequests, 1)
  assert.equal(fetches.length, 1)
  assert.equal(fetches[0].url, `${UPSTREAM_BASE}/stats`)
  assert.equal(fetches[0].init.headers['User-Agent'], USER_AGENT)
  assert.equal(fetches[0].init.headers['X-API-Key'], 'test-api-key')
  assert.equal(fetches[0].init.headers.Authorization, undefined)
  assert.equal(calls.some((call) => call[0] === 'apply'), false)
  assert.equal(calls.some((call) => call[0] === 'retire'), false)
  assert.equal(calls.some((call) => call[0] === 'purge'), false)
  const update = calls.find((call) => call[0] === 'update')
  assert.equal(update[1].status, 'skipped')
  assert.equal(update[1].api_requests, 1)
  assert.equal(update[1].data_version, 'version-a')
})

test('a los 7 días o con ?force=1 no se salta la pasada', async () => {
  const nowMs = 1_700_000_000_000
  const last = {
    data_version: 'version-a',
    finished_at: new Date(nowMs - SKIP_WINDOW_MS).toISOString(),
  }
  const cases = [
    { path: '', last },
    {
      path: '?force=1',
      last: { data_version: 'version-a', finished_at: new Date(nowMs - 60_000).toISOString() },
    },
  ]
  for (const item of cases) {
    const { db, calls } = syncDb(item.last)
    const res = await handleSyncRequest(post(item.path), {
      es: { Sample_Alpha: { name: 'Alfa de muestra', instructions: ['Hacé el alfa.'] } },
      syncToken: 'test-token',
      apiKey: 'test-api-key',
      fetch: async (url) => {
        const href = String(url)
        if (href.endsWith('/stats')) {
          return jsonResponse(200, { dataVersion: 'version-a' })
        }
        return jsonResponse(200, {
          data: [sampleRow('Sample_Alpha')],
          total: 1,
          limit: PAGE_LIMIT,
          offset: 0,
        })
      },
      now: () => nowMs,
      sleep: async () => {},
      db,
    })
    const body = await res.json()
    assert.equal(body.status, 'ok', item.path || 'sin force')
    assert.equal(calls.some((call) => call[0] === 'retire'), true)
    assert.equal(body.pages, 1)
  }
})

test('una pasada completa aplica de a 50, retira y purga después de ok', async () => {
  const rows = Array.from({ length: 120 }, (_, i) => sampleRow(`Sample_${i}`))
  const { db, calls } = syncDb(null)
  const sleeps = []
  const res = await handleSyncRequest(post('?force=1'), {
    es: {},
    syncToken: 'test-token',
    apiKey: 'test-api-key',
    fetch: async (url) => {
      const href = String(url)
      if (href.endsWith('/stats')) return jsonResponse(200, { dataVersion: 'v-next' })
      assert.match(href, /\/exercises\?limit=100&offset=0$/)
      return jsonResponse(200, { data: rows, total: 120, limit: 100, offset: 0 })
    },
    now: () => 1_700_000_000_000,
    sleep: async (ms) => { sleeps.push(ms) },
    db,
  })
  const body = await res.json()
  assert.equal(body.status, 'ok')
  assert.equal(body.inserted, 120)
  assert.equal(body.apiRequests, 2)
  assert.deepEqual(sleeps, [])
  const batches = calls.filter((call) => call[0] === 'apply').map((call) => call[1].length)
  assert.deepEqual(batches, [50, 50, 20])
  const names = calls.map((call) => call[0] === 'update' ? `update:${call[1].status}` : call[0])
  assert.deepEqual(names, ['insert', 'apply', 'apply', 'apply', 'retire', 'update:ok', 'purge'])
  const retire = calls.find((call) => call[0] === 'retire')
  assert.equal(retire[1].length, 120)
  assert.equal(retire[1][0], 'Sample_0')
  const ok = calls.find((call) => call[0] === 'update' && call[1].status === 'ok')
  assert.equal(ok[1].retired, 2)
  assert.equal(ok[1].data_version, 'v-next')
  assert.ok(SYNC_CUTOFF_MS + UPSTREAM_TIMEOUT_MS <= SYNC_BUDGET_MS)
})

test('dos páginas pausan 1,1 s y la segunda corrida manda el mismo hash', async () => {
  const pageA = Array.from({ length: 100 }, (_, i) => sampleRow(`Sample_A${i}`))
  const pageB = Array.from({ length: 100 }, (_, i) => sampleRow(`Sample_B${i}`))
  const hashes = []
  async function run() {
    const { db, calls } = syncDb(null)
    const sleeps = []
    const res = await handleSyncRequest(post('?force=1'), {
      es: {},
      syncToken: 'test-token',
      apiKey: 'test-api-key',
      fetch: async (url) => {
        const href = String(url)
        if (href.endsWith('/stats')) return jsonResponse(200, { dataVersion: 'v' })
        const offset = Number(new URL(href).searchParams.get('offset'))
        const data = offset === 0 ? pageA : pageB
        return jsonResponse(200, { data, total: 200, limit: 100, offset })
      },
      now: () => 1_700_000_000_000,
      sleep: async (ms) => { sleeps.push(ms) },
      db,
    })
    const body = await res.json()
    assert.equal(body.status, 'ok')
    assert.equal(body.pages, 2)
    assert.equal(body.apiRequests, 3)
    assert.deepEqual(sleeps, [PAGE_PAUSE_MS])
    assert.equal(PAGE_PAUSE_MS, 1100)
    const applied = calls.filter((call) => call[0] === 'apply').flatMap((call) => call[1])
    hashes.push(applied.map((item) => item.contentHash).join(','))
    const order = calls.map((call) => (call[0] === 'update' ? call[1].status : call[0]))
    const okAt = order.indexOf('ok')
    const purgeAt = order.indexOf('purge')
    assert.ok(okAt !== -1 && purgeAt > okAt)
  }
  await run()
  await run()
  assert.equal(hashes[0], hashes[1])
})

test('página corta antes de total → SHORT_PAGE sin retire', async () => {
  const cases = [
    {
      name: 'una página 40 de total 50',
      fetch: async (url) => {
        const href = String(url)
        if (href.endsWith('/stats')) return jsonResponse(200, { dataVersion: 'v-short' })
        return jsonResponse(200, {
          data: Array.from({ length: 40 }, (_, i) => sampleRow(`Short_${i}`)),
          total: 50,
          limit: 100,
          offset: 0,
        })
      },
    },
    {
      name: '100 + 5 con total 110',
      fetch: async (url) => {
        const href = String(url)
        if (href.endsWith('/stats')) return jsonResponse(200, { dataVersion: 'v-short2' })
        const offset = Number(new URL(href).searchParams.get('offset'))
        if (offset === 0) {
          return jsonResponse(200, {
            data: Array.from({ length: 100 }, (_, i) => sampleRow(`ShortA_${i}`)),
            total: 110,
            limit: 100,
            offset: 0,
          })
        }
        return jsonResponse(200, {
          data: Array.from({ length: 5 }, (_, i) => sampleRow(`ShortB_${i}`)),
          total: 110,
          limit: 100,
          offset: 100,
        })
      },
    },
  ]
  for (const item of cases) {
    const { db, calls } = syncDb(null)
    const res = await handleSyncRequest(post('?force=1'), {
      es: {},
      syncToken: 'test-token',
      apiKey: 'test-api-key',
      fetch: item.fetch,
      now: () => 1_700_000_000_000,
      sleep: async () => {},
      db,
    })
    const body = await res.json()
    assert.equal(res.status, 502, item.name)
    assert.equal(body.status, 'error', item.name)
    assert.match(String(body.error || calls.find((c) => c[0] === 'update')?.[1]?.error), /SHORT_PAGE/, item.name)
    assert.equal(calls.some((call) => call[0] === 'retire'), false, item.name)
  }
})

test('última página exacta del resto (100+10=110) cierra ok y retira 110', async () => {
  const { db, calls } = syncDb(null)
  const res = await handleSyncRequest(post('?force=1'), {
    es: {},
    syncToken: 'test-token',
    apiKey: 'test-api-key',
    fetch: async (url) => {
      const href = String(url)
      if (href.endsWith('/stats')) return jsonResponse(200, { dataVersion: 'v-exact' })
      const offset = Number(new URL(href).searchParams.get('offset'))
      if (offset === 0) {
        return jsonResponse(200, {
          data: Array.from({ length: 100 }, (_, i) => sampleRow(`ExactA_${i}`)),
          total: 110,
          limit: 100,
          offset: 0,
        })
      }
      return jsonResponse(200, {
        data: Array.from({ length: 10 }, (_, i) => sampleRow(`ExactB_${i}`)),
        total: 110,
        limit: 100,
        offset: 100,
      })
    },
    now: () => 1_700_000_000_000,
    sleep: async () => {},
    db,
  })
  const body = await res.json()
  assert.equal(res.status, 200)
  assert.equal(body.status, 'ok')
  assert.equal(body.pages, 2)
  const retire = calls.find((call) => call[0] === 'retire')
  assert.equal(retire[1].length, 110)
})

test('403 y 429 cortan sin reintento y sin retirar', async () => {
  const cases = [
    {
      name: '403 en stats',
      stats: () => jsonResponse(403, { error: { code: 'FREE_CATALOG_LIMIT_REACHED' } }),
      page: () => jsonResponse(200, { data: [sampleRow('Sample_Zed')], total: 1 }),
      fetches: 1,
    },
    {
      name: '429 en la segunda página',
      stats: () => jsonResponse(200, { dataVersion: 'v' }),
      page: (href) => {
        const offset = Number(new URL(href).searchParams.get('offset'))
        if (offset === 0) {
          return jsonResponse(200, {
            data: Array.from({ length: 100 }, (_, i) => sampleRow(`Sample_Z${i}`)),
            total: 200,
          })
        }
        return jsonResponse(429, { error: { code: 'RATE_LIMIT_EXCEEDED' } }, { 'Retry-After': '30' })
      },
      fetches: 3,
    },
  ]
  for (const item of cases) {
    const { db, calls } = syncDb(null)
    let fetchCount = 0
    const res = await handleSyncRequest(post('?force=1'), {
      es: {},
      syncToken: 'test-token',
      apiKey: 'test-api-key',
      fetch: async (url) => {
        fetchCount += 1
        const href = String(url)
        if (href.endsWith('/stats')) return item.stats()
        return item.page(href)
      },
      now: () => 1_700_000_000_000,
      sleep: async () => {},
      db,
    })
    const body = await res.json()
    assert.equal(res.status, 502, item.name)
    assert.equal(body.status, 'error', item.name)
    assert.equal(fetchCount, item.fetches, item.name)
    assert.equal(calls.some((call) => call[0] === 'retire'), false, item.name)
    assert.equal(calls.some((call) => call[0] === 'purge'), false, item.name)
    const update = calls.find((call) => call[0] === 'update')
    assert.equal(update[1].status, 'error', item.name)
    assert.equal(update[1].retired, 0, item.name)
    if (item.name.startsWith('403')) assert.match(update[1].error, /403 FREE_CATALOG_LIMIT_REACHED/)
    if (item.name.startsWith('429')) assert.match(update[1].error, /429/)
  }
})

test('el corte cerca de 120 s deja partial y no retira', async () => {
  const started = 1_700_000_000_000
  let clock = started
  const { db, calls } = syncDb(null)
  const res = await handleSyncRequest(post('?force=1'), {
    es: {},
    syncToken: 'test-token',
    apiKey: 'test-api-key',
    fetch: async (url) => {
      const href = String(url)
      if (href.endsWith('/stats')) return jsonResponse(200, { dataVersion: 'v' })
      clock = started + SYNC_CUTOFF_MS
      return jsonResponse(200, {
        data: Array.from({ length: 100 }, (_, i) => sampleRow(`Sample_P${i}`)),
        total: 500,
      })
    },
    now: () => clock,
    sleep: async () => { throw new Error('no debía pedir otra página') },
    db,
  })
  const body = await res.json()
  assert.equal(res.status, 200)
  assert.equal(body.status, 'partial')
  assert.equal(body.pages, 1)
  assert.equal(body.retired, 0)
  assert.equal(calls.some((call) => call[0] === 'retire'), false)
  assert.equal(calls.some((call) => call[0] === 'purge'), false)
  const update = calls.find((call) => call[0] === 'update')
  assert.equal(update[1].status, 'partial')
})

test('un id inválido se omite, se cuenta y no entra al lote ni al retire', async () => {
  const { db, calls } = syncDb(null)
  const res = await handleSyncRequest(post('?force=1'), {
    es: {},
    syncToken: 'test-token',
    apiKey: 'test-api-key',
    fetch: async (url) => {
      if (String(url).endsWith('/stats')) return jsonResponse(200, { dataVersion: 'v' })
      return jsonResponse(200, {
        data: [sampleRow('Sample_Ok'), sampleRow('no bueno'), sampleRow('Sample_Ok')],
        total: 3,
      })
    },
    now: () => 1_700_000_000_000,
    sleep: async () => {},
    db,
  })
  const body = await res.json()
  assert.equal(body.status, 'ok')
  assert.equal(body.skipped, 1)
  const applied = calls.find((call) => call[0] === 'apply')[1]
  assert.deepEqual(applied.map((item) => item.providerExerciseId), ['Sample_Ok'])
  const retire = calls.find((call) => call[0] === 'retire')
  assert.deepEqual(retire[1], ['Sample_Ok'])
  const update = calls.find((call) => call[0] === 'update' && call[1].status === 'ok')
  assert.equal(update[1].skipped, 1)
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
    if (href.includes('status=eq.ok')) {
      return jsonResponse(200, [{ data_version: 'v', finished_at: '2026-12-01T00:00:00.000Z', started_at: '2026-12-01T00:00:00.000Z' }])
    }
    if (href.endsWith('/rpc/gf_catalog_apply')) return jsonResponse(200, { inserted: 1, updated: 2, unchanged: 3 })
    if (href.endsWith('/rpc/gf_catalog_retire')) return jsonResponse(200, { retired: 4 })
    if (href.endsWith('/rpc/gf_catalog_purge_stale')) return jsonResponse(200, { retired: 0, purged: false })
    return jsonResponse(500, { message: 'nope' })
  }
  const db = createServiceDb('https://db.example.test/', key, fetch)
  const inserted = await db.insertRun({ status: 'running' })
  assert.equal(inserted.id, 'run-db')
  await db.updateRun('run-db', { status: 'ok' })
  const last = await db.lastOkRun()
  assert.equal(last.data_version, 'v')
  assert.deepEqual(await db.apply([{ providerExerciseId: 'Sample_Ok' }]), { inserted: 1, updated: 2, unchanged: 3 })
  assert.deepEqual(await db.retire(['Sample_Ok']), { retired: 4 })
  assert.deepEqual(await db.purgeStale(), { retired: 0, purged: false })

  const paths = seen.map((call) => `${call.init.method} ${new URL(call.url).pathname}${new URL(call.url).search}`)
  assert.deepEqual(paths, [
    'POST /rest/v1/exercise_sync_runs',
    'PATCH /rest/v1/exercise_sync_runs?id=eq.run-db',
    'GET /rest/v1/exercise_sync_runs?status=eq.ok&select=data_version,finished_at,started_at&order=finished_at.desc.nullslast&limit=1',
    'POST /rest/v1/rpc/gf_catalog_apply',
    'POST /rest/v1/rpc/gf_catalog_retire',
    'POST /rest/v1/rpc/gf_catalog_purge_stale',
  ])
  for (const call of seen) {
    assert.equal(call.init.headers.apikey, key)
    assert.equal(call.init.headers.Authorization, `Bearer ${key}`)
    assert.equal(call.init.headers['X-API-Key'], undefined)
  }
  assert.equal(seen[0].init.headers.Prefer, 'return=representation')
  assert.deepEqual(JSON.parse(seen[3].init.body), { p_items: [{ providerExerciseId: 'Sample_Ok' }] })
  assert.deepEqual(JSON.parse(seen[4].init.body), { p_keep_ids: ['Sample_Ok'] })
  assert.equal(JSON.parse(seen[5].init.body) && true, true)
  assert.equal(seen[2].init.body, undefined)

  const broken = createServiceDb('https://db.example.test', key, async () => jsonResponse(401, { message: 'nope' }))
  await assert.rejects(() => broken.apply([]), (err) => {
    assert.match(err.message, /db 401/)
    assert.equal(err.message.includes(key), false)
    return true
  })
  const missing = createServiceDb('', '', fetch)
  await assert.rejects(() => missing.insertRun({}), /MISSING_SUPABASE/)
})
