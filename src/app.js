import { APP_NAME, CACHE_NAME, STORAGE_KEYS } from './config.js'
import { createStore } from './store.js'
import { formatClock, routineSummary, routineTotals } from './format.js'
import { SEED_ROUTINES, buildTimeline, positionAt, cuesFor } from './routine.js'
import * as session from './session.js'
import { unlockAudio, playCue, setVolume, onStateChange, cancelAll, testSound, getAudioStatus, scheduler } from './audio.js'
import { requestWakeLock, releaseWakeLock, vibrate, capabilities, probeWakeLock } from './device.js'
import { applyViewport, measureEnvTopPx } from './viewport.js'
import { buildReport } from './diag.js'
import { detectEnv, installGuide, shouldOffer } from './install.js'

const store = createStore(localStorage)
const TABS = new Set(['inicio', 'rutinas', 'ajustes'])
const PHASE_COLOR = {
  warmup: 'var(--walk)',
  jog: 'var(--jog)',
  walk: 'var(--walk)',
  cooldown: 'var(--cool)',
}
const STEPS = {
  warmup: ['f-warm', 15, 0, 1800],
  jog: ['f-jog', 5, 5, 1800],
  walk: ['f-walk', 5, 5, 1800],
  blocks: ['f-blocks', 1, 1, 20],
  cool: ['f-cool', 15, 5, 1800],
}
const EDITOR_FIELDS = [
  ['name', 'f-name', 'e-name', null],
  ['warmupSec', 'f-warm', 'e-warm', 'h-warm'],
  ['jogSec', 'f-jog', 'e-jog', 'h-jog'],
  ['walkSec', 'f-walk', 'e-walk', 'h-walk'],
  ['blocks', 'f-blocks', 'e-blocks', null],
  ['cooldownSec', 'f-cool', 'e-cool', 'h-cool'],
]

let sessionState = null
let editorId = 'nueva'
let pendingDeleteId = null
let announcedKey = null
let controlsKey = ''
let rafId = 0
let intervalId = 0
let audioWatchId = 0
let ending = false
let audioReady = false
let resumeBanner = null
let reactivateBanner = null
let wakeBanner = null
let updateWorker = null
let updateBanner = null
let testGen = 0
const testTimers = []
let updateArmed = false
let installGate = false
let deferredInstall = null
const modalReturn = new WeakMap()
const modalProbes = new Map()

function el(id) {
  return document.getElementById(id)
}

function setText(node, text) {
  if (node && node.textContent !== text) node.textContent = text
}

function svgIcon(id) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('aria-hidden', 'true')
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use')
  use.setAttribute('href', `#${id}`)
  svg.append(use)
  return svg
}

function parseLoose(value) {
  const text = String(value).trim()
  if (text === '') return NaN
  return Number(text)
}

