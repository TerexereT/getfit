import { cueTones } from './cues.js'

const ATTACK_S = 0.008
const RELEASE_S = 0.02

function sampleRateOf(value) {
  const rate = Number(value)
  if (!Number.isFinite(rate) || rate <= 0) return 22050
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

function writeStr(view, offset, text) {
  for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i))
}

export function encodeWav(samples, sampleRate, bits = 16) {
  const bitsPerSample = bits === 8 ? 8 : 16
  const bytesPerSample = bitsPerSample / 8
  const dataBytes = samples.length * bytesPerSample
  const buffer = new ArrayBuffer(44 + dataBytes)
  const view = new DataView(buffer)
  writeStr(view, 0, 'RIFF')
  view.setUint32(4, 36 + dataBytes, true)
  writeStr(view, 8, 'WAVE')
  writeStr(view, 12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * bytesPerSample, true)
  view.setUint16(32, bytesPerSample, true)
  view.setUint16(34, bitsPerSample, true)
  writeStr(view, 36, 'data')
  view.setUint32(40, dataBytes, true)
  let offset = 44
  if (bitsPerSample === 8) {
    for (let i = 0; i < samples.length; i++) {
      view.setUint8(offset, samples[i])
      offset += 1
    }
  } else {
    for (let i = 0; i < samples.length; i++) {
      view.setInt16(offset, samples[i], true)
      offset += 2
    }
  }
  return new Uint8Array(buffer)
}

/** WAV PCM16 mono. La amplitud va horneada: iOS ignora HTMLMediaElement.volume. */
export function cueWav(type, { volume, sampleRate = 22050 } = {}) {
  const rate = sampleRateOf(sampleRate)
  const amp = volumeOf(volume)
  const tones = cueTones(type).map((item) => ({
    freq: item.freq,
    offsetSec: item.offsetMs / 1000,
    durSec: item.durMs / 1000,
  }))
  const totalSec = tones.reduce((max, item) => Math.max(max, item.offsetSec + item.durSec), 0)
  const count = Math.round(totalSec * rate)
  const samples = new Int16Array(count)
  for (let i = 0; i < count; i++) {
    const t = i / rate
    let wave = 0
    for (const tone of tones) {
      const local = t - tone.offsetSec
      if (local < 0 || local >= tone.durSec) continue
      wave += Math.sin(2 * Math.PI * tone.freq * local) * envelopeAt(local, tone.durSec)
    }
    const clamped = Math.max(-1, Math.min(1, wave * amp))
    samples[i] = Math.round(clamped * 32767)
  }
  return encodeWav(samples, rate)
}
