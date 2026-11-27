import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cueWav } from '../src/wav.js'

function ascii(wav, start, end) {
  return String.fromCharCode(...wav.subarray(start, end))
}

function viewOf(wav) {
  return new DataView(wav.buffer, wav.byteOffset, wav.byteLength)
}

function peakOf(wav) {
  const view = viewOf(wav)
  let peak = 0
  for (let i = 44; i + 1 < wav.byteLength; i += 2) {
    peak = Math.max(peak, Math.abs(view.getInt16(i, true)))
  }
  return peak
}

test('E11 WAV válido de un tick', () => {
  const wav = cueWav('tick', { volume: 1 })
  const view = viewOf(wav)
  const samples = Math.round(0.12 * 22050)
  assert.equal(ascii(wav, 0, 4), 'RIFF')
  assert.equal(ascii(wav, 8, 12), 'WAVE')
  assert.equal(ascii(wav, 12, 16), 'fmt ')
  assert.equal(ascii(wav, 36, 40), 'data')
  assert.equal(view.getUint16(20, true), 1)
  assert.equal(view.getUint16(22, true), 1)
  assert.equal(view.getUint32(24, true), 22050)
  assert.equal(view.getUint16(34, true), 16)
  assert.equal(view.getUint32(40, true), samples * 2)
  assert.equal(wav.length, 44 + 2 * samples)
  assert.ok(peakOf(wav) <= 32767)
  assert.ok(peakOf(wav) > 0)
})

test('E12 el volumen 0.5 hornea cerca de la mitad del pico', () => {
  const full = peakOf(cueWav('tick', { volume: 1 }))
  const half = peakOf(cueWav('tick', { volume: 0.5 }))
  assert.ok(full > 0)
  const ratio = half / full
  assert.ok(Math.abs(ratio - 0.5) <= 0.02, `ratio ${ratio}`)
})
