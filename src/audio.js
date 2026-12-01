import { planCues } from './schedule.js'
import { cueTones } from './cues.js'
import { cueWav } from './wav.js'

const ATTACK_S = 0.008
const RELEASE_S = 0.02
const WINDOW_MS = 1500
const LATE_MS = 300
const RESUME_MS = 1500

let ctx = null
let master = null
let volume = 1
let engine = 'webaudio'
let mediaEl = null
let lastError = null
let lastCueAt = null
let appliedSession = null
const stateListeners = new Set()
const activeNodes = new Set()
const mediaTimers = new Set()
const blobCache = new Map()
let cueList = []
const scheduledIds = new Set()

function isSessionMode(mode) {
  return mode === 'playback' || mode === 'ambient' || mode === 'transient'
}

function applySessionType(mode) {
  if (isSessionMode(mode)) appliedSession = mode
  const session = globalThis.navigator?.audioSession
  if (!session) return
  if (isSessionMode(mode)) session.type = mode
}

function currentSessionType() {
  const live = globalThis.navigator?.audioSession?.type
  if (isSessionMode(live)) return live
  return appliedSession
}

function errorName(err) {
  if (err && typeof err.name === 'string' && err.name && err.name !== 'Error') return err.name
  return 'sin audio'
}

function cap(promise, ms, background = false) {
  return new Promise((resolve) => {
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      resolve('timeout')
    }, ms)
    if (background && typeof timer.unref === 'function') timer.unref()
    Promise.resolve(promise).then(
      () => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve('ok')
      },
      () => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve('fail')
      },
    )
  })
}

function bytesToUrl(bytes, key) {
  const cached = blobCache.get(key)
  if (cached) return cached
  let url
  try {
    const blob = new Blob([bytes], { type: 'audio/wav' })
    if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
      throw new Error('sin blob url')
    }
    url = URL.createObjectURL(blob)
  } catch {
    let binary = ''
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i])
    url = `data:audio/wav;base64,${btoa(binary)}`
  }
  blobCache.set(key, url)
  return url
}

function bindContext(created) {
  ctx = created
  master = ctx.createGain()
  master.gain.value = volume
  master.connect(ctx.destination)
  ctx.addEventListener('statechange', () => {
    const state = ctx.state
    for (const cb of stateListeners) {
      try { cb(state) } catch { /* un oyente no puede romper el audio */ }
    }
  })
}

function ensureMedia() {
  if (mediaEl) return true
  if (typeof globalThis.Audio !== 'function') return false
  try {
    mediaEl = new globalThis.Audio()
  } catch {
    mediaEl = null
    return false
  }
  return true
}

function playElement(url, markCue) {
  if (!mediaEl) return Promise.resolve(false)
  try {
    mediaEl.src = url
    const pending = mediaEl.play()
    if (markCue) lastCueAt = Date.now()
    return Promise.resolve(pending).then(
      () => {
        lastError = null
        return true
      },
      (err) => {
        lastError = errorName(err)
        return false
      },
    )
  } catch (err) {
    lastError = errorName(err)
    return Promise.resolve(false)
  }
}

function startSilentMedia() {
  if (!ensureMedia()) {
    lastError = 'sin audio'
    return Promise.resolve(false)
  }
  return playElement(bytesToUrl(cueWav('tick', { volume: 0 }), 'silence'), false)
}

function playSilence() {
  if (!ctx) return
  try {
    const buffer = ctx.createBuffer(1, 1, ctx.sampleRate)
    const source = ctx.createBufferSource()
    source.buffer = buffer
    // Por master: conectar al destination directo puede empujar la sesión
    // fuera de ambient y pausar Spotify al reanudar.
    if (master) source.connect(master)
    else source.connect(ctx.destination)
    source.start(0)
  } catch { /* el silencio no puede romper el desbloqueo */ }
}

