let viewportListening = false
/** Altura anclada en standalone: solo crece o se resetea al rotar; nunca baja con vv. */
let pinnedStandaloneHeight = null
let pinnedStandaloneWidth = null

const IPHONE_NOTCH_TOP = 47
const IPHONE_HOME_BOTTOM = 34

/**
 * Complemento de safe-area top en iPhone PWA: si env subdeclara (0 o &lt; notch)
 * y el webview parece a pantalla completa, sumamos hasta 47 pt.
 * Si el webview ya está claramente inset (gap &gt; 20), no sumamos (evitar doble padding).
 */
export function topInsetFix({ standalone, envTopPx, innerHeight, screenHeight, isIPhone } = {}) {
  if (!standalone || !isIPhone) return 0
  if (typeof innerHeight !== 'number' || typeof screenHeight !== 'number') return 0
  if (!Number.isFinite(innerHeight) || !Number.isFinite(screenHeight)) return 0
  const gap = screenHeight - innerHeight
  if (Number.isFinite(gap) && gap > 20) return 0
  const env = Number(envTopPx)
  const known = Number.isFinite(env) ? Math.max(0, env) : 0
  if (known >= IPHONE_NOTCH_TOP) return 0
  return IPHONE_NOTCH_TOP - known
}

/** Home indicator: si env(bottom) falta o es casi 0 en iPhone PWA, piso 34 pt. */
export function bottomInsetFix({ standalone, envBottomPx, isIPhone } = {}) {
  if (!standalone || !isIPhone) return 0
  const env = Number(envBottomPx)
  const known = Number.isFinite(env) ? Math.max(0, env) : 0
  if (known >= 20) return 0
  return IPHONE_HOME_BOTTOM - known
}

function measureEnvInsetPx(side, doc = typeof document === 'undefined' ? undefined : document) {
  const root = doc?.documentElement
  const view = doc?.defaultView
  if (!root || !view) return Number.NaN
  const prop = side === 'bottom' ? 'paddingBottom' : 'paddingTop'
  const env = side === 'bottom' ? 'env(safe-area-inset-bottom)' : 'env(safe-area-inset-top)'
  const probe = doc.createElement('div')
  probe.setAttribute('aria-hidden', 'true')
  probe.style.position = 'fixed'
  probe.style.left = '0'
  probe.style.top = '0'
  probe.style.width = '0'
  probe.style.boxSizing = 'content-box'
  probe.style.visibility = 'hidden'
  probe.style.pointerEvents = 'none'
  probe.style[prop] = env
  root.appendChild(probe)
  try {
    return Number.parseFloat(view.getComputedStyle(probe)[prop])
  } finally {
    probe.remove()
  }
}

export function measureEnvTopPx(doc = typeof document === 'undefined' ? undefined : document) {
  return measureEnvInsetPx('top', doc)
}

export function measureEnvBottomPx(doc = typeof document === 'undefined' ? undefined : document) {
  return measureEnvInsetPx('bottom', doc)
}

/**
 * Mide `100vh` / `100dvh` / `100lvh` / `100svh` con un probe real.
 * En PWA iOS, `vh`/`lvh` suelen ser la altura “grande”; `dvh` se encoge.
 */
export function measureCssViewportHeight(unit, doc = typeof document === 'undefined' ? undefined : document) {
  const root = doc?.documentElement
  if (!root || typeof unit !== 'string' || !/^(vh|dvh|lvh|svh)$/.test(unit)) return Number.NaN
  const probe = doc.createElement('div')
  probe.setAttribute('aria-hidden', 'true')
  probe.style.cssText = `position:fixed;top:0;left:0;width:0;height:100${unit};visibility:hidden;pointer-events:none`
  root.appendChild(probe)
  try {
    const height = probe.getBoundingClientRect().height
    return Number.isFinite(height) && height > 0 ? height : Number.NaN
  } finally {
    probe.remove()
  }
}

export function measureCssViewportHeights(doc = typeof document === 'undefined' ? undefined : document) {
  return {
    vh: measureCssViewportHeight('vh', doc),
    dvh: measureCssViewportHeight('dvh', doc),
    lvh: measureCssViewportHeight('lvh', doc),
    svh: measureCssViewportHeight('svh', doc),
  }
}

function isStandalone() {
  return navigator.standalone === true
    || window.matchMedia('(display-mode: standalone)').matches
}

/**
 * Firma del “dead band” de iOS con status-bar black-translucent:
 * screen − layout ≈ safe-area top (o ~47–62 pt).
 * Con status-bar `default` (envTopPx 0) no hay dead band inferior: el gap
 * screen−layout suele ser la barra de estado; no empujar el tabbar.
 */
