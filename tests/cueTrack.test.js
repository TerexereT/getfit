import { test } from 'node:test'
import assert from 'node:assert/strict'
import { renderCueTrack } from '../src/cueTrack.js'

function ascii(wav, start, end) {
  return String.fromCharCode(...wav.subarray(start, end))
}

function viewOf(wav) {
  return new DataView(wav.buffer, wav.byteOffset, wav.byteLength)
}

function energyAt(wav, timeSec, sampleRate = 8000, window = 80) {
  const start = 44 + Math.round(timeSec * sampleRate)
  let sum = 0
  let n = 0
  for (let i = 0; i < window; i++) {
    const idx = start + i
    if (idx >= wav.length) break
    const s = wav[idx] - 128
    sum += s * s
    n += 1
  }
  return n === 0 ? 0 : sum / n
}

test('renderCueTrack posiciona los pitidos a 1 s y 3 s', () => {
  const cues = [
    { id: 'a', atMs: 1000, type: 'tick' },
    { id: 'b', atMs: 3000, type: 'tick' },
  ]
  const wav = renderCueTrack(cues, { fromMs: 0, toMs: 4000, volume: 1 })
  const view = viewOf(wav)
  assert.equal(ascii(wav, 0, 4), 'RIFF')
  assert.equal(ascii(wav, 8, 12), 'WAVE')
  assert.equal(view.getUint16(20, true), 1)
  assert.equal(view.getUint16(22, true), 1)
  assert.equal(view.getUint32(24, true), 8000)
  assert.equal(view.getUint16(34, true), 8)
  assert.equal(wav.length, 44 + 8000 * 4)
  assert.ok(energyAt(wav, 1.02) > 100, `energia 1s ${energyAt(wav, 1.02)}`)
  assert.ok(energyAt(wav, 3.02) > 100, `energia 3s ${energyAt(wav, 3.02)}`)
  assert.ok(energyAt(wav, 2.0) < 1, `silencio 2s ${energyAt(wav, 2.0)}`)
})

test('renderCueTrack con fromMs desplaza el cue de 3 s a 2 s del WAV', () => {
  const cues = [
    { id: 'a', atMs: 1000, type: 'tick' },
    { id: 'b', atMs: 3000, type: 'tick' },
  ]
  const wav = renderCueTrack(cues, { fromMs: 1000, toMs: 4000, volume: 1 })
  assert.equal(viewOf(wav).getUint16(34, true), 8)
  assert.ok(energyAt(wav, 2.02) > 100, `energia 2s ${energyAt(wav, 2.02)}`)
  assert.ok(energyAt(wav, 1.0) < 1, `silencio 1s ${energyAt(wav, 1.0)}`)
})

test('renderCueTrack recorta una rutina de 90 min al tope de 60 min', () => {
  const cues = [
    { id: 'in', atMs: 30 * 60 * 1000, type: 'tick' },
    { id: 'out', atMs: 70 * 60 * 1000, type: 'tick' },
  ]
  const wav = renderCueTrack(cues, { fromMs: 0, toMs: 90 * 60 * 1000, volume: 1 })
  const rate = 8000
  assert.equal(wav.length, 44 + rate * 60 * 60)
  assert.ok(energyAt(wav, 30 * 60 + 0.02, rate) > 100)
  assert.ok(energyAt(wav, 59 * 60, rate) < 1)
})

test('renderCueTrack sin cues produce un WAV de silencio mínimo', () => {
  const wav = renderCueTrack([], { fromMs: 0, toMs: 0, volume: 1 })
  const view = viewOf(wav)
  assert.equal(ascii(wav, 0, 4), 'RIFF')
  assert.equal(view.getUint16(34, true), 8)
  assert.equal(view.getUint32(24, true), 8000)
  assert.ok(wav.length >= 45)
  assert.equal(wav[44], 128)
})
