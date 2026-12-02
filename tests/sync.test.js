import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { accountSpaceId, GUEST_SPACE, keysFor, readSpaceId } from '../src/config.js'
import { ARMANDO_SEED_ROUTINES, ARMANDO_SEED_WEEK, SEED_ROUTINES } from '../src/routine.js'
import { createStore } from '../src/store.js'
import {
  pickSyncBlob,
  mergeByUpdatedAt,
  applyBlob,
  readBlob,
  readUpdatedAt,
  readRevision,
  readLastRemoteRevision,
  remapSpoterForImport,
  revisionKey,
  setLastRemoteRevision,
  updatedAtKey,
  SYNC_FIELDS,
} from '../src/sync.js'
import { createUser, deleteUser, listTombstones, listUsers, loadImportMap, setAccountContext } from '../src/users.js'
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../src/supabase.public.js'
import {
  hasPublicConfig,
  getClient,
  bootCuenta,
  signIn,
  signOut,
  signUp,
  recoverPassword,
  updatePassword,
  generateSuggestedPassword,
  GETFIT_PROD_URL,
  appAuthRedirectUrl,
  getAccountStatus,
  setAccountStatus,
  getSyncConflicts,
  importLegacyBlob,
  pullMergePush,
  pushLocalBlob,
  retryPendingPushes,
  formatSyncError,
  setSdkImport,
  spaceKeysAfterAuth,
  lookupPartnerTheme,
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

function query(result) {
  const q = {
    select() { return q },
    eq() { return q },
    maybeSingle: async () => result,
    then(resolve, reject) { return Promise.resolve(result).then(resolve, reject) },
  }
  return q
}

function accountClient({ profiles = [], blob = null, onUpsert, blobUpserts } = {}) {
  const state = { profiles: profiles.slice(), blob }
  return {
    from(table) {
      if (table === 'user_blobs') {
        return {
          ...query({ data: state.blob, error: null }),
          upsert: async (row) => {
            if (blobUpserts) blobUpserts.push(row)
            throw new Error('user_blobs no es destino')
          },
        }
      }
      return {
        select() { return query({ data: state.profiles, error: null }) },
        eq() { return query({ data: state.profiles, error: null }) },
        upsert: async (row) => {
          const result = onUpsert ? await onUpsert(row) : { error: null }
          if (!result?.error) {
            state.profiles = state.profiles.filter((item) => item.profile_id !== row.profile_id)
            state.profiles.push(row)
          }
          return result || { error: null }
        },
      }
    },
    auth: {
      getSession: async () => ({ data: { session: { user: { id: 'uid-1' } } } }),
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

test('genera contraseña sugerida distinta y suficientemente larga', () => {
  const a = generateSuggestedPassword()
  const b = generateSuggestedPassword()
  assert.equal(a.length, 24)
  assert.equal(b.length, 24)
  assert.match(a, /^[0-9a-f]+$/)
  assert.notEqual(a, b)
})

test('registro sin sesión pide confirmar el correo', async () => {
  const prev = globalThis.location
  globalThis.location = { origin: 'http://localhost:4173', pathname: '/' }
  const calls = []
  const fake = {
    auth: {
      signUp: async (payload) => {
        calls.push(payload)
        return {
          data: { session: null, user: { id: 'u1' } },
          error: null,
        }
      },
    },
  }
  try {
    const result = await signUp('a@b.c', 'clave-larga', { storage: memory(), keys: keysFor('armando') }, fake)
    assert.equal(result.ok, true)
    assert.equal(result.confirmEmail, true)
    assert.match(getAccountStatus(), /correo/)
    assert.equal(calls[0].options.emailRedirectTo, GETFIT_PROD_URL)
    assert.equal(calls[0].options.data.getfit_account_kind, 'registered')
    assert.equal(appAuthRedirectUrl(), GETFIT_PROD_URL)
  } finally {
    globalThis.location = prev
  }
})

test('registro trial manda getfit_account_kind trial', async () => {
  const prev = globalThis.location
  globalThis.location = { origin: 'http://localhost:4173', pathname: '/' }
  const calls = []
  const fake = {
    auth: {
      signUp: async (payload) => {
        calls.push(payload)
        return {
          data: { session: null, user: { id: 'u1' } },
          error: null,
        }
      },
    },
  }
  try {
    const result = await signUp(
      'a@b.c',
      'clave-larga',
      { storage: memory(), keys: keysFor('armando'), accountKind: 'trial' },
      fake,
    )
    assert.equal(result.ok, true)
    assert.equal(calls[0].options.data.getfit_account_kind, 'trial')
    assert.equal(calls[0].options.emailRedirectTo, GETFIT_PROD_URL)
  } finally {
    globalThis.location = prev
  }
})

test('recuperar clave envía redirectTo a getFit', async () => {
  const prev = globalThis.location
  const recoveryUrl = `${GETFIT_PROD_URL}?recovery=1`
  const calls = []
  const fake = {
    auth: {
      resetPasswordForEmail: async (email, opts) => {
        calls.push({ email, opts })
        return { error: null }
      },
    },
  }
  try {
    globalThis.location = { origin: 'http://localhost:4173', pathname: '/' }
    const result = await recoverPassword('a@b.c', fake)
    assert.equal(result.ok, true)
    assert.equal(calls[0].email, 'a@b.c')
    assert.equal(calls[0].opts.redirectTo, recoveryUrl)
    assert.equal(appAuthRedirectUrl({ recovery: true }), recoveryUrl)

    globalThis.location = { origin: 'https://terexeret.github.io', pathname: '/getfit/' }
    assert.equal(appAuthRedirectUrl(), 'https://terexeret.github.io/getfit/')
    assert.equal(appAuthRedirectUrl({ recovery: true }), 'https://terexeret.github.io/getfit/?recovery=1')

    globalThis.location = { origin: 'https://example.github.io', pathname: '/trote-pwa/' }
    assert.equal(appAuthRedirectUrl(), GETFIT_PROD_URL)
    assert.equal(appAuthRedirectUrl({ recovery: true }), recoveryUrl)
  } finally {
    globalThis.location = prev
  }
})

test('cambiar contraseña usa updateUser y muestra error de Auth', async () => {
  const fake = {
    auth: {
      updateUser: async () => ({ error: { message: 'Invalid login credentials' } }),
    },
  }
  const result = await updatePassword('nueva-clave', fake)
  assert.equal(result.ok, false)
  assert.equal(getAccountStatus(), 'Correo o clave incorrectos.')
})

test('signIn ok no se tira si sync falla; space y keys quedan de cuenta', async () => {
  const storage = memory()
  createUser(storage, 'Invitado')
  const guestKeys = keysFor('invitado')
  const fake = {
    auth: {
      signInWithPassword: async () => ({
        data: { session: { user: { id: 'uid-1', email: 'a@b.c' } }, user: { id: 'uid-1' } },
        error: null,
      }),
    },
    from() {
      return query({ data: null, error: { message: 'failed to fetch' } })
    },
  }
  const result = await signIn('a@b.c', 'x', { storage, keys: guestKeys, userId: 'invitado' }, fake)
  assert.equal(result.ok, true)
  assert.equal(result.syncOk, false)
  assert.equal(readSpaceId(storage), accountSpaceId('uid-1'))
  const bound = spaceKeysAfterAuth(storage)
  assert.equal(bound.spaceId, accountSpaceId('uid-1'))
  assert.ok(String(bound.keys.history).includes('acct.uid-1'))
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

test('lookupPartnerTheme pide RPC y normaliza theme', async () => {
  assert.equal(await lookupPartnerTheme(''), null)
  assert.equal(await lookupPartnerTheme('sin-arroba'), null)

  const storage = memory()
  createUser(storage, 'Armando')
  const guestKeys = keysFor('armando')
  let rpcArgs
  const fake = {
    auth: {
      signInWithPassword: async () => ({
        data: { session: { user: { id: 'uid-1', email: 'a@b.c' } }, user: { id: 'uid-1' } },
        error: null,
      }),
    },
    from() {
      return query({ data: [], error: null })
    },
    rpc: async (name, args) => {
      rpcArgs = { name, args }
      return { data: [{ theme: 'Rosa', display_name: '  Novia  ' }], error: null }
    },
  }
  const login = await signIn('a@b.c', 'x', { storage, keys: guestKeys, userId: 'armando' }, fake)
  assert.equal(login.ok, true)
  const hit = await lookupPartnerTheme('  Partner@Mail.com ', fake)
  assert.deepEqual(rpcArgs, { name: 'lookup_account_theme', args: { p_email: 'partner@mail.com' } })
  assert.deepEqual(hit, { theme: 'rosa', displayName: 'Novia' })

  fake.rpc = async () => ({ data: [], error: null })
  assert.equal(await lookupPartnerTheme('nadie@mail.com', fake), null)
})

test('pull con live en curso actualiza historial y no pisa session/live', async () => {
  const storage = memory()
  const spaceId = setAccountContext(storage, 'uid-1')
  createUser(storage, 'Armando')
  const keys = keysFor('armando', spaceId)
  storage.setItem(keys.session, JSON.stringify({ run: 1 }))
  storage.setItem(keys.live, JSON.stringify({ view: 'fuerza' }))
  storage.setItem(keys.history, JSON.stringify([{ id: 'h-local' }]))
  setLastRemoteRevision(storage, keys, 1)
  storage.setItem(revisionKey(keys), '1')
  const upserts = []
  const remoteAt = Date.now() + 1000
  const fake = accountClient({
    profiles: [{
      user_id: 'uid-1',
      profile_id: 'armando',
      display_name: 'Armando',
      theme: 'lima',
      revision: 2,
      updated_at_ms: remoteAt,
      deleted: false,
      blob: { history: [{ id: 'h-remote' }], updatedAt: remoteAt },
      legacy_blob_imported: false,
    }],
    onUpsert: async (row) => {
      upserts.push(row)
      return { error: null }
    },
  })
  const result = await pullMergePush(storage, keys, fake, { user: { id: 'uid-1' } })
  assert.equal(result.ok, true)
  assert.equal(result.applied, 'remote')
  assert.equal(upserts.length, 0)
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

test('migración account_profiles tiene RLS y no reemplaza user_blobs.sql', () => {
  const sql = readFileSync(join(root, 'supabase', 'migrations', '20261128_account_profiles.sql'), 'utf8')
  const legacy = readFileSync(join(root, 'supabase', 'user_blobs.sql'), 'utf8')
  assert.match(sql, /create table if not exists public\.user_blobs/)
  assert.match(sql, /create table if not exists public\.account_profiles/)
  assert.match(sql, /primary key \(user_id, profile_id\)/)
  assert.match(sql, /theme text not null default 'lima'/)
  assert.match(sql, /legacy_blob_imported boolean not null default false/)
  assert.match(sql, /policy user_blobs_own/)
  assert.match(sql, /policy account_profiles_own/)
  assert.match(sql, /using \(auth\.uid\(\) = user_id\)/)
  assert.match(sql, /with check \(auth\.uid\(\) = user_id\)/)
  assert.match(legacy, /enable row level security/)
  assert.match(legacy, /using \(auth\.uid\(\) = user_id\)/)
})

test('sync por profile_id no pisa otro perfil', async () => {
  const storage = memory()
  const spaceId = setAccountContext(storage, 'uid-1')
  createUser(storage, 'Armando')
  createUser(storage, 'Michelle')
  const keysA = keysFor('armando', spaceId)
  const keysM = keysFor('michelle', spaceId)
  storage.setItem(keysA.history, JSON.stringify([{ id: 'h-a' }]))
  storage.setItem(keysM.history, JSON.stringify([{ id: 'h-m' }]))
  storage.setItem(revisionKey(keysA), '1')
  storage.setItem(revisionKey(keysM), '1')
  setLastRemoteRevision(storage, keysA, 1)
  setLastRemoteRevision(storage, keysM, 1)
  const upserts = []
  const fake = accountClient({
    profiles: [
      {
        user_id: 'uid-1',
        profile_id: 'armando',
        display_name: 'Armando',
        theme: 'lima',
        revision: 2,
        updated_at_ms: 20,
        deleted: false,
        blob: { history: [{ id: 'h-a-remote' }], updatedAt: 20 },
      },
      {
        user_id: 'uid-1',
        profile_id: 'michelle',
        display_name: 'Michelle',
        theme: 'rosa',
        revision: 1,
        updated_at_ms: 10,
        deleted: false,
        blob: { history: [{ id: 'h-m' }], updatedAt: 10 },
      },
    ],
    onUpsert: async (row) => {
      upserts.push(row)
      return { error: null }
    },
  })
  const result = await pullMergePush(storage, keysA, fake, { user: { id: 'uid-1' } })
  assert.equal(result.ok, true)
  assert.deepEqual(JSON.parse(storage.getItem(keysA.history)), [{ id: 'h-a-remote' }])
  assert.deepEqual(JSON.parse(storage.getItem(keysM.history)), [{ id: 'h-m' }])
  assert.equal(upserts.some((row) => row.profile_id === 'michelle' && JSON.stringify(row.blob?.history) !== JSON.stringify([{ id: 'h-m' }])), false)
})

test('conflicto: remote revision mayor y local dirty conserva pending', async () => {
  const storage = memory()
  const spaceId = setAccountContext(storage, 'uid-1')
  createUser(storage, 'Armando')
  const keys = keysFor('armando', spaceId)
  storage.setItem(keys.history, JSON.stringify([{ id: 'h-local' }]))
  storage.setItem(revisionKey(keys), '2')
  setLastRemoteRevision(storage, keys, 1)
  const upserts = []
  const fake = accountClient({
    profiles: [{
      user_id: 'uid-1',
      profile_id: 'armando',
      display_name: 'Armando',
      theme: 'lima',
      revision: 3,
      updated_at_ms: 30,
      deleted: false,
      blob: { history: [{ id: 'h-remote' }], updatedAt: 30 },
    }],
    onUpsert: async (row) => {
      upserts.push(row)
      return { error: null }
    },
  })
  const result = await pullMergePush(storage, keys, fake, { user: { id: 'uid-1' } })
  assert.equal(result.ok, true)
  assert.equal(result.applied, 'conflict')
  assert.equal(result.conflicts[0].using, 'local')
  assert.equal(getSyncConflicts()[0].using, 'local')
  assert.deepEqual(JSON.parse(storage.getItem(keys.history)), [{ id: 'h-local' }])
  assert.equal(readRevision(storage, keys), 2)
  assert.equal(upserts.length, 0)
})

test('import legacy idempotente marca legacy_blob_imported', async () => {
  const storage = memory()
  const spaceId = setAccountContext(storage, 'uid-1')
  const blobUpserts = []
  let profiles = []
  const fake = {
    from(table) {
      if (table === 'user_blobs') {
        return {
          ...query({
            data: { blob: { history: [{ id: 'h-legacy' }], updatedAt: 5 }, updated_at_ms: 5 },
            error: null,
          }),
          upsert: async (row) => {
            blobUpserts.push(row)
            throw new Error('user_blobs no es destino')
          },
        }
      }
      return {
        select() { return query({ data: profiles, error: null }) },
        upsert: async (row) => {
          profiles = profiles.filter((item) => item.profile_id !== row.profile_id)
          profiles.push(row)
          return { error: null }
        },
      }
    },
  }
  const session = { user: { id: 'uid-1' } }
  const first = await importLegacyBlob(storage, fake, session, { targetProfileId: 'armando' })
  assert.equal(first.ok, true)
  assert.equal(first.skipped, undefined)
  const keys = keysFor('armando', spaceId)
  assert.deepEqual(JSON.parse(storage.getItem(keys.history)), [{ id: 'h-legacy' }])
  assert.equal(profiles[0].legacy_blob_imported, true)
  storage.setItem(keys.history, JSON.stringify([{ id: 'h-local-after' }]))
  const second = await importLegacyBlob(storage, fake, session, { targetProfileId: 'armando' })
  assert.equal(second.ok, true)
  assert.equal(second.skipped, true)
  assert.equal(second.reason, 'already-imported')
  assert.deepEqual(JSON.parse(storage.getItem(keys.history)), [{ id: 'h-local-after' }])
  assert.equal(blobUpserts.length, 0)
})

test('remap Spoter solo entre perfiles importados', () => {
  const both = remapSpoterForImport({ on: true, broId: 'novia', broCanSave: true }, { armando: 'armando', novia: 'novia' }, new Set(['armando', 'novia']))
  assert.equal(both.broId, 'novia')
  assert.equal(both.on, true)
  const solo = remapSpoterForImport({ on: true, broId: 'novia', broCanSave: true }, { armando: 'armando' }, new Set(['armando']))
  assert.equal(solo.on, false)
  assert.equal(solo.broId, null)
})

test('push por perfil reintenta el mismo id y no escribe user_blobs', async () => {
  const storage = memory()
  const spaceId = setAccountContext(storage, 'uid-1')
  createUser(storage, 'Armando')
  const keys = keysFor('armando', spaceId)
  storage.setItem(keys.history, JSON.stringify([{ id: 'h-1' }]))
  const profileUpserts = []
  const blobUpserts = []
  let fail = true
  const fake = {
    from(table) {
      if (table === 'user_blobs') {
        return {
          ...query({ data: null, error: null }),
          upsert: async (row) => {
            blobUpserts.push(row)
            return { error: null }
          },
        }
      }
      return {
        select() { return query({ data: [], error: null }) },
        upsert: async (row) => {
          profileUpserts.push(row.profile_id)
          if (fail) {
            fail = false
            return { error: { message: 'Failed to fetch', name: 'TypeError' } }
          }
          return { error: null }
        },
      }
    },
    auth: {
      getSession: async () => ({ data: { session: { user: { id: 'uid-1' } } } }),
      signInWithPassword: async () => ({
        data: { session: { user: { id: 'uid-1', email: 'a@b.c' } } },
        error: null,
      }),
    },
  }
  const login = await signIn('a@b.c', 'x', { storage, keys, userId: 'armando' }, fake)
  assert.equal(login.ok, true)
  assert.equal(login.syncOk, false)
  assert.deepEqual(profileUpserts, ['armando'])
  const retried = await retryPendingPushes(fake)
  assert.equal(retried.ok, true)
  assert.deepEqual(profileUpserts, ['armando', 'armando'])
  assert.equal(blobUpserts.length, 0)
  const pushed = await pushLocalBlob(storage, keys, fake)
  assert.equal(pushed.ok, true)
  assert.equal(blobUpserts.length, 0)
})

test('baja remota quita el perfil local sin tombstone', async () => {
  const storage = memory()
  const spaceId = setAccountContext(storage, 'uid-1')
  createUser(storage, 'Armando')
  createUser(storage, 'Michelle')
  const keysM = keysFor('michelle', spaceId)
  storage.setItem(keysM.history, JSON.stringify([{ id: 'h-m' }]))
  const fake = accountClient({
    profiles: [
      {
        user_id: 'uid-1',
        profile_id: 'armando',
        display_name: 'Armando',
        theme: 'lima',
        revision: 1,
        updated_at_ms: 10,
        deleted: false,
        blob: { history: [{ id: 'h-a' }], updatedAt: 10 },
      },
      {
        user_id: 'uid-1',
        profile_id: 'michelle',
        display_name: 'Michelle',
        theme: 'rosa',
        revision: 4,
        updated_at_ms: 40,
        deleted: true,
        blob: {},
      },
    ],
  })
  const result = await pullMergePush(storage, keysFor('armando', spaceId), fake, { user: { id: 'uid-1' } })
  assert.equal(result.ok, true)
  assert.equal(listUsers(storage).some((user) => user.id === 'michelle'), false)
  assert.equal(listUsers(storage).some((user) => user.id === 'armando'), true)
  assert.equal(listTombstones(storage).length, 0)
  assert.equal(storage.getItem(keysM.history), null)
})

test('Armando en conflicto y Michelle limpia aplica solo el remoto de Michelle', async () => {
  const storage = memory()
  const spaceId = setAccountContext(storage, 'uid-1')
  createUser(storage, 'Armando')
  createUser(storage, 'Michelle')
  const keysA = keysFor('armando', spaceId)
  const keysM = keysFor('michelle', spaceId)
  storage.setItem(keysA.history, JSON.stringify([{ id: 'h-a-local' }]))
  storage.setItem(keysM.history, JSON.stringify([{ id: 'h-m-local' }]))
  storage.setItem(revisionKey(keysA), '2')
  storage.setItem(revisionKey(keysM), '1')
  setLastRemoteRevision(storage, keysA, 1)
  setLastRemoteRevision(storage, keysM, 1)
  const upserts = []
  const fake = accountClient({
    profiles: [
      {
        user_id: 'uid-1',
        profile_id: 'armando',
        display_name: 'Armando',
        theme: 'lima',
        revision: 3,
        updated_at_ms: 30,
        deleted: false,
        blob: { history: [{ id: 'h-a-remote' }], updatedAt: 30 },
      },
      {
        user_id: 'uid-1',
        profile_id: 'michelle',
        display_name: 'Michelle',
        theme: 'rosa',
        revision: 2,
        updated_at_ms: 20,
        deleted: false,
        blob: { history: [{ id: 'h-m-remote' }], updatedAt: 20 },
      },
    ],
    onUpsert: async (row) => {
      upserts.push(row)
      return { error: null }
    },
  })
  const result = await pullMergePush(storage, keysA, fake, { user: { id: 'uid-1' } })
  assert.equal(result.ok, true)
  assert.equal(result.applied, 'mixed')
  assert.equal(result.conflicts[0].profileId, 'armando')
  assert.deepEqual(JSON.parse(storage.getItem(keysA.history)), [{ id: 'h-a-local' }])
  assert.deepEqual(JSON.parse(storage.getItem(keysM.history)), [{ id: 'h-m-remote' }])
  assert.equal(upserts.length, 0)
})

test('pushLocalBlob no pisa si hay conflicto de revision', async () => {
  const storage = memory()
  const spaceId = setAccountContext(storage, 'uid-1')
  createUser(storage, 'Armando')
  const keys = keysFor('armando', spaceId)
  storage.setItem(keys.history, JSON.stringify([{ id: 'h-local' }]))
  storage.setItem(revisionKey(keys), '2')
  setLastRemoteRevision(storage, keys, 1)
  const upserts = []
  const fake = accountClient({
    profiles: [{
      user_id: 'uid-1',
      profile_id: 'armando',
      display_name: 'Armando',
      theme: 'lima',
      revision: 3,
      updated_at_ms: 30,
      deleted: false,
      blob: { history: [{ id: 'h-remote' }], updatedAt: 30 },
    }],
    onUpsert: async (row) => {
      upserts.push(row)
      return { error: null }
    },
  })
  fake.auth.getSession = async () => ({ data: { session: { user: { id: 'uid-1' } } } })
  await pullMergePush(storage, keys, fake, { user: { id: 'uid-1' } })
  const pushed = await pushLocalBlob(storage, keys, fake)
  assert.equal(pushed.ok, true)
  assert.equal(pushed.conflict, true)
  assert.equal(pushed.skipped, true)
  assert.deepEqual(JSON.parse(storage.getItem(keys.history)), [{ id: 'h-local' }])
  assert.equal(upserts.length, 0)
})

test('import legacy no marca already-imported si el push falla', async () => {
  const storage = memory()
  setAccountContext(storage, 'uid-1')
  let profiles = []
  let fail = true
  const fake = {
    from(table) {
      if (table === 'user_blobs') {
        return query({
          data: { blob: { history: [{ id: 'h-legacy' }], updatedAt: 5 }, updated_at_ms: 5 },
          error: null,
        })
      }
      return {
        select() { return query({ data: profiles, error: null }) },
        upsert: async (row) => {
          if (fail) return { error: { message: 'Failed to fetch', name: 'TypeError' } }
          profiles = profiles.filter((item) => item.profile_id !== row.profile_id)
          profiles.push(row)
          return { error: null }
        },
      }
    },
  }
  const session = { user: { id: 'uid-1' } }
  const first = await importLegacyBlob(storage, fake, session, { targetProfileId: 'armando' })
  assert.equal(first.ok, false)
  assert.equal(listUsers(storage)[0].legacyBlobImported, undefined)
  fail = false
  const second = await importLegacyBlob(storage, fake, session, { targetProfileId: 'armando' })
  assert.equal(second.ok, true)
  assert.equal(second.skipped, undefined)
  assert.equal(profiles[0].legacy_blob_imported, true)
  assert.equal(listUsers(storage)[0].legacyBlobImported, true)
})

test('retry tombstone pushea deleted aunque el perfil ya no esté en listUsers', async () => {
  const storage = memory()
  const spaceId = setAccountContext(storage, 'uid-1')
  createUser(storage, 'Armando')
  createUser(storage, 'Michelle')
  deleteUser(storage, 'michelle')
  assert.equal(listUsers(storage).some((user) => user.id === 'michelle'), false)
  assert.ok(listTombstones(storage).some((row) => row.profile_id === 'michelle'))
  const deletedRows = []
  let failTomb = true
  const fake = {
    from(table) {
      if (table === 'user_blobs') return query({ data: null, error: null })
      return {
        select() { return query({ data: [], error: null }) },
        upsert: async (row) => {
          if (row.deleted) {
            deletedRows.push(row)
            if (failTomb) {
              failTomb = false
              return { error: { message: 'Failed to fetch', name: 'TypeError' } }
            }
          }
          return { error: null }
        },
      }
    },
    auth: {
      getSession: async () => ({ data: { session: { user: { id: 'uid-1' } } } }),
      signInWithPassword: async () => ({
        data: { session: { user: { id: 'uid-1', email: 'a@b.c' } } },
        error: null,
      }),
    },
  }
  const keys = keysFor('armando', spaceId)
  const login = await signIn('a@b.c', 'x', { storage, keys, userId: 'armando' }, fake)
  assert.equal(login.ok, true)
  assert.equal(login.syncOk, false)
  assert.equal(deletedRows.length, 1)
  const retried = await retryPendingPushes(fake)
  assert.equal(retried.ok, true)
  assert.ok(deletedRows.filter((row) => row.profile_id === 'michelle' && row.deleted === true).length >= 2)
})

test('cuenta y guest no comparten claves; session queda en el dueño', () => {
  const storage = memory()
  createUser(storage, 'Armando')
  const guestKeys = keysFor('armando')
  storage.setItem(guestKeys.session, JSON.stringify({ run: 'guest' }))
  storage.setItem(guestKeys.history, JSON.stringify([{ id: 'h-guest' }]))
  const spaceId = setAccountContext(storage, 'uid-1')
  createUser(storage, 'Armando')
  const acctKeys = keysFor('armando', spaceId)
  storage.setItem(acctKeys.history, JSON.stringify([{ id: 'h-acct' }]))
  assert.notEqual(guestKeys.history, acctKeys.history)
  assert.deepEqual(JSON.parse(storage.getItem(guestKeys.session)), { run: 'guest' })
  assert.equal(storage.getItem(acctKeys.session), null)
  assert.deepEqual(JSON.parse(storage.getItem(guestKeys.history)), [{ id: 'h-guest' }])
  assert.deepEqual(JSON.parse(storage.getItem(acctKeys.history)), [{ id: 'h-acct' }])
})

test('signIn importa guest Armando+Novia a la cuenta y renombra Novia a Michelle', async () => {
  const storage = memory()
  createUser(storage, 'Armando')
  createUser(storage, 'Novia')
  const guestA = keysFor('armando', GUEST_SPACE)
  const guestM = keysFor('novia', GUEST_SPACE)
  storage.removeItem(guestM.plan)
  storage.setItem(guestM.routineConfig, JSON.stringify({ strength: 'none' }))
  storage.setItem(guestA.routineConfig, JSON.stringify({ name: 'Mi jornada', strengthVenues: ['gym', 'bars'] }))
  storage.setItem(guestA.history, JSON.stringify([{ id: 'h-armando' }]))
  storage.setItem(keysFor('novia', GUEST_SPACE).history, JSON.stringify([{ id: 'h-novia' }]))
  const fake = accountClient()
  fake.auth.signInWithPassword = async () => ({
    data: { session: { user: { id: 'uid-1', email: 'a@b.c' } } },
    error: null,
  })
  const result = await signIn('a@b.c', 'x', { storage, keys: guestA, userId: 'armando' }, fake)
  assert.equal(result.ok, true)
  const spaceId = accountSpaceId('uid-1')
  const users = listUsers(storage, spaceId)
  assert.equal(users.length, 2)
  assert.equal(users.find((user) => user.id === 'armando')?.name, 'Armando')
  assert.equal(users.find((user) => user.id === 'novia')?.name, 'Michelle')
  const importedA = readBlob(storage, keysFor('armando', spaceId))
  const importedM = readBlob(storage, keysFor('novia', spaceId))
  assert.equal(importedA.routineConfig.name, 'Mi jornada')
  assert.deepEqual(importedM.routineConfig.strengthVenues, ['gym', 'bars'])
  assert.equal(importedM.routineConfig.order, 'strength_only')
  assert.deepEqual(loadImportMap(storage, 'uid-1'), { armando: 'armando', novia: 'novia' })
})

test('signIn no cuela guest Armando en cuenta que ya tiene otro perfil', async () => {
  const storage = memory()
  createUser(storage, 'Armando')
  const guestA = keysFor('armando', GUEST_SPACE)
  storage.setItem(guestA.history, JSON.stringify([{ id: 'h-guest-armando' }]))
  const fake = accountClient({
    profiles: [{
      user_id: 'uid-miche',
      profile_id: 'miche',
      display_name: 'Michelle',
      theme: 'rosa',
      revision: 2,
      updated_at_ms: 40,
      deleted: false,
      blob: {
        routines: [{ id: 'f-s1', name: 'Fuerza S1', cardio: null, strength: { venues: ['bars'], usePlan: true, legsWeek: 1 } }],
        history: [],
        updatedAt: 40,
      },
    }],
  })
  fake.auth.signInWithPassword = async () => ({
    data: { session: { user: { id: 'uid-miche', email: 'm@c.m' } } },
    error: null,
  })
  const result = await signIn('m@c.m', 'x', { storage, keys: guestA, userId: 'armando' }, fake)
  assert.equal(result.ok, true)
  const spaceId = accountSpaceId('uid-miche')
  const users = listUsers(storage, spaceId)
  assert.equal(users.some((user) => user.id === 'armando'), false)
  assert.equal(users.find((user) => user.id === 'miche')?.name, 'Michelle')
  assert.deepEqual(loadImportMap(storage, 'uid-miche'), {})
})

test('signIn importa guest Novia faltante sin pisar Armando de cuenta', async () => {
  const storage = memory()
  createUser(storage, 'Armando')
  createUser(storage, 'Novia')
  const guestA = keysFor('armando', GUEST_SPACE)
  storage.setItem(guestA.history, JSON.stringify([{ id: 'h-guest-armando' }]))
  storage.setItem(updatedAtKey(guestA), '10')
  storage.setItem(keysFor('novia', GUEST_SPACE).history, JSON.stringify([{ id: 'h-novia' }]))
  const fake = accountClient({
    profiles: [{
      user_id: 'uid-1',
      profile_id: 'armando',
      display_name: 'Armando',
      theme: 'lima',
      revision: 3,
      updated_at_ms: 30,
      deleted: false,
      blob: { history: [{ id: 'h-acct-armando' }], updatedAt: 30 },
    }],
  })
  fake.auth.signInWithPassword = async () => ({
    data: { session: { user: { id: 'uid-1', email: 'a@b.c' } } },
    error: null,
  })
  const result = await signIn('a@b.c', 'x', { storage, keys: guestA, userId: 'armando' }, fake)
  assert.equal(result.ok, true)
  const spaceId = accountSpaceId('uid-1')
  const users = listUsers(storage, spaceId)
  assert.equal(users.length, 2)
  assert.equal(users.find((user) => user.id === 'armando')?.name, 'Armando')
  assert.equal(users.find((user) => user.id === 'novia')?.name, 'Michelle')
  assert.deepEqual(
    JSON.parse(storage.getItem(keysFor('armando', spaceId).history)),
    [{ id: 'h-acct-armando' }],
  )
  assert.deepEqual(
    JSON.parse(storage.getItem(keysFor('novia', spaceId).history)),
    [{ id: 'h-novia' }],
  )
  assert.deepEqual(loadImportMap(storage, 'uid-1'), { novia: 'novia' })
})

test('signIn pisa Armando de cuenta si guest tiene updatedAt más nuevo y trae Novia', async () => {
  const storage = memory()
  createUser(storage, 'Armando')
  createUser(storage, 'Novia')
  const guestA = keysFor('armando', GUEST_SPACE)
  storage.setItem(guestA.history, JSON.stringify([{ id: 'h-guest-new' }]))
  storage.setItem(updatedAtKey(guestA), '100')
  storage.setItem(keysFor('novia', GUEST_SPACE).history, JSON.stringify([{ id: 'h-novia' }]))
  const fake = accountClient({
    profiles: [{
      user_id: 'uid-1',
      profile_id: 'armando',
      display_name: 'Armando',
      theme: 'lima',
      revision: 3,
      updated_at_ms: 30,
      deleted: false,
      blob: { history: [{ id: 'h-acct-old' }], updatedAt: 30 },
    }],
  })
  fake.auth.signInWithPassword = async () => ({
    data: { session: { user: { id: 'uid-1', email: 'a@b.c' } } },
    error: null,
  })
  const result = await signIn('a@b.c', 'x', { storage, keys: guestA, userId: 'armando' }, fake)
  assert.equal(result.ok, true)
  const spaceId = accountSpaceId('uid-1')
  const users = listUsers(storage, spaceId)
  assert.equal(users.find((user) => user.id === 'armando')?.name, 'Armando')
  assert.equal(users.find((user) => user.id === 'novia')?.name, 'Michelle')
  assert.deepEqual(
    JSON.parse(storage.getItem(keysFor('armando', spaceId).history)),
    [{ id: 'h-guest-new' }],
  )
})

test('signOut pide scope local y no revoca otros dispositivos', async () => {
  const calls = []
  const fake = {
    auth: {
      signOut: async (...args) => {
        calls.push(args)
        return { error: null }
      },
    },
  }
  const fakeStorage = memory()
  const result = await signOut(fake, fakeStorage)
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0][0], { scope: 'local' })
  assert.equal(result.ok, true)
})

async function withCuentaStatus(fn) {
  const node = { textContent: '', hidden: true, dataset: {} }
  const prev = globalThis.document
  globalThis.document = {
    getElementById(id) { return id === 'cuenta-status' ? node : null },
  }
  try {
    await fn(node)
  } finally {
    if (prev === undefined) delete globalThis.document
    else globalThis.document = prev
  }
}

function cleanProfilePush() {
  const storage = memory()
  const spaceId = setAccountContext(storage, 'uid-1')
  const created = createUser(storage, 'Limpio')
  const keys = keysFor(created.user.id, spaceId)
  const fake = accountClient()
  return { storage, keys, fake }
}

test('push exitoso conserva el aviso previo y su bandera de error', async () => {
  await withCuentaStatus(async (node) => {
    const { storage, keys, fake } = cleanProfilePush()
    const notice = 'Hay cambios locales y en la nube…'
    setAccountStatus(notice, { error: true })
    const pushed = await pushLocalBlob(storage, keys, fake)
    assert.equal(pushed.ok, true)
    assert.equal(pushed.skipped, undefined)
    assert.equal(getAccountStatus(), notice)
    assert.equal(node.dataset.error, 'true')
  })
})

test('push exitoso con estado vacío no deja Sincronizando', async () => {
  await withCuentaStatus(async (node) => {
    const { storage, keys, fake } = cleanProfilePush()
    setAccountStatus('')
    const pushed = await pushLocalBlob(storage, keys, fake)
    assert.equal(pushed.ok, true)
    assert.equal(pushed.skipped, undefined)
    assert.equal(getAccountStatus(), '')
    assert.equal(node.dataset.error, 'false')
    assert.notEqual(getAccountStatus(), 'Sincronizando…')
  })
})

test('error de push durante la espera deja el mensaje y no la etiqueta', async () => {
  await withCuentaStatus(async () => {
    const { storage, keys } = cleanProfilePush()
    const fake = accountClient({
      onUpsert: async () => ({ error: { message: 'fallo de push' } }),
    })
    setAccountStatus('Hay cambios locales y en la nube…', { error: true })
    const pushed = await pushLocalBlob(storage, keys, fake)
    assert.equal(pushed.ok, false)
    assert.equal(getAccountStatus(), 'fallo de push')
    assert.notEqual(getAccountStatus(), 'Sincronizando…')
  })
})

function cloneRoutine(routine) {
  return {
    ...routine,
    cardio: routine.cardio ? { ...routine.cardio } : null,
    strength: routine.strength ? { ...routine.strength } : null,
  }
}

function richArmandoBlob(updatedAt = 92) {
  return {
    routines: ARMANDO_SEED_ROUTINES.map(cloneRoutine),
    settings: {
      weeks: [{ ...ARMANDO_SEED_WEEK, assignments: { ...ARMANDO_SEED_WEEK.assignments } }],
      activeWeekId: 'w-armando',
      selectedRoutineId: 'j-s1',
      scheduleDays: [1, 4],
      scheduleTime: ARMANDO_SEED_WEEK.scheduleTime,
    },
    updatedAt,
  }
}

function localLegacyPair(names = { s1: 'Intervalos 30/90', s2: 'Intervalos 45/90' }) {
  return SEED_ROUTINES.map((routine) => ({
    ...cloneRoutine(routine),
    name: routine.id === 's1' ? names.s1 : names.s2,
  }))
}

test('pull: getSettings pre-pull (boot) no bloquea adopción del remoto rico', async () => {
  const storage = memory()
  const spaceId = setAccountContext(storage, 'uid-1')
  createUser(storage, 'Armando')
  const keys = keysFor('armando', spaceId)
  storage.setItem(keys.routines, JSON.stringify(localLegacyPair({ s1: 'Semana 1', s2: 'Semana 2' })))
  storage.setItem(keys.history, JSON.stringify([{ id: 'h-local' }]))
  storage.setItem(revisionKey(keys), '2')
  setLastRemoteRevision(storage, keys, 1)
  // Boot real: getSettings()/list() completa 6+w-armando sin bump antes de pullMergePush.
  createStore(storage, keys, { profileId: 'armando' }).getSettings()
  assert.equal(JSON.parse(storage.getItem(keys.routines)).length, 6)
  const upserts = []
  const remoteBlob = {
    ...richArmandoBlob(92000),
    history: [{ id: 'h-remote-only' }],
  }
  const fake = accountClient({
    profiles: [{
      user_id: 'uid-1',
      profile_id: 'armando',
      display_name: 'Armando',
      theme: 'lima',
      revision: 92,
      updated_at_ms: 92000,
      deleted: false,
      blob: remoteBlob,
    }],
    onUpsert: async (row) => {
      upserts.push(row)
      return { error: null }
    },
  })
  const result = await pullMergePush(storage, keys, fake, { user: { id: 'uid-1' } })
  assert.equal(result.ok, true)
  assert.equal(result.applied, 'remote')
  assert.equal((result.conflicts || []).length, 0)
  assert.equal(upserts.length, 0)
  assert.equal(JSON.parse(storage.getItem(keys.routines)).length, 6)
  // history local se conserva; solo biblioteca/semana vienen del remoto rico
  assert.deepEqual(JSON.parse(storage.getItem(keys.history)), [{ id: 'h-local' }])
  assert.equal(JSON.parse(storage.getItem(keys.settings)).activeWeekId, 'w-armando')
  assert.equal(readLastRemoteRevision(storage, keys), 92)
  assert.ok(readRevision(storage, keys) > 92)
})

test('pull: adopción rica no pisa history/calendar locales sucios', async () => {
  const storage = memory()
  const spaceId = setAccountContext(storage, 'uid-1')
  createUser(storage, 'Armando')
  const keys = keysFor('armando', spaceId)
  storage.setItem(keys.routines, JSON.stringify(localLegacyPair()))
  storage.setItem(keys.history, JSON.stringify([{ id: 'h-local' }]))
  storage.setItem(keys.calendar, JSON.stringify({ soft: [{ day: '2026-12-01' }] }))
  storage.setItem(revisionKey(keys), '2')
  setLastRemoteRevision(storage, keys, 1)
  const upserts = []
  const fake = accountClient({
    profiles: [{
      user_id: 'uid-1',
      profile_id: 'armando',
      display_name: 'Armando',
      theme: 'lima',
      revision: 92,
      updated_at_ms: 92000,
      deleted: false,
      blob: {
        ...richArmandoBlob(92000),
        history: [{ id: 'h-remote' }],
        calendar: { soft: [{ day: '2026-11-01' }] },
      },
    }],
    onUpsert: async (row) => {
      upserts.push(row)
      return { error: null }
    },
  })
  const result = await pullMergePush(storage, keys, fake, { user: { id: 'uid-1' } })
  assert.equal(result.ok, true)
  assert.equal((result.conflicts || []).length, 0)
  assert.equal(upserts.length, 0)
  assert.equal(JSON.parse(storage.getItem(keys.routines)).length, 6)
  assert.deepEqual(JSON.parse(storage.getItem(keys.history)), [{ id: 'h-local' }])
  assert.deepEqual(JSON.parse(storage.getItem(keys.calendar)), { soft: [{ day: '2026-12-01' }] })
  assert.equal(JSON.parse(storage.getItem(keys.settings)).activeWeekId, 'w-armando')
  assert.equal(readLastRemoteRevision(storage, keys), 92)
})

test('pull: local Armando 2-item seed dirty no pisa remoto rico', async () => {
  const storage = memory()
  const spaceId = setAccountContext(storage, 'uid-1')
  createUser(storage, 'Armando')
  const keys = keysFor('armando', spaceId)
  storage.setItem(keys.routines, JSON.stringify(localLegacyPair({ s1: 'Semana 1', s2: 'Semana 2' })))
  storage.setItem(revisionKey(keys), '2')
  setLastRemoteRevision(storage, keys, 1)
  const upserts = []
  const fake = accountClient({
    profiles: [{
      user_id: 'uid-1',
      profile_id: 'armando',
      display_name: 'Armando',
      theme: 'lima',
      revision: 92,
      updated_at_ms: 92000,
      deleted: false,
      blob: richArmandoBlob(92000),
    }],
    onUpsert: async (row) => {
      upserts.push(row)
      return { error: null }
    },
  })
  const result = await pullMergePush(storage, keys, fake, { user: { id: 'uid-1' } })
  assert.equal(result.ok, true)
  assert.equal(result.applied, 'remote')
  assert.equal(result.conflicts.length, 0)
  assert.equal(upserts.length, 0)
  const routines = JSON.parse(storage.getItem(keys.routines))
  assert.equal(routines.length, 6)
  assert.ok(routines.some((routine) => routine.id === 'j-s1'))
  assert.ok(routines.some((routine) => routine.id === 'f-s1'))
  const settings = JSON.parse(storage.getItem(keys.settings))
  assert.equal(settings.activeWeekId, 'w-armando')
  assert.ok(settings.weeks.some((week) => week.id === 'w-armando'))
  assert.equal(readLastRemoteRevision(storage, keys), 92)
  // createUser siembra plan local: el merge lo conserva y puede bumpear rev
  assert.ok(readRevision(storage, keys) >= 92)
})

test('pull: local Armando 2-item dirty con rev alineada no pushea el pobre', async () => {
  const storage = memory()
  const spaceId = setAccountContext(storage, 'uid-1')
  createUser(storage, 'Armando')
  const keys = keysFor('armando', spaceId)
  storage.setItem(keys.routines, JSON.stringify(localLegacyPair()))
  storage.setItem(revisionKey(keys), '93')
  setLastRemoteRevision(storage, keys, 92)
  const upserts = []
  const fake = accountClient({
    profiles: [{
      user_id: 'uid-1',
      profile_id: 'armando',
      display_name: 'Armando',
      theme: 'lima',
      revision: 92,
      updated_at_ms: 92000,
      deleted: false,
      blob: richArmandoBlob(92000),
    }],
    onUpsert: async (row) => {
      upserts.push(row)
      return { error: null }
    },
  })
  const result = await pullMergePush(storage, keys, fake, { user: { id: 'uid-1' } })
  assert.equal(result.ok, true)
  assert.equal(upserts.length, 0)
  assert.equal(upserts.some((row) => Array.isArray(row.blob?.routines) && row.blob.routines.length === 2), false)
  const routines = JSON.parse(storage.getItem(keys.routines))
  assert.equal(routines.length, 6)
  const settings = JSON.parse(storage.getItem(keys.settings))
  assert.equal(settings.weeks[0].id, 'w-armando')
})

test('pull: edits reales en s1 se conservan al adoptar remoto rico', async () => {
  const storage = memory()
  const spaceId = setAccountContext(storage, 'uid-1')
  createUser(storage, 'Armando')
  const keys = keysFor('armando', spaceId)
  const local = localLegacyPair()
  local[0] = { ...local[0], name: 'Cardio mío', cardio: { ...local[0].cardio, jogSec: 55 } }
  storage.setItem(keys.routines, JSON.stringify(local))
  storage.setItem(revisionKey(keys), '2')
  setLastRemoteRevision(storage, keys, 1)
  const upserts = []
  const fake = accountClient({
    profiles: [{
      user_id: 'uid-1',
      profile_id: 'armando',
      display_name: 'Armando',
      theme: 'lima',
      revision: 92,
      updated_at_ms: 92000,
      deleted: false,
      blob: richArmandoBlob(92000),
    }],
    onUpsert: async (row) => {
      upserts.push(row)
      return { error: null }
    },
  })
  const result = await pullMergePush(storage, keys, fake, { user: { id: 'uid-1' } })
  assert.equal(result.ok, true)
  assert.equal(upserts.some((row) => Array.isArray(row.blob?.routines) && row.blob.routines.length === 2), false)
  const routines = JSON.parse(storage.getItem(keys.routines))
  assert.equal(routines.length, 6)
  const s1 = routines.find((routine) => routine.id === 's1')
  assert.equal(s1.name, 'Cardio mío')
  assert.equal(s1.cardio.jogSec, 55)
  assert.ok(routines.some((routine) => routine.id === 'j-s1'))
  const settings = JSON.parse(storage.getItem(keys.settings))
  assert.equal(settings.activeWeekId, 'w-armando')
  assert.ok(settings.weeks.some((week) => week.id === 'w-armando'))
  assert.equal((result.conflicts || []).length, 0)
  assert.ok(readRevision(storage, keys) > 92)
})

test('signOut devuelve ok false si el cliente lanza y no propaga', async () => {
  const fake = {
    auth: {
      signOut: async () => {
        throw new Error('red')
      },
    },
  }
  const result = await signOut(fake, memory())
  assert.equal(result.ok, false)
})
