import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const html = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'index.html'), 'utf8')

function section(name) {
  const match = html.match(new RegExp(`<section[^>]*data-screen="${name}"[\\s\\S]*?</section>`))
  assert.ok(match, `data-screen="${name}"`)
  return match[0]
}

test('Ajustes conserva ids de Sonido, Testeo, Reportar bug e instalación', () => {
  const ajustes = section('ajustes')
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
    'test-cycle-start',
    'test-cycle-finish',
    'diag',
    'check-update',
    'report-bug',
    'profiles-list',
    'profile-create',
    'cuenta-status',
    'cuenta-setup',
    'cuenta-in',
    'cuenta-up',
    'cuenta-out',
    'cuenta-recover',
  ]
  for (const id of ids) {
    assert.ok(ajustes.includes(`id="${id}"`), id)
  }
  assert.match(ajustes, />Cuenta</)
  assert.match(ajustes, />Sonido</)
  assert.match(ajustes, />Permisos</)
  assert.match(ajustes, />Instalación</)
  assert.match(ajustes, />Testeo</)
  assert.match(ajustes, />Pitidos</)
  assert.match(ajustes, />Este dispositivo</)
  assert.match(ajustes, />Reportar bug</)
  assert.match(ajustes, />Perfiles</)
  assert.doesNotMatch(ajustes, />Calendario</)
  assert.doesNotMatch(ajustes, />Señales</)
  assert.doesNotMatch(ajustes, />Plan activo</)
  assert.doesNotMatch(ajustes, /Referencia del carrusel/)
  assert.doesNotMatch(ajustes, /Editor libre/)
  assert.ok(html.includes('id="bug-text"'))
  assert.ok(html.includes('id="bug-submit"'))
  assert.ok(html.includes('id="dlg-bug"'))
})

test('Calendario, Señales, Plan activo y Editor libre viven en Rutina', () => {
  const rutina = section('rutina')
  assert.match(rutina, />Calendario</)
  assert.match(rutina, />Señales</)
  assert.match(rutina, />Plan activo</)
  assert.match(rutina, /Referencia del carrusel/)
  assert.match(rutina, />Editor libre</)
  assert.match(rutina, />Tu plan</)
  assert.match(rutina, />Entre etapas</)
  for (const id of ['sched-day', 'hora-h', 'hora-m', 'reminders-enabled', 'plan-active', 'prefs-reset-manual']) {
    assert.ok(rutina.includes(`id="${id}"`) || rutina.includes(`name="${id}"`), id)
  }
  assert.ok(rutina.includes('href="#rutinas"'))
  assert.match(rutina, /Volver al plan del modelo/)
})

test('Historial tiene grano y jornada no es tab', () => {
  const hist = section('historial')
  assert.ok(hist.includes('id="hist-grain"'))
  assert.ok(hist.includes('id="hist-prev"'))
  assert.ok(hist.includes('id="hist-next"'))
  assert.ok(hist.includes('id="hist-chip"'))
  const jornada = section('jornada')
  assert.ok(jornada.includes('id="outing-banner"'))
  assert.ok(jornada.includes('id="outing-cover-file"'))
  assert.doesNotMatch(jornada, /has-tabs/)
  assert.match(html, /data-screen="jornada"/)
})

test('Tabbar de 5 y diálogo de jornada', () => {
  assert.match(html, /id="tab-play"/)
  assert.match(html, /<button class="fab-play" type="button" id="tab-play"/)
  assert.match(html, /data-tab="hoy"/)
  assert.match(html, /data-tab="historial"/)
  assert.match(html, /data-tab="rutina"/)
  assert.match(html, /data-tab="ajustes"/)
  assert.match(html, /id="dlg-jornada"/)
  assert.match(html, /id="dlg-start"/)
  assert.match(html, /id="dlg-walk"/)
  assert.match(html, /id="start"/)
  assert.match(html, /id="walk-only"/)
  const start = html.indexOf('id="dlg-jornada"')
  const end = html.indexOf('id="dlg-end"')
  const jornada = html.slice(start, end)
  assert.match(jornada, /id="dlg-start"/)
  assert.match(jornada, /id="dlg-walk"/)
  assert.match(jornada, /data-close/)
})
