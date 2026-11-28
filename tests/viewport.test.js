import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  topInsetFix,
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

test('X9 con envTopPx NaN devuelve 0 y no lanza', () => {
  assert.doesNotThrow(() => {
    assert.equal(topInsetFix({
      standalone: true,
      isIPhone: true,
      envTopPx: Number.NaN,
      ...full,
    }), 0)
  })
})

test('B10 no aplica inset si env ya es 47, no es standalone o no es iPhone', () => {
  assert.equal(topInsetFix({ standalone: true, isIPhone: true, envTopPx: 47, ...full }), 0)
  assert.equal(topInsetFix({ standalone: false, isIPhone: true, envTopPx: 0, ...full }), 0)
  assert.equal(topInsetFix({ standalone: true, isIPhone: false, envTopPx: 0, ...full }), 0)
})

test('en navegador usa el máximo estable; standalone sano no fuerza px', () => {
  assert.equal(appFrameHeight({ standalone: false, innerHeight: 800, visualHeight: 700 }), 800)
  assert.equal(appFrameHeight({ standalone: false, innerHeight: 700, visualHeight: 800 }), 800)
  assert.equal(appFrameHeight({
    standalone: true,
    innerHeight: 812,
    visualHeight: 812,
    vhHeight: 812,
    lvhHeight: 812,
    dvhHeight: 812,
    screenHeight: 812,
    envTopPx: 0,
  }), null)
})

test('iosDeadBandPx detecta el hueco ≈ status bar', () => {
  assert.equal(iosDeadBandPx({ screenHeight: 874, layoutHeight: 812, envTopPx: 62 }), 62)
  assert.equal(iosDeadBandPx({ screenHeight: 874, layoutHeight: 820, envTopPx: 0 }), 54)
  assert.equal(iosDeadBandPx({ screenHeight: 874, layoutHeight: 870, envTopPx: 0 }), 0)
})

test('standalone con dead band estira con vh/lvh o screen', () => {
  assert.equal(appFrameHeight({
    standalone: true,
    innerHeight: 812,
    visualHeight: 812,
    vhHeight: 874,
    lvhHeight: 874,
    dvhHeight: 812,
    screenHeight: 874,
    envTopPx: 62,
  }), 874)
  assert.equal(appFrameHeight({
    standalone: true,
    innerHeight: 812,
    visualHeight: 800,
    vhHeight: 812,
    lvhHeight: 812,
    dvhHeight: 800,
    screenHeight: 874,
    envTopPx: 62,
  }), 874)
})

test('no aplica 47 si la pantalla y la ventana difieren en 4 px o más', () => {
  assert.equal(topInsetFix({
    standalone: true,
    isIPhone: true,
    envTopPx: 0,
    innerHeight: 922,
    screenHeight: 926,
  }), 0)
  assert.equal(topInsetFix({
    standalone: true,
    isIPhone: true,
    envTopPx: 0,
    innerHeight: 923,
    screenHeight: 926,
  }), 47)
})

test('measureCssViewportHeight rechaza unidades inválidas sin document', () => {
  assert.ok(Number.isNaN(measureCssViewportHeight('px')))
  assert.ok(Number.isNaN(measureCssViewportHeight('vh', undefined)))
})
