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
  const fix = topInsetFix({
    standalone,
    envTopPx,
    innerHeight: window.innerHeight,
    screenHeight: window.screen?.height,
    isIPhone,
  })
  document.documentElement.style.setProperty('--sat-fix', `${fix}px`)
  if (!viewportListening) {
    viewportListening = true
    window.addEventListener('resize', applyViewport)
    window.addEventListener('orientationchange', applyViewport)
    window.addEventListener('pageshow', applyViewport)
  }
}
