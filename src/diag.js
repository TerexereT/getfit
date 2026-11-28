const ABSENT = '—'

const AUDIO_KEYS = ['engine', 'ctxState', 'sampleRate', 'sessionType', 'lastError', 'lastCueAt']
const CAPABILITY_KEYS = ['audioSession', 'wakeLock', 'vibrate']

function absent(value) {
  return value == null || value === '' || (typeof value === 'number' && !Number.isFinite(value))
}

function cell(value) {
  if (absent(value)) return ABSENT
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  return String(value)
}

function num(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  if (Number.isInteger(value)) return String(value)
  return String(Math.round(value * 1000) / 1000)
}

function pair(width, height) {
  const w = num(width)
  const h = num(height)
  if (w == null || h == null) return ABSENT
  return `${w}×${h}`
}

function fields(obj, keys) {
  if (!obj || typeof obj !== 'object') return ABSENT
  const extra = Object.keys(obj).filter((key) => !keys.includes(key))
  return [...keys, ...extra].map((key) => `${key}=${cell(obj[key])}`).join(' ')
}

function screenValue(screen) {
  if (typeof screen === 'string') return cell(screen)
  if (!screen || typeof screen !== 'object') return ABSENT
  return pair(screen.width, screen.height)
}

function viewportValue(viewport) {
  if (typeof viewport === 'string') return cell(viewport)
  if (!viewport || typeof viewport !== 'object') return ABSENT
  const size = pair(viewport.width, viewport.height)
  if (size === ABSENT) return ABSENT
  const parts = [size]
  const scale = num(viewport.scale)
  const offsetTop = num(viewport.offsetTop)
  if (scale != null) parts.push(`scale=${scale}`)
  if (offsetTop != null) parts.push(`offsetTop=${offsetTop}`)
  return parts.join(' ')
}

function cssViewportValue(units) {
  if (typeof units === 'string') return cell(units)
  if (!units || typeof units !== 'object') return ABSENT
  const parts = ['vh', 'dvh', 'lvh', 'svh']
    .map((key) => {
      const value = num(units[key])
      return value == null ? null : `${key}=${value}`
    })
    .filter(Boolean)
  return parts.length ? parts.join(' ') : ABSENT
}

function rectValue(rect) {
  if (!rect || typeof rect !== 'object') return ABSENT
  const x = num(rect.x ?? rect.left)
  const y = num(rect.y ?? rect.top)
  const w = num(rect.width)
  const h = num(rect.height)
  if (x == null || y == null || w == null || h == null) return ABSENT
  return `${x},${y},${w},${h}`
}

function line(key, value) {
  return `${key}: ${value}`
}

export function buildReport(snap) {
  const data = snap && typeof snap === 'object' ? snap : {}
  const lines = [
    line('ua', cell(data.ua)),
    line('standalone', cell(data.standalone)),
    line('display-mode', cell(data.displayMode ?? data['display-mode'])),
    line('innerWidth×innerHeight', pair(data.innerWidth, data.innerHeight)),
    line('screen', screenValue(data.screen)),
    line('devicePixelRatio', num(data.devicePixelRatio) ?? ABSENT),
    line('visualViewport', viewportValue(data.visualViewport)),
    line('envTopPx', num(data.envTopPx) ?? ABSENT),
    line('--sat-fix', cell(data.satFix ?? data['--sat-fix'])),
    line('cssViewport', cssViewportValue(data.cssViewport)),
    line('--app-height', cell(data.appHeight ?? data['--app-height'])),
    line('audio', fields(data.audio, AUDIO_KEYS)),
    line('capabilities', fields(data.capabilities, CAPABILITY_KEYS)),
    line('engine', cell(data.engine)),
    line('cache', cell(data.cache)),
  ]
  const probes = Array.isArray(data.modalProbe) ? data.modalProbe : null
  if (!probes || probes.length === 0) {
    lines.push(line('modalProbe', ABSENT))
  } else {
    for (const probe of probes) {
      const item = probe && typeof probe === 'object' ? probe : {}
      lines.push(`modalProbe: ${cell(item.id)} rect=${rectValue(item.rect)} visible=${cell(item.visible)}`)
    }
  }
  return lines.join('\n')
}
