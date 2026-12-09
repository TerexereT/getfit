// Lotes de traducción desde free-exercise-db (dominio público).
// Cruza con los ids de exerciseapi.dev y no guarda el cuerpo de esa API: solo ids.
// Salida en %TEMP%/getfit-i18n-src/ (scratch; borrar al cerrar la fase).
//
//   node scripts/exercise-i18n-source.mjs
//
// EXERCISEAPI_ENV puede apuntar a otro archivo. Por defecto lee
// personal/.claude/credentials/trotar.env (EXERCISEAPI_KEY, sin imprimirla).
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const UA = 'getfit-sync/1.0'
const API = 'https://api.exerciseapi.dev/v1/exercises'
const FEDB_URLS = [
  'https://raw.githubusercontent.com/yuhonas/free-exercise-db/main/dist/exercises.json',
  'https://raw.githubusercontent.com/yuhonas/free-exercise-db/master/dist/exercises.json',
]
const PAGE = 100
const PAUSE_MS = 1100
const BATCH = 100
const OUT_DIR = join(tmpdir(), 'getfit-i18n-src')

const scriptDir = dirname(fileURLToPath(import.meta.url))
const defaultEnv = join(scriptDir, '..', '..', '.claude', 'credentials', 'trotar.env')

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function loadKey(envPath) {
  let text
  try {
    text = readFileSync(envPath, 'utf8')
  } catch {
    throw new Error('No se pudo leer el env de EXERCISEAPI_KEY')
  }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1)
  const line = text.split(/\r?\n/).find((item) => /^\s*(?:export\s+)?EXERCISEAPI_KEY=/.test(item))
  if (!line) throw new Error('EXERCISEAPI_KEY no está en el env')
  let value = line.replace(/^\s*(?:export\s+)?EXERCISEAPI_KEY=/, '').trim()
  if (
    (value.startsWith('"') && value.endsWith('"'))
    || (value.startsWith("'") && value.endsWith("'"))
  ) {
    value = value.slice(1, -1)
  }
  if (!value) throw new Error('EXERCISEAPI_KEY vacía')
  return value
}

async function fetchApiIds(key) {
  const ids = []
  const seen = new Set()
  let total = null
  let pages = 0
  let limit = null
  let remaining = null
  for (let offset = 0; pages < 40; offset += PAGE) {
    if (total !== null && offset >= total) break
    if (pages > 0) await sleep(PAUSE_MS)
    const res = await fetch(`${API}?limit=${PAGE}&offset=${offset}`, {
      headers: {
        Accept: 'application/json',
        'User-Agent': UA,
        'X-API-Key': key,
      },
      signal: AbortSignal.timeout(30_000),
    })
    limit = res.headers.get('x-ratelimit-limit') || limit
    remaining = res.headers.get('x-ratelimit-remaining') || remaining
    if (!res.ok) {
      const body = (await res.text()).slice(0, 160).replace(/\s+/g, ' ')
      throw new Error(`exerciseapi ${res.status} offset=${offset} ${body}`)
    }
    const payload = await res.json()
    const rows = Array.isArray(payload?.data) ? payload.data : null
    if (!rows) throw new Error(`exerciseapi sin data[] offset=${offset}`)
    if (typeof payload.total === 'number') total = payload.total
    for (const row of rows) {
      const id = row && typeof row.id === 'string' ? row.id : ''
      if (!id || seen.has(id)) continue
      seen.add(id)
      ids.push(id)
    }
    pages += 1
    console.log(`api page=${pages} offset=${offset} rows=${rows.length} total=${total ?? '?'}`)
    if (rows.length === 0) break
  }
  ids.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  return { ids, pages, total, limit, remaining }
}

async function fetchFedb() {
  let last = 'free-exercise-db no disponible'
  for (const url of FEDB_URLS) {
    const res = await fetch(url, {
      headers: { Accept: 'application/json', 'User-Agent': UA },
      signal: AbortSignal.timeout(60_000),
    })
    if (res.status === 404) {
      last = `${url} 404`
      continue
    }
    if (!res.ok) throw new Error(`free-exercise-db ${res.status}`)
    const data = await res.json()
    if (!Array.isArray(data)) throw new Error('free-exercise-db no es un array')
    return data
  }
  throw new Error(last)
}

function sourceRow(row) {
  if (typeof row?.id !== 'string' || !row.id) throw new Error('fila fedb sin id')
  if (typeof row.name !== 'string') throw new Error(`fila fedb sin name: ${row.id}`)
  if (!Array.isArray(row.instructions) || row.instructions.some((step) => typeof step !== 'string')) {
    throw new Error(`instructions inválidas: ${row.id}`)
  }
  return { id: row.id, name: row.name, instructions: row.instructions }
}

const envPath = process.env.EXERCISEAPI_ENV || defaultEnv
const key = loadKey(envPath)
const [api, fedb] = await Promise.all([fetchApiIds(key), fetchFedb()])
const apiSet = new Set(api.ids)
const rows = []
const missing = []
const seenFedb = new Set()
for (const raw of fedb) {
  const item = sourceRow(raw)
  if (seenFedb.has(item.id)) throw new Error(`id fedb duplicado: ${item.id}`)
  seenFedb.add(item.id)
  if (!apiSet.has(item.id)) {
    missing.push(item.id)
    continue
  }
  rows.push(item)
}
rows.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
missing.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))

rmSync(OUT_DIR, { recursive: true, force: true })
const batchDir = join(OUT_DIR, 'batches')
mkdirSync(batchDir, { recursive: true })
const batchFiles = []
for (let i = 0; i < rows.length; i += BATCH) {
  const name = `batch-${String(i / BATCH + 1).padStart(3, '0')}.json`
  writeFileSync(join(batchDir, name), `${JSON.stringify(rows.slice(i, i + BATCH), null, 2)}\n`)
  batchFiles.push(name)
}

const en = {}
for (const row of rows) en[row.id] = { name: row.name, instructions: row.instructions }
writeFileSync(join(OUT_DIR, 'api-ids.json'), `${JSON.stringify(api.ids)}\n`)
writeFileSync(join(OUT_DIR, 'en.json'), JSON.stringify(en))

const steps = rows.flatMap((row) => row.instructions)
const manifest = {
  apiIds: api.ids.length,
  apiTotal: api.total,
  apiPages: api.pages,
  rateLimit: api.limit,
  rateRemaining: api.remaining,
  fedb: fedb.length,
  intersection: rows.length,
  missingFromApi: missing,
  batches: batchFiles,
  steps: steps.length,
  uniqueSteps: new Set(steps).size,
  stepChars: steps.reduce((sum, step) => sum + step.length, 0),
  nameChars: rows.reduce((sum, row) => sum + row.name.length, 0),
  maxName: rows.reduce((max, row) => Math.max(max, row.name.length), 0),
  maxSteps: rows.reduce((max, row) => Math.max(max, row.instructions.length), 0),
  outDir: OUT_DIR,
}
writeFileSync(join(OUT_DIR, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)
console.log(JSON.stringify(manifest, null, 2))
