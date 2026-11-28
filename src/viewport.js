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

export function applyViewport() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return
  const isIPhone = /iPhone/.test(navigator.userAgent || '')
  const standalone = navigator.standalone === true
    || window.matchMedia('(display-mode: standalone)').matches
  const envTopPx = measureEnvTopPx(document)
  const vv = window.visualViewport
  const height = Math.round(vv?.height || window.innerHeight || 0)
  const offsetTop = Math.round(vv?.offsetTop || 0)
  const fix = topInsetFix({
    standalone,
    envTopPx,
    innerHeight: height,
    screenHeight: window.screen?.height,
    isIPhone,
  })
  const root = document.documentElement
  root.style.setProperty('--sat-fix', `${fix}px`)
  // Altura visible real: evita el hueco del chrome inferior del navegador.
  if (height > 0) root.style.setProperty('--app-height', `${height}px`)
  if (document.body) {
    document.body.style.top = offsetTop ? `${offsetTop}px` : '0'
  }
  const app = document.getElementById('app')
  if (app) {
    app.style.height = height > 0 ? `${height}px` : ''
    app.style.top = offsetTop ? `${offsetTop}px` : '0'
  }
  if (!viewportListening) {
    viewportListening = true
    window.addEventListener('resize', applyViewport)
    window.addEventListener('orientationchange', applyViewport)
    window.addEventListener('pageshow', applyViewport)
    if (vv) {
      vv.addEventListener('resize', applyViewport)
      vv.addEventListener('scroll', applyViewport)
    }
  }
}
