import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildReport } from '../src/diag.js'

const snap = {
  ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)',
  standalone: true,
  displayMode: 'standalone',
  innerWidth: 428,
  innerHeight: 926,
  screen: { width: 428, height: 926 },
  devicePixelRatio: 3,
  visualViewport: { width: 428, height: 926, offsetTop: 0, scale: 3 },
  envTopPx: 0,
  satFix: '47px',
  audio: {
    engine: 'webaudio',
    ctxState: 'running',
    sampleRate: 48000,
    sessionType: 'ambient',
    lastError: null,
    lastCueAt: null,
  },
  capabilities: { audioSession: true, wakeLock: true, vibrate: false },
  engine: 'webaudio',
  modalProbe: [
    { id: 'dlg-end', rect: { x: 34, y: 280, width: 360, height: 180 }, visible: true },
    { id: 'lock', rect: { x: 0, y: 0, width: 428, height: 926 }, visible: true },
  ],
}

test('E15 el informe trae standalone, envTopPx, ctxState, engine y un modalProbe por línea', () => {
  const text = buildReport(snap)
  const lines = text.split('\n')
  const once = [
    'ua',
    'standalone',
    'display-mode',
    'innerWidth×innerHeight',
    'screen',
    'devicePixelRatio',
    'visualViewport',
    'envTopPx',
    '--sat-fix',
    'cssViewport',
    '--app-height',
    'audio',
    'capabilities',
    'engine',
  ]
  for (const key of once) {
    assert.equal(lines.filter((line) => line.startsWith(`${key}: `)).length, 1, key)
  }
  assert.match(text, /^standalone: true$/m)
  assert.match(text, /^envTopPx: 0$/m)
  assert.match(text, /ctxState=running/)
  assert.match(text, /^engine: webaudio$/m)
  assert.match(text, /lastError=—/)
  const probes = lines.filter((line) => line.startsWith('modalProbe:'))
  assert.equal(probes.length, snap.modalProbe.length)
  assert.match(probes[0], /^modalProbe: dlg-end rect=34,280,360,180 visible=true$/)
  assert.match(probes[1], /^modalProbe: lock rect=0,0,428,926 visible=true$/)
  for (const token of ['standalone', 'envTopPx', 'ctxState', 'engine', 'modalProbe']) {
    for (const line of lines.filter((item) => item.includes(token))) {
      assert.equal(line.split(token).length, 2, line)
    }
  }
  assert.equal(text.includes('null'), false)
  assert.equal(text.includes('undefined'), false)
})

test('E23 el informe incluye la línea cache', () => {
  const text = buildReport({ ...snap, cache: 'getfit-v6' })
  assert.match(text, /^cache: getfit-v6$/m)
})

test('los valores ausentes del informe se escriben con raya', () => {
  const lines = buildReport({}).split('\n')
  assert.equal(lines.length, 16)
  assert.ok(lines.every((line) => line.endsWith(': —')))
  assert.ok(lines.includes('cache: —'))
})