function parseHash() {
  let raw = location.hash.replace(/^#/, '')
  try {
    raw = decodeURIComponent(raw)
  } catch {
    raw = ''
  }
  if (!raw) raw = 'inicio'
  const slash = raw.indexOf('/')
  const head = slash === -1 ? raw : raw.slice(0, slash)
  const id = slash === -1 ? '' : raw.slice(slash + 1)
  if (head === 'editor') return { view: 'editor', id: id || 'nueva' }
  if (head === 'instalar') return { view: 'instalar', id: '' }
  if (TABS.has(head)) return { view: head, id: '' }
  return { view: 'inicio', id: '' }
}

function readInstallSkip() {
  try {
    return sessionStorage.getItem(STORAGE_KEYS.installSkip) === '1'
  } catch {
    return false
  }
}

function writeInstallSkip() {
  try {
    sessionStorage.setItem(STORAGE_KEYS.installSkip, '1')
  } catch { /* skip solo por pestaña */ }
}

function clearInstallSkip() {
  try {
    sessionStorage.removeItem(STORAGE_KEYS.installSkip)
  } catch { /* nada que borrar */ }
}

function currentEnv() {
  const standalone = navigator.standalone === true
    || window.matchMedia('(display-mode: standalone)').matches
  return detectEnv({
    ua: navigator.userAgent,
    platform: navigator.platform,
    maxTouchPoints: navigator.maxTouchPoints || 0,
    standalone,
    displayModeStandalone: window.matchMedia('(display-mode: standalone)').matches,
  })
}

function refreshInstallGate() {
  installGate = shouldOffer(currentEnv(), readInstallSkip())
}

function restoreFocus(node) {
  if (!node || node === document.body || node === document.documentElement) return
  if (!node.isConnected || typeof node.focus !== 'function') return
  node.focus()
}

function closeModal(modal) {
  if (!modal || modal.hidden) return
  const back = modalReturn.get(modal) || null
  modal.hidden = true
  modalReturn.delete(modal)
  restoreFocus(back)
}

function closeDialogs() {
  const open = [...document.querySelectorAll('.modal')].filter((modal) => !modal.hidden)
  const back = open.reduce((found, modal) => modalReturn.get(modal) || found, null)
  for (const modal of open) {
    modal.hidden = true
    modalReturn.delete(modal)
  }
  restoreFocus(back)
}

function openDialog(id) {
  const modal = el(id)
  if (!modal || !modal.hidden) return
  let back = document.activeElement
  const owner = back?.closest?.('.modal')
  if (owner) back = modalReturn.get(owner) || null
  for (const node of document.querySelectorAll('.modal')) {
    if (node.hidden) continue
    node.hidden = true
    modalReturn.delete(node)
  }
  modal.hidden = false
  if (
    back
    && back.isConnected
    && back !== document.body
    && back !== document.documentElement
    && !modal.contains(back)
  ) modalReturn.set(modal, back)
  modal.querySelector('button')?.focus()
  probeModal(id)
}

function probeModal(id) {
  const node = el(id)
  if (!node) return
  const card = node.querySelector('.modal-card')
  const target = card || node
  const rect = target.getBoundingClientRect()
  const hit = typeof document.elementFromPoint === 'function'
    ? document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
    : null
  const visible = !!hit && (hit === target || target.contains(hit))
  modalProbes.set(id, {
    id,
    rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
    visible,
  })
}

function readDisplayMode() {
  const modes = ['fullscreen', 'standalone', 'minimal-ui', 'browser', 'window-controls-overlay']
  for (const mode of modes) {
    if (window.matchMedia(`(display-mode: ${mode})`).matches) return mode
  }
  return null
}

function collectSnapshot() {
  const viewport = window.visualViewport
  const screen = window.screen
  const satFix = document.documentElement.style.getPropertyValue('--sat-fix').trim()
  return {
    ua: navigator.userAgent,
    standalone: navigator.standalone === true || window.matchMedia('(display-mode: standalone)').matches,
    displayMode: readDisplayMode(),
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    screen: screen ? { width: screen.width, height: screen.height } : null,
    devicePixelRatio: window.devicePixelRatio,
    visualViewport: viewport ? {
      width: viewport.width,
      height: viewport.height,
      offsetLeft: viewport.offsetLeft,
      offsetTop: viewport.offsetTop,
      scale: viewport.scale,
    } : null,
    envTopPx: measureEnvTopPx(document),
    satFix: satFix || null,
    audio: getAudioStatus(),
    capabilities: capabilities(),
    engine: store.getSettings().engine,
    cache: CACHE_NAME,
    modalProbe: [...modalProbes.values()],
  }
}

function clearTestTimers(cutAudio) {
  testGen += 1
  for (const id of testTimers) clearTimeout(id)
  testTimers.length = 0
  if (cutAudio) cancelAll()
}

async function playTestCue(type) {
  clearTestTimers(!sessionState)
  const gen = testGen
  const settings = store.getSettings()
  setVolume(settings.volume)
  await unlockAudio({ mode: settings.audioMode, engine: settings.engine })
  if (gen !== testGen) return
  try { playCue(type) } catch { /* el pitido no corta la pantalla */ }
}

async function playTestDemo() {
  clearTestTimers(!sessionState)
  const gen = testGen
  const settings = store.getSettings()
  setVolume(settings.volume)
  await unlockAudio({ mode: settings.audioMode, engine: settings.engine })
  if (gen !== testGen) return
  for (const [type, delay] of [['count', 0], ['count', 1000], ['count', 2000], ['start', 3000]]) {
    const id = setTimeout(() => {
      if (gen !== testGen) return
      try { playCue(type) } catch { /* sigue el resto de la demo */ }
    }, delay)
    testTimers.push(id)
  }
}

function showView(name) {
  const current = document.querySelector('.screen:not([hidden])')
  if (current?.dataset.screen === 'ajustes' && name !== 'ajustes') {
    clearTestTimers(!sessionState)
  }
  document.querySelectorAll('.screen').forEach((screen) => {
    screen.hidden = screen.dataset.screen !== name
  })
  el('app').dataset.tabs = TABS.has(name) ? '1' : '0'
  document.querySelectorAll('.tabbar a').forEach((link) => {
    if (link.dataset.tab === name) link.setAttribute('aria-current', 'page')
    else link.removeAttribute('aria-current')
  })
  closeDialogs()
  const active = document.querySelector('.screen:not([hidden])')
  if (active) active.scrollTop = 0
}

function route() {
  if (sessionState) {
    showView('curso')
    return
  }
  if (installGate) {
    showView('instalar')
    renderInstall()
    return
  }
  const { view, id } = parseHash()
  if (view === 'instalar') {
    showView('instalar')
    renderInstall()
    return
  }
  if (view === 'editor') {
    showView('editor')
    renderEditor(id)
    return
  }
  showView(view)
  if (view === 'inicio') renderHome()
  else if (view === 'rutinas') renderRoutines()
  else renderSettings()
}

function renderInstall() {
  const env = currentEnv()
  const guide = installGuide(env)
  setText(el('install-brand'), APP_NAME)
  setText(el('install-title'), guide.title)
  const list = el('install-steps')
  if (list) {
    list.replaceChildren()
    guide.steps.forEach((step, index) => {
      const li = document.createElement('li')
      const n = document.createElement('span')
      n.className = 'n'
      n.textContent = String(index + 1)
      const body = document.createElement('div')
      const title = document.createElement('b')
      title.textContent = step
      body.append(title)
      li.append(n, body)
      list.append(li)
    })
  }
  const showNative = guide.nativePrompt && !!deferredInstall
  const nativeBtn = el('install-native')
  const nativeHint = el('install-native-hint')
  if (nativeBtn) nativeBtn.hidden = !showNative
  if (nativeHint) nativeHint.hidden = !guide.nativePrompt
}

function readSessionRaw() {
  try {
    return localStorage.getItem(STORAGE_KEYS.session)
  } catch {
    return null
  }
}

function writeSession(state) {
  try {
    localStorage.setItem(STORAGE_KEYS.session, session.serialize(state))
  } catch { /* el cronómetro sigue en memoria */ }
}

function clearStoredSession() {
  try {
    localStorage.removeItem(STORAGE_KEYS.session)
  } catch { /* nada que borrar */ }
}

function lengthLabel(routine) {
  const clock = formatClock(routineTotals(routine).fixedSec)
  return routine.cooldownSec == null ? `${clock} + libre` : clock
}

function routineDescription(routine) {
  const blocks = `${routine.blocks} ${routine.blocks === 1 ? 'bloque' : 'bloques'} de ${formatClock(routine.jogSec)} de trote y ${formatClock(routine.walkSec)} de caminata`
  const tail = routine.cooldownSec == null
    ? 'enfriamiento libre'
    : `enfriamiento de ${formatClock(routine.cooldownSec)}`
  if (routine.warmupSec > 0) return `${formatClock(routine.warmupSec)} de calentamiento, ${blocks}, y ${tail}.`
  return `${blocks}, y ${tail}.`
}

function fillBar(host, routine, elapsedSec) {
  const timeline = buildTimeline(routine)
  const fixed = routineTotals(routine).fixedSec
  host.replaceChildren()
  let cursor = 0
  for (const seg of timeline) {
    if (seg.durationMs == null) {
      const open = document.createElement('i')
      open.className = 'open'
      open.style.setProperty('--c', 'var(--cool)')
      open.style.flex = String(Math.max(1, Math.round(fixed * 0.08) || 1))
      if (elapsedSec >= fixed) {
        const fill = document.createElement('b')
        fill.style.width = '100%'
        open.append(fill)
      }
      host.append(open)
      continue
    }
    const sec = seg.durationMs / 1000
    const start = cursor
    cursor += sec
    const item = document.createElement('i')
    item.style.setProperty('--c', PHASE_COLOR[seg.kind] || 'var(--muted)')
    item.style.flex = String(sec)
    const ratio = elapsedSec < 0 ? 1 : Math.max(0, Math.min(1, (elapsedSec - start) / sec))
    const fill = document.createElement('b')
    fill.style.width = `${ratio * 100}%`
    item.append(fill)
    host.append(item)
  }
}

function stepRow(n, dim, title, sub, dur) {
  const row = document.createElement('div')
  row.className = 'step'
  const num = document.createElement('span')
  num.className = dim ? 'n dim' : 'n'
  num.textContent = String(n)
  const text = document.createElement('span')
  text.className = 't'
  text.append(document.createTextNode(title))
  if (sub) {
    const small = document.createElement('small')
    small.textContent = sub
    text.append(small)
  }
  const time = document.createElement('span')
  time.className = dur === 'Libre' ? 'd' : 'd num'
  time.textContent = dur
  row.append(num, text, time)
  return row
}

function renderSteps(host, timeline) {
  host.replaceChildren()
  let n = 1
  let i = 0
  while (i < timeline.length) {
    const seg = timeline[i]
    if (seg.kind === 'jog' && timeline[i + 1]?.kind === 'walk' && timeline[i + 1].durationMs != null) {
      const walk = timeline[i + 1]
      const jogSec = seg.durationMs / 1000
      const walkSec = walk.durationMs / 1000
      host.append(stepRow(
        n,
        false,
        `Bloque ${seg.block}`,
        `${formatClock(jogSec)} trote · ${formatClock(walkSec)} caminata`,
        formatClock(jogSec + walkSec),
      ))
      n += 1
      i += 2
      continue
    }
    if (seg.kind === 'warmup') {
      host.append(stepRow(n, false, 'Calentamiento', 'Caminando', formatClock(seg.durationMs / 1000)))
      n += 1
      i += 1
      continue
    }
    if (seg.kind === 'cooldown') {
      const free = seg.durationMs == null
      host.append(stepRow(
        n,
        free,
        'Enfriamiento',
        free ? 'Caminando, sin tiempo fijo' : 'Caminando',
        free ? 'Libre' : formatClock(seg.durationMs / 1000),
      ))
      n += 1
      i += 1
      continue
    }
    const sec = seg.durationMs == null ? null : seg.durationMs / 1000
    host.append(stepRow(n, sec == null, seg.kind, '', sec == null ? 'Libre' : formatClock(sec)))
    n += 1
    i += 1
  }
}

function renderHome() {
  const routines = store.list()
  const settings = store.getSettings()
  const selected = store.get(settings.selectedRoutineId) || routines[0]
  const chips = el('chips')
  chips.replaceChildren()
  for (const routine of routines) {
    const label = document.createElement('label')
    const input = document.createElement('input')
    input.type = 'radio'
    input.name = 'routine'
    input.value = routine.id
    input.checked = routine.id === selected.id
    input.addEventListener('change', () => {
      if (!input.checked) return
      store.saveSettings({ selectedRoutineId: routine.id })
      renderHome()
    })
    label.append(input, document.createTextNode(routine.name))
    chips.append(label)
  }
  setText(el('h-title'), selected.name)
  setText(el('h-desc'), routineDescription(selected))
  const totals = routineTotals(selected)
  setText(el('h-total'), formatClock(totals.fixedSec))
  setText(el('h-blocks'), String(totals.blocks))
  setText(el('h-jog'), formatClock(totals.jogTotalSec))
  renderSteps(el('h-steps'), buildTimeline(selected))
}

function actionButton(label, icon, className, onClick) {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = className
  button.append(svgIcon(icon), document.createTextNode(label))
  button.addEventListener('click', onClick)
  return button
}

function renderRoutines() {
  const host = el('routine-list')
  host.replaceChildren()
  for (const routine of store.list()) {
    const article = document.createElement('article')
    article.className = 'r-item card'
    const link = document.createElement('a')
    link.className = 'r-link'
    link.href = `#editor/${encodeURIComponent(routine.id)}`
    const head = document.createElement('div')
    head.className = 'r-head'
    const name = document.createElement('span')
    name.className = 'r-name'
    name.append(document.createTextNode(routine.name))
    if (routine.id === 's1' || routine.id === 's2') {
      const badge = document.createElement('span')
      badge.className = 'r-badge'
      badge.textContent = 'predefinida'
      name.append(badge)
    }
    const time = document.createElement('span')
    time.className = 'muted num'
    time.textContent = lengthLabel(routine)
    head.append(name, time)
    const sum = document.createElement('div')
    sum.className = 'opt-sum'
    sum.textContent = routineSummary(routine)
    const bar = document.createElement('div')
    bar.className = 'tl'
    fillBar(bar, routine, -1)
    link.append(head, sum, bar)
    const actions = document.createElement('div')
    actions.className = 'r-actions'
    const copy = actionButton('Duplicar', 'i-copy', 'btn', () => {
      store.duplicate(routine.id)
      renderRoutines()
    })
    copy.setAttribute('aria-label', `Duplicar ${routine.name}`)
    const remove = actionButton('Eliminar', 'i-trash', 'btn danger', () => askDelete(routine.id))
    remove.setAttribute('aria-label', `Eliminar ${routine.name}`)
    actions.append(copy, remove)
    article.append(link, actions)
    host.append(article)
  }
}

function askDelete(id) {
  if (store.list().length <= 1) {
    openDialog('dlg-last')
    return
  }
  const routine = store.get(id)
  if (!routine) return
  pendingDeleteId = id
  setText(el('dlg-del-t'), `¿Eliminar «${routine.name}»?`)
  openDialog('dlg-delete')
}

function confirmDelete() {
  const id = pendingDeleteId
  pendingDeleteId = null
  closeModal(el('dlg-delete'))
  if (!id) return
  const result = store.remove(id)
  if (!result.ok) {
    if (result.error === 'No se puede eliminar la última rutina') openDialog('dlg-last')
    return
  }
  const here = parseHash()
  if (here.view === 'editor' && here.id === id) {
    if (location.hash !== '#rutinas') location.hash = '#rutinas'
    else route()
    return
  }
  if (here.view === 'rutinas') renderRoutines()
  else if (here.view === 'inicio') renderHome()
}

function readDraft() {
  return {
    name: el('f-name').value,
    warmupSec: parseLoose(el('f-warm').value),
    jogSec: parseLoose(el('f-jog').value),
    walkSec: parseLoose(el('f-walk').value),
    blocks: parseLoose(el('f-blocks').value),
    cooldownSec: el('cool-libre').checked ? null : parseLoose(el('f-cool').value),
  }
}

function syncCoolField() {
  const libre = el('cool-libre').checked
  el('cool-sec-field').hidden = libre
  el('cool-hint').hidden = !libre
}

function showEditorErrors(errors) {
  for (const [key, inputId, errId, hintId] of EDITOR_FIELDS) {
    const input = el(inputId)
    const err = el(errId)
    const hint = hintId ? el(hintId) : null
    const message = errors[key] || ''
    if (message) {
      err.hidden = false
      if (hint) hint.hidden = true
      err.replaceChildren(svgIcon('i-alert'), document.createTextNode(message))
      input.setAttribute('aria-invalid', 'true')
      input.setAttribute('aria-describedby', errId)
    } else {
      err.hidden = true
      err.replaceChildren()
      if (hint) hint.hidden = false
      input.removeAttribute('aria-invalid')
      if (hint) input.setAttribute('aria-describedby', hintId)
      else input.removeAttribute('aria-describedby')
    }
  }
}

function updateHints(draft) {
  if (Number.isInteger(draft.warmupSec) && draft.warmupSec >= 0) {
    setText(el('h-warm'), `= ${formatClock(draft.warmupSec)} · 0 para omitirlo`)
  }
  if (Number.isInteger(draft.jogSec) && draft.jogSec >= 0) setText(el('h-jog'), `= ${formatClock(draft.jogSec)}`)
  if (Number.isInteger(draft.walkSec) && draft.walkSec >= 0) setText(el('h-walk'), `= ${formatClock(draft.walkSec)}`)
  if (Number.isInteger(draft.cooldownSec) && draft.cooldownSec >= 0) {
    setText(el('h-cool'), `= ${formatClock(draft.cooldownSec)}`)
  }
}

function updateEditorPreview() {
  const draft = readDraft()
  updateHints(draft)
  const result = store.validateRoutine(draft)
  showEditorErrors(result.ok ? {} : result.errors)
  const label = el('preview-label')
  const bar = el('preview-bar')
  if (!result.ok) {
    setText(label, 'Revisa los campos')
    bar.replaceChildren()
    return
  }
  const routine = { ...draft, name: draft.name.trim() }
  setText(label, lengthLabel(routine))
  fillBar(bar, routine, -1)
}

function renderEditor(id) {
  editorId = id
  const isNew = id === 'nueva'
  const routine = isNew ? null : store.get(id)
  if (!isNew && !routine) {
    if (location.hash !== '#rutinas') location.hash = '#rutinas'
    else route()
    return
  }
  const source = routine || SEED_ROUTINES[0]
  setText(el('editor-title'), isNew ? 'Nueva rutina' : 'Editar rutina')
  el('editor-delete').hidden = isNew
  el('f-name').value = source.name
  el('f-warm').value = String(source.warmupSec)
  el('f-jog').value = String(source.jogSec)
  el('f-walk').value = String(source.walkSec)
  el('f-blocks').value = String(source.blocks)
  const libre = source.cooldownSec == null
  el('cool-libre').checked = libre
  el('cool-fixed').checked = !libre
  el('f-cool').value = String(source.cooldownSec ?? 120)
  syncCoolField()
  updateEditorPreview()
}

function onEditorSubmit(event) {
  event.preventDefault()
  const draft = readDraft()
  const result = editorId === 'nueva' ? store.create(draft) : store.update(editorId, draft)
  if (!result.ok) {
    if (result.errors) {
      showEditorErrors(result.errors)
      updateEditorPreview()
      el('editor-form').querySelector('[aria-invalid="true"]')?.focus()
    } else if (location.hash !== '#rutinas') location.hash = '#rutinas'
    else route()
    return
  }
  if (location.hash !== '#rutinas') location.hash = '#rutinas'
  else route()
}

function renderCap(id, ok, yes, no) {
  const node = el(id)
  node.classList.toggle('off', !ok)
  setText(node.querySelector('small'), ok ? yes : no)
}

function renderSettings() {
  const settings = store.getSettings()
  const caps = capabilities()
  const env = currentEnv()
  const unsupported = !caps.audioSession
  const ambient = el('mode-ambient')
  const transient = el('mode-transient')
  ambient.disabled = unsupported
  transient.disabled = unsupported
  ambient.checked = settings.audioMode !== 'transient'
  transient.checked = settings.audioMode === 'transient'
  el('mode-seg').setAttribute('aria-disabled', unsupported ? 'true' : 'false')
  el('mode-unsupported').hidden = !unsupported
  const engineWeb = el('engine-webaudio')
  const engineMedia = el('engine-media')
  if (engineWeb && engineMedia) {
    engineWeb.checked = settings.engine !== 'media'
    engineMedia.checked = settings.engine === 'media'
  }
  el('vol').value = String(Math.round(settings.volume * 100))
  setVolume(settings.volume)
  renderCap('cap-mix', caps.audioSession, 'Disponible', 'No disponible')
  renderCap('cap-wake', caps.wakeLock, 'Disponible', 'No disponible')
  renderCap('cap-vibrate', caps.vibrate, 'Disponible', 'No disponible en este dispositivo')
  const showInstall = !env.standalone
  for (const id of ['install-settings-label', 'install-settings', 'install-settings-help']) {
    const node = el(id)
    if (node) node.hidden = !showInstall
  }
  const diag = el('diag')
  if (diag) diag.textContent = buildReport(collectSnapshot())
}

function setGrantRow(id, ok, detail) {
  const row = el(id)
  if (!row) return
  row.classList.toggle('ok', ok)
  row.classList.toggle('bad', !ok)
  const small = row.querySelector('small')
  if (small) small.textContent = detail
}

function wakeLabel(result) {
  if (result === 'granted') return 'Concedida'
  if (result === 'denied') return 'Denegada'
  return 'No disponible'
}

async function runGrant() {
  const settings = store.getSettings()
  setVolume(settings.volume)
  let soundOk = false
  let soundDetail = 'sin audio'
  try {
    await unlockAudio({ mode: settings.audioMode, engine: settings.engine })
    const status = await testSound({ mode: settings.audioMode, engine: settings.engine })
    soundOk = Boolean(status?.ok)
    soundDetail = soundOk ? 'Activo' : (status?.error || status?.lastError || 'sin audio')
  } catch (err) {
    soundDetail = err?.name || 'sin audio'
  }
  const wake = await probeWakeLock()
  setGrantRow('grant-sound', soundOk, soundDetail)
  setGrantRow('grant-wake', wake === 'granted', wakeLabel(wake))
}

function skipInstall() {
  writeInstallSkip()
  installGate = false
  if (location.hash.replace(/^#/, '') === 'instalar') {
    location.hash = 'inicio'
    return
  }
  route()
}

function reopenInstall() {
  clearInstallSkip()
  installGate = true
  location.hash = 'instalar'
  route()
}

async function promptNativeInstall() {
  if (!deferredInstall) return
  const event = deferredInstall
  deferredInstall = null
  try {
    await event.prompt()
  } catch { /* el usuario puede cancelar */ }
  renderInstall()
}

async function copyDiag() {
  const text = el('diag')?.textContent || buildReport(collectSnapshot())
  const status = el('diag-copy-status')
  try {
    await navigator.clipboard.writeText(text)
    if (status) status.textContent = 'Informe copiado'
  } catch {
    if (status) status.textContent = 'Selecciona el texto del informe y cópialo'
    el('diag')?.focus()
  }
}

function currentRoutine() {
  if (!sessionState) return null
  return store.get(sessionState.routineId)
}

function isFinished(timeline, elapsedMs) {
  const last = timeline[timeline.length - 1]
  if (!last || last.durationMs == null) return false
  return elapsedMs >= last.startMs + last.durationMs
}

function phaseCue(kind) {
  if (kind === 'jog') return 'toJog'
  if (kind === 'walk' || kind === 'warmup') return 'toWalk'
  if (kind === 'cooldown') return 'toCooldown'
  return null
}

function phaseWord(pos) {
  const kind = pos.segment?.kind
  if (kind === 'jog') return 'Trota'
  if (kind === 'warmup' || kind === 'walk') return 'Camina'
  return 'Enfriamiento'
}

function timeText(pos) {
  if (pos.openEnded) return `+${formatClock(Math.floor(pos.inSegmentMs / 1000))}`
  return formatClock(Math.ceil((pos.remainingMs ?? 0) / 1000))
}

function liveMessage(pos, routine) {
  if (sessionState?.pausedAt != null) return 'Sesión en pausa.'
  const seg = pos.segment
  if (!seg) return ''
  if (seg.kind === 'warmup') return 'Calentamiento.'
  if (seg.kind === 'jog') return `Trotar. Bloque ${seg.block} de ${routine.blocks}.`
  if (seg.kind === 'walk') return `Caminar. Bloque ${seg.block} de ${routine.blocks}.`
  if (seg.durationMs == null) return 'Enfriamiento libre. Rutina completada.'
  return 'Enfriamiento.'
}

function headEyebrow(pos, routine) {
  const seg = pos.segment
  if (sessionState.pausedAt != null) {
    if (seg?.kind === 'jog') return `Trote · Bloque ${seg.block} / ${routine.blocks}`
    if (seg?.kind === 'walk') return `Caminata · Bloque ${seg.block} / ${routine.blocks}`
    if (seg?.kind === 'warmup') return 'Calentamiento'
    return 'Enfriamiento'
  }
  if (seg?.kind === 'warmup') return 'Calentamiento'
  if (seg?.kind === 'jog' || seg?.kind === 'walk') return `Bloque ${seg.block} / ${routine.blocks}`
  if (seg?.durationMs == null) return `Rutina completada · ${formatClock(routineTotals(routine).fixedSec)}`
  return 'Enfriamiento'
}

function headTitle(pos) {
  if (sessionState.pausedAt != null) return 'En pausa'
  const kind = pos.segment?.kind
  if (kind === 'jog') return 'Trota'
  if (kind === 'walk' || kind === 'warmup') return 'Camina'
  if (pos.openEnded) return 'Enfriamiento libre'
  return 'Enfriamiento'
}

function ringLabel(pos) {
  if (sessionState.pausedAt != null) return 'Detenido'
  const kind = pos.segment?.kind
  if (kind === 'warmup') return 'Calentamiento'
  if (kind === 'jog') return 'Trote'
  if (kind === 'walk') return 'Caminata'
  if (pos.openEnded) return 'Caminando'
  return 'Enfriamiento'
}

function renderNext(pos, timeline) {
  const node = el('run-next')
  const sig = sessionState.pausedAt != null ? 'paused' : pos.openEnded ? 'free' : String(pos.index)
  if (node.dataset.sig === sig) return
  node.dataset.sig = sig
  node.replaceChildren()
  node.classList.toggle('muted', sessionState.pausedAt != null)
  if (sessionState.pausedAt != null) {
    node.textContent = 'Sin pitidos en pausa'
    return
  }
  if (pos.openEnded) {
    node.textContent = 'Camina a tu ritmo'
    return
  }
  const next = timeline[pos.index + 1]
  if (!next) return
  const dot = document.createElement('i')
  dot.className = 'dot'
  dot.style.setProperty('--c', PHASE_COLOR[next.kind] || 'var(--muted)')
  let phrase = 'Sigue: '
  if (next.kind === 'jog') phrase += 'trotar '
  else if (next.kind === 'walk') phrase += 'caminar '
  else if (next.durationMs == null) phrase += 'enfriamiento libre'
  else phrase += 'enfriamiento '
  node.append(dot, document.createTextNode(phrase))
  if (next.durationMs != null) {
    const time = document.createElement('span')
    time.className = 'num'
    time.textContent = formatClock(next.durationMs / 1000)
    node.append(time)
  }
}

function goButton(label, icon, pause, onClick) {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = pause ? 'go pause' : 'go'
  button.append(svgIcon(icon), document.createTextNode(label))
  button.addEventListener('click', onClick)
  return button
}

function tileButton(label, icon, stop, onClick) {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = stop ? 'tile stop' : 'tile'
  button.append(svgIcon(icon), document.createTextNode(label))
  button.addEventListener('click', onClick)
  return button
}

function syncControls(mode) {
  if (mode === controlsKey) return
  controlsKey = mode
  const box = el('run-controls')
  box.replaceChildren()
  if (mode === 'paused') {
    box.style.gridTemplateColumns = '1fr 76px'
    box.append(goButton('Reanudar', 'i-play', false, resumeSession), tileButton('Terminar', 'i-stop', true, onEnd))
  } else if (mode === 'free') {
    box.style.gridTemplateColumns = '76px 1fr'
    box.append(tileButton('Bloquear', 'i-lock', false, () => setLocked(true)), goButton('Terminar', 'i-check', false, finishSession))
  } else {
    box.style.gridTemplateColumns = '76px 1fr 76px'
    box.append(
      tileButton('Bloquear', 'i-lock', false, () => setLocked(true)),
      goButton('Pausa', 'i-pause', true, pauseSession),
      tileButton('Terminar', 'i-stop', true, onEnd),
    )
  }
}

function renderLockStatus(pos) {
  const word = phaseWord(pos)
  const time = timeText(pos)
  const host = el('lock-status')
  const sig = `${word}|${time}`
  if (host.dataset.sig === sig) return
  host.dataset.sig = sig
  host.replaceChildren(document.createTextNode(`${word} · `))
  const num = document.createElement('span')
  num.className = 'num'
  num.textContent = time
  host.append(num)
  el('lock-dot').style.setProperty('--c', PHASE_COLOR[pos.segment?.kind] || 'var(--jog)')
}

function announce(pos, routine) {
  const key = sessionState.pausedAt != null ? 'paused' : String(pos.index)
  if (key === announcedKey) return
  const previous = announcedKey
  announcedKey = key
  setText(el('run-live'), liveMessage(pos, routine))
  if (previous == null || sessionState.pausedAt != null || previous === 'paused') return
  vibrate(pos.segment?.kind === 'jog' ? [120] : [80, 60, 80])
}

function renderRun(routine, timeline, pos, elapsedMs) {
  const screen = el('curso')
  const kind = pos.segment?.kind
  screen.classList.toggle('walk', kind === 'walk' || kind === 'warmup')
  screen.classList.toggle('cool', kind === 'cooldown')
  screen.classList.toggle('paused', sessionState.pausedAt != null)
  setText(el('run-name'), routine.name)
  setText(el('run-elapsed'), ` ${formatClock(Math.floor(elapsedMs / 1000))}`)
  const wrap = el('run-fixed-wrap')
  if (pos.openEnded) wrap.hidden = true
  else {
    wrap.hidden = false
    setText(el('run-fixed'), formatClock(routineTotals(routine).fixedSec))
  }
  const elapsedSec = elapsedMs / 1000
  const fixed = routineTotals(routine).fixedSec
  fillBar(el('run-bar'), routine, elapsedSec)
  const shown = String(Math.min(fixed, Math.max(0, Math.floor(elapsedSec))))
  el('run-bar').setAttribute('aria-valuemax', String(fixed))
  if (el('run-bar').getAttribute('aria-valuenow') !== shown) {
    el('run-bar').setAttribute('aria-valuenow', shown)
  }
  setText(el('run-eyebrow'), headEyebrow(pos, routine))
  const title = el('run-title')
  setText(title, headTitle(pos))
  title.classList.toggle('compact', Boolean(pos.openEnded) && sessionState.pausedAt == null)
  title.classList.toggle('white', sessionState.pausedAt != null)
  setText(el('run-label'), ringLabel(pos))
  setText(el('run-time'), timeText(pos))
  renderNext(pos, timeline)
  const duration = pos.segment?.durationMs
  const progress = duration ? Math.max(0, Math.min(1, pos.inSegmentMs / duration)) : 1
  el('run-prog').style.strokeDasharray = `${(75 * progress).toFixed(2)} 100`
  const mode = sessionState.pausedAt != null ? 'paused' : pos.openEnded ? 'free' : 'run'
  syncControls(mode)
  renderLockStatus(pos)
  announce(pos, routine)
}

function tickUI() {
  if (!sessionState) return
  const routine = currentRoutine()
  if (!routine) {
    finishSession()
    return
  }
  const timeline = buildTimeline(routine)
  const elapsedMs = session.elapsed(sessionState, Date.now())
  if (sessionState.pausedAt == null && isFinished(timeline, elapsedMs)) {
    finishSession()
    return
  }
  const pos = positionAt(timeline, elapsedMs)
  if (!pos?.segment) return
  renderRun(routine, timeline, pos, elapsedMs)
}

function startLoops() {
  stopLoops()
  const frame = () => {
    if (!sessionState) return
    tickUI()
    if (!sessionState) return
    rafId = requestAnimationFrame(frame)
  }
  rafId = requestAnimationFrame(frame)
  intervalId = setInterval(() => {
    if (!sessionState || sessionState.pausedAt != null) return
    scheduler.tick(session.elapsed(sessionState, Date.now()))
  }, 250)
}

function stopLoops() {
  if (rafId) cancelAnimationFrame(rafId)
  if (intervalId) clearInterval(intervalId)
  rafId = 0
  intervalId = 0
}

function resetRunChrome() {
  announcedKey = null
  controlsKey = ''
  const next = el('run-next')
  if (next) delete next.dataset.sig
  const status = el('lock-status')
  if (status) delete status.dataset.sig
}

function armAudio(mode) {
  const settings = store.getSettings()
  setVolume(settings.volume)
  audioReady = true
  const ready = unlockAudio({ mode, engine: settings.engine })
  return Promise.resolve(ready).then((result) => {
    // pointerdown + click del banner pueden armar dos veces el mismo gesto:
    // cancelar antes de re-agendar evita pitidos duplicados en la ventana.
    if (sessionState && sessionState.pausedAt == null) {
      clearTestTimers(true)
      scheduleNow()
    }
    return result
  })
}

function clearAudioWatch() {
  if (audioWatchId) clearTimeout(audioWatchId)
  audioWatchId = 0
}

function watchAudioAfterStart() {
  clearAudioWatch()
  audioWatchId = setTimeout(() => {
    audioWatchId = 0
    if (!sessionState || sessionState.pausedAt != null) return
    const status = getAudioStatus()
    const stalled = status.engine === 'media'
      ? Boolean(status.lastError)
      : status.ctxState !== 'running'
    if (!stalled) return
    showReactivateBanner(status.lastError || `contexto ${status.ctxState ?? 'suspended'}`)
  }, 800)
}

function formatTestResult(status) {
  if (!status?.ok) return status?.error || status?.lastError || 'sin audio'
  if (status.engine === 'media') {
    return `Motor: Alternativo · audioSession: ${status.sessionType}`
  }
  return `Contexto: ${status.ctxState} · audioSession: ${status.sessionType} · Motor: Estándar`
}

function askWake() {
  requestWakeLock({ onFail: showWakeBanner })
}

function removeNode(node) {
  node?.remove()
}

function clearBanners() {
  removeNode(resumeBanner)
  removeNode(reactivateBanner)
  removeNode(wakeBanner)
  resumeBanner = null
  reactivateBanner = null
  wakeBanner = null
}

function bannerButton(title, detail, onClick) {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'audio-banner'
  const span = document.createElement('span')
  const strong = document.createElement('strong')
  strong.textContent = title
  const small = document.createElement('small')
  small.textContent = detail
  span.append(strong, small)
  button.append(svgIcon('i-sound'), span)
  button.addEventListener('click', onClick)
  return button
}

function showResumeBanner() {
  if (resumeBanner) return
  resumeBanner = bannerButton(
    'Toca para reanudar el sonido',
    'La sesión sigue; el sonido espera un toque.',
    () => {
      armAudio(store.getSettings().audioMode)
      askWake()
      removeNode(resumeBanner)
      resumeBanner = null
    },
  )
  el('banners').append(resumeBanner)
}

function showReactivateBanner(reason) {
  if (reactivateBanner || resumeBanner || !sessionState) return
  reactivateBanner = bannerButton(
    'Toca para reactivar el sonido',
    reason || 'El iPhone pausó los pitidos al salir de la app',
    () => {
      armAudio(store.getSettings().audioMode)
      removeNode(reactivateBanner)
      reactivateBanner = null
    },
  )
  el('banners').append(reactivateBanner)
}

function showWakeBanner() {
  if (wakeBanner || !sessionState) return
  wakeBanner = document.createElement('div')
  wakeBanner.className = 'audio-banner static'
  wakeBanner.setAttribute('role', 'status')
  const span = document.createElement('span')
  const strong = document.createElement('strong')
  strong.textContent = 'Mantén la pantalla encendida'
  const small = document.createElement('small')
  small.textContent = 'No se pudo evitar el apagado; el cronómetro sigue.'
  span.append(strong, small)
  wakeBanner.append(svgIcon('i-pocket'), span)
  el('banners').append(wakeBanner)
}

function scheduleNow() {
  const routine = currentRoutine()
  if (!routine || !sessionState || sessionState.pausedAt != null) return
  scheduler.setCues(cuesFor(buildTimeline(routine)))
  scheduler.tick(session.elapsed(sessionState, Date.now()))
}

function startSession() {
  const settings = store.getSettings()
  const routine = store.get(settings.selectedRoutineId)
  if (!routine) return
  sessionState = session.start(routine.id, Date.now())
  writeSession(sessionState)
  resetRunChrome()
  setLocked(false)
  clearBanners()
  armAudio(settings.audioMode)
  askWake()
  watchAudioAfterStart()
  startLoops()
  showView('curso')
  tickUI()
  el('run-controls').querySelector('.go')?.focus()
}

function pauseSession() {
  if (!sessionState || sessionState.pausedAt != null) return
  sessionState = session.pause(sessionState, Date.now())
  writeSession(sessionState)
  clearTestTimers(true)
  tickUI()
}

function resumeSession() {
  if (!sessionState || sessionState.pausedAt == null) return
  sessionState = session.resume(sessionState, Date.now())
  writeSession(sessionState)
  armAudio(store.getSettings().audioMode)
  removeNode(resumeBanner)
  resumeBanner = null
  tickUI()
}

function onEnd() {
  const routine = currentRoutine()
  if (!routine || !sessionState) return
  const pos = positionAt(buildTimeline(routine), session.elapsed(sessionState, Date.now()))
  if (pos.openEnded) {
    finishSession()
    return
  }
  setText(el('end-elapsed'), formatClock(Math.floor(session.elapsed(sessionState, Date.now()) / 1000)))
  setText(el('end-fixed'), formatClock(routineTotals(routine).fixedSec))
  openDialog('dlg-end')
}

function finishSession() {
  if (ending) return
  ending = true
  sessionState = null
  clearAudioWatch()
  clearTestTimers(true)
  Promise.resolve(releaseWakeLock()).catch(() => {})
  clearStoredSession()
  stopLoops()
  setLocked(false)
  clearBanners()
  resetRunChrome()
  audioReady = false
  ending = false
  if (location.hash !== '#inicio') location.hash = '#inicio'
  route()
  showUpdateBanner()
}

function setLocked(on) {
  const overlay = el('lock')
  const screen = el('curso')
  if (!overlay || !screen) return
  overlay.hidden = !on
  screen.classList.toggle('is-locked', on)
  el('lock-btn').classList.remove('holding')
  for (const child of screen.children) {
    if (child === overlay) continue
    if (on) child.setAttribute('inert', '')
    else child.removeAttribute('inert')
  }
  if (on) {
    el('lock-btn').focus()
    probeModal('lock')
  }
}

function unlock() {
  setLocked(false)
  el('run-controls').querySelector('.go')?.focus()
}

function wireHold(button, onDone) {
  let timer = 0
  const cancel = () => {
    window.clearTimeout(timer)
    timer = 0
    button.classList.remove('holding')
  }
  const start = (event) => {
    if (typeof event.button === 'number' && event.button !== 0) return
    event.preventDefault()
    cancel()
    button.classList.add('holding')
    timer = window.setTimeout(() => {
      cancel()
      onDone()
    }, 1000)
  }
  button.addEventListener('pointerdown', start)
  for (const type of ['pointerup', 'pointerleave', 'pointercancel']) {
    button.addEventListener(type, cancel)
  }
  button.addEventListener('contextmenu', (event) => event.preventDefault())
  button.addEventListener('keydown', (event) => {
    if (event.repeat) return
    if (event.key !== ' ' && event.key !== 'Enter') return
    start(event)
  })
  button.addEventListener('keyup', (event) => {
    if (event.key === ' ' || event.key === 'Enter') cancel()
  })
}

function onVisible() {
  if (document.visibilityState !== 'visible' || !sessionState) return
  askWake()
  const routine = currentRoutine()
  if (routine && audioReady && sessionState.pausedAt == null) {
    const timeline = buildTimeline(routine)
    const elapsedMs = session.elapsed(sessionState, Date.now())
    if (!isFinished(timeline, elapsedMs)) {
      const pos = positionAt(timeline, elapsedMs)
      const type = phaseCue(pos.segment?.kind)
      if (type) {
        try { playCue(type) } catch { /* el cronómetro sigue */ }
      }
    }
  }
  tickUI()
}

function restoreOrRoute() {
  const raw = readSessionRaw()
  const restored = raw ? session.restore(raw) : null
  const routine = restored ? store.get(restored.routineId) : null
  if (!restored || !routine) {
    if (raw) clearStoredSession()
    route()
    return
  }
  if (isFinished(buildTimeline(routine), session.elapsed(restored, Date.now()))) {
    clearStoredSession()
    route()
    return
  }
  sessionState = restored
  resetRunChrome()
  showResumeBanner()
  startLoops()
  showView('curso')
  tickUI()
  resumeBanner?.focus()
}

function noteUpdate(worker) {
  if (!worker || !navigator.serviceWorker.controller) return
  updateWorker = worker
  if (!sessionState) showUpdateBanner()
}

function showUpdateBanner() {
  if (updateBanner || sessionState) return
  const host = el('app')
  if (!host) return
  updateBanner = document.createElement('button')
  updateBanner.type = 'button'
  updateBanner.className = 'update-banner'
  updateBanner.setAttribute('aria-live', 'polite')
  const span = document.createElement('span')
  const strong = document.createElement('strong')
  strong.textContent = 'Nueva versión disponible'
  const small = document.createElement('small')
  small.textContent = 'Toca para actualizar'
  span.append(strong, small)
  updateBanner.append(span)
  updateBanner.addEventListener('click', () => { void forceAppUpdate() })
  host.append(updateBanner)
}

function reloadForUpdate() {
  if (updateArmed) return
  updateArmed = true
  if (updateWorker) {
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      location.reload()
    }, { once: true })
    updateWorker.postMessage({ type: 'SKIP_WAITING' })
  }
  setTimeout(() => { location.reload() }, 800)
}

