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

test('Configuración conserva ids de Sonido, Testeo, Reportar bug e instalación', () => {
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
    'copy-status-json',
  ]
  for (const id of ids) {
    assert.ok(ajustes.includes(`id="${id}"`), id)
  }
  assert.doesNotMatch(ajustes, /id="bg-beeps"/)
  assert.doesNotMatch(ajustes, /Pitidos con pantalla apagada/)
  assert.match(ajustes, />Configuración</)
  assert.match(ajustes, />Tema</)
  assert.match(ajustes, />Sonido</)
  assert.match(ajustes, />Permisos</)
  assert.match(ajustes, />Instalación</)
  assert.match(ajustes, />Testeo</)
  assert.doesNotMatch(ajustes, />Pitidos</)
  assert.match(ajustes, />Este dispositivo</)
  assert.match(ajustes, />Reportar bug</)
  assert.ok(html.includes('id="bug-copy-status"'))
  assert.match(ajustes, /Demo 3-2-1-0/)
  assert.ok(ajustes.includes('id="profile-theme"'))
  assert.ok(ajustes.includes('id="theme-seg"'))
  assert.doesNotMatch(ajustes, />Calendario</)
  assert.doesNotMatch(ajustes, />Señales</)
  assert.doesNotMatch(ajustes, />Plan activo</)
  assert.doesNotMatch(ajustes, />Spoter</)
  assert.doesNotMatch(ajustes, /id="spoter-on"/)
  assert.doesNotMatch(ajustes, /Referencia del carrusel/)
  assert.doesNotMatch(ajustes, /Editor libre/)
  assert.doesNotMatch(ajustes, /id="profiles-list"/)
  assert.doesNotMatch(ajustes, /id="account-login"/)
  assert.doesNotMatch(ajustes, />Claro</)
  assert.doesNotMatch(ajustes, />Océano</)
  assert.ok(html.includes('id="bug-text"'))
  assert.ok(html.includes('id="bug-submit"'))
  assert.ok(html.includes('id="dlg-bug"'))
  assert.match(ajustes, /href="#perfil"/)
})

test('Descanso no modal: barra antes de #fuerza-list y sin aria-modal', () => {
  const fuerza = section('fuerza')
  const addAt = fuerza.indexOf('id="spoter-add"')
  const spoterAt = fuerza.indexOf('id="spoter-live"')
  const overlayAt = fuerza.indexOf('id="rest-overlay"')
  const listAt = fuerza.indexOf('id="fuerza-list"')
  assert.ok(addAt >= 0 && spoterAt >= 0 && overlayAt >= 0 && listAt >= 0)
  assert.ok(addAt < spoterAt && spoterAt < overlayAt && overlayAt < listAt, 'rest-overlay entre spoter-live y fuerza-list')
  const overlayTag = fuerza.slice(fuerza.lastIndexOf('<', overlayAt), fuerza.indexOf('>', overlayAt) + 1)
  assert.doesNotMatch(overlayTag, /aria-modal/)
  assert.doesNotMatch(overlayTag, /role="dialog"/)
  assert.doesNotMatch(overlayTag, /aria-labelledby/)
  assert.ok(fuerza.includes('id="rest-time"'))
  assert.ok(fuerza.includes('id="rest-cue"'))
  assert.ok(fuerza.includes('id="rest-hint"'))
  assert.ok(fuerza.includes('id="rest-skip"'))
  assert.match(fuerza, /id="rest-time"[^>]*role="timer"/)
})

