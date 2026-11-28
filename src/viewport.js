let viewportListening = false

/** 47 px solo si el iPhone instalado reporta env(top) en 0 y la vista ya ocupa la pantalla. */
export function topInsetFix({ standalone, envTopPx, innerHeight, screenHeight, isIPhone } = {}) {
  if (!standalone || !isIPhone || envTopPx !== 0) return 0
  if (typeof innerHeight !== 'number' || typeof screenHeight !== 'number') return 0
  if (!Number.isFinite(innerHeight) || !Number.isFinite(screenHeight)) return 0
  const gap = screenHeight - innerHeight
  if (!Number.isFinite(gap) || gap >= 4) return 0
  return 47
}

export function measureEnvTopPx(doc = typeof document === 'undefined' ? undefined : document) {
  const root = doc?.documentElement
  const view = doc?.defaultView
  if (!root || !view) return Number.NaN
  const probe = doc.createElement('div')
  probe.setAttribute('aria-hidden', 'true')
  probe.style.position = 'fixed'
  probe.style.left = '0'
  probe.style.top = '0'
  probe.style.width = '0'
  probe.style.boxSizing = 'content-box'
  probe.style.visibility = 'hidden'
  probe.style.pointerEvents = 'none'
  probe.style.paddingTop = 'env(safe-area-inset-top)'
  root.appendChild(probe)
  try {
    return Number.parseFloat(view.getComputedStyle(probe).paddingTop)
  } finally {
    probe.remove()
  }
}

function isStandalone() {
  return navigator.standalone === true
    || window.matchMedia('(display-mode: standalone)').matches
}

/**
 * Altura forzada por JS.
 * En standalone → null (CSS inset/100dvh; forzar px hace que el tabbar “suba” a los segundos).
 * En navegador → max(inner, visual) para cubrir el chrome.
 */
export function appFrameHeight({ standalone, innerHeight, visualHeight } = {}) {
  if (standalone) return null
  const candidates = [Number(innerHeight), Number(visualHeight)]
    .filter((value) => Number.isFinite(value) && value > 0)
  if (candidates.length === 0) return null
  return Math.round(Math.max(...candidates))
}

function clearFrameHeight() {
  const root = document.documentElement
  root.style.removeProperty('--app-height')
  if (document.body) {
    document.body.style.top = '0'
    document.body.style.height = ''
  }
  const app = document.getElementById('app')
  if (app) {
    app.style.top = ''
    app.style.left = ''
    app.style.right = ''
    app.style.bottom = ''
    app.style.height = ''
    app.style.width = ''
  }
}

function applyFrameHeight(height) {
  const root = document.documentElement
  root.style.setProperty('--app-height', `${height}px`)
  if (document.body) {
    document.body.style.top = '0'
    document.body.style.height = `${height}px`
  }
  const app = document.getElementById('app')
  if (app) {
    app.style.top = '0'
    app.style.height = `${height}px`
  }
}

export function applyViewport() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return
  const isIPhone = /iPhone/.test(navigator.userAgent || '')
  const standalone = isStandalone()
  const envTopPx = measureEnvTopPx(document)
  const vv = window.visualViewport
  const height = appFrameHeight({
    standalone,
    innerHeight: window.innerHeight,
    visualHeight: vv?.height,
  })
  const fix = topInsetFix({
    standalone,
    envTopPx,
    innerHeight: window.innerHeight,
    screenHeight: window.screen?.height,
    isIPhone,
  })
  document.documentElement.style.setProperty('--sat-fix', `${fix}px`)

  if (height == null) clearFrameHeight()
  else applyFrameHeight(height)

  if (!viewportListening) {
    viewportListening = true
    window.addEventListener('resize', applyViewport)
    window.addEventListener('orientationchange', applyViewport)
    window.addEventListener('pageshow', applyViewport)
    // Solo en Safari/Chrome con barra: el visualViewport cambia al mostrar/ocultar chrome.
    // En standalone no escuchamos vv (evita el salto del tabbar).
    if (!standalone && vv) vv.addEventListener('resize', applyViewport)
  }
}
