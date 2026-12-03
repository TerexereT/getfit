import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const appSrc = readFileSync(join(root, 'src/app.js'), 'utf8')
const html = readFileSync(join(root, 'index.html'), 'utf8')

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

test('nextOuting usa nextOutingSlot con calendario, historial y now', () => {
  assert.match(appSrc, /nextOutingSlot/)
  const body = fnBody('nextOuting')
  assert.match(body, /nextOutingSlot\(\{/)
  assert.match(body, /slots:\s*plannedCalendar\(now\)/)
  assert.match(body, /sessions:\s*store\.listHistory\(\)/)
  assert.match(body, /\bnow\b/)
  assert.doesNotMatch(body, /atIso\s*>=\s*now/)
})

test('renderHome pinta el slot y el aviso todayDone', () => {
  const body = fnBody('renderHome')
  assert.match(body, /const \{ slot: outing, todayDone \} = nextOuting\(\)/)
  assert.match(body, /today-done-note/)
  assert.match(body, /todayNote\.hidden = !todayDone/)
  assert.match(body, /Empezar otra/)
  assert.match(body, /formatOuting\(outing\.atIso\)/)
  assert.match(body, /paintCommuteCopy\(el\('h-desc'\)\)/)
  assert.match(body, /resolveStartRoutine\(\)/)
  assert.match(body, /cardioOf\(dayRoutine\)/)
  assert.match(body, /hasStrengthPart\(dayRoutine\)/)
  assert.doesNotMatch(body, /TIME_ZONE/)
})

test('startSession resuelve rutina del slot del día y mode por cardio null', () => {
  assert.match(appSrc, /resolveRoutineIdForDay/)
  assert.match(appSrc, /function resolveStartRoutine/)
  const resolve = fnBody('resolveStartRoutine')
  assert.match(resolve, /localWeekday/)
  assert.match(resolve, /plannedForStart/)
  const start = fnBody('startSession')
  assert.match(start, /resolveStartRoutine\(\)/)
  assert.match(start, /sessionModeOf\(routine\)/)
  assert.match(start, /beginRun\('strength-only', routine\)/)
  assert.match(start, /beginRun\('intervals', routine\)/)
  const begin = fnBody('beginRun')
  assert.match(begin, /dayRoutine\?\.id/)
  const arrive = fnBody('arriveSession')
  assert.match(arrive, /hasStrengthPart/)
  assert.match(arrive, /openSessionView\('resumen'/)
})

test('openJornadaDialog usa el slot de nextOuting y avisa si hoy ya está cubierto', () => {
  const body = fnBody('openJornadaDialog')
  assert.match(body, /const \{ slot: outing, todayDone \} = nextOuting\(\)/)
  assert.match(body, /dlg-j-today-done/)
  assert.match(body, /Hoy ya registraste una salida/)
  assert.match(body, /formatOuting\(outing\.atIso\)/)
  assert.match(body, /plannedForStart\(/)
  assert.match(body, /paintCommuteCopy\(el\('dlg-j-copy'\)\)/)
  assert.match(body, /resolveStartRoutine\(\)/)
  assert.match(body, /cardioOf\(dayRoutine\)/)
  assert.match(body, /plannedJogSec\(cardio \|\| level\)/)
  assert.doesNotMatch(body, /TIME_ZONE/)
})

test('formatOuting es compacto y el brand de Hoy no lleva subtítulo', () => {
  const body = fnBody('formatOuting')
  assert.match(body, /weekday:\s*'short'/)
  assert.match(body, /hour12:\s*false/)
  assert.match(body, / · /)
  assert.doesNotMatch(body, /weekday:\s*'long'/)
  assert.match(html, /id="brand-name"/)
  assert.doesNotMatch(html, /Trote suave y barras/)
  assert.match(html, /id="h-desc"/)
  assert.doesNotMatch(appSrc, /1,5 km de ida al parque/)
  assert.match(html, /id="dlg-j-copy"><\/p>/)
})

test('detalle de jornada ofrece eliminar con diálogo propio', () => {
  const render = fnBody('renderJornada')
  assert.match(render, /Eliminar jornada/)
  assert.match(render, /btn ghost danger/)
  assert.match(render, /dlg-outing-delete/)
  const confirm = fnBody('confirmDeleteOuting')
  assert.match(confirm, /deleteSession\(localStorage,\s*id,\s*activeKeys\)/)
  assert.match(confirm, /historyFocus = null/)
  assert.match(confirm, /#historial/)
  assert.match(confirm, /renderHome\(\)/)
  assert.doesNotMatch(confirm, /window\.confirm/)
  assert.match(html, /id="dlg-outing-delete"/)
  assert.match(html, /aria-labelledby="dlg-outing-del-t"/)
  assert.match(html, /id="outing-delete-confirm"/)
  assert.match(html, /Hoy ya registraste una salida/)
  assert.match(html, /id="start-another"/)
})

test('Hoy y el botón central siguen trainingState', () => {
  const home = fnBody('renderHome')
  assert.match(home, /paintTrainingHome\(\)/)
  const paint = fnBody('paintTrainingHome')
  assert.match(paint, /currentTrainingState\(\)/)
  assert.match(paint, /Crear rutina/)
  assert.match(paint, /Usar plantilla 30\/90/)
  assert.match(paint, /Armar semana/)
  assert.match(paint, /Empezar sin semana/)
  const play = fnBody('syncPlayFab')
  assert.match(play, /currentTrainingState\(\)/)
  assert.match(play, /Continuar/)
  assert.match(play, /sessionFabIcon/)
  assert.match(play, /i-play/)
  assert.match(html, /id="hoy-primary"/)
  assert.match(html, /id="hoy-secondary"/)
  assert.match(html, /id="library-empty"/)
  assert.match(html, /Agregar plantillas/)
  const tab = appSrc.slice(appSrc.indexOf("el('tab-play')"))
  assert.match(tab, /sin-rutinas/)
  assert.match(tab, /sin-semana/)
  assert.match(tab, /openArmarSemana\(\)/)
})
