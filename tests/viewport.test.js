import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  topInsetFix,
  bottomInsetFix,
  appFrameHeight,
  iosDeadBandPx,
  measureCssViewportHeight,
} from '../src/viewport.js'

const full = { innerHeight: 926, screenHeight: 926 }

test('E14 aplica 47 px en iPhone instalado con env 0 y la vista a pantalla completa', () => {
  assert.equal(topInsetFix({
    standalone: true,
    isIPhone: true,
    envTopPx: 0,
    innerHeight: 926,
    screenHeight: 926,
  }), 47)
})

test('X9 con envTopPx NaN trata como 0 y complementa el notch', () => {
  assert.doesNotThrow(() => {
    assert.equal(topInsetFix({
      standalone: true,
      isIPhone: true,
      envTopPx: Number.NaN,
      ...full,
    }), 47)
  })
})

test('B10 no aplica inset si env ya es 47, no es standalone o no es iPhone', () => {
  assert.equal(topInsetFix({ standalone: true, isIPhone: true, envTopPx: 47, ...full }), 0)
  assert.equal(topInsetFix({ standalone: false, isIPhone: true, envTopPx: 0, ...full }), 0)
  assert.equal(topInsetFix({ standalone: true, isIPhone: false, envTopPx: 0, ...full }), 0)
})

test('env parcial se complementa hasta 47 si el webview parece full-bleed', () => {
  assert.equal(topInsetFix({
    standalone: true,
    isIPhone: true,
    envTopPx: 20,
    innerHeight: 926,
    screenHeight: 926,
  }), 27)
})

test('en navegador usa el máximo estable', () => {
  assert.equal(appFrameHeight({ standalone: false, innerHeight: 800, visualHeight: 700 }), 800)
  assert.equal(appFrameHeight({ standalone: false, innerHeight: 700, visualHeight: 800 }), 800)
})

test('standalone elige el máximo (vh/lvh/screen) y respeta el pin', () => {
  assert.equal(appFrameHeight({
    standalone: true,
    innerHeight: 800,
    visualHeight: 790,
    vhHeight: 874,
    lvhHeight: 874,
    dvhHeight: 800,
    screenHeight: 874,
    envTopPx: 0,
  }), 874)
  assert.equal(appFrameHeight({
    standalone: true,
    innerHeight: 800,
    visualHeight: 790,
    vhHeight: 800,
    lvhHeight: 800,
    dvhHeight: 780,
    screenHeight: 800,
    envTopPx: 0,
    pinnedHeight: 874,
  }), 874)
})

test('iosDeadBandPx detecta el hueco ≈ status bar solo con envTopPx alineado', () => {
  assert.equal(iosDeadBandPx({ screenHeight: 874, layoutHeight: 812, envTopPx: 62 }), 62)
  assert.equal(iosDeadBandPx({ screenHeight: 874, layoutHeight: 820, envTopPx: 0 }), 0)
  assert.equal(iosDeadBandPx({ screenHeight: 874, layoutHeight: 870, envTopPx: 0 }), 0)
})

test('informe issue #2: envTopPx 0 y gap 47 no desplaza el tabbar', () => {
  assert.equal(iosDeadBandPx({ screenHeight: 926, layoutHeight: 879, envTopPx: 0 }), 0)
})

test('standalone con dead band estira al screen', () => {
  assert.equal(appFrameHeight({
    standalone: true,
    innerHeight: 812,
    visualHeight: 812,
    vhHeight: 812,
    lvhHeight: 812,
    dvhHeight: 812,
    screenHeight: 874,
    envTopPx: 62,
  }), 874)
})

test('no aplica topFix si el webview ya está claramente inset (gap > 20)', () => {
  assert.equal(topInsetFix({
    standalone: true,
    isIPhone: true,
    envTopPx: 0,
    innerHeight: 879,
    screenHeight: 926,
  }), 0)
  assert.equal(topInsetFix({
    standalone: true,
    isIPhone: true,
    envTopPx: 0,
    innerHeight: 922,
    screenHeight: 926,
  }), 47)
})

test('bottomInsetFix pone piso 34 si env bottom falta en iPhone PWA', () => {
  assert.equal(bottomInsetFix({ standalone: true, isIPhone: true, envBottomPx: 0 }), 34)
  assert.equal(bottomInsetFix({ standalone: true, isIPhone: true, envBottomPx: 10 }), 24)
  assert.equal(bottomInsetFix({ standalone: true, isIPhone: true, envBottomPx: 34 }), 0)
  assert.equal(bottomInsetFix({ standalone: false, isIPhone: true, envBottomPx: 0 }), 0)
  assert.equal(bottomInsetFix({ standalone: true, isIPhone: false, envBottomPx: 0 }), 0)
})

test('measureCssViewportHeight rechaza unidades inválidas sin document', () => {
  assert.ok(Number.isNaN(measureCssViewportHeight('px')))
  assert.ok(Number.isNaN(measureCssViewportHeight('vh', undefined)))
})
