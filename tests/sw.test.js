import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CACHE_NAME } from '../src/config.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const sw = readFileSync(join(root, 'sw.js'), 'utf8')

function appShell() {
  const match = sw.match(/const APP_SHELL = \[([\s\S]*?)\]/)
  assert.ok(match, 'APP_SHELL')
  return match[1]
}

test('CACHE empieza por getfit-v', () => {
  assert.match(sw, /const CACHE = ['"]getfit-v/)
})

test('el SW hace skipWaiting al instalar', () => {
  assert.match(sw, /skipWaiting/)
  assert.match(sw, /CACHE_UPDATED/)
})

test('sw.js se sirve siempre desde la red (PWA iOS)', () => {
  assert.match(sw, /isServiceWorkerScript/)
  assert.match(sw, /cache: 'no-store'/)
  assert.match(sw, /cache: 'reload'/)
})

test('B14 CACHE_NAME coincide con el literal CACHE de sw.js', () => {
  assert.match(CACHE_NAME, /^getfit-v\d+$/)
  const match = sw.match(/const CACHE = ['"]([^'"]+)['"]/)
  assert.ok(match, 'const CACHE')
  assert.equal(match[1], CACHE_NAME)
})

test('APP_SHELL incluye src, documento, estilos, manifest e iconos', () => {
  const shell = appShell()
  const expected = [
    './index.html',
    './styles.css',
    './manifest.webmanifest',
    ...readdirSync(join(root, 'src')).filter((name) => name.endsWith('.js')).map((name) => `./src/${name}`),
    ...readdirSync(join(root, 'icons')).filter((name) => name.endsWith('.png')).map((name) => `./icons/${name}`),
  ]
  for (const file of expected) {
    assert.ok(shell.includes(`'${file}'`) || shell.includes(`"${file}"`), file)
  }
})

test('fuente Sora en APP_SHELL coincide con @font-face y existe en disco', () => {
  const css = readFileSync(join(root, 'styles.css'), 'utf8')
  const shell = appShell()
  const faces = [...css.matchAll(/@font-face\s*\{([\s\S]*?)\}/g)].map((m) => m[1])
  assert.ok(faces.length >= 1, '@font-face')
  const urls = []
  for (const block of faces) {
    assert.match(block, /font-display:\s*swap/)
    const url = block.match(/url\(["']?(\.\/fonts\/[^"')]+)["']?\)/)
    assert.ok(url, 'url ./fonts/…')
    urls.push(url[1])
  }
  assert.deepEqual([...new Set(urls)].sort(), [
    './fonts/sora-latin-ext.woff2',
    './fonts/sora-latin.woff2',
  ])
  for (const file of urls) {
    assert.ok(shell.includes(`'${file}'`) || shell.includes(`"${file}"`), `APP_SHELL ${file}`)
    assert.ok(existsSync(join(root, file.slice(2))), `exists ${file}`)
  }
})
