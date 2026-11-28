import { SUPABASE_URL, SUPABASE_ANON_KEY } from './supabase.public.js'
import { pickSyncBlob, mergeByUpdatedAt, applyBlob, onUpdatedAtBump } from './sync.js'
import { listUsers, setCloudUid } from './users.js'

const SDK_URL = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm'

let sdkImport = () => import(SDK_URL)
let cachedClient = null
let signedInUser = null
let lastStatus = ''

export function hasPublicConfig(url = SUPABASE_URL, anon = SUPABASE_ANON_KEY) {
  return typeof url === 'string' && url.trim() !== '' && typeof anon === 'string' && anon.trim() !== ''
}

export function getAccountStatus() {
  return lastStatus
}

export function setAccountStatus(text) {
  lastStatus = text == null ? '' : String(text)
  if (typeof document === 'undefined') return
  const node = document.getElementById('cuenta-status')
  if (node) node.textContent = lastStatus
}

export function formatSyncError(err) {
  const msg = String(err?.message || err?.error_description || err || '')
  const lower = msg.toLowerCase()
  if (lower.includes('paused') || lower.includes('project is paused') || lower.includes('inactive')) {
    return 'El proyecto de Supabase está pausado. Reanudaló en el dashboard.'
  }
  if (
    lower.includes('invalid login')
    || lower.includes('invalid_credentials')
    || lower.includes('invalid login credentials')
    || lower.includes('wrong password')
  ) {
    return 'Correo o clave incorrectos.'
  }
  if (
    lower.includes('failed to fetch')
    || lower.includes('networkerror')
    || lower.includes('fetch failed')
    || err?.name === 'TypeError'
  ) {
    return 'Sin red. Los datos de este teléfono siguen.'
  }
  return msg || 'No se pudo sincronizar.'
}

/** Solo tests: sustituye el `import()` del CDN. */
export function setSdkImport(fn) {
  sdkImport = typeof fn === 'function' ? fn : () => import(SDK_URL)
  cachedClient = null
}

export async function getClient() {
  if (!hasPublicConfig()) return null
  if (cachedClient) return cachedClient
  const mod = await sdkImport()
  cachedClient = mod.createClient(SUPABASE_URL, SUPABASE_ANON_KEY)
  return cachedClient
}

function userIdFromKeys(keys) {
  const match = String(keys?.settings || '').match(/^getfit\.u\.([^.]+)\./)
  return match ? match[1] : null
}

function show(id, visible) {
  if (typeof document === 'undefined') return
  const node = document.getElementById(id)
  if (node) node.hidden = !visible
}

export function renderCuenta() {
  const configured = hasPublicConfig()
  show('cuenta-setup', !configured)
  show('cuenta-form', configured)
  const inSession = Boolean(signedInUser)
  show('cuenta-in', configured && !inSession)
  show('cuenta-up', configured && !inSession)
  show('cuenta-recover', configured && !inSession)
  show('cuenta-out', configured && inSession)
  show('cuenta-email', configured && !inSession)
  show('cuenta-pass', configured && !inSession)
  if (typeof document === 'undefined') return
  const email = document.getElementById('cuenta-email')
  if (email && inSession && signedInUser.email) email.value = signedInUser.email
}

async function upsertBlob(client, uid, blob) {
  return client.from('user_blobs').upsert({
    user_id: uid,
    updated_at_ms: blob.updatedAt,
    blob,
  })
}

export async function pullMergePush(storage, keys, client, session) {
  const uid = session?.user?.id
  if (!uid) return { ok: false, error: 'Sin sesión' }
  const { data, error } = await client
    .from('user_blobs')
    .select('blob, updated_at_ms')
    .eq('user_id', uid)
    .maybeSingle()
  if (error) {
    setAccountStatus(formatSyncError(error))
    return { ok: false, error }
  }
  const remote = data
    ? {
      ...(data.blob && typeof data.blob === 'object' && !Array.isArray(data.blob) ? data.blob : {}),
      updatedAt: Number(data.updated_at_ms),
    }
    : null
  const local = pickSyncBlob(storage, keys)
  const winner = mergeByUpdatedAt(local, remote)
  if (winner !== local) {
    applyBlob(storage, keys, winner)
    setAccountStatus('Datos actualizados desde la nube.')
    return { ok: true, applied: 'remote' }
  }
  const { error: upErr } = await upsertBlob(client, uid, local)
  if (upErr) {
    setAccountStatus(formatSyncError(upErr))
    return { ok: false, error: upErr }
  }
  setAccountStatus('Cuenta vinculada.')
  return { ok: true, applied: 'local' }
}

