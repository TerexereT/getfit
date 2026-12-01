import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const html = readFileSync(join(root, 'index.html'), 'utf8')
const appSrc = readFileSync(join(root, 'src/app.js'), 'utf8')

function fnBody(name) {
  const re = new RegExp(`function ${name}\\([^)]*\\)\\s*\\{`)
  const start = appSrc.search(re)
  assert.ok(start >= 0, `no se encontró ${name}`)
  let i = appSrc.indexOf('{', start)
  let depth = 0
  for (; i < appSrc.length; i += 1) {
    const ch = appSrc[i]
    if (ch === '{') depth += 1
    else if (ch === '}') {
      depth -= 1
      if (depth === 0) return appSrc.slice(start, i + 1)
    }
  }
  throw new Error(`cuerpo incompleto de ${name}`)
}

function attrsFor(id) {
  const re = new RegExp(`<(?:input|textarea)[^>]*\\sid="${id}"[^>]*>`)
  const match = html.match(re)
  assert.ok(match, `no se encontró ${id}`)
  return match[0]
}

test('clearEditableHistory recorre editables, reasigna value y hace blur si hay foco', () => {
  const body = fnBody('clearEditableHistory')
  assert.match(body, /input\[type=text\]/)
  assert.match(body, /input\[type=search\]/)
  assert.match(body, /input\[type=number\]/)
  assert.match(body, /input\[type=tel\]/)
  assert.match(body, /input:not\(\[type\]\)/)
  assert.match(body, /textarea/)
  assert.match(body, /field\.value = field\.value/)
  assert.match(body, /field\.blur\(\)/)
})

test('clearEditableHistory se llama al empezar, al visibilitychange y al cerrar buscador/bug', () => {
  assert.match(fnBody('beginRun'), /clearEditableHistory\(\)/)
  assert.match(fnBody('onVisibilityChange'), /clearEditableHistory\(\)/)
  const close = fnBody('clearHistoryOnModalClose')
  assert.match(close, /dlg-exercise-search/)
  assert.match(close, /dlg-bug/)
  assert.match(close, /clearEditableHistory\(\)/)
  assert.match(fnBody('closeModal'), /clearHistoryOnModalClose/)
})

test('Campos de jornada desactivan asistencia de edición', () => {
  for (const id of ['hurt-note', 'bug-text']) {
    const tag = attrsFor(id)
    assert.match(tag, /autocomplete="off"/)
    assert.match(tag, /autocorrect="off"/)
    assert.match(tag, /autocapitalize="off"/)
    assert.match(tag, /spellcheck="false"/)
  }
  const lock = fnBody('lockEditAssist')
  assert.match(lock, /autocomplete/)
  assert.match(lock, /autocorrect/)
  assert.match(lock, /autocapitalize/)
  assert.match(lock, /spellcheck/)
  assert.equal([...appSrc.matchAll(/lockEditAssist\(input\)/g)].length, 2)
  assert.match(fnBody('setsList'), /lockEditAssist\(input\)/)
})
