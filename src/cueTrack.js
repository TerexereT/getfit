import { cueTones } from './cues.js'
import { encodeWav } from './wav.js'

const ATTACK_S = 0.008
const RELEASE_S = 0.02
const MAX_MS = 60 * 60 * 1000
const SILENCE = 128

function sampleRateOf(value) {
  const rate = Number(value)
  if (!Number.isFinite(rate) || rate <= 0) return 8000
  return Math.round(rate)
}

function volumeOf(value) {
  const volume = Number(value)
  if (!Number.isFinite(volume)) return 1
  return Math.min(1, Math.max(0, volume))
}

function envelopeAt(t, dur) {
  if (t < 0 || t >= dur) return 0
  const attack = Math.min(ATTACK_S, dur / 3)
  const release = Math.min(RELEASE_S, dur / 3)
  const holdUntil = Math.max(attack, dur - release)
  if (t < attack) return attack === 0 ? 1 : t / attack
  if (t < holdUntil) return 1
  const span = dur - holdUntil
  if (span <= 0) return 1
  return (dur - t) / span
}

function durationMsOf(fromMs, toMs) {
  const from = Number(fromMs)
  const to = Number(toMs)
  const start = Number.isFinite(from) ? from : 0
  const end = Number.isFinite(to) ? to : start
  return Math.min(MAX_MS, Math.max(0, end - start))
}

function addTone(pcm, startIndex, freq, durSec, rate, amp) {
  const n = Math.round(durSec * rate)
  for (let i = 0; i < n; i++) {
    const idx = startIndex + i
    if (idx < 0 || idx >= pcm.length) continue
    const local = i / rate
    const wave = Math.sin(2 * Math.PI * freq * local) * envelopeAt(local, durSec) * amp
    const current = (pcm[idx] - SILENCE) / 127
    const mixed = Math.max(-1, Math.min(1, current + wave))
    pcm[idx] = Math.round(SILENCE + mixed * 127)
  }
}

/**
 * Pista WAV PCM 8 bit mono con los pitidos del cardio, lista para un <audio>.
 * Silencio = 128. Recorta a 60 min. Puro: no toca el DOM ni el reloj.
 */
export function renderCueTrack(cues, { fromMs, toMs, volume, sampleRate = 8000 } = {}) {
  const rate = sampleRateOf(sampleRate)
  const amp = volumeOf(volume)
  const from = Number.isFinite(Number(fromMs)) ? Number(fromMs) : 0
  const durationMs = durationMsOf(from, toMs)
  const count = Math.max(1, Math.round((durationMs / 1000) * rate))
  const pcm = new Uint8Array(count)
  pcm.fill(SILENCE)
  const list = Array.isArray(cues) ? cues : []
  for (const cue of list) {
    const atMs = Number(cue?.atMs) - from
    if (!Number.isFinite(atMs) || atMs < 0 || atMs >= durationMs) continue
    const startIndex = Math.round((atMs / 1000) * rate)
    const tones = cueTones(cue.type)
    for (const tone of tones) {
      const toneAt = startIndex + Math.round((tone.offsetMs / 1000) * rate)
      addTone(pcm, toneAt, tone.freq, tone.durMs / 1000, rate, amp)
    }
  }
  return encodeWav(pcm, rate, 8)
}