async function clearSiteCaches() {
  if (!window.caches?.keys) return
  const keys = await caches.keys()
  await Promise.all(keys.map((key) => caches.delete(key)))
}

async function forceAppUpdate() {
  if (updateArmed) return
  updateArmed = true
  const status = el('diag-copy-status')
  if (status) status.textContent = 'Actualizando…'
  try {
    const registration = await navigator.serviceWorker.getRegistration()
    if (registration?.waiting) {
      registration.waiting.postMessage({ type: 'SKIP_WAITING' })
    } else if (registration?.installing) {
      await new Promise((resolve) => {
        const worker = registration.installing
        worker.addEventListener('statechange', () => {
          if (worker.state === 'installed' || worker.state === 'activated') resolve()
        })
        setTimeout(resolve, 4000)
      })
      registration.waiting?.postMessage({ type: 'SKIP_WAITING' })
    }
    const regs = await navigator.serviceWorker.getRegistrations()
    await Promise.all(regs.map((reg) => reg.unregister()))
    await clearSiteCaches()
  } catch { /* igual se recarga */ }
  location.reload()
}

function watchRegistration(registration) {
  if (!registration) return
  if (registration.waiting) noteUpdate(registration.waiting)
  registration.addEventListener('updatefound', () => {
    const installing = registration.installing
    if (!installing) return
    installing.addEventListener('statechange', () => {
      if (installing.state === 'installed') noteUpdate(installing)
      if (installing.state === 'activated' && !sessionState) {
        // SW nuevo con skipWaiting: recargar para tomar getfit-vN
        location.reload()
      }
    })
  })
}

