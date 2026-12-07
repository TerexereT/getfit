import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { accountSpaceId, GUEST_SPACE, keysFor, readSpaceId } from '../src/config.js'
import { createStore } from '../src/store.js'
import {
  pickSyncBlob,
  mergeByUpdatedAt,
  mergeConflict,
  conflictWinner,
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
import { accessState } from '../src/appState.js'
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
  runPasswordChange,
  generateSuggestedPassword,
  GETFIT_PROD_URL,
  appAuthRedirectUrl,
  getAccountStatus,
  setAccountStatus,
  getSyncConflicts,
  importLegacyBlob,
  pullMergePush,
  pushLocalBlob,
  onSignedOut,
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
  assert.equal(result.error.message, 'Invalid login credentials')
  assert.equal(getAccountStatus(), 'Correo o clave incorrectos.')
})

test('cambio de clave coincidente llama una vez y cierra', async () => {
  let calls = 0
  const fake = {
    auth: {
      updateUser: async ({ password }) => {
        calls += 1
        assert.equal(password, 'clave-ok1')
        return { error: null }
      },
    },
  }
  const outcome = await runPasswordChange(
    'clave-ok1',
    'clave-ok1',
    (password) => updatePassword(password, fake),
  )
  assert.equal(calls, 1)
  assert.equal(outcome.ok, true)
  assert.equal(outcome.called, true)
  assert.equal(outcome.close, true)
  assert.equal(outcome.message, 'Contraseña actualizada.')
  assert.equal(outcome.error, undefined)
  assert.equal(getAccountStatus(), 'Contraseña actualizada.')
})

test('clave corta, distinta o rechazada queda en error y no cierra', async () => {
  let calls = 0
  const update = async () => {
    calls += 1
    return { ok: true }
  }
  const short = await runPasswordChange('1234567', '1234567', update)
  const empty = await runPasswordChange('', '', update)
  const mismatch = await runPasswordChange('clave-ok1', 'clave-ok2', update)
  assert.equal(calls, 0)
  for (const outcome of [short, empty, mismatch]) {
    assert.equal(outcome.ok, false)
    assert.equal(outcome.called, false)
    assert.equal(outcome.close, false)
    assert.equal(typeof outcome.error, 'string')
    assert.ok(outcome.error)
  }
  assert.match(short.error, /8/)
  assert.match(mismatch.error, /coinciden/)

  const fake = {
    auth: {
      updateUser: async () => {
        calls += 1
        return { error: { message: 'Invalid login credentials' } }
      },
    },
  }
  const rejected = await runPasswordChange(
    'clave-ok1',
    'clave-ok1',
    (password) => updatePassword(password, fake),
  )
  assert.equal(calls, 1)
  assert.equal(rejected.ok, false)
  assert.equal(rejected.called, true)
  assert.equal(rejected.close, false)
  assert.equal(rejected.error, 'Correo o clave incorrectos.')

  const offline = {
    auth: {
      updateUser: async () => {
        throw new TypeError('Failed to fetch')
      },
    },
  }
  const net = await runPasswordChange(
    'clave-ok1',
    'clave-ok1',
    (password) => updatePassword(password, offline),
  )
  assert.equal(net.ok, false)
  assert.equal(net.close, false)
  assert.match(net.error, /Sin red/)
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

test('conflicto une por id, guarda al perdedor y sube max+1', async () => {
  const storage = memory()
  const spaceId = setAccountContext(storage, 'uid-1')
  createUser(storage, 'Armando')
  const keys = keysFor('armando', spaceId)
  storage.setItem(keys.history, JSON.stringify([{ id: 'h-local' }]))
  storage.setItem(keys.routines, JSON.stringify([{ id: 'r-local', name: 'Local' }]))
  storage.setItem(revisionKey(keys), '2')
  storage.setItem(updatedAtKey(keys), '10')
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
      blob: {
        history: [{ id: 'h-remote' }],
        routines: [{ id: 'r-remote', name: 'Remota' }],
        updatedAt: 30,
      },
    }],
    onUpsert: async (row) => {
      upserts.push(row)
      return { error: null }
    },
  })
  const result = await pullMergePush(storage, keys, fake, { user: { id: 'uid-1' } })
  assert.equal(result.ok, true)
  assert.equal(result.conflicts.length, 0)
  assert.equal(getSyncConflicts().length, 0)
  assert.equal(upserts.length, 1)
  assert.equal(upserts[0].revision, 4)
  const history = JSON.parse(storage.getItem(keys.history))
  const routines = JSON.parse(storage.getItem(keys.routines))
  assert.deepEqual(history.map((row) => row.id).sort(), ['h-local', 'h-remote'])
  assert.deepEqual(routines.map((row) => row.id).sort(), ['r-local', 'r-remote'])
  assert.equal(readRevision(storage, keys), 4)
  const backup = JSON.parse(storage.getItem('getfit.acct.uid-1.backup.armando.v1'))
  assert.equal(backup.length, 1)
  assert.deepEqual(backup[0].blob.history, [{ id: 'h-local' }])
  assert.notEqual(getAccountStatus(), 'Hay cambios locales y en la nube. Se conservan los de este teléfono hasta resolver.')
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
  setLastRemoteRevision(storage, keysM, 1)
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