test('Agregar partner: #spoter-add sobre #spoter-live y #dlg-spoter-pick', () => {
  const fuerza = section('fuerza')
  assert.ok(fuerza.includes('id="spoter-add"'))
  assert.doesNotMatch(fuerza, /id="spoter-add-btn"/)
  assert.doesNotMatch(fuerza, /Agregar partner/)
  assert.ok(fuerza.includes('id="fuerza-spoter-btn"'))
  assert.ok(fuerza.includes('id="spoter-add-empty"'))
  assert.ok(fuerza.includes('href="#i-duo"'))
  assert.match(fuerza, /Creá otro perfil en Perfil para sumar un partner/)
  assert.doesNotMatch(fuerza, /id="spoter-remove-btn"/)
  const addAt = fuerza.indexOf('id="spoter-add"')
  const liveAt = fuerza.indexOf('id="spoter-live"')
  assert.ok(addAt < liveAt)
  const pickStart = html.indexOf('id="dlg-spoter-pick"')
  const manageStart = html.indexOf('id="dlg-spoter-manage"')
  const pickEnd = html.indexOf('id="dlg-outing-delete"')
  assert.ok(pickStart >= 0 && pickStart < manageStart && manageStart < pickEnd)
  const pick = html.slice(pickStart, manageStart)
  assert.ok(pick.includes('id="dlg-spoter-pick-t"'))
  assert.ok(pick.includes('id="spoter-pick-list"'))
  assert.ok(pick.includes('id="spoter-pick-save"'))
  assert.ok(pick.includes('id="spoter-pick-confirm"'))
  assert.match(pick, /id="spoter-pick-save"[^>]*checked/)
  assert.match(pick, /Guardar sus series en su perfil/)
  assert.match(pick, /role="radiogroup"/)
  const manage = html.slice(manageStart, pickEnd)
  assert.ok(manage.includes('id="spoter-manage-list"'))
  assert.ok(manage.includes('id="spoter-manage-save"'))
  assert.ok(manage.includes('id="spoter-manage-save-btn"'))
  assert.ok(manage.includes('id="spoter-manage-remove"'))
  assert.match(manage, /Quitar partner/)
})

test('Semanas, Señales, Partner, Plan activo y Editor libre viven en Rutina', () => {
  const rutina = section('rutina')
  assert.match(rutina, />Semanas</)
  assert.match(rutina, />Señales</)
  assert.match(rutina, />Partner</)
  assert.match(rutina, />Asociar usuario</)
  assert.match(rutina, />Plan activo</)
  assert.match(rutina, />Fuerza</)
  assert.ok(rutina.includes('id="strength-editor"'))
  assert.match(rutina, /Otros tipos de cardio \(no se agendan\)/)
  assert.doesNotMatch(rutina, /Referencia del carrusel|>Spoter<|>Tu plan</)
  assert.match(rutina, />Editor libre</)
  assert.match(rutina, />Entre etapas</)
  for (const id of ['weeks-list', 'new-week', 'new-week-cta', 'reminders-enabled', 'plan-active', 'spoter-on', 'spoter-bro', 'spoter-save']) {
    assert.ok(rutina.includes(`id="${id}"`) || rutina.includes(`name="${id}"`), id)
  }
  assert.match(rutina, /type="checkbox" name="pref-cmode"/)
  assert.doesNotMatch(rutina, /id="pref-routine-name"/)
  assert.doesNotMatch(rutina, /name="pref-cardio"/)
  assert.doesNotMatch(rutina, /name="sched-day"/)
  assert.match(rutina, /href="#editor\/nueva"/)
  assert.match(rutina, /id="library-view-seg"|id="weeks-view-seg"/)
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
  assert.match(html, /data-tab="perfil"/)
  assert.match(html, /<a href="#rutinas" data-tab="rutina"/)
  assert.doesNotMatch(html, /data-tab="ajustes"/)
  assert.match(html, /href="#perfil"/)
  assert.match(html, /href="#ajustes"/)
  assert.match(html, /id="dlg-jornada"/)
  assert.match(html, /id="dlg-start"/)
  assert.match(html, /id="dlg-walk"/)
  assert.match(html, /id="dlg-account-gate"/)
  assert.match(html, /id="dlg-exercise-help"/)
  assert.match(html, /id="exercise-help-sheet"/)
  assert.match(html, /id="dlg-exercise-search"/)
  assert.match(html, /id="exercise-search-sheet"/)
  assert.match(html, /id="gate-signup"/)
  assert.match(html, /id="gate-trial"/)
  assert.match(html, /id="gate-login"/)
  assert.match(html, /id="new-routine"/)
  assert.match(html, /id="start"/)
  assert.match(html, /id="start-label"/)
  assert.match(html, /id="start-another"/)
  assert.match(html, /id="today-done-note"/)
  assert.match(html, /id="walk-only"/)
  assert.match(html, /id="dlg-outing-delete"/)
  assert.match(html, /id="dlg-outing-del-t"/)
  assert.match(html, /id="outing-delete-confirm"/)
  assert.match(html, /id="dlg-j-today-done"/)
  const start = html.indexOf('id="dlg-jornada"')
  const end = html.indexOf('id="dlg-end"')
  const jornada = html.slice(start, end)
  assert.match(jornada, /id="dlg-start"/)
  assert.match(jornada, /id="dlg-walk"/)
  assert.match(jornada, /data-close/)
})

