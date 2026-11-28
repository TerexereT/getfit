import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { keysFor } from '../src/config.js'
import { createStore } from '../src/store.js'
import {
  pickSyncBlob,
  mergeByUpdatedAt,
  applyBlob,
  readBlob,
  readUpdatedAt,
  SYNC_FIELDS,
} from '../src/sync.js'
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../src/supabase.public.js'
import {
  hasPublicConfig,
  getClient,
  bootCuenta,
  signIn,
  getAccountStatus,
  pullMergePush,
  formatSyncError,
  setSdkImport,
} from '../src/supabaseClient.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

function memory(initial = {}) {
  const data = new Map(Object.entries(initial))
  return {
    getItem(key) {
      return data.has(key) ? data.get(key) : null
    },
    setItem(key, value) {
      data.set(key, String(value))
    },
    removeItem(key) {
      data.delete(key)
    },
  }
}

test('pickSyncBlob omite session y live', () => {
  const keys = keysFor('armando')
  const storage = memory({
    [keys.session]: JSON.stringify({ run: 1 }),
    [keys.live]: JSON.stringify({ view: 'fuerza' }),
    [keys.history]: JSON.stringify([{ id: 'h1' }]),
  })
  const blob = pickSyncBlob(storage, keys)
  assert.equal('session' in blob, false)
  assert.equal('live' in blob, false)
  for (const field of SYNC_FIELDS) {
    assert.ok(field in blob, field)
  }
  assert.deepEqual(blob.history, [{ id: 'h1' }])
  assert.equal(blob.updatedAt, 0)
})

test('LWW: updatedAt mayor reemplaza el blob y el pull no escribe session ni live', () => {
  const keys = keysFor('armando')
  const storage = memory({
    [keys.session]: JSON.stringify({ run: 1 }),
    [keys.live]: JSON.stringify({ view: 'fuerza' }),
    [keys.history]: JSON.stringify([{ id: 'h-local' }]),
  })
  const local = pickSyncBlob(storage, keys)
  const remote = {
    updatedAt: (local.updatedAt || 0) + 10,
    history: [{ id: 'h-remote' }],
    routines: [{ id: 'r-remote', name: 'Remota' }],
    settings: null,
    plan: null,
    calendar: null,
    routineConfig: null,
    gaps: null,
    spoter: null,
    session: { hijack: true },
    live: { hijack: true },
  }
  const winner = mergeByUpdatedAt(local, remote)
  assert.equal(winner, remote)
  applyBlob(storage, keys, winner)
  assert.deepEqual(JSON.parse(storage.getItem(keys.history)), [{ id: 'h-remote' }])
  assert.deepEqual(JSON.parse(storage.getItem(keys.routines)), [{ id: 'r-remote', name: 'Remota' }])
  assert.deepEqual(JSON.parse(storage.getItem(keys.session)), { run: 1 })
  assert.deepEqual(JSON.parse(storage.getItem(keys.live)), { view: 'fuerza' })
  assert.equal(readUpdatedAt(storage, keys), remote.updatedAt)
  assert.equal('session' in readBlob(storage, keys), false)
})

test('empate o remoto sin fecha deja el local', () => {
  const local = { updatedAt: 5, history: [{ id: 'L' }] }
  assert.equal(mergeByUpdatedAt(local, { updatedAt: 5, history: [{ id: 'R' }] }), local)
  assert.equal(mergeByUpdatedAt(local, { history: [{ id: 'R' }] }), local)
  assert.equal(mergeByUpdatedAt(local, null), local)
})

test('getSettings no bumpa updatedAt; save explícito que cambia JSON sí', () => {
  const keys = keysFor('armando')
  const storage = memory()
  const store = createStore(storage, keys)
  store.getSettings()
  assert.equal(readUpdatedAt(storage, keys), 0)
  store.saveSettings({ volume: 0.4 })
  const at = readUpdatedAt(storage, keys)
  assert.ok(at > 0)
  store.getSettings()
  assert.equal(readUpdatedAt(storage, keys), at)
  store.saveSettings({ volume: 0.4 })
  assert.equal(readUpdatedAt(storage, keys), at)
})

