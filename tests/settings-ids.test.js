import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const html = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'index.html'), 'utf8')

test('Ajustes conserva ids de Sonido, Testeo, Reportar bug e instalación', () => {
  const ids = [
    'mode-seg',
    'engine-seg',
    'vol',
    'test-sound',
    'grant',
    'reopen-install',
    'test-count',
    'test-start',
    'test-finish',
    'test-demo',
    'diag',
    'check-update',
    'report-bug',
    'bug-text',
    'bug-submit',
    'dlg-bug',
  ]
  for (const id of ids) {
    assert.ok(html.includes(`id="${id}"`), id)
  }
  assert.match(html, />Sonido</)
  assert.match(html, />Permisos</)
  assert.match(html, />Instalación</)
  assert.match(html, />Testeo</)
  assert.match(html, />Pitidos</)
  assert.match(html, />Este dispositivo</)
  assert.match(html, />Reportar bug</)
  assert.match(html, />Calendario</)
  assert.match(html, />Señales</)
  assert.match(html, />Plan activo</)
  assert.match(html, /Referencia del carrusel/)
  assert.match(html, /Rutinas avanzadas/)
})