export function iosDeadBandPx({ screenHeight, layoutHeight, envTopPx } = {}) {
  const screen = Number(screenHeight)
  const layout = Number(layoutHeight)
  if (!Number.isFinite(screen) || !Number.isFinite(layout) || layout <= 0) return 0
  const gap = screen - layout
  if (!(gap > 20)) return 0
  const sat = Number(envTopPx)
  if (Number.isFinite(sat) && sat > 0 && Math.abs(gap - sat) <= 12) return Math.round(gap)
  return 0
}

/**
 * Alto del marco en standalone.
 * Usa vh/lvh (el viewport CSS) y el pin. En iOS, si hay dead band, suma el screen.
 * En Android el screen incluye las barras del sistema que el webview ya recortó:
 * si vh/lvh/dvh coinciden y son menores que screen, no estirar (758, no 851).
 * `pinned` evita que un vv posterior encoja el marco.
 */
export function appFrameHeight({
  standalone,
  isAndroid = false,
  innerHeight,
  visualHeight,
  vhHeight,
  lvhHeight,
  dvhHeight,
  screenHeight,
  envTopPx,
  pinnedHeight = null,
} = {}) {
  const live = [Number(innerHeight), Number(visualHeight)]
    .filter((value) => Number.isFinite(value) && value > 0)
  // Android instalado: el marco es la vista visible. Sin vh/lvh/screen/pin,
  // el teclado (visual más chico) no encoge el marco.
  if (standalone && isAndroid) {
    if (live.length === 0) return null
    return Math.round(Math.max(...live))
  }
  if (!standalone) {
    if (live.length === 0) return null
    return Math.round(Math.max(...live))
  }

  const cssLarge = [Number(vhHeight), Number(lvhHeight)]
    .filter((value) => Number.isFinite(value) && value > 0)
  const cssDyn = [Number(dvhHeight)]
    .filter((value) => Number.isFinite(value) && value > 0)
  const layout = live.length ? Math.max(...live) : (cssDyn[0] || cssLarge[0] || 0)
  const dead = iosDeadBandPx({
    screenHeight,
    layoutHeight: layout,
    envTopPx,
  })
  const cssMax = cssLarge.reduce((max, value) => Math.max(max, value), 0)
  const screen = Number(screenHeight)
  const screenInWebview = Number.isFinite(screen)
    && screen > 0
    && (dead > 0 || cssMax <= 0 || screen <= cssMax + 1)
  const raw = [
    ...cssLarge,
    ...live,
    screenInWebview ? screen : null,
    dead > 0 ? layout + dead : null,
    Number(pinnedHeight),
  ].filter((value) => Number.isFinite(value) && value > 0)

  if (raw.length === 0) return null
  return Math.round(Math.max(...raw))
}

/** Solo tests / reset al rotar. */
export function resetPinnedStandaloneHeight() {
  pinnedStandaloneHeight = null
  pinnedStandaloneWidth = null
}

function clearFrameHeight() {
  const root = document.documentElement
  root.style.removeProperty('--app-height')
  root.style.removeProperty('--tabbar-shift')
  if (document.body) {
    document.body.style.removeProperty('top')
    document.body.style.removeProperty('height')
  }
  const app = document.getElementById('app')
  if (app) {
    app.style.removeProperty('top')
    app.style.removeProperty('left')
    app.style.removeProperty('right')
    app.style.removeProperty('bottom')
    app.style.removeProperty('height')
    app.style.removeProperty('width')
  }
}

function applyFrameHeight(height) {
  document.documentElement.style.setProperty('--app-height', `${height}px`)
}