test('config pública desde env; sin args explícitos vacíos no valida', async () => {
  assert.equal(typeof SUPABASE_URL, 'string')
  assert.ok(SUPABASE_URL.startsWith('https://'))
  assert.equal(typeof SUPABASE_ANON_KEY, 'string')
  assert.ok(SUPABASE_ANON_KEY.length > 20)
  assert.equal(hasPublicConfig(), true)
  assert.equal(hasPublicConfig(null, null), false)
  assert.equal(hasPublicConfig('', 'x'), false)
  setSdkImport(async () => ({
    createClient: () => ({
      auth: { getSession: async () => ({ data: { session: null } }) },
    }),
  }))
  const result = await bootCuenta({ storage: memory(), keys: keysFor('armando'), userId: 'armando' })
  assert.equal(result.ok, true)
  assert.equal(result.configured, true)
  assert.ok(await getClient())
})

test('login inválido deja las claves locales y escribe status', async () => {
  const keys = keysFor('armando')
  const storage = memory({
    [keys.history]: JSON.stringify([{ id: 'keep' }]),
    [keys.session]: JSON.stringify({ run: 1 }),
  })
  const fake = {
    auth: {
      signInWithPassword: async () => ({
        data: { session: null, user: null },
        error: { message: 'Invalid login credentials' },
      }),
    },
  }
  const result = await signIn('a@b.c', 'bad', { storage, keys, userId: 'armando' }, fake)
  assert.equal(result.ok, false)
  assert.equal(getAccountStatus(), 'Correo o clave incorrectos.')
  assert.deepEqual(JSON.parse(storage.getItem(keys.history)), [{ id: 'keep' }])
  assert.deepEqual(JSON.parse(storage.getItem(keys.session)), { run: 1 })
})

test('pull con live en curso actualiza historial y no pisa session/live', async () => {
  const keys = keysFor('armando')
  const storage = memory({
    [keys.session]: JSON.stringify({ run: 1 }),
    [keys.live]: JSON.stringify({ view: 'fuerza' }),
    [keys.history]: JSON.stringify([{ id: 'h-local' }]),
  })
  let upserted = 0
  const remoteAt = Date.now() + 1000
  const fake = {
    from() {
      return {
        select() {
          return {
            eq() {
              return {
                maybeSingle: async () => ({
                  data: {
                    updated_at_ms: remoteAt,
                    blob: { history: [{ id: 'h-remote' }], updatedAt: remoteAt },
                  },
                  error: null,
                }),
              }
            },
          }
        },
        upsert: async () => {
          upserted += 1
          return { error: null }
        },
      }
    },
  }
  const result = await pullMergePush(storage, keys, fake, { user: { id: 'uid-1' } })
  assert.equal(result.ok, true)
  assert.equal(result.applied, 'remote')
  assert.equal(upserted, 0)
  assert.deepEqual(JSON.parse(storage.getItem(keys.history)), [{ id: 'h-remote' }])
  assert.deepEqual(JSON.parse(storage.getItem(keys.session)), { run: 1 })
  assert.deepEqual(JSON.parse(storage.getItem(keys.live)), { view: 'fuerza' })
})

test('proyecto pausado pide reanudar en el dashboard', () => {
  assert.match(formatSyncError({ message: 'Project is paused' }), /dashboard/)
})

test('sync.js no importa red', () => {
  const src = readFileSync(join(root, 'src', 'sync.js'), 'utf8')
  assert.doesNotMatch(src, /import\(/)
  assert.doesNotMatch(src, /fetch\(/)
  assert.doesNotMatch(src, /supabase-js/)
})

test('supabaseClient importa el CDN solo si hay config', () => {
  const src = readFileSync(join(root, 'src', 'supabaseClient.js'), 'utf8')
  assert.match(src, /cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js@2\/\+esm/)
  assert.match(src, /if \(!hasPublicConfig\(\)\) return null/)
})

test('user_blobs.sql tiene tabla y RLS por auth.uid', () => {
  const sql = readFileSync(join(root, 'supabase', 'user_blobs.sql'), 'utf8')
  assert.match(sql, /create table if not exists public\.user_blobs/)
  assert.match(sql, /updated_at_ms bigint not null/)
  assert.match(sql, /enable row level security/)
  assert.match(sql, /for all/)
  assert.match(sql, /to authenticated/)
  assert.match(sql, /using \(auth\.uid\(\) = user_id\)/)
  assert.match(sql, /with check \(auth\.uid\(\) = user_id\)/)
})
