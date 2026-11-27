import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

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