test('Lista de rutinas tiene seg Biblioteca/Semanas y no enlace atrás', () => {
  const rutinas = section('rutinas')
  assert.match(rutinas, /id="library-view-seg"/)
  assert.match(rutinas, />Biblioteca</)
  assert.match(rutinas, />Semanas</)
  assert.doesNotMatch(rutinas, />Rutina activa</)
  assert.doesNotMatch(rutinas, />Calendario y señales</)
  assert.doesNotMatch(rutinas, /class="back"/)
  assert.ok(rutinas.includes('id="routine-filters-toggle"'))
  assert.ok(rutinas.includes('id="routine-filters"'))
  assert.ok(rutinas.includes('id="routine-filter-chips"'))
  assert.ok(rutinas.includes('id="library-help"'))
  assert.ok(rutinas.includes('id="new-routine"'))
  assert.doesNotMatch(rutinas, /name="routine-filter"/)
  assert.doesNotMatch(rutinas, /role="radiogroup" aria-label="Filtrar rutinas"/)
})

test('Editor de semana es pantalla con ids de nombre, goal, hora y días', () => {
  const semana = section('semana')
  assert.ok(semana.includes('id="week-back"'))
  assert.match(semana, /href="#rutina"/)
  for (const id of ['week-title', 'week-form', 'week-name', 'week-goal', 'week-time', 'week-days', 'week-save', 'week-delete']) {
    assert.ok(semana.includes(`id="${id}"`), id)
  }
  assert.match(semana, /maxlength="60"/)
  assert.match(semana, /type="time"/)
})

test('Editor por partes y diálogo de kind de biblioteca', () => {
  const editor = section('editor')
  assert.ok(editor.includes('id="editor-cardio"'))
  assert.ok(editor.includes('id="editor-strength"'))
  assert.ok(editor.includes('id="editor-venues"'))
  assert.ok(editor.includes('id="editor-strength-help"'))
  assert.match(editor, /name="editor-strength-venue"/)
  assert.match(editor, /ejercicios del plan/)
  const kindStart = html.indexOf('id="dlg-kind"')
  const lastStart = html.indexOf('id="dlg-last"')
  assert.ok(kindStart >= 0 && kindStart < lastStart)
  const kind = html.slice(kindStart, lastStart)
  assert.ok(kind.includes('id="dlg-kind-t"'))
  assert.ok(kind.includes('id="kind-cardio"'))
  assert.ok(kind.includes('id="kind-strength"'))
  assert.ok(kind.includes('id="kind-mixed"'))
  assert.ok(kind.includes('id="kind-cancel"'))
  assert.match(kind, /data-new-kind="cardio"/)
  assert.match(kind, /data-new-kind="strength"/)
  assert.match(kind, /data-new-kind="mixed"/)
})

test('Editor anida enfriamiento bajo Libre/Con duración', () => {
  const editor = section('editor')
  assert.ok(editor.includes('id="cool-libre"'))
  assert.ok(editor.includes('id="cool-fixed"'))
  assert.ok(editor.includes('id="f-cool"'))
  assert.ok(editor.includes('id="cool-sec-field"'))
  const coolStart = editor.indexOf('id="l-cool"')
  const coolSec = editor.indexOf('id="cool-sec-field"')
  const nextField = editor.indexOf('class="preview card"')
  assert.ok(coolStart > -1 && coolSec > coolStart && coolSec < nextField)
})