async function afterAuth(session, ctx, client) {
  signedInUser = session?.user || null
  if (ctx?.userId && session?.user?.id) {
    setCloudUid(ctx.storage, ctx.userId, session.user.id)
  }
  const c = client || await getClient()
  const result = await pullMergePush(ctx.storage, ctx.keys, c, session)
  renderCuenta()
  return result
}

export async function signIn(email, password, ctx, clientOverride) {
  try {
    const client = clientOverride || await getClient()
    if (!client) {
      setAccountStatus('Faltan la URL y la anon key de Supabase.')
      return { ok: false }
    }
    const { data, error } = await client.auth.signInWithPassword({
      email: String(email || '').trim(),
      password: String(password || ''),
    })
    if (error) {
      setAccountStatus(formatSyncError(error))
      return { ok: false, error }
    }
    return { ok: true, ...(await afterAuth(data.session, ctx, client)) }
  } catch (err) {
    setAccountStatus(formatSyncError(err))
    return { ok: false, error: err }
  }
}

export async function signUp(email, password, ctx, clientOverride) {
  try {
    const client = clientOverride || await getClient()
    if (!client) {
      setAccountStatus('Faltan la URL y la anon key de Supabase.')
      return { ok: false }
    }
    const { data, error } = await client.auth.signUp({
      email: String(email || '').trim(),
      password: String(password || ''),
    })
    if (error) {
      setAccountStatus(formatSyncError(error))
      return { ok: false, error }
    }
    if (!data.session) {
      setAccountStatus('Revisá el correo para confirmar la cuenta.')
      renderCuenta()
      return { ok: true, confirmEmail: true }
    }
    return { ok: true, ...(await afterAuth(data.session, ctx, client)) }
  } catch (err) {
    setAccountStatus(formatSyncError(err))
    return { ok: false, error: err }
  }
}

export async function signOut(clientOverride) {
  try {
    const client = clientOverride || await getClient()
    if (client) await client.auth.signOut()
    signedInUser = null
    setAccountStatus('Sesión cerrada. Los datos de este teléfono siguen.')
    renderCuenta()
    return { ok: true }
  } catch (err) {
    setAccountStatus(formatSyncError(err))
    return { ok: false, error: err }
  }
}

export async function recoverPassword(email, clientOverride) {
  try {
    const client = clientOverride || await getClient()
    if (!client) {
      setAccountStatus('Faltan la URL y la anon key de Supabase.')
      return { ok: false }
    }
    const { error } = await client.auth.resetPasswordForEmail(String(email || '').trim())
    if (error) {
      setAccountStatus(formatSyncError(error))
      return { ok: false, error }
    }
    setAccountStatus('Si el correo existe, vas a recibir el enlace para cambiar la clave.')
    return { ok: true }
  } catch (err) {
    setAccountStatus(formatSyncError(err))
    return { ok: false, error: err }
  }
}

export async function pushLocalBlob(storage, keys) {
  try {
    const client = await getClient()
    if (!client) return { ok: true, skipped: true }
    const { data: { session } } = await client.auth.getSession()
    if (!session?.user?.id) return { ok: true, skipped: true }
    const userId = userIdFromKeys(keys)
    const user = userId ? listUsers(storage).find((row) => row.id === userId) : null
    if (!user || user.cloudUid !== session.user.id) return { ok: true, skipped: true }
    const local = pickSyncBlob(storage, keys)
    const { error } = await upsertBlob(client, session.user.id, local)
    if (error) {
      setAccountStatus(formatSyncError(error))
      return { ok: false, error }
    }
    return { ok: true }
  } catch (err) {
    setAccountStatus(formatSyncError(err))
    return { ok: false, error: err }
  }
}

export async function bootCuenta(ctx, { onApplied } = {}) {
  try {
    renderCuenta()
    if (!hasPublicConfig()) return { ok: true, configured: false }
    const client = await getClient()
    if (!client) return { ok: true, configured: true }
    const { data: { session } } = await client.auth.getSession()
    if (!session?.user) {
      signedInUser = null
      renderCuenta()
      return { ok: true, configured: true }
    }
    signedInUser = session.user
    const result = await pullMergePush(ctx.storage, ctx.keys, client, session)
    renderCuenta()
    if (result.applied === 'remote') onApplied?.()
    return { ok: result.ok, configured: true, ...result }
  } catch (err) {
    setAccountStatus(formatSyncError(err))
    return { ok: false, error: err }
  }
}

onUpdatedAtBump((storage, keys) => {
  void pushLocalBlob(storage, keys)
})