function usableTop(value) {
  if (value == null || value === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

/**
 * Distancia en px desde el borde inferior del viewport hasta el punto más alto
 * entre el menú y el FAB. Entero ≥ 0; 0 si faltan datos o la distancia no es positiva.
 */
export function tabbarClearance({ viewportHeight, tabbarTop, fabTop } = {}) {
  const height = Number(viewportHeight)
  if (!Number.isFinite(height) || height <= 0) return 0
  const tops = [usableTop(tabbarTop), usableTop(fabTop)].filter((value) => value != null)
  if (tops.length === 0) return 0
  const distance = height - Math.min(...tops)
  if (!Number.isFinite(distance) || distance <= 0) return 0
  return Math.ceil(distance)
}

function measuredTop(el) {
  if (!el || typeof el.getBoundingClientRect !== 'function') return null
  let rect
  try {
    rect = el.getBoundingClientRect()
  } catch {
    return null
  }
  const height = Number(rect?.height)
  const top = Number(rect?.top)
  if (!Number.isFinite(height) || height <= 0) return null
  if (!Number.isFinite(top)) return null
  return top
}

let tabbarResizeObserved = false

function paintTabbarClear() {
  const root = typeof document === 'undefined' ? null : document.documentElement
  if (!root?.style?.setProperty) return
  const app = typeof document.getElementById === 'function' ? document.getElementById('app') : null
  const menuOff = app?.dataset?.tabs === '0'
  const px = menuOff
    ? 0
    : tabbarClearance({
      viewportHeight: typeof window === 'undefined' ? Number.NaN : window.innerHeight,
      tabbarTop: measuredTop(typeof document.querySelector === 'function' ? document.querySelector('.tabbar') : null),
      fabTop: measuredTop(typeof document.getElementById === 'function' ? document.getElementById('tab-play') : null),
    })
  root.style.setProperty('--tabbar-clear', `${px}px`)
}

function watchTabbarSize() {
  if (tabbarResizeObserved || typeof ResizeObserver !== 'function' || typeof document === 'undefined') return
  if (typeof document.querySelector !== 'function') return
  const tabbar = document.querySelector('.tabbar')
  if (!tabbar) return
  tabbarResizeObserved = true
  const observer = new ResizeObserver(() => {
    paintTabbarClear()
  })
  observer.observe(tabbar)
}

/** Recalcula `--tabbar-clear` tras cambiar `data-tabs` o el alto del menú. */
export function refreshTabbarClear() {
  paintTabbarClear()
  watchTabbarSize()
}

function keyboardOverlapPx(vv) {
  if (!vv || typeof window === 'undefined') return 0
  const gap = window.innerHeight - Number(vv.offsetTop) - Number(vv.height)
  if (!Number.isFinite(gap) || gap <= 0) return 0
  return Math.round(gap)
}

export function applyViewport() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return
  const isIPhone = /iPhone/.test(navigator.userAgent || '')
  const isAndroid = /Android/i.test(navigator.userAgent || '')
  const standalone = isStandalone()
  const envTopPx = measureEnvTopPx(document)
  const envBottomPx = measureEnvBottomPx(document)
  const vv = window.visualViewport
  const units = measureCssViewportHeights(document)
  const width = window.innerWidth

  if (standalone && pinnedStandaloneWidth != null && width !== pinnedStandaloneWidth) {
    resetPinnedStandaloneHeight()
  }

  let height = appFrameHeight({
    standalone,
    isAndroid,
    innerHeight: window.innerHeight,
    visualHeight: vv?.height,
    vhHeight: units.vh,
    lvhHeight: units.lvh,
    dvhHeight: units.dvh,
    screenHeight: window.screen?.height,
    envTopPx,
    pinnedHeight: standalone && !isAndroid ? pinnedStandaloneHeight : null,
  })

  if (standalone && !isAndroid && height != null) {
    // El teclado encoge visualViewport; el pin solo sube o se resetea al rotar.
    // En Android el marco no se ancla: es la vista visible.
    if (pinnedStandaloneHeight != null && width === pinnedStandaloneWidth) {
      height = Math.max(height, pinnedStandaloneHeight)
    }
    pinnedStandaloneHeight = height
    pinnedStandaloneWidth = width
  }

  const layout = Math.max(
    ...[window.innerHeight, vv?.height].filter((v) => Number.isFinite(v) && v > 0),
    0,
  )
  const dead = standalone
    ? iosDeadBandPx({
      screenHeight: window.screen?.height,
      layoutHeight: layout,
      envTopPx,
    })
    : 0

  const fix = topInsetFix({
    standalone,
    envTopPx,
    innerHeight: window.innerHeight,
    screenHeight: window.screen?.height,
    isIPhone,
  })
  const bottomFix = bottomInsetFix({
    standalone,
    envBottomPx,
    isIPhone,
  })
  document.documentElement.style.setProperty('--sat-fix', `${fix}px`)
  document.documentElement.style.setProperty('--sab-fix', `${bottomFix}px`)
  document.documentElement.style.setProperty('--tabbar-shift', dead > 0 ? `${dead}px` : '0px')
  document.documentElement.style.setProperty('--kb', `${keyboardOverlapPx(vv)}px`)
  refreshTabbarClear()
  document.documentElement.dataset.vvh = String(Math.round(units.vh) || '')
  document.documentElement.dataset.vdvh = String(Math.round(units.dvh) || '')
  document.documentElement.dataset.vlvh = String(Math.round(units.lvh) || '')
  document.documentElement.dataset.deadBand = String(dead || 0)

  if (!standalone) {
    resetPinnedStandaloneHeight()
    if (height == null) clearFrameHeight()
    else applyFrameHeight(height)
  } else if (height != null) {
    applyFrameHeight(height)
  }

  if (!viewportListening) {
    viewportListening = true
    window.addEventListener('resize', applyViewport)
    window.addEventListener('orientationchange', () => {
      resetPinnedStandaloneHeight()
      applyViewport()
    })
    window.addEventListener('pageshow', applyViewport)
    // En standalone solo reaccionamos a vv para actualizar --tabbar-shift / pin hacia ARRIBA.
    if (vv) {
      vv.addEventListener('resize', applyViewport)
      vv.addEventListener('scroll', applyViewport)
    }
  }
}