async function remoteCacheName() {
  const response = await fetch(`./sw.js?t=${Date.now()}`, { cache: 'no-store' })
  if (!response.ok) return null
  const text = await response.text()
  const match = text.match(/const CACHE = ['"]([^'"]+)['"]/)
  return match ? match[1] : null
}

async function checkForUpdate() {
  if (!('serviceWorker' in navigator)) return false
  try {
    const registration = await navigator.serviceWorker.getRegistration()
    if (registration) {
      watchRegistration(registration)
      const installing = registration.installing
      const waitInstalled = installing
        ? new Promise((resolve) => {
          installing.addEventListener('statechange', () => {
            if (installing.state === 'installed' || installing.state === 'activated') resolve()
          })
          setTimeout(resolve, 5000)
        })
        : Promise.resolve()
      await registration.update()
      await waitInstalled
      if (registration.waiting) {
        noteUpdate(registration.waiting)
        showUpdateBanner()
        return true
      }
    }
    const remote = await remoteCacheName()
    if (remote && remote !== CACHE_NAME) {
      showUpdateBanner()
      return true
    }
    return Boolean(updateWorker)
  } catch {
    return false
  }
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return
  navigator.serviceWorker.addEventListener('message', (event) => {
    if (event.data?.type !== 'CACHE_UPDATED') return
    if (event.data.cache && event.data.cache !== CACHE_NAME && !sessionState) {
      location.reload()
    }
  })
  const boot = () => {
    navigator.serviceWorker.register('./sw.js').then((registration) => {
      watchRegistration(registration)
      void checkForUpdate()
    }).catch(() => {})
  }
  if (document.readyState === 'complete') boot()
  else window.addEventListener('load', boot)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void checkForUpdate()
  })
  window.addEventListener('pageshow', () => { void checkForUpdate() })
}