test('Perfil tiene cuenta, perfiles, rutinas, historial y datos al pie', () => {
  const perfil = section('perfil')
  assert.ok(perfil.includes('id="profiles-list"'))
  assert.ok(perfil.includes('id="profile-create"'))
  assert.doesNotMatch(perfil, /id="profile-create-form"/)
  assert.ok(html.includes('id="dlg-profile-create"'))
  assert.ok(html.includes('id="profile-create-confirm"'))
  assert.ok(html.includes('id="profile-create-email"'))
  assert.ok(html.includes('name="profile-kind"'))
  assert.ok(perfil.includes('id="cuenta-status"'))
  assert.ok(perfil.includes('id="cuenta-setup"'))
  assert.ok(perfil.includes('id="account-login"'))
  assert.ok(perfil.includes('id="account-signup"'))
  assert.ok(perfil.includes('id="account-recover"'))
  assert.ok(perfil.includes('id="account-password"'))
  assert.ok(perfil.includes('id="profile-training"'))
  assert.ok(perfil.includes('id="profile-recent"'))
  assert.ok(perfil.includes('id="profile-data"'))
  assert.ok(perfil.includes('id="profile-name"'))
  assert.ok(perfil.includes('id="profile-city"'))
  assert.ok(perfil.includes('id="profile-sex"'))
  assert.match(perfil, />Cuenta</)
  assert.match(perfil, />Perfiles</)
  assert.match(perfil, />Rutinas e historial</)
  assert.match(perfil, />Datos personales</)
  const cuentaAt = perfil.indexOf('id="account-title"')
  const perfilesAt = perfil.indexOf('id="profiles-title"')
  const trainingAt = perfil.indexOf('id="profile-training"')
  const personalAt = perfil.indexOf('id="profile-personal"')
  assert.ok(cuentaAt < perfilesAt && perfilesAt < trainingAt && trainingAt < personalAt)
  assert.match(perfil, /href="#ajustes"/)
})

test('Formularios de cuenta: ids, name, labels, autocomplete y submit nativo', () => {
  const perfil = section('perfil')
  for (const [formId, emailId, passId, passAuto] of [
    ['account-login', 'login-email', 'login-password', 'current-password'],
    ['account-signup', 'signup-email', 'signup-password', 'new-password'],
  ]) {
    assert.ok(perfil.includes(`id="${formId}"`))
    assert.match(perfil, new RegExp(`<form id="${formId}"[^>]*>([\\s\\S]*?)</form>`))
    const form = perfil.match(new RegExp(`<form id="${formId}"[\\s\\S]*?</form>`))[0]
    assert.match(form, /method="post"/)
    assert.match(form, /type="submit"/)
    assert.match(form, new RegExp(`id="${emailId}"`))
    assert.match(form, /name="email"/)
    assert.match(form, /type="email"/)
    assert.match(form, /autocomplete="username"/)
    assert.match(form, new RegExp(`id="${passId}"`))
    assert.match(form, /name="password"/)
    assert.match(form, new RegExp(`autocomplete="${passAuto}"`))
    assert.doesNotMatch(form, /onpaste=/)
    assert.doesNotMatch(form, /autocomplete="off"/)
  }
  const recover = perfil.match(/<form id="account-recover"[\s\S]*?<\/form>/)[0]
  assert.match(recover, /method="post"/)
  assert.match(recover, /id="recover-email"/)
  assert.match(recover, /autocomplete="username"/)
  assert.match(recover, /type="submit"/)
  const password = perfil.match(/<form id="account-password"[\s\S]*?<\/form>/)[0]
  assert.match(password, /method="post"/)
  assert.match(password, /id="new-password"/)
  assert.match(password, /autocomplete="new-password"/)
  assert.match(password, /type="submit"/)
  assert.ok(perfil.includes('id="generate-password"'))
  assert.ok(html.includes('id="hist-clear-session"'))
  assert.ok(html.includes('Quitar filtro'))
})
