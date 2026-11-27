import { test } from 'node:test'
import assert from 'node:assert/strict'
import { topInsetFix } from '../src/viewport.js'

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
