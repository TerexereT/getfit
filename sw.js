const CACHE = 'getfit-v90'

const APP_SHELL = [
  './',
  './index.html',
  './styles.css',
  './fonts/sora-latin.woff2',
  './fonts/sora-latin-ext.woff2',
  './manifest.webmanifest',
  './src/app.js',
  './src/appState.js',
  './src/audio.js',
  './src/busy.js',
  './src/calendar.js',
  './src/config.js',
  './src/cues.js',
  './src/device.js',
  './src/diag.js',
  './src/bugReport.js',
  './src/exerciseApi.js',
  './src/exerciseCache.js',
  './src/exerciseCatalog.js',
  './src/exerciseMatch.js',
  './src/exerciseHelp.js',
  './src/exerciseLibrary.js',
  './src/exerciseQuota.js',
  './src/format.js',
  './src/history.js',
  './src/install.js',
  './src/plan.js',
  './src/progression.js',
  './src/reminders.js',
  './src/routine.js',
  './src/routineConfig.js',
  './src/schedule.js',
  './src/session.js',
  './src/spoterSession.js',
  './src/strength.js',
  './src/store.js',
  './src/supabase.public.js',
  './src/supabaseClient.js',
  './src/sync.js',
  './src/update.js',
  './src/users.js',
  './src/onboarding.js',
  './src/outing.js',
  './src/viewport.js',
  './src/wav.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
]

function shellRequests() {
  // cache:'reload' evita que iOS precachee HTML/JS viejos del HTTP cache.
  return APP_SHELL.map((path) => new Request(path, { cache: 'reload' }))
}

function isServiceWorkerScript(url) {
  return url.pathname.endsWith('/sw.js') || url.pathname.endsWith('/sw.js/')
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(shellRequests()))
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
      .then(() => self.clients.matchAll({ type: 'window' }))
      .then((clients) => {
        for (const client of clients) {
          client.postMessage({ type: 'CACHE_UPDATED', cache: CACHE })
        }
      }),
  )
})

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  // Nunca cachear sw.js: "Buscar actualización" en la PWA de iOS lo necesita fresco.
  if (isServiceWorkerScript(url)) {
    event.respondWith(fetch(request, { cache: 'no-store' }))
    return
  }
  event.respondWith(fromCacheThenNetwork(request))
})

function isDocumentRequest(request) {
  if (request.mode === 'navigate') return true
  const accept = request.headers.get('accept') || ''
  return accept.includes('text/html')
}

async function putInCache(request, response) {
  if (!response.ok) return
  try {
    const cache = await caches.open(CACHE)
    await cache.put(request.url, response.clone())
  } catch { /* la respuesta de red se entrega igual */ }
}

async function fromNetworkFirst(request) {
  try {
    const response = await fetch(request)
    await putInCache(request, response)
    return response
  } catch {
    const cached = await caches.match(request)
    if (cached) return cached
    if (request.mode === 'navigate') {
      const shell = await caches.match('./index.html')
      if (shell) return shell
    }
    return Response.error()
  }
}

async function fromCacheThenNetwork(request) {
  if (isDocumentRequest(request)) return fromNetworkFirst(request)
  const cached = await caches.match(request)
  if (cached) return cached
  try {
    const response = await fetch(request)
    await putInCache(request, response)
    return response
  } catch {
    if (request.mode === 'navigate') {
      const shell = await caches.match('./index.html')
      if (shell) return shell
    }
    return Response.error()
  }
}

self.addEventListener('message', (event) => {
  const data = event.data
  if (!data || data.type !== 'SKIP_WAITING') return
  event.waitUntil(self.skipWaiting())
})
