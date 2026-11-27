import { test } from 'node:test'
import assert from 'node:assert/strict'
import { detectEnv, installGuide, shouldOffer } from '../src/install.js'

const iphoneSafari = {
  ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  platform: 'iPhone',
  maxTouchPoints: 5,
  standalone: false,
  displayModeStandalone: false,
}

test('E16 detección iOS Safari y guía con Añadir a pantalla de inicio', () => {
  const env = detectEnv(iphoneSafari)
  assert.equal(env.os, 'ios')
  assert.equal(env.browser, 'safari')
  assert.equal(shouldOffer(env, false), true)
  const guide = installGuide(env)
  assert.ok(guide.steps.some((step) => /Añadir a pantalla de inicio/i.test(step)))
  assert.equal(guide.nativePrompt, false)
})

test('E17 detección iOS Chrome y iPadOS', () => {
  const chrome = detectEnv({
    ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.6478.54 Mobile/15E148 Safari/604.1',
    platform: 'iPhone',
    maxTouchPoints: 5,
    standalone: false,
  })
  assert.equal(chrome.os, 'ios')
  assert.equal(chrome.browser, 'chrome')

  const ipad = detectEnv({
    ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
    platform: 'MacIntel',
    maxTouchPoints: 5,
    standalone: false,
  })
  assert.equal(ipad.os, 'ios')
})

test('B11 skip por pestaña, other y standalone no ofrecen', () => {
  const env = detectEnv(iphoneSafari)
  assert.equal(shouldOffer(env, true), false)
  assert.equal(shouldOffer({ os: 'other', browser: 'chrome', standalone: false }, false), false)
  assert.equal(shouldOffer({ os: 'ios', browser: 'safari', standalone: true }, false), false)
})
