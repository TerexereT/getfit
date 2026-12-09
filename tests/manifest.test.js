import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { APP_NAME } from '../src/config.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const manifest = JSON.parse(readFileSync(join(root, 'manifest.webmanifest'), 'utf8'))
const PNG = '89504e470d0a1a0a'

function icon(sizes, purpose) {
  return manifest.icons.find((item) => item.sizes === sizes && item.purpose === purpose)
}

test('name y short_name coinciden con APP_NAME', () => {
  assert.equal(manifest.name, APP_NAME)
  assert.equal(manifest.short_name, APP_NAME)
})

test('arranque, alcance, presentación y colores', () => {
  assert.equal(manifest.lang, 'es')
  assert.equal(manifest.start_url, './')
  assert.equal(manifest.scope, './')
  assert.equal(manifest.display, 'standalone')
  assert.equal(manifest.orientation, 'portrait')
  assert.equal(manifest.background_color, '#0e1514')
  assert.equal(manifest.theme_color, '#0e1514')
})

test('declara 192, 512 y 512 maskable, y cada archivo es PNG', () => {
  assert.equal(manifest.icons.length, 3)
  const any192 = icon('192x192', 'any')
  const any512 = icon('512x512', 'any')
  const mask = icon('512x512', 'maskable')
  assert.equal(any192?.src, './icons/icon-192.png')
  assert.equal(any512?.src, './icons/icon-512.png')
  assert.equal(mask?.src, './icons/icon-maskable-512.png')
  for (const item of [any192, any512, mask]) {
    const rel = item.src.replace(/^\.\//, '')
    const path = join(root, rel)
    assert.equal(existsSync(path), true, rel)
    assert.equal(readFileSync(path).subarray(0, 8).toString('hex'), PNG, rel)
  }
})