test('pushLocalBlob baja el perfil local si el remoto ya está deleted', async () => {
  const storage = memory()
  const spaceId = setAccountContext(storage, 'uid-1')
  createUser(storage, 'Armando')
  createUser(storage, 'Michelle')
  const keysM = keysFor('michelle', spaceId)
  setLastRemoteRevision(storage, keysM, 2)
  storage.setItem(keysM.history, JSON.stringify([{ id: 'h-m' }]))
  const fake = accountClient({
    profiles: [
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
  const pushed = await pushLocalBlob(storage, keysM, fake)
  assert.equal(pushed.ok, true)
  assert.equal(pushed.deleted, true)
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
  assert.equal(result.conflicts.length, 0)
  assert.deepEqual(JSON.parse(storage.getItem(keysA.history)).map((row) => row.id).sort(), ['h-a-local', 'h-a-remote'])
  assert.deepEqual(JSON.parse(storage.getItem(keysM.history)), [{ id: 'h-m-remote' }])
  assert.equal(upserts.length, 1)
  assert.equal(upserts[0].profile_id, 'armando')
  assert.equal(upserts[0].revision, 4)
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
  assert.equal(pushed.conflict, undefined)
  assert.equal(pushed.skipped, undefined)
  assert.deepEqual(JSON.parse(storage.getItem(keys.history)).map((row) => row.id).sort(), ['h-local', 'h-remote'])
  assert.ok(upserts.length >= 1)
  assert.equal(readRevision(storage, keys), 4)
})

function remoteArmando(revision, historyId) {
  return {
    user_id: 'uid-1',
    profile_id: 'armando',
    display_name: 'Armando',
    theme: 'lima',
    revision,
    updated_at_ms: 10,
    deleted: false,
    blob: { history: [{ id: historyId }], updatedAt: 10 },
  }
}

function armandoStorage(historyId, revision) {
  const storage = memory()
  const spaceId = setAccountContext(storage, 'uid-1')
  createUser(storage, 'Armando')
  const keys = keysFor('armando', spaceId)
  storage.setItem(keys.history, JSON.stringify([{ id: historyId }]))
  storage.setItem(revisionKey(keys), String(revision))
  setLastRemoteRevision(storage, keys, 1)
  return { storage, keys }
}

async function waitUntil(pred) {
  for (let i = 0; i < 40; i += 1) {
    if (pred()) return
    await new Promise((resolve) => setImmediate(resolve))
  }
  assert.fail('la subida no llegó a upsert')
}

function serialUpsertClient(onUpsert) {
  return accountClient({
    profiles: [remoteArmando(1, 'h0')],
    onUpsert,
  })
}

test('pushLocalBlob no solapa subidas y la última revisión queda arriba', { timeout: 5000 }, async () => {
  const { storage, keys } = armandoStorage('h1', 2)
  let inFlight = 0
  let maxInFlight = 0
  const seen = []
  let release = () => {}
  const gate = new Promise((resolve) => { release = resolve })
  const fake = serialUpsertClient(async (row) => {
    inFlight += 1
    maxInFlight = Math.max(maxInFlight, inFlight)
    seen.push({ revision: row.revision, history: row.blob?.history?.[0]?.id })
    if (seen.length === 1) await gate
    inFlight -= 1
    return { error: null }
  })
  const backupKey = 'getfit.acct.uid-1.backup.armando.v1'
  let first
  let second
  let third
  try {
    first = pushLocalBlob(storage, keys, fake)
    await waitUntil(() => seen.length === 1)
    storage.setItem(keys.history, JSON.stringify([{ id: 'h2' }]))
    storage.setItem(revisionKey(keys), '3')
    second = pushLocalBlob(storage, keys, fake)
    storage.setItem(keys.history, JSON.stringify([{ id: 'h3' }]))
    storage.setItem(revisionKey(keys), '4')
    third = pushLocalBlob(storage, keys, fake)
    assert.equal(seen.length, 1)
    assert.equal(maxInFlight, 1)
    release()
    const [a, b, c] = await Promise.all([first, second, third])
    assert.equal(a.ok, true)
    assert.equal(a.skipped, undefined)
    assert.equal(a.conflict, undefined)
    assert.equal(b.ok, true)
    assert.equal(b.conflict, undefined)
    assert.equal(c.ok, true)
    assert.equal(c.conflict, undefined)
    assert.equal(maxInFlight, 1)
    assert.equal(seen.length, 2)
    assert.equal(seen[0].revision, 2)
    assert.equal(seen[0].history, 'h1')
    assert.equal(seen[1].revision, 4)
    assert.equal(seen[1].history, 'h3')
    assert.equal(storage.getItem(backupKey), null)
    assert.equal(readRevision(storage, keys), 4)
    assert.equal(readLastRemoteRevision(storage, keys), 4)
  } finally {
    release()
    await Promise.allSettled([first, second, third])
  }
})

test('un error de red no traba la cola y el siguiente push corre', { timeout: 5000 }, async () => {
  const { storage, keys } = armandoStorage('h1', 2)
  let inFlight = 0
  let maxInFlight = 0
  const seen = []
  let release = () => {}
  const gate = new Promise((resolve) => { release = resolve })
  const fake = serialUpsertClient(async (row) => {
    const shouldFail = seen.length === 0
    inFlight += 1
    maxInFlight = Math.max(maxInFlight, inFlight)
    seen.push(row.revision)
    if (seen.length === 1) await gate
    inFlight -= 1
    if (shouldFail) return { error: { message: 'Failed to fetch', name: 'TypeError' } }
    return { error: null }
  })
  const backupKey = 'getfit.acct.uid-1.backup.armando.v1'
  let first
  let second
  try {
    first = pushLocalBlob(storage, keys, fake)
    await waitUntil(() => seen.length === 1)
    storage.setItem(keys.history, JSON.stringify([{ id: 'h2' }]))
    storage.setItem(revisionKey(keys), '3')
    second = pushLocalBlob(storage, keys, fake)
    assert.equal(seen.length, 1)
    release()
    const [failed, queued] = await Promise.all([first, second])
    assert.equal(failed.ok, false)
    assert.equal(queued.ok, true)
    assert.equal(queued.skipped, undefined)
    assert.equal(queued.conflict, undefined)
    assert.equal(maxInFlight, 1)
    assert.deepEqual(seen, [2, 3])
    assert.equal(storage.getItem(backupKey), null)
    const next = await pushLocalBlob(storage, keys, fake)
    assert.equal(next.ok, true)
    assert.equal(next.conflict, undefined)
    assert.equal(maxInFlight, 1)
    assert.deepEqual(seen, [2, 3, 3])
    assert.equal(readLastRemoteRevision(storage, keys), 3)
    assert.equal(storage.getItem(backupKey), null)
  } finally {
    release()
    setAccountStatus('')
    await Promise.allSettled([first, second])
  }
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

test('signIn no importa perfiles sin cuenta ni los renombra', async () => {
  const storage = memory()
  createUser(storage, 'Uno')
  createUser(storage, 'Dos')
  const guestA = keysFor('uno', GUEST_SPACE)
  storage.setItem(guestA.history, JSON.stringify([{ id: 'h-guest' }]))
  storage.setItem(keysFor('dos', GUEST_SPACE).history, JSON.stringify([{ id: 'h-dos' }]))
  const fake = accountClient()
  fake.auth.signInWithPassword = async () => ({
    data: { session: { user: { id: 'uid-1', email: 'a@b.c' } } },
    error: null,
  })
  const result = await signIn('a@b.c', 'x', { storage, keys: guestA, userId: 'uno' }, fake)
  assert.equal(result.ok, true)
  assert.equal(listUsers(storage, accountSpaceId('uid-1')).length, 0)
  assert.deepEqual(JSON.parse(storage.getItem(guestA.history)), [{ id: 'h-guest' }])
  assert.deepEqual(JSON.parse(storage.getItem(keysFor('dos', GUEST_SPACE).history)), [{ id: 'h-dos' }])
  assert.equal(listUsers(storage, GUEST_SPACE).find((user) => user.id === 'dos')?.name, 'Dos')
  assert.deepEqual(loadImportMap(storage, 'uid-1'), {})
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

test('signIn no pisa el historial de la cuenta con el del teléfono sin cuenta', async () => {
  const storage = memory()
  createUser(storage, 'Uno')
  const guestA = keysFor('uno', GUEST_SPACE)
  storage.setItem(guestA.history, JSON.stringify([{ id: 'h-guest-new' }]))
  storage.setItem(updatedAtKey(guestA), '100')
  const fake = accountClient({
    profiles: [{
      user_id: 'uid-1',
      profile_id: 'uno',
      display_name: 'Uno',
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
  const result = await signIn('a@b.c', 'x', { storage, keys: guestA, userId: 'uno' }, fake)
  assert.equal(result.ok, true)
  const spaceId = accountSpaceId('uid-1')
  assert.deepEqual(
    JSON.parse(storage.getItem(keysFor('uno', spaceId).history)),
    [{ id: 'h-acct-old' }],
  )
  assert.deepEqual(JSON.parse(storage.getItem(guestA.history)), [{ id: 'h-guest-new' }])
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

test('leer antes del pull no reescribe la biblioteca ni adopta el remoto por nombre', async () => {
  const storage = memory()
  const spaceId = setAccountContext(storage, 'uid-1')
  createUser(storage, 'Demo')
  const keys = keysFor('demo', spaceId)
  const raw = JSON.stringify([{ id: 's1', name: 'Semana 1', cardio: { warmupSec: 300, jogSec: 30, walkSec: 90, blocks: 4, cooldownSec: null }, strength: null }])
  storage.setItem(keys.routines, raw)
  storage.setItem(revisionKey(keys), '2')
  setLastRemoteRevision(storage, keys, 1)
  createStore(storage, keys).getSettings()
  assert.equal(storage.getItem(keys.routines), raw)
  assert.equal(storage.getItem(keys.settings), null)
  const fake = accountClient({
    profiles: [{
      user_id: 'uid-1',
      profile_id: 'demo',
      display_name: 'Demo',
      theme: 'lima',
      revision: 9,
      updated_at_ms: 90,
      deleted: false,
      blob: { routines: [{ id: 'r-remoto', name: 'Remota' }], updatedAt: 90 },
    }],
  })
  const result = await pullMergePush(storage, keys, fake, { user: { id: 'uid-1' } })
  assert.equal(result.ok, true)
  assert.notEqual(result.applied, 'conflict')
  const ids = JSON.parse(storage.getItem(keys.routines)).map((row) => row.id).sort()
  assert.deepEqual(ids, ['r-remoto', 's1'])
})

test('signOut devuelve ok false si el cliente lanza y no propaga', async () => {
  const fake = {
    auth: {
      signOut: async () => {
        throw new Error('red')
      },
    },
  }
  const storage = memory()
  setAccountContext(storage, 'uid-1')
  const tokenKey = 'sb-ajiqkxxuosweluezsums-auth-token'
  storage.setItem(tokenKey, 'token')
  let cancelled = 0
  const stop = onSignedOut(() => { cancelled += 1 })
  try {
    const result = await signOut(fake, storage)
    assert.equal(result.ok, false)
    assert.equal(readSpaceId(storage), GUEST_SPACE)
    assert.equal(storage.getItem(tokenKey), null)
    assert.equal(cancelled, 1)
  } finally {
    stop()
  }
})

test('signOut sin SDK deja el espacio de invitado y borra el token', async () => {
  const storage = memory()
  setAccountContext(storage, 'uid-1')
  createUser(storage, 'Ana')
  const historyKey = keysFor('ana', accountSpaceId('uid-1')).history
  storage.setItem(historyKey, JSON.stringify([{ id: 'h1' }]))
  const tokenKey = 'sb-ajiqkxxuosweluezsums-auth-token'
  storage.setItem(tokenKey, 'token')
  setSdkImport(async () => { throw new Error('sdk') })
  try {
    const result = await signOut(undefined, storage)
    assert.equal(result.ok, false)
    assert.equal(readSpaceId(storage), GUEST_SPACE)
    assert.equal(storage.getItem(tokenKey), null)
    assert.deepEqual(JSON.parse(storage.getItem(historyKey)), [{ id: 'h1' }])
  } finally {
    setSdkImport(async () => ({
      createClient: () => ({
        auth: { getSession: async () => ({ data: { session: null }, error: null }) },
      }),
    }))
  }
})

test('el cliente ya no deja el callejón de conflicto', () => {
  const src = readFileSync(join(root, 'src', 'supabaseClient.js'), 'utf8')
  assert.doesNotMatch(src, /Se conservan los de este teléfono hasta resolver/)
})

test('tabla de mergeConflict', () => {
  const local = {
    routines: [{ id: 'a', name: 'L' }, { id: 'solo', name: 'S' }],
    settings: { volume: 1, weeks: [{ id: 'wl' }] },
    plan: { from: 'local' },
    history: [{ id: 'hl' }],
  }
  const remote = {
    updatedAt: 4,
    routines: [{ id: 'a', name: 'R' }],
    settings: { volume: 9, weeks: [{ id: 'wr' }] },
    plan: { from: 'remote' },
    history: [{ id: 'hr' }],
  }
  assert.equal(conflictWinner(local, remote), 'remote')
  const merged = mergeConflict(local, remote)
  assert.equal(merged.plan.from, 'remote')
  assert.equal(merged.settings.volume, 9)
  assert.deepEqual(merged.routines.map((row) => row.id).sort(), ['a', 'solo'])
  assert.equal(merged.routines.find((row) => row.id === 'a').name, 'R')
  assert.deepEqual(merged.settings.weeks.map((row) => row.id).sort(), ['wl', 'wr'])
  assert.deepEqual(merged.history.map((row) => row.id).sort(), ['hl', 'hr'])

  const byItem = mergeConflict(
    { updatedAt: 1, routines: [{ id: 'a', name: 'local-item', updatedAt: 20 }] },
    { updatedAt: 10, routines: [{ id: 'a', name: 'remote-item', updatedAt: 5 }] },
  )
  assert.equal(byItem.routines[0].name, 'local-item')
  assert.equal(conflictWinner({ updatedAt: 3 }, { updatedAt: 3 }), 'local')
})

function idsOf(blob, field) {
  const list = field === 'weeks' ? blob?.settings?.weeks : blob?.[field]
  if (!Array.isArray(list)) return []
  return list.map((item) => item && item.id).filter((id) => typeof id === 'string' && id)
}

function mulberry32(seed) {
  let a = seed >>> 0
  return function next() {
    a = (a + 0x6D2B79F5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function randomItems(rng, prefix, tag) {
  const count = Math.floor(rng() * 4)
  const items = []
  for (let i = 0; i < count; i += 1) {
    const id = `${prefix}${Math.floor(rng() * 5)}`
    const item = { id, name: `${tag}-${id}` }
    if (rng() > 0.4) item.updatedAt = Math.floor(rng() * 40)
    items.push(item)
  }
  return items
}

function randomBlob(rng, tag) {
  const blob = {
    routines: randomItems(rng, 'r', tag),
    history: randomItems(rng, 'h', tag),
    settings: { volume: tag, weeks: randomItems(rng, 'w', tag) },
    plan: { tag },
  }
  if (rng() > 0.25) blob.updatedAt = Math.floor(rng() * 50)
  return blob
}

test('mergeConflict es idempotente y no pierde ids', () => {
  function assertStable(local, remote) {
    const once = mergeConflict(local, remote)
    assert.deepEqual(mergeConflict(once, remote), once)
    assert.deepEqual(mergeConflict(once, once), once)
    for (const field of ['routines', 'history', 'weeks']) {
      const want = new Set([...idsOf(local, field), ...idsOf(remote, field)])
      const got = new Set(idsOf(once, field))
      for (const id of want) assert.equal(got.has(id), true, id)
    }
  }
  const rng = mulberry32(3)
  for (let n = 0; n < 24; n += 1) assertStable(randomBlob(rng, 'L'), randomBlob(rng, 'R'))
  assertStable(
    { routines: [{ id: 'a' }], history: [], settings: { weeks: [{ id: 'w' }] } },
    { updatedAt: 1, routines: [{ id: 'b' }], history: [{ id: 's' }], settings: { weeks: [] } },
  )
})

test('copia de conflicto se queda con las 3 últimas', async () => {
  const storage = memory()
  const spaceId = setAccountContext(storage, 'uid-1')
  createUser(storage, 'Armando')
  const keys = keysFor('armando', spaceId)
  storage.setItem(updatedAtKey(keys), '100')
  setLastRemoteRevision(storage, keys, 1)
  storage.setItem(revisionKey(keys), '1')
  const state = { profiles: [] }
  const fake = {
    from() {
      return {
        select() { return query({ data: state.profiles, error: null }) },
        eq() { return query({ data: state.profiles, error: null }) },
        upsert: async (row) => {
          state.profiles = state.profiles.filter((item) => item.profile_id !== row.profile_id)
          state.profiles.push(row)
          return { error: null }
        },
      }
    },
  }
  for (let i = 0; i < 4; i += 1) {
    const last = readLastRemoteRevision(storage, keys)
    storage.setItem(revisionKey(keys), String(last + 1))
    storage.setItem(keys.routines, JSON.stringify([{ id: `local-${i}` }]))
    state.profiles = [{
      user_id: 'uid-1',
      profile_id: 'armando',
      display_name: 'Armando',
      theme: 'lima',
      revision: last + 2,
      updated_at_ms: 1,
      deleted: false,
      blob: { routines: [{ id: `remote-${i}` }], updatedAt: 1 },
    }]
    const result = await pullMergePush(storage, keys, fake, { user: { id: 'uid-1' } })
    assert.equal(result.ok, true, `vuelta ${i}`)
  }
  const backup = JSON.parse(storage.getItem('getfit.acct.uid-1.backup.armando.v1'))
  assert.equal(backup.length, 3)
  assert.deepEqual(backup.map((row) => row.blob.routines[0].id), ['remote-1', 'remote-2', 'remote-3'])
})

test('si el merge no sube, la copia queda y el local no cambia', async () => {
  const storage = memory()
  const spaceId = setAccountContext(storage, 'uid-1')
  createUser(storage, 'Armando')
  const keys = keysFor('armando', spaceId)
  storage.setItem(keys.history, JSON.stringify([{ id: 'h-local' }]))
  storage.setItem(updatedAtKey(keys), '80')
  storage.setItem(revisionKey(keys), '2')
  setLastRemoteRevision(storage, keys, 1)
  const before = storage.getItem(keys.history)
  let fail = true
  const fake = accountClient({
    profiles: [{
      user_id: 'uid-1',
      profile_id: 'armando',
      display_name: 'Armando',
      theme: 'lima',
      revision: 5,
      updated_at_ms: 30,
      deleted: false,
      blob: { history: [{ id: 'h-remote' }], updatedAt: 30 },
    }],
    onUpsert: async () => (
      fail ? { error: { message: 'Failed to fetch', name: 'TypeError' } } : { error: null }
    ),
  })
  const first = await pullMergePush(storage, keys, fake, { user: { id: 'uid-1' } })
  assert.equal(first.ok, false)
  assert.equal(storage.getItem(keys.history), before)
  assert.equal(readRevision(storage, keys), 2)
  const backup = JSON.parse(storage.getItem('getfit.acct.uid-1.backup.armando.v1'))
  assert.equal(backup[0].blob.history[0].id, 'h-remote')
  const pre = storage.getItem('getfit.backup.pre-estados.uid-1.armando')
  assert.ok(pre.includes('h-local'))
  fail = false
  const second = await pullMergePush(storage, keys, fake, { user: { id: 'uid-1' } })
  assert.equal(second.ok, true)
  assert.deepEqual(JSON.parse(storage.getItem(keys.history)).map((row) => row.id).sort(), ['h-local', 'h-remote'])
  assert.equal(storage.getItem('getfit.backup.pre-estados.uid-1.armando'), pre)
  assert.equal(readRevision(storage, keys), 6)
})

test('perfil nuevo con id borrado en la nube se sube', async () => {
  const storage = memory()
  const spaceId = setAccountContext(storage, 'uid-1')
  createUser(storage, 'Armando')
  const keys = keysFor('armando', spaceId)
  storage.setItem(keys.history, JSON.stringify([{ id: 'h-nuevo' }]))
  assert.equal(readLastRemoteRevision(storage, keys), null)
  const upserts = []
  const fake = accountClient({
    profiles: [{
      user_id: 'uid-1',
      profile_id: 'armando',
      display_name: 'Armando',
      theme: 'lima',
      revision: 4,
      updated_at_ms: 40,
      deleted: true,
      blob: {},
    }],
    onUpsert: async (row) => {
      upserts.push(row)
      return { error: null }
    },
  })
  const result = await pullMergePush(storage, keys, fake, { user: { id: 'uid-1' } })
  assert.equal(result.ok, true)
  assert.equal(listUsers(storage).some((user) => user.id === 'armando'), true)
  assert.equal(upserts.length, 1)
  assert.equal(upserts[0].deleted, false)
  assert.deepEqual(JSON.parse(storage.getItem(keys.history)), [{ id: 'h-nuevo' }])
})

test('bootCuenta con sesión nula por red mantiene el espacio', async () => {
  setSdkImport(async () => ({
    createClient: () => ({
      auth: {
        getSession: async () => ({
          data: { session: null },
          error: { message: 'Failed to fetch', name: 'TypeError' },
        }),
      },
    }),
  }))
  try {
    const storage = memory()
    const spaceId = setAccountContext(storage, 'uid-1')
    createUser(storage, 'Ana')
    const result = await bootCuenta({ storage, keys: keysFor('ana', spaceId) })
    assert.equal(result.offline, true)
    assert.equal(readSpaceId(storage), spaceId)
    assert.equal(listUsers(storage).some((user) => user.id === 'ana'), true)
  } finally {
    setSdkImport(async () => ({
      createClient: () => ({
        auth: { getSession: async () => ({ data: { session: null }, error: null }) },
      }),
    }))
  }
})

test('bootCuenta sin sesión ni error de red va a acceso y conserva los datos', async () => {
  setSdkImport(async () => ({
    createClient: () => ({
      auth: {
        getSession: async () => ({ data: { session: null }, error: null }),
      },
    }),
  }))
  try {
    const storage = memory()
    const spaceId = setAccountContext(storage, 'uid-1')
    createUser(storage, 'Ana')
    const historyKey = keysFor('ana', spaceId).history
    storage.setItem(historyKey, JSON.stringify([{ id: 'h1' }]))
    const result = await bootCuenta({ storage, keys: keysFor('ana', spaceId) })
    assert.equal(result.access, 'acceso')
    assert.equal(result.ok, true)
    assert.equal(readSpaceId(storage), GUEST_SPACE)
    assert.deepEqual(JSON.parse(storage.getItem(historyKey)), [{ id: 'h1' }])
  } finally {
    setSdkImport(async () => ({
      createClient: () => ({
        auth: { getSession: async () => ({ data: { session: null }, error: null }) },
      }),
    }))
  }
})

test('createUser de una cuenta bumpa y sube; el invitado no', async () => {
  const guest = memory()
  const createdGuest = createUser(guest, 'Ana')
  assert.equal(readRevision(guest, keysFor(createdGuest.user.id)), 0)
  assert.equal(readUpdatedAt(guest, keysFor(createdGuest.user.id)), 0)

  const upserts = []
  setSdkImport(async () => ({
    createClient: () => ({
      auth: {
        getSession: async () => ({ data: { session: { user: { id: 'uid-9' } } }, error: null }),
      },
      from() {
        return {
          ...query({ data: null, error: null }),
          upsert: async (row) => {
            upserts.push(row)
            return { error: null }
          },
        }
      },
    }),
  }))
  try {
    const storage = memory()
    const spaceId = setAccountContext(storage, 'uid-9')
    const created = createUser(storage, 'Nueva')
    const keys = keysFor(created.user.id, spaceId)
    assert.ok(readRevision(storage, keys) >= 1)
    assert.ok(readUpdatedAt(storage, keys) > 0)
    await new Promise((resolve) => setTimeout(resolve, 30))
    assert.equal(upserts[0].profile_id, 'nueva')
    assert.equal(upserts[0].deleted, false)
    assert.equal(upserts[0].revision, readRevision(storage, keys))
  } finally {
    setSdkImport(async () => ({
      createClient: () => ({
        auth: { getSession: async () => ({ data: { session: null }, error: null }) },
      }),
    }))
  }
})

test('error de red no cierra la sesión: con perfiles locales sigue la app y sin ellos es sin-conexion', () => {
  assert.equal(accessState({
    signedIn: false,
    accountSpace: true,
    pull: 'failed',
    profiles: [{ id: 'ana' }],
    activeId: 'ana',
    bootResolved: true,
  }), 'app')
  assert.equal(accessState({
    signedIn: false,
    accountSpace: true,
    pull: 'failed',
    profiles: [],
    bootResolved: true,
  }), 'sin-conexion')
  assert.equal(accessState({
    signedIn: false,
    accountSpace: false,
    pull: 'ok',
    profiles: [{ id: 'ana' }],
    bootResolved: true,
  }), 'acceso')
})
