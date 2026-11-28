import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as session from '../src/session.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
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

test('leaveSessionToTabs no pausa la sesión', () => {
  const body = fnBody('leaveSessionToTabs')
  assert.doesNotMatch(body, /pauseSession\s*\(/)
})

test('tab-play con sesión abre la sesión, no el diálogo de jornada', () => {
  assert.match(appSrc, /el\('tab-play'\)\?\.addEventListener\('click'/)
  assert.match(appSrc, /if \(sessionState\) \{\s*openSessionView\(sessionTarget\(\)/)
})

test('sin pausa el elapsed sigue creciendo', () => {
  const state = session.start('s1', 1000)
  assert.equal(state.pausedAt, null)
  assert.equal(session.elapsed(state, 5000), 4000)
  assert.equal(session.elapsed(state, 9000), 8000)
})
