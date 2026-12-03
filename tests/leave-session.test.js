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

test('maybeOpenProfileGate no repregunta si ya hay perfil activo', () => {
  const body = fnBody('maybeOpenProfileGate')
  assert.match(body, /activeUserId/)
  assert.match(body, /users\.some/)
  assert.doesNotMatch(body, /profileGate = listUsers\(localStorage\)\.length > 1/)
})

test('tab-play con sesión abre la sesión, no el diálogo de jornada', () => {
  assert.match(appSrc, /el\('tab-play'\)\?\.addEventListener\('click'/)
  assert.match(appSrc, /if \(sessionState\) \{\s*openSessionView\(sessionTarget\(\)/)
})

test('Hoy con sesión oculta Empezar/Solo caminata; el Play central cambia de ícono', () => {
  const startCtas = fnBody('paintHomeStartCtas')
  assert.match(startCtas, /sessionState/)
  assert.match(startCtas, /stack\.hidden\s*=\s*hide/)
  assert.match(startCtas, /el\('start'\)/)
  assert.match(startCtas, /el\('walk-only'\)/)
  assert.match(fnBody('paintResumeCard'), /paintHomeStartCtas\s*\(/)

  assert.match(fnBody('syncSessionFab'), /syncPlayFab\s*\(/)
  assert.doesNotMatch(appSrc, /id="session-fab"/)
  assert.doesNotMatch(fnBody('syncSessionFab'), /session-fab/)
  const play = fnBody('syncPlayFab')
  assert.match(play, /sessionFabIcon/)
  assert.match(play, /i-play/)
  assert.match(play, /is-session/)
  assert.match(fnBody('sessionFabIcon'), /i-bars/)
  assert.match(fnBody('sessionFabIcon'), /i-runner/)
})

test('openJornadaDialog con sesión abre la sesión, no el diálogo', () => {
  const body = fnBody('openJornadaDialog')
  assert.match(body, /if \(sessionState\)/)
  assert.match(body, /openSessionView\(sessionTarget\(\)/)
  assert.ok(body.indexOf('if (sessionState)') < body.indexOf("openDialog('dlg-jornada')"))
})

test('boot pinta antes de bootCuenta y vuelve a enrutar cuando termina', () => {
  const body = fnBody('boot')
  const awaitAt = body.indexOf('await bootCuenta')
  const early = body.indexOf('restoreOrRoute')
  assert.ok(awaitAt >= 0, 'boot debe await bootCuenta')
  assert.ok(early >= 0 && early < awaitAt, 'con perfiles locales se pinta sin esperar la red')
  assert.ok(body.indexOf('restoreOrRoute', awaitAt) > awaitAt)
  assert.match(body, /rebindFromMeta\s*\(/)
})

test('sin pausa el elapsed sigue creciendo', () => {
  const state = session.start('s1', 1000)
  assert.equal(state.pausedAt, null)
  assert.equal(session.elapsed(state, 5000), 4000)
  assert.equal(session.elapsed(state, 9000), 8000)
})
