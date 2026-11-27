import { planCues } from './schedule.js'

const TONE_MS = 120
const GAP_MS = 40
const ATTACK_S = 0.008
const RELEASE_S = 0.02
const WINDOW_MS = 1500
const LATE_MS = 300

let ctx = null
let master = null
let volume = 1
const stateListeners = new Set()
const activeNodes = new Set()
let cueList = []
const scheduledIds = new Set()

function applySessionType(mode) {
  const session = globalThis.navigator?.audioSession
  if (!session) return
  if (mode === 'ambient' || mode === 'transient') session.type = mode
}

function playSilence() {
  if (!ctx) return
  const buffer = ctx.createBuffer(1, 1, ctx.sampleRate)
  const source = ctx.createBufferSource()
  source.buffer = buffer
  source.connect(ctx.destination)
  source.start(0)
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

/**
 * Fija audioSession antes de crear o reanudar el contexto.
 * No lanza si audioSession no existe.
 */
export function initAudio({ mode } = {}) {
  try {
    applySessionType(mode)
    const AudioCtx = globalThis.AudioContext || globalThis.webkitAudioContext
    if (typeof AudioCtx !== 'function') return Promise.resolve()
    if (!ctx || ctx.state === 'closed') {
      ctx = new AudioCtx()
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
    const pending = ctx.resume()
    playSilence()
    return Promise.resolve(pending).catch(() => {})
  } catch {
    return Promise.resolve()
  }
}

export function playCue(type, atCtxTime) {
  if (!ctx || !master) return
  const start = atCtxTime ?? ctx.currentTime
  const duration = TONE_MS / 1000
  const gap = GAP_MS / 1000
  if (type === 'tick') {
    scheduleTone(880, start, duration)
    return
  }
  if (type === 'toJog') {
    scheduleTone(660, start, duration)
    scheduleTone(990, start + duration + gap, duration)
    return
  }
  if (type === 'toWalk') {
    scheduleTone(990, start, duration)
    scheduleTone(660, start + duration + gap, duration)
    return
  }
  if (type === 'toCooldown' || type === 'end') {
    scheduleTone(660, start, duration)
    scheduleTone(880, start + duration + gap, duration)
    scheduleTone(990, start + 2 * (duration + gap), duration)
  }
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
}

export function testSound() {
  if (!ctx) return
  playCue('tick', ctx.currentTime)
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
    if (!ctx) return
    for (const { cue, delayMs } of toSchedule) {
      scheduledIds.add(cue.id)
      const when = ctx.currentTime + Math.max(0, delayMs) / 1000
      playCue(cue.type, when)
    }
  },
}
