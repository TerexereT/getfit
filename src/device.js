let sentinel = null
let active = false
let onFail = null
let listening = false

function nav() {
  return typeof navigator === 'undefined' ? undefined : navigator
}

function doc() {
  return typeof document === 'undefined' ? undefined : document
}

async function acquire() {
  if (!active) return
  const wakeLock = nav()?.wakeLock
  if (!wakeLock || typeof wakeLock.request !== 'function') return
  try {
    sentinel = await wakeLock.request('screen')
    sentinel.addEventListener?.('release', () => {
      sentinel = null
    })
  } catch {
    sentinel = null
    if (typeof onFail === 'function') onFail()
  }
}

function onVisibility() {
  const current = doc()
  if (!current) return
  if (current.visibilityState === 'visible' && active) acquire()
}

function listen() {
  const current = doc()
  if (!current || listening) return
  current.addEventListener('visibilitychange', onVisibility)
  listening = true
}

/** options.onFail se llama solo si request() rechaza. */
export function requestWakeLock(options = {}) {
  if (typeof options.onFail === 'function') onFail = options.onFail
  active = true
  listen()
  return acquire()
}

/** Pide y suelta un wake lock de prueba sin tocar active/onFail de la sesión. */
export async function probeWakeLock() {
  const wakeLock = nav()?.wakeLock
  if (!wakeLock || typeof wakeLock.request !== 'function') return 'unsupported'
  try {
    const lock = await wakeLock.request('screen')
    if (lock && typeof lock.release === 'function') await lock.release()
    return 'granted'
  } catch {
    return 'denied'
  }
}

export function releaseWakeLock() {
  active = false
  const current = sentinel
  sentinel = null
  if (current && typeof current.release === 'function') return current.release()
  return Promise.resolve()
}

export function vibrate(pattern) {
  const vibrateFn = nav()?.vibrate
  if (typeof vibrateFn !== 'function') return false
  return vibrateFn.call(nav(), pattern)
}

export function capabilities() {
  const current = nav()
  return {
    audioSession: current?.audioSession != null,
    wakeLock: typeof current?.wakeLock?.request === 'function',
    vibrate: typeof current?.vibrate === 'function',
  }
}
