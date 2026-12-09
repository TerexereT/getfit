// Valida supabase/functions/exercise-sync/i18n/es.json contra free-exercise-db
// y los ids de exerciseapi.dev (los que están en ambas fuentes).
//
//   node scripts/exercise-i18n-check.mjs [--ids api-ids.json] [--fedb exercises.json] [--es es.json]
//
// Sin --ids vuelve a pedir las páginas de la API (EXERCISEAPI_KEY, sin imprimirla).
// Sin --fedb descarga dist/exercises.json. Los idénticos al inglés se reportan
// y no fallan: un nombre propio puede quedar igual.
import { readFileSync } from 'node:fs'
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
const NAME_MAX = 120
const EXERCISE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,199}$/

const scriptDir = dirname(fileURLToPath(import.meta.url))
const defaultEnv = join(scriptDir, '..', '..', '.claude', 'credentials', 'trotar.env')
const defaultEs = join(scriptDir, '..', 'supabase', 'functions', 'exercise-sync', 'i18n', 'es.json')

function arg(name) {
  const index = process.argv.indexOf(name)
  if (index === -1) return ''
  return process.argv[index + 1] || ''
}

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
    if (!res.ok) throw new Error(`exerciseapi ${res.status} offset=${offset}`)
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
    if (rows.length === 0) break
  }
  return ids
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

function readJson(path, label) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    const message = error instanceof Error ? error.message : 'JSON inválido'
    throw new Error(`${label}: ${message}`)
  }
}

const esPath = arg('--es') || defaultEs
const idsPath = arg('--ids')
const fedbPath = arg('--fedb')

const es = readJson(esPath, 'es.json')
const fedb = fedbPath ? readJson(fedbPath, 'fedb') : await fetchFedb()
const apiIds = idsPath ? readJson(idsPath, 'ids') : await fetchApiIds(loadKey(process.env.EXERCISEAPI_ENV || defaultEnv))

const errors = []
const identical = []

if (!es || typeof es !== 'object' || Array.isArray(es)) errors.push('es.json no es un objeto')
if (!Array.isArray(fedb)) errors.push('la fuente no es un array')
if (!Array.isArray(apiIds) || apiIds.some((id) => typeof id !== 'string')) errors.push('la lista de ids de la API no es un array de strings')

const source = new Map()
if (Array.isArray(fedb)) {
  for (const row of fedb) {
    if (!row || typeof row.id !== 'string') {
      errors.push('fila de la fuente sin id')
      continue
    }
    if (source.has(row.id)) errors.push(`id duplicado en la fuente: ${row.id}`)
    if (typeof row.name !== 'string' || !Array.isArray(row.instructions)) {
      errors.push(`fuente inválida: ${row.id}`)
      continue
    }
    source.set(row.id, { name: row.name, instructions: row.instructions })
  }
}

const apiSet = new Set(Array.isArray(apiIds) ? apiIds : [])
const expected = [...source.keys()].filter((id) => apiSet.has(id)).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
const expectedSet = new Set(expected)
const esIds = es && typeof es === 'object' && !Array.isArray(es) ? Object.keys(es) : []

for (const id of expected) {
  if (!Object.prototype.hasOwnProperty.call(es, id)) errors.push(`falta en es.json: ${id}`)
}
for (const id of esIds) {
  if (!expectedSet.has(id)) errors.push(`id fuera de la fuente común: ${id}`)
  if (!EXERCISE_ID_RE.test(id)) errors.push(`id inválido: ${id}`)
  const value = es[id]
  const en = source.get(id)
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    errors.push(`entrada inválida: ${id}`)
    continue
  }
  const keys = Object.keys(value).sort()
  if (keys.length !== 2 || keys[0] !== 'instructions' || keys[1] !== 'name') {
    errors.push(`forma inválida: ${id} {${keys.join(',')}}`)
  }
  if (typeof value.name !== 'string' || value.name.trim() === '') errors.push(`name vacío: ${id}`)
  else if (value.name.length > NAME_MAX) errors.push(`name > ${NAME_MAX}: ${id} (${value.name.length})`)
  if (!Array.isArray(value.instructions)) {
    errors.push(`instructions no es array: ${id}`)
    continue
  }
  if (en && value.instructions.length !== en.instructions.length) {
    errors.push(`largo instructions: ${id} es=${value.instructions.length} en=${en.instructions.length}`)
  }
  value.instructions.forEach((step, index) => {
    const sourceStep = en && Array.isArray(en.instructions) ? en.instructions[index] : undefined
    const sourceBlank = typeof sourceStep === 'string' && sourceStep.trim() === ''
    if (typeof step !== 'string' || (step.trim() === '' && !sourceBlank)) {
      errors.push(`instruction vacía: ${id}[${index}]`)
    }
  })
  if (en && typeof value.name === 'string' && value.name === en.name) identical.push(`${id}\tname`)
  if (en && Array.isArray(value.instructions)) {
    value.instructions.forEach((step, index) => {
      if (step === en.instructions[index]) identical.push(`${id}\tinstructions[${index}]`)
    })
  }
}

if (identical.length) {
  console.log(`idénticos al inglés (${identical.length}):`)
  for (const line of identical) console.log(line)
}
console.log(`es=${esIds.length} fuente=${expected.length} identicos=${identical.length} errores=${errors.length}`)
if (errors.length) {
  for (const error of errors) console.error(error)
  process.exit(1)
}