function scheduleTone(freq, start, durationSec) {
  const osc = ctx.createOscillator()
  const gain = ctx.createGain()
  const attack = Math.min(ATTACK_S, durationSec / 3)
  const release = Math.min(RELEASE_S, durationSec / 3)
  const holdUntil = Math.max(start + attack, start + durationSec - release)
  osc.type = 'sine'
  osc.frequency.setValueAtTime(freq, start)
  gain.gain.setValueAtTime(0, start)
  gain.gain.linearRampToValueAtTime(1, start + attack)
  gain.gain.linearRampToValueAtTime(1, holdUntil)
  gain.gain.linearRampToValueAtTime(0, start + durationSec)
  osc.connect(gain)
  gain.connect(master)
  osc.start(start)
  osc.stop(start + durationSec + 0.02)
  activeNodes.add(osc)
  osc.onended = () => activeNodes.delete(osc)
}

function statusResult(ok, error) {
  const status = getAudioStatus()
  return {
    ok,
    engine: status.engine,
    ctxState: status.ctxState,
    sessionType: status.sessionType,
    error: ok ? null : error,
  }
}

/**
 * Desbloquea el audio dentro del gesto.
 * Estándar: el contexto tiene que llegar a running (tope 1500 ms).
 * Alternativo: ok lo decide el play() del WAV silencioso. Si hay AudioContext
 * se reanuda igual, en segundo plano y con el mismo tope, sin vetar ok.
 * No lanza si audioSession, AudioContext o Audio no existen.
 */
export async function unlockAudio({ mode, engine: requested, soft } = {}) {
  if (requested !== undefined) engine = requested === 'media' ? 'media' : 'webaudio'
  // Mezclar: forzar ambient antes de tocar el contexto. Sin tipo, iOS toma
  // el foco y pausa Spotify al resume del gesto (p. ej. desbloquear UI).
  const sessionMode = isSessionMode(mode) ? mode : 'ambient'
  try {
    applySessionType(sessionMode)
    const AudioCtx = globalThis.AudioContext || globalThis.webkitAudioContext
    const hasCtx = typeof AudioCtx === 'function'
    const hasAudio = typeof globalThis.Audio === 'function' || mediaEl != null
    if (!hasCtx && !hasAudio) {
      lastError = 'sin audio'
      return statusResult(false, 'sin audio')
    }
    if (engine !== 'media' && !hasCtx) {
      lastError = 'sin audio'
      return statusResult(false, 'sin audio')
    }
    if (engine === 'media' && !hasAudio) {
      lastError = 'sin audio'
      return statusResult(false, 'sin audio')
    }

    let resumeWait = null
    if (hasCtx) {
      try {
        const created = !ctx || ctx.state === 'closed'
        if (created) bindContext(new AudioCtx())
        applySessionType(sessionMode)
        const resumePromise = ctx.resume()
        // soft + Mezclar: solo resume, sin WAV/silencio que dispute el foco.
        if (!(soft && sessionMode === 'ambient' && !created)) playSilence()
        if (engine === 'media') void cap(resumePromise, RESUME_MS, true)
        else resumeWait = cap(resumePromise, RESUME_MS)
      } catch {
        if (engine !== 'media') {
          lastError = 'sin audio'
          return statusResult(false, 'sin audio')
        }
      }
    }

    if (engine === 'media') {
      // soft ambient: no re-play del <audio> silencioso (pausa Spotify).
      if (soft && sessionMode === 'ambient' && mediaEl && !lastError) {
        lastError = null
        return statusResult(true, null)
      }
      const mediaOk = await startSilentMedia()
      if (!mediaOk) return statusResult(false, lastError || 'sin audio')
      lastError = null
      return statusResult(true, null)
    }

    const resumeState = await resumeWait
    const state = ctx?.state
    if (resumeState !== 'ok' || state !== 'running') {
      const error = `contexto ${state}`
      lastError = error
      return statusResult(false, error)
    }
    lastError = null
    return statusResult(true, null)
  } catch {
    lastError = 'sin audio'
    return statusResult(false, 'sin audio')
  }
}

/** Alias de unlockAudio. Sigue disponible para quien ya llamaba initAudio; sin audioSession no lanza. */
export function initAudio(options) {
  return unlockAudio(options)
}