function boot() {
  applyViewport()
  window.__getfit = { report: () => buildReport(collectSnapshot()) }
  setText(el('brand-name'), APP_NAME)
  document.title = APP_NAME
  setVolume(store.getSettings().volume)
  refreshInstallGate()
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault()
    deferredInstall = event
    if (document.querySelector('[data-screen="instalar"]:not([hidden])')) renderInstall()
  })
  el('start').addEventListener('click', startSession)
  el('end-confirm').addEventListener('click', finishSession)
  el('delete-confirm').addEventListener('click', confirmDelete)
  el('editor-delete').addEventListener('click', () => {
    if (editorId && editorId !== 'nueva') askDelete(editorId)
  })
  el('restore-seeds').addEventListener('click', () => {
    store.resetSeeds()
    renderRoutines()
  })
  el('editor-form').addEventListener('submit', onEditorSubmit)
  el('editor-form').addEventListener('input', () => {
    syncCoolField()
    updateEditorPreview()
  })
  el('editor-form').addEventListener('change', () => {
    syncCoolField()
    updateEditorPreview()
  })
  el('editor-form').addEventListener('click', (event) => {
    const button = event.target.closest('[data-step]')
    if (!button) return
    const spec = STEPS[button.dataset.step]
    if (!spec) return
    const [inputId, delta, min, max] = spec
    const input = el(inputId)
    const current = parseLoose(input.value)
    const base = Number.isInteger(current) ? current : min
    const dir = Number(button.dataset.dir) || 0
    input.value = String(Math.min(max, Math.max(min, base + dir * delta)))
    syncCoolField()
    updateEditorPreview()
  })
  for (const input of document.querySelectorAll('input[name="mode"]')) {
    input.addEventListener('change', () => {
      if (!input.checked || input.disabled) return
      store.saveSettings({ audioMode: input.value })
    })
  }
  for (const input of document.querySelectorAll('input[name="engine"]')) {
    input.addEventListener('change', () => {
      if (!input.checked) return
      store.saveSettings({ engine: input.value })
    })
  }
  el('vol').addEventListener('input', () => {
    const volume = Number(el('vol').value) / 100
    store.saveSettings({ volume })
    setVolume(volume)
  })
  el('test-count')?.addEventListener('click', () => { playTestCue('count') })
  el('test-start')?.addEventListener('click', () => { playTestCue('start') })
  el('test-finish')?.addEventListener('click', () => { playTestCue('finish') })
  el('test-demo')?.addEventListener('click', () => { playTestDemo() })
  el('test-sound').addEventListener('click', async () => {
    const settings = store.getSettings()
    setVolume(settings.volume)
    const node = el('test-result')
    try {
      const status = await testSound({ mode: settings.audioMode, engine: settings.engine })
      if (node) node.textContent = formatTestResult(status)
    } catch (err) {
      if (node) node.textContent = err?.name || 'sin audio'
    }
  })
  el('grant')?.addEventListener('click', () => {
    runGrant()
  })
  el('install-skip')?.addEventListener('click', skipInstall)
  el('install-native')?.addEventListener('click', () => {
    promptNativeInstall()
  })
  el('reopen-install')?.addEventListener('click', reopenInstall)
  el('check-update')?.addEventListener('click', async () => {
    const status = el('diag-copy-status')
    if (status) status.textContent = 'Buscando…'
    const found = await checkForUpdate()
    if (found || updateWorker) {
      if (status) status.textContent = 'Hay versión nueva: actualizando…'
      await forceAppUpdate()
      return
    }
    // Comparación directa con la red por si el SW de iOS no avisó.
    try {
      const remote = await remoteCacheName()
      if (remote && remote !== CACHE_NAME) {
        if (status) status.textContent = `Red tiene ${remote}: forzando…`
        await forceAppUpdate()
        return
      }
    } catch { /* caer al mensaje de abajo */ }
    if (status) {
      status.textContent = 'No hay actualización pendiente. Si el informe no muestra la cache nueva, tocá de nuevo o abrí la URL en Safari una vez.'
    }
  })
  el('copy-diag')?.addEventListener('click', () => {
    copyDiag()
  })
  document.querySelectorAll('[data-close]').forEach((button) => {
    button.addEventListener('click', () => {
      closeModal(button.closest('.modal'))
    })
  })
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return
    const open = document.querySelector('.modal:not([hidden])')
    if (!open) return
    event.preventDefault()
    closeModal(open)
  })
  wireHold(el('lock-btn'), unlock)
  el('lock').addEventListener('touchmove', (event) => event.preventDefault(), { passive: false })
  onStateChange((state) => {
    if (state === 'running') {
      removeNode(reactivateBanner)
      reactivateBanner = null
      return
    }
    if ((state === 'interrupted' || state === 'suspended') && sessionState) {
      showReactivateBanner(getAudioStatus().lastError || `contexto ${state}`)
    }
  })
  document.addEventListener('pointerdown', () => {
    if (!sessionState) return
    const status = getAudioStatus()
    // Motor Alternativo: no re-desbloquear si ya está armado; unlockAudio pisa el único <audio>.
    if (status.engine === 'media') {
      if (!status.lastError) return
    } else if (status.ctxState === 'running') {
      return
    }
    armAudio(store.getSettings().audioMode)
  }, true)
  document.addEventListener('visibilitychange', onVisible)
  registerServiceWorker()
  window.addEventListener('hashchange', () => {
    if (sessionState) {
      showView('curso')
      return
    }
    route()
  })
  restoreOrRoute()
}

boot()
