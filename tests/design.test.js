import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8')
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8')

function withoutTokenRoots(source) {
  return source.replace(/:root(\[[^\]]+\])?\s*\{[^}]*\}/g, '')
}

const cssOutsideRoot = withoutTokenRoots(css)

test('tokens de color, tipo, espacio, radio y toque viven en :root', () => {
  assert.match(css, /--fs-md:\s*16px/)
  assert.match(css, /--fs-3xl:\s*32px/)
  assert.match(css, /--sp-1:\s*4px/)
  assert.match(css, /--sp-8:\s*32px/)
  assert.match(css, /--r-sm:\s*10px/)
  assert.match(css, /--r-md:\s*12px/)
  assert.match(css, /--r-lg:\s*20px/)
  assert.match(css, /--tap-sm:\s*44px/)
  assert.match(css, /--tap:\s*56px/)
})

test('sin hex ni rgb() fuera de :root', () => {
  assert.doesNotMatch(cssOutsideRoot, /#[0-9a-fA-F]{3,8}\b/)
  assert.doesNotMatch(cssOutsideRoot, /rgba?\(/)
})

test('font-size usa la escala o es cronómetro', () => {
  for (const match of cssOutsideRoot.matchAll(/font-size:\s*([^;}{]+)/g)) {
    const value = match[1]
    if (/var\(--fs-/.test(value)) continue
    if (/clamp\(|calc\(/.test(value)) continue
    const px = value.match(/(\d+(?:\.\d+)?)px/)
    assert.ok(px && Number(px[1]) >= 36, `font-size fuera de escala: ${value}`)
  }
})

test('border-radius usa token, píldora, círculo o trazo fino', () => {
  for (const match of cssOutsideRoot.matchAll(/border-radius:\s*([^;}{]+)/g)) {
    const value = match[1]
    for (const px of value.matchAll(/(\d+(?:\.\d+)?)px/g)) {
      assert.ok([0, 2, 3, 4].includes(Number(px[1])), `radio fuera de token: ${value}`)
    }
  }
})

test('index.html no tiene style=', () => {
  assert.doesNotMatch(html, /(?:^|\s)style="/)
})

test('deshabilitado, movimiento reducido y hover con puntero', () => {
  assert.match(css, /\.btn:disabled/)
  assert.match(css, /\.input:disabled/)
  assert.match(css, /prefers-reduced-motion:\s*reduce/)
  assert.match(css, /@media \(hover:\s*hover\)/)
})

test('acceso muestra y oculta la contraseña con el mismo control', () => {
  assert.match(html, /data-reveal="login-password"/)
  assert.match(html, /data-reveal="signup-password"/)
  assert.match(html, /class="field-pw"/)
})