export function playCue(type, atCtxTime) {
  // Reafirmar el tipo: un <audio> del motor Alternativo tiende a subir a playback
  // y cortar Spotify si la sesión quedó en auto. Sin modo previo, ambient.
  applySessionType(isSessionMode(appliedSession) ? appliedSession : 'ambient')
  if (engine === 'media') {
    playCueMedia(type, 0)
    return
  }
  if (!ctx || !master || ctx.state !== 'running') {
    lastError = `contexto ${ctx?.state ?? 'closed'}`
    return
  }
  const start = atCtxTime ?? ctx.currentTime
  const tones = cueTones(type)
  for (const tone of tones) {
    scheduleTone(tone.freq, start + tone.offsetMs / 1000, tone.durMs / 1000)
  }
  if (tones.length === 0) return
  lastCueAt = Date.now()
  lastError = null
}

function playCueMedia(type, delayMs) {
  const run = () => {
    if (!ensureMedia()) {
      lastError = 'sin audio'
      return
    }
    playElement(bytesToUrl(cueWav(type, { volume }), `${type}@${volume}`), true)
  }
  const delay = Math.max(0, Number(delayMs) || 0)
  if (delay <= 0) {
    run()
    return
  }
  const timer = setTimeout(() => {
    mediaTimers.delete(timer)
    run()
  }, delay)
  mediaTimers.add(timer)
}

export function setVolume(value) {
  const next = Number(value)
  volume = Math.min(1, Math.max(0, Number.isFinite(next) ? next : 0))
  if (master) master.gain.value = volume
}

export function onStateChange(cb) {
  stateListeners.add(cb)
  return () => stateListeners.delete(cb)
}

export function cancelAll() {
  for (const osc of activeNodes) {
    try { osc.stop() } catch { /* ya estaba parado */ }
  }
  activeNodes.clear()
  scheduledIds.clear()
  for (const timer of mediaTimers) clearTimeout(timer)
  mediaTimers.clear()
  if (mediaEl) {
    try { mediaEl.pause() } catch { /* ya estaba parado */ }
    try { mediaEl.currentTime = 0 } catch { /* sin posición */ }
  }
}

export async function testSound(options) {
  const result = await unlockAudio(options && typeof options === 'object' ? options : {})
  if (!result.ok) return { ...getAudioStatus(), ok: false, error: result.error }
  if (engine === 'media') {
    if (!ensureMedia()) {
      lastError = 'sin audio'
      return { ...getAudioStatus(), ok: false, error: 'sin audio' }
    }
    const played = await playElement(bytesToUrl(cueWav('toJog', { volume }), `toJog@${volume}`), true)
    return {
      ...getAudioStatus(),
      ok: played,
      error: played ? null : (lastError || 'sin audio'),
    }
  }
  playCue('toJog', ctx ? ctx.currentTime : 0)
  return { ...getAudioStatus(), ok: true, error: null }
}

export function getAudioStatus() {
  return {
    engine,
    ctxState: ctx?.state ?? null,
    sampleRate: ctx?.sampleRate ?? null,
    sessionType: currentSessionType(),
    lastError,
    lastCueAt,
  }
}

export function setEngine(next) {
  engine = next === 'media' ? 'media' : 'webaudio'
}

export const scheduler = {
  setCues(cues) {
    cueList = Array.isArray(cues) ? cues : []
    scheduledIds.clear()
  },
  tick(elapsedMs) {
    const { toSchedule, expired } = planCues(cueList, elapsedMs, scheduledIds, {
      windowMs: WINDOW_MS,
      lateMs: LATE_MS,
    })
    for (const id of expired) scheduledIds.add(id)
    for (const { cue, delayMs } of toSchedule) {
      const delay = Math.max(0, Number(delayMs) || 0)
      if (engine === 'media') {
        if (!mediaEl && typeof globalThis.Audio !== 'function') {
          lastError = 'sin audio'
          continue
        }
        scheduledIds.add(cue.id)
        playCueMedia(cue.type, delay)
        continue
      }
      if (!ctx || ctx.state !== 'running') {
        lastError = `contexto ${ctx?.state ?? 'closed'}`
        continue
      }
      scheduledIds.add(cue.id)
      playCue(cue.type, ctx.currentTime + delay / 1000)
    }
  },
}
