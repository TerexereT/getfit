import {
  APP_NAME,
  CACHE_NAME,
  STORAGE_KEYS,
  GUEST_SPACE,
  keysFor,
  readSpaceId,
  readSpaceUid,
  isGuestSpace,
  normalizeTheme,
  applyDocumentTheme,
} from './config.js'
import { parseCacheName, remoteIsNewer, withTimeout } from './update.js'
import { withBusy } from './busy.js'
import {
  createStore,
  resolveRoutineIdForDay,
  activeWeekOf,
  validateWeek,
  WEEKDAY_ORDER,
  WEEKDAY_NAMES,
  WEEKDAY_SHORT,
} from './store.js'
import { formatClock, routineSummary, routineTotals } from './format.js'
import {
  buildOutingSummary,
  buildOutingTimeline,
  buildOutingPartner,
  cardioPhases,
  setRestSec,
  setWorkSec,
  outingSetColumns,
} from './outing.js'
import { SEED_ROUTINES, buildTimeline, positionAt, cuesFor, kindOf, cardioOf, sessionModeOf, hasStrengthPart, orderOf } from './routine.js'
import { countdownCue } from './cues.js'
import * as session from './session.js'
import { unlockAudio, playCue, setVolume, onStateChange, cancelAll, testSound, getAudioStatus, scheduler } from './audio.js'
import { requestWakeLock, releaseWakeLock, vibrate, capabilities, probeWakeLock } from './device.js'
import { applyViewport, measureCssViewportHeights, measureEnvTopPx, refreshTabbarClear } from './viewport.js'
import { buildReport } from './diag.js'
import { bugTitleFromText, buildBugIssueBody, buildBugIssueUrl } from './bugReport.js'
import { detectEnv, installGuide, shouldOffer } from './install.js'
import {
  snapshotPlan,
  plannedJogSec,
  collectStrengthItems,
  replaceStrengthList,
  blankOwnedExercise,
  ownedStrengthFromPlan,
  GENERIC_PLAN,
  exerciseDisplayName,
} from './plan.js'
import { searchExerciseCards } from './exerciseCatalog.js'
import { TIME_ZONE, localYmd, zonedIso, plannedSlots, pendingSlot, plannedForRoutine, suggestStart, nextOutingSlot } from './calendar.js'
import { suggestNext } from './progression.js'
import {
  createStrengthState,
  ownedExercisesOf,
  bumpReps,
  confirmSet,
  editSet,
  undoLastSet,
  omitExercise,
  setVariant,
  setEccentrics,
  countedStrength,
  isExerciseComplete,
  currentExerciseIndex,
  setsDone,
  attachRest,
  REST_TAIL_MS,
  restClosedAt,
  restNextSetAt,
  restNextUp,
  hasApplicableStrength,
  variantLabel,
} from './strength.js'
import {
  saveSession as persistHistory,
  listSessions,
  getSession,
  editSession,
  deleteSession,
  acceptLevel,
  rangeBounds,
  sessionDateMs,
  buildHistoryFocus,
  resolveHistoryFocus,
} from './history.js'
import {
  createBroStrength,
  personExerciseIndex,
  broSessionPayload,
  joinSpoterMidSession,
  resolveSpoterSaveBroId,
} from './spoterSession.js'
import {
  commutePresentation,
  sanitizeConfig,
  seedFor,
  resolveRoutine,
  effectiveGaps,
  applyResolvedDose,
  gapAfterCardio,
  startGapRun,
  finishGapRun,
} from './routineConfig.js'
import { syncReminders } from './reminders.js'
import { accessState, nextActiveWeekId, trainingState, weekHasRoutineDay } from './appState.js'
import {
  shouldShowOnboarding,
  markOnboardingSeen,
} from './onboarding.js'
import {
  migrateLegacyIfNeeded,
  listUsers,
  createUser,
  renameUser,
  deleteUser,
  setActiveUser,
  loadMeta,
  removeLocalProfile,
  updateProfile,
} from './users.js'
import { bumpUpdatedAt } from './sync.js'
import {
  bootCuenta,
  importSelectedProfiles,
  renderCuenta,
  lookupPartnerTheme,
  signIn as cuentaSignIn,
  signUp as cuentaSignUp,
  signOut as cuentaSignOut,
  onSignedOut,
  recoverPassword as cuentaRecover,
  updatePassword as cuentaUpdatePassword,
  runPasswordChange,
  generateSuggestedPassword,
  getSignedInUser,
  getClient,
  setAccountStatus,
  spaceKeysAfterAuth,
} from './supabaseClient.js'
import {
  getExerciseQuota,
  renderQuotaBar,
} from './exerciseQuota.js'
import { normalizeSearchParams } from './exerciseApi.js'
import { getExerciseLibrary } from './exerciseLibrary.js'
import { buildExerciseRef, EXERCISEAPI_PROVIDER, resolveLookup } from './exerciseMatch.js'
import { cacheKeySearch } from './exerciseCache.js'
import {
  HELP_TIP,
  SEARCH_DEBOUNCE_MS,
  cloneHelpSummary,
  compactHelpSummary,
  defaultSearchQuery,
  hasExerciseLink,
  helpSummaryFor,
  isPickLinked,
  isExerciseCacheCold,
  listKeyForExercise,
  matchConfirmHtml,
  peekFreshExerciseDetail,
  searchHits,
  searchPanelHtml,
  searchRateHtml,
  sheetBriefHtml,
  sheetEmptyHtml,
  sheetLoadingHtml,
  sheetNotFoundHtml,
  sheetRateHtml,
  sheetRichHtml,
  wireVideoFallback,
} from './exerciseHelp.js'

let store
let activeKeys = STORAGE_KEYS
let activeUserId = null
let profileGate = false
let accessPull = 'pending'
let accessBooted = false
let accessAuthBusy = false
let weekSkipHome = false
let pendingProfileId = null
let helpCtx = null
let searchCtx = null
let searchFilters = { q: '', category: 'all', level: 'all', muscle: 'all', equipment: 'all' }
let searchFiltersOpen = false
let searchTimer = 0
let searchKeepFocus = false
let searchGen = 0
let helpGen = 0
const helpInflight = new Map()
const prefetchedHelp = new Set()
const TABS = new Set(['hoy', 'historial', 'rutina', 'perfil'])
const TABBAR_ALSO = new Set(['rutinas'])
const GAP_AFTER = ['commute', 'cardio', 'strength']
const GAP_AFTER_LABEL = {
  commute: 'Desplazamiento',
  cardio: 'Cardio',
  strength: 'Fuerza',
}
const SESSION_VIEWS = new Set(['curso', 'fuerza', 'resumen', 'traslado'])
const PHASE_COLOR = {
  warmup: 'var(--walk)',
  jog: 'var(--jog)',
  walk: 'var(--walk)',
  cooldown: 'var(--cool)',
}
const HOME_EFFORT = { warmup: 2, jog: 4, walk: 1, cooldown: 1 }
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
const NEW_EDITOR_KIND = {
  'nueva-cardio': 'cardio',
  'nueva-strength': 'strength',
  'nueva-mixed': 'mixed',
}
const KIND_LABEL = { cardio: 'Cardio', strength: 'Fuerza', mixed: 'Mixta' }
const NEW_ROUTINE_NAME = { cardio: 'Cardio', strength: 'Fuerza', mixed: 'Mixta' }
const VENUE_LABEL = { bars: 'barras', gym: 'gym', bodyweight: 'peso corporal' }
const LIBRARY_GROUPS = [
  { kind: 'cardio', label: 'Cardio' },
  { kind: 'strength', label: 'Fuerza' },
  { kind: 'mixed', label: 'Mixtas' },
]

let sessionState = null
let pendingSwitchUserId = null
let spoterCreatePending = false
let editorId = 'nueva'
let editorKind = 'cardio'
/** Paso visible del editor mixto: 0 = nombre + primer bloque, 1 = el otro. */
let editorStep = 0
/** Ejercicio abierto en el acordeón; null = todos cerrados. */
let editorOpenExerciseId = null
/** @type {object[]} lista dueña en el editor de rutina (fuerza/mixta) */
let editorExercises = []
let editorPickerTimer = 0
let editorCatalogSeq = 0
let editorSearch = {
  q: '',
  category: 'all',
  level: 'all',
  muscle: 'all',
  equipment: 'all',
  rows: [],
  message: '',
  filtersOpen: false,
}
let weekEditorId = 'nueva'
let pendingDeleteId = null
let routineFilter = 'all'
let routineFiltersOpen = false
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
let onboardingSlide = 0
let live = { strength: null, view: null, scheduledIds: [], focusIndex: 0 }
const reminderTimers = new Map()
const modalReturn = new WeakMap()
const modalProbes = new Map()
let rest = { timerId: 0, endsAt: 0, hint: '', active: false, closing: false }
let gapTimerId = 0
let spoterTimerId = 0
let restCued = new Set()
let gapCued = new Set()
const spoterCued = new Map()
const SPOTER_PLAY_MS = 3000
const SPOTER_DEAD = '_dead'
let histAnchorMs = Date.now()
let historyFocus = null
let openOutingId = null
const lastCustomCover = new Map()
const HIST_GRAINS = ['day', 'week', 'month', 'year']
const HIST_GRAIN_LABEL = { day: 'Día', week: 'Semana', month: 'Mes', year: 'Año' }
const COVER_CYCLE = ['foto', 'lima', 'aurora', 'dusk', 'pista', 'custom']
/** Ciclo del botón Portada. `custom` no entra: lo abre el botón Foto. */
const COVER_CYCLE_UI = ['foto', 'lima', 'aurora', 'dusk', 'pista']
const COVER_MAX_PX = 720
const MONTHS_SHORT = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']
const DOW_SHORT = ['L', 'M', 'X', 'J', 'V', 'S', 'D']

function el(id) {
  return document.getElementById(id)
}

function lockEditAssist(field) {
  field.setAttribute('autocomplete', 'off')
  field.setAttribute('autocorrect', 'off')
  field.setAttribute('autocapitalize', 'off')
  field.setAttribute('spellcheck', 'false')
}

function clearEditableHistory() {
  const focused = document.activeElement
  for (const field of document.querySelectorAll(
    'input[type=text], input[type=search], input[type=number], input[type=tel], input:not([type]), textarea',
  )) {
    field.value = field.value
    if (field === focused) field.blur()
  }
}

function clearHistoryOnModalClose(modal) {
  if (modal?.id === 'dlg-exercise-search' || modal?.id === 'dlg-ex-search' || modal?.id === 'dlg-bug') clearEditableHistory()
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

/** iOS/WebKit: `<use>` dentro de pantallas `hidden` a veces queda en blanco al reaparecer. */
function refreshSvgUses(root = document) {
  for (const use of root.querySelectorAll('use')) {
    const href = use.getAttribute('href') || use.getAttributeNS('http://www.w3.org/1999/xlink', 'href')
    if (!href) continue
    use.setAttribute('href', href)
  }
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
  if (!raw || raw === 'inicio') raw = 'hoy'
  const slash = raw.indexOf('/')
  const head = slash === -1 ? raw : raw.slice(0, slash)
  const id = slash === -1 ? '' : raw.slice(slash + 1)
  if (head === 'editor') return { view: 'editor', id: id || 'nueva' }
  if (head === 'semana') return { view: 'semana', id: id || 'nueva' }
  if (head === 'instalar') return { view: 'instalar', id: '' }
  if (head === 'onboarding') return { view: 'onboarding', id: '' }
  if (head === 'jornada') return { view: 'jornada', id }
  if (head === 'ajustes') return { view: 'ajustes', id: '' }
  if (TABS.has(head) || SESSION_VIEWS.has(head) || head === 'rutinas') return { view: head, id: '' }
  return { view: 'hoy', id: '' }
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

let ignoreDialogPop = false

function openModals() {
  return [...document.querySelectorAll('.modal')].filter((modal) => !modal.hidden)
}

function syncDialogInert() {
  const active = openModals().at(-1) || null
  for (const child of document.body.children) {
    if (active && child !== active && !active.contains(child)) child.setAttribute('inert', '')
    else child.removeAttribute('inert')
  }
}

function dialogFocusables(modal) {
  return [...modal.querySelectorAll('a[href], button, input, select, textarea, [tabindex]')]
    .filter((node) => !node.disabled && node.getAttribute('tabindex') !== '-1' && node.offsetParent !== null)
}

function rememberDialog(id) {
  const prev = history.state && typeof history.state === 'object' ? history.state : {}
  const next = { ...prev, getfitDialog: id }
  if (prev.getfitDialog) history.replaceState(next, '')
  else history.pushState(next, '')
}

function forgetDialog(fromHistory) {
  if (fromHistory || !history.state?.getfitDialog || openModals().length) return
  ignoreDialogPop = true
  history.back()
}

function dropSpoterCreateMark(modal) {
  if (modal?.id === 'dlg-profile-create') spoterCreatePending = false
}

function dropEditorSearchPending(modal) {
  if (modal?.id !== 'dlg-ex-search') return
  window.clearTimeout(editorPickerTimer)
  editorCatalogSeq += 1
}

function closeModal(modal, options) {
  const fromHistory = options?.fromHistory === true
  if (!modal || modal.hidden) return
  dropEditorSearchPending(modal)
  dropSpoterCreateMark(modal)
  clearHistoryOnModalClose(modal)
  const back = modalReturn.get(modal) || null
  modal.hidden = true
  modalReturn.delete(modal)
  syncDialogInert()
  restoreFocus(back)
  forgetDialog(fromHistory)
}

function closeDialogs({ fromHistory = false } = {}) {
  const open = openModals()
  const back = open.reduce((found, modal) => modalReturn.get(modal) || found, null)
  for (const modal of open) {
    dropSpoterCreateMark(modal)
    dropEditorSearchPending(modal)
    clearHistoryOnModalClose(modal)
    modal.hidden = true
    modalReturn.delete(modal)
  }
  syncDialogInert()
  restoreFocus(back)
  forgetDialog(fromHistory)
}

function openDialog(id) {
  const modal = el(id)
  if (!modal || !modal.hidden) return
  let back = document.activeElement
  const owner = back?.closest?.('.modal')
  if (owner) back = modalReturn.get(owner) || null
  for (const node of document.querySelectorAll('.modal')) {
    if (node.hidden) continue
    dropSpoterCreateMark(node)
    clearHistoryOnModalClose(node)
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
  rememberDialog(id)
  syncDialogInert()
  const focusables = dialogFocusables(modal)
  ;(focusables[0] || modal.querySelector('button'))?.focus()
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
    cssViewport: measureCssViewportHeights(document),
    appHeight: document.documentElement.style.getPropertyValue('--app-height').trim() || null,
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
  return playTestCycle('start')
}

async function playTestCycle(closing) {
  clearTestTimers(!sessionState)
  const gen = testGen
  const settings = store.getSettings()
  setVolume(settings.volume)
  await unlockAudio({ mode: settings.audioMode, engine: settings.engine })
  if (gen !== testGen) return
  const end = closing === 'finish' ? 'finish' : 'start'
  for (const [type, delay] of [['count', 0], ['count', 1000], ['count', 2000], [end, 3000]]) {
    const id = setTimeout(() => {
      if (gen !== testGen) return
      try { playCue(type) } catch { /* sigue el resto de la demo */ }
    }, delay)
    testTimers.push(id)
  }
}

function setHash(hash, replace) {
  const next = hash.startsWith('#') ? hash : `#${hash}`
  if (location.hash === next) return
  if (replace) history.replaceState(null, '', next)
  else location.hash = next
}

function sessionFabIcon() {
  const target = sessionTarget()
  if (target === 'fuerza' || target === 'resumen') return 'i-bars'
  return 'i-runner'
}

function sessionFabLabel() {
  const target = sessionTarget()
  if (target === 'fuerza' || target === 'resumen') return 'Volver a fuerza'
  if (target === 'traslado') return 'Volver al traslado'
  return 'Volver a la sesión'
}

function syncSessionFab() {
  // El Play central vuelve a la sesión; no hay FAB flotante.
  syncPlayFab()
}

function sessionTarget() {
  if (sessionState?.mode === 'strength-only') {
    return live.view === 'resumen' ? 'resumen' : 'fuerza'
  }
  if (live.pendingGap && live.pendingGap.endedAt == null) return 'traslado'
  if (live.view === 'fuerza' || live.view === 'resumen' || live.view === 'curso' || live.view === 'traslado') {
    return live.view
  }
  if (sessionState?.arrivedAt) return live.strengthStartedAt != null ? 'fuerza' : 'traslado'
  return 'curso'
}

function openSessionView(name, { replace = true } = {}) {
  const view = SESSION_VIEWS.has(name) ? name : 'curso'
  live.view = view
  writeLive()
  setHash(`#${view}`, replace)
  showView(view)
  syncSessionFab(false)
  if (view === 'fuerza') {
    resumeRestIfNeeded()
    renderStrength()
    askWake()
  }
  else if (view === 'resumen') {
    clearRest()
    clearGapClock()
    flushDead()
    clearSpoterTick()
    Promise.resolve(releaseWakeLock()).catch(() => {})
    renderSummary()
  } else if (view === 'traslado') {
    clearRest()
    renderTraslado()
  } else {
    clearRest()
    clearGapClock()
    tickUI()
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
  el('app').dataset.tabs = TABS.has(name) || TABBAR_ALSO.has(name) ? '1' : '0'
  refreshTabbarClear()
  const tab = TABBAR_ALSO.has(name) ? 'rutina' : name
  document.querySelectorAll('.tabbar a').forEach((link) => {
    if (link.dataset.tab === tab) link.setAttribute('aria-current', 'page')
    else link.removeAttribute('aria-current')
  })
  closeDialogs()
  const active = document.querySelector('.screen:not([hidden])')
  if (active) {
    active.scrollTop = 0
    refreshSvgUses(active)
  }
}

function spaceKeys(userId) {
  return keysFor(userId, readSpaceId(localStorage))
}

function bindUser(userId) {
  if (historyFocus && historyFocus.profileId !== userId) historyFocus = null
  activeUserId = userId
  activeKeys = userId ? spaceKeys(userId) : keysFor('_', readSpaceId(localStorage))
  store = createStore(localStorage, activeKeys)
  histAnchorMs = Date.now()
  const user = listUsers(localStorage).find((row) => row.id === userId)
  applyDocumentTheme(document, user?.theme)
  paintThemeControls()
  refreshQuotaSession()
  paintQuotaBar()
}

function dropInMemorySession() {
  stopLoops()
  clearRest()
  try { clearGapClock() } catch { /* ok */ }
  try { clearSpoterTick() } catch { /* ok */ }
  try { clearAudioWatch() } catch { /* ok */ }
  try { cancelAll() } catch { /* ok */ }
  Promise.resolve(releaseWakeLock()).catch(() => {})
  sessionState = null
}

function hydrateSessionFromActiveKeys() {
  live = { ...emptyLive(), ...readLive() }
  const raw = readSessionRaw()
  const restored = raw ? session.restore(raw) : null
  sessionState = restored?.planSnapshot ? restored : null
}

function rebindFromMeta() {
  const prevKey = activeKeys?.session
  const bound = spaceKeysAfterAuth(localStorage)
  const nextId = bound.userId
  const nextKeys = bound.keys
  if (prevKey && prevKey !== nextKeys.session) dropInMemorySession()
  bindUser(nextId)
  if (prevKey && prevKey !== activeKeys.session) hydrateSessionFromActiveKeys()
}

function applyAuthResult(result, form) {
  accessAuthBusy = false
  accessBooted = true
  if (result?.confirmEmail) {
    accessPull = 'ok'
    showAccesoConfirm(true)
    route()
    return
  }
  showAccesoConfirm(false)
  const authed = Boolean((result?.ok || getSignedInUser()) && !result?.confirmEmail)
  if (!authed) {
    if (result?.ok && form?.elements?.password) form.elements.password.value = ''
    route()
    return
  }
  form?.reset()
  accessPull = result.syncOk === false ? 'failed' : 'ok'
  releaseAccountChrome()
  rebindFromMeta()
  hydrateSessionFromActiveKeys()
  restoreOrRoute()
}

function cuentaCtx() {
  return { storage: localStorage, keys: activeKeys, userId: activeUserId }
}

function isSignedInAccount() {
  return Boolean(getSignedInUser()) && !isGuestSpace(readSpaceId(localStorage))
}

function refreshQuotaSession() {
  return getExerciseQuota({ storage: localStorage }).setSession({
    signedIn: isSignedInAccount(),
    spaceId: readSpaceId(localStorage),
    user: getSignedInUser(),
  })
}

function exerciseQuotaStatus() {
  refreshQuotaSession()
  return getExerciseQuota().getStatus()
}

function paintQuotaBar(host = el('exercise-quota-bar')) {
  const status = exerciseQuotaStatus()
  if (!host) return status
  return renderQuotaBar(host, status)
}

function openKindDialog() {
  if (location.hash !== '#rutinas') setHash('#rutinas', true)
  showView('rutinas')
  renderRoutines()
  openDialog('dlg-kind')
}

function openEditor(id) {
  if (id === 'nueva' || !id) {
    openKindDialog()
    return
  }
  showView('editor')
  renderEditor(id)
}

function importDismissKey(uid) {
  return uid ? `getfit.import-dismissed.${uid}` : ''
}

function importWasDismissed(uid) {
  const key = importDismissKey(uid)
  if (!key) return false
  try {
    return localStorage.getItem(key) === '1'
  } catch {
    return false
  }
}

function jsonListLength(storage, key) {
  try {
    const data = JSON.parse(storage.getItem(key) || '[]')
    return Array.isArray(data) ? data.length : 0
  } catch {
    return 0
  }
}

function guestImportCandidates() {
  return listUsers(localStorage, GUEST_SPACE).filter((user) => {
    const keys = keysFor(user.id, GUEST_SPACE)
    return jsonListLength(localStorage, keys.routines) >= 1
      || jsonListLength(localStorage, keys.history) >= 1
  })
}

function readAccessInput() {
  const spaceId = readSpaceId(localStorage)
  const accountSpace = !isGuestSpace(spaceId)
  const profiles = accountSpace ? listUsers(localStorage, spaceId) : []
  const meta = accountSpace ? loadMeta(localStorage, spaceId) : null
  const activeId = meta?.activeUserId && profiles.some((user) => user.id === meta.activeUserId)
    ? meta.activeUserId
    : null
  return {
    signedIn: Boolean(getSignedInUser()),
    accountSpace,
    pull: accessPull,
    profiles,
    activeId,
    guestImportable: guestImportCandidates().length > 0,
    importDismissed: importWasDismissed(readSpaceUid(localStorage)),
    bootResolved: accessBooted,
    authBusy: accessAuthBusy,
  }
}

function currentTrainingState() {
  if (!store) return sessionState ? 'en-salida' : 'sin-rutinas'
  const settings = store.getSettings()
  return trainingState({
    routines: store.list(),
    week: activeWeekOf(settings),
    sessionOpen: Boolean(sessionState),
  })
}

function pullFromBoot(result) {
  if (!result) return 'failed'
  if (result.access === 'acceso') return 'ok'
  if (result.offline) return 'failed'
  if (result.configured === false) return 'ok'
  if (result.ok === false) return 'failed'
  return 'ok'
}

function noteBootResult(result) {
  accessBooted = true
  accessPull = pullFromBoot(result)
}

function releaseAccountChrome() {
  dropInMemorySession()
  for (const tag of [...reminderTimers.keys()]) cancelReminderTag(tag)
  live = { ...emptyLive(), scheduledIds: [] }
  historyFocus = null
  profileGate = false
}

function ensureBoundProfile() {
  const users = listUsers(localStorage)
  if (!users.length) return
  if (activeUserId && users.some((user) => user.id === activeUserId)) return
  const meta = loadMeta(localStorage)
  const preferred = users.find((user) => user.id === meta?.activeUserId) || users[0]
  if (meta?.activeUserId !== preferred.id) setActiveUser(localStorage, preferred.id)
  bindUser(preferred.id)
  hydrateSessionFromActiveKeys()
}

function showAccesoConfirm(on) {
  const panel = el('acceso-confirm')
  const tabs = el('acceso-tabs')
  if (panel) panel.hidden = !on
  if (tabs) tabs.hidden = Boolean(on)
  if (!on) return
  openAccountForm('')
}

function paintAccessScreen(state) {
  if (state === 'acceso') {
    const confirm = el('acceso-confirm')
    if (confirm?.hidden === false) return
    const anyOpen = ['account-login', 'account-signup', 'account-recover'].some((id) => {
      const form = el(id)
      return form && !form.hidden
    })
    if (!anyOpen) openAccountForm('login')
    return
  }
  if (state === 'importar') renderImportList()
}

function renderImportList() {
  const host = el('import-list')
  if (!host) return
  host.replaceChildren()
  for (const user of guestImportCandidates()) {
    const label = document.createElement('label')
    label.className = 'check-row'
    const input = document.createElement('input')
    input.type = 'checkbox'
    input.checked = true
    input.value = user.id
    const text = document.createElement('span')
    const name = document.createElement('b')
    name.textContent = user.name || user.id
    text.append(name)
    label.append(input, text)
    host.append(label)
  }
}

async function confirmImport() {
  const ids = [...document.querySelectorAll('#import-list input:checked')].map((input) => input.value).filter(Boolean)
  const status = el('import-status')
  if (!ids.length) {
    if (status) status.textContent = 'Elegí al menos un perfil.'
    return
  }
  const spaceId = readSpaceId(localStorage)
  const beforeIds = new Set(listUsers(localStorage, spaceId).map((user) => user.id))
  const client = await getClient()
  const session = { user: getSignedInUser() }
  const result = await importSelectedProfiles(localStorage, client, session, {
    profileIds: ids,
    sourceSpaceId: GUEST_SPACE,
  })
  if (!result?.ok) {
    for (const user of listUsers(localStorage, readSpaceId(localStorage))) {
      if (!beforeIds.has(user.id)) removeLocalProfile(localStorage, user.id, readSpaceId(localStorage))
    }
    if (status) status.textContent = 'No se pudo subir. Los entrenamientos sin cuenta siguen en este teléfono.'
    renderImportList()
    return
  }
  for (const id of ids) removeLocalProfile(localStorage, id, GUEST_SPACE)
  if (status) status.textContent = ''
  rebindFromMeta()
  hydrateSessionFromActiveKeys()
  restoreOrRoute()
}

function dismissImport() {
  const uid = getSignedInUser()?.id || readSpaceUid(localStorage)
  const key = importDismissKey(uid)
  if (key) localStorage.setItem(key, '1')
  restoreOrRoute()
}

async function retryAccess() {
  accessAuthBusy = false
  accessPull = 'pending'
  accessBooted = false
  route()
  const result = await bootCuenta(cuentaCtx(), { onApplied: () => { rebindFromMeta() } })
  noteBootResult(result)
  rebindFromMeta()
  restoreOrRoute()
}

function route() {
  const { view, id } = parseHash()
  if (installGate && !sessionState) {
    syncSessionFab(false)
    hideProfileGate()
    showView('instalar')
    renderInstall()
    return
  }
  if (!sessionState && shouldShowOnboarding(localStorage) && view !== 'ajustes') {
    hideProfileGate()
    if (view !== 'onboarding') setHash('#onboarding', true)
    showOnboardingScreen()
    return
  }
  const state = accessState(readAccessInput())
  if (state === 'elegir-perfil' || (state === 'app' && profileGate && !sessionState)) {
    showProfileGate()
    return
  }
  hideProfileGate()
  if (state !== 'app') {
    syncSessionFab(false)
    showView(state)
    paintAccessScreen(state)
    return
  }
  ensureBoundProfile()
  if (sessionState) {
    if (SESSION_VIEWS.has(view)) {
      openSessionView(view, { replace: true })
      return
    }
    // Tabs u otras pantallas con sesión abierta: no forzar curso (evita cuelgue al swipe-back).
    if (view === 'jornada') {
      showView('jornada')
      renderJornada(id)
      syncSessionFab(true)
      return
    }
    if (TABS.has(view) || view === 'rutinas' || view === 'editor' || view === 'semana' || view === 'instalar' || view === 'ajustes') {
      clearRest()
      if (view === 'instalar') {
        showView('instalar')
        renderInstall()
      } else if (view === 'editor') {
        openEditor(id)
      } else if (view === 'semana') {
        openWeekEditor(id)
      } else {
        showView(view)
        if (view === 'hoy') renderHome()
        else if (view === 'historial') renderHistory()
        else if (view === 'rutina') renderRutina()
        else if (view === 'rutinas') renderRoutines()
        else if (view === 'perfil') renderProfile()
        else renderSettings()
      }
      syncSessionFab(true)
      return
    }
    openSessionView(sessionTarget(), { replace: true })
    return
  }
  syncSessionFab(false)
  clearRest()
  if (view === 'instalar') {
    showView('instalar')
    renderInstall()
    return
  }
  if (view === 'editor') {
    openEditor(id)
    return
  }
  if (view === 'semana') {
    openWeekEditor(id)
    return
  }
  if (SESSION_VIEWS.has(view)) {
    setHash('#hoy', true)
    showView('hoy')
    renderHome()
    return
  }
  if (view === 'jornada') {
    showView('jornada')
    renderJornada(id)
    return
  }
  if (view === 'onboarding') {
    const next = listUsers(localStorage).length ? 'hoy' : 'perfil'
    setHash(`#${next}`, true)
    showView(next)
    if (next === 'hoy') renderHome()
    else renderProfile()
    return
  }
  showView(view)
  if (view === 'hoy') renderHome()
  else if (view === 'historial') renderHistory()
  else if (view === 'rutina') renderRutina()
  else if (view === 'rutinas') renderRoutines()
  else if (view === 'perfil') renderProfile()
  else renderSettings()
}

const ONBOARDING_TITLES = ['Hoy toca', 'Tu rutina', 'Fuerza con guía', 'Perfiles y cuenta']

function onboardingSlideNodes() {
  return [...document.querySelectorAll('[data-onb-slide]')]
}

function selectOnboardingSlide(index) {
  const slides = onboardingSlideNodes()
  if (!slides.length) return
  const next = Math.max(0, Math.min(index, slides.length - 1))
  onboardingSlide = next
  const dots = [...document.querySelectorAll('#onboarding-pager button')]
  slides.forEach((slide, position) => {
    slide.hidden = position !== next
    if (!dots[position]) return
    if (position === next) dots[position].setAttribute('aria-current', 'step')
    else dots[position].removeAttribute('aria-current')
  })
  const progress = `${next + 1} de ${slides.length}`
  setText(el('onboarding-progress'), progress)
  const announce = el('onboarding-announce')
  if (announce) {
    announce.textContent = `Paso ${progress}. ${ONBOARDING_TITLES[next] || ''}`
  }
  const nextBtn = el('onboarding-next')
  if (nextBtn) nextBtn.textContent = next === slides.length - 1 ? 'Empezar' : 'Siguiente'
  const prevBtn = el('onboarding-prev')
  if (prevBtn) {
    if (next === 0 && document.activeElement === prevBtn) nextBtn?.focus()
    prevBtn.hidden = next === 0
  }
  const scroller = el('onboarding-slides')
  if (scroller) scroller.scrollTop = 0
}

function showOnboardingScreen() {
  syncSessionFab(false)
  showView('onboarding')
  selectOnboardingSlide(onboardingSlide)
}

function finishOnboarding() {
  markOnboardingSeen(localStorage, GUEST_SPACE)
  route()
}

function wireOnboarding() {
  const slidesEl = el('onboarding-slides')
  const nextBtn = el('onboarding-next')
  const prevBtn = el('onboarding-prev')
  const skipBtn = el('onboarding-skip')
  const pager = el('onboarding-pager')
  const host = document.querySelector('[data-screen="onboarding"]')
  pager?.querySelectorAll('button').forEach((dot, index) => {
    dot.addEventListener('click', () => selectOnboardingSlide(index))
  })
  prevBtn?.addEventListener('click', () => selectOnboardingSlide(onboardingSlide - 1))
  nextBtn?.addEventListener('click', () => {
    const slides = onboardingSlideNodes()
    if (onboardingSlide >= slides.length - 1) finishOnboarding()
    else selectOnboardingSlide(onboardingSlide + 1)
  })
  skipBtn?.addEventListener('click', finishOnboarding)
  host?.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    selectOnboardingSlide(onboardingSlide + (event.key === 'ArrowRight' ? 1 : -1))
  })
  let swipeStart
  slidesEl?.addEventListener('pointerdown', (event) => {
    if (event.isPrimary && event.button === 0) {
      swipeStart = { id: event.pointerId, x: event.clientX, y: event.clientY }
    }
  })
  window.addEventListener('pointercancel', (event) => {
    if (swipeStart?.id === event.pointerId) swipeStart = undefined
  })
  window.addEventListener('pointerup', (event) => {
    if (swipeStart?.id !== event.pointerId) return
    const dx = event.clientX - swipeStart.x
    const dy = event.clientY - swipeStart.y
    swipeStart = undefined
    const onboardingOpen = Boolean(document.querySelector('[data-screen="onboarding"]:not([hidden])'))
    if (!onboardingOpen) return
    if (Math.abs(dx) >= 42 && Math.abs(dx) > Math.abs(dy) * 1.35) {
      selectOnboardingSlide(onboardingSlide + (dx < 0 ? 1 : -1))
    }
  })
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
    return localStorage.getItem(activeKeys.session)
  } catch {
    return null
  }
}

function writeSession(state) {
  try {
    localStorage.setItem(activeKeys.session, session.serialize(state))
  } catch { /* el cronómetro sigue en memoria */ }
}

function clearStoredSession() {
  try {
    localStorage.removeItem(activeKeys.session)
  } catch { /* nada que borrar */ }
}

function emptyLive() {
  return { strength: null, view: null, scheduledIds: [], focusIndex: 0 }
}

function readActiveJson(key) {
  if (!key) return null
  try {
    const raw = localStorage.getItem(key)
    if (raw == null || String(raw).trim() === '') return null
    return JSON.parse(raw)
  } catch {
    return null
  }
}

function writeActiveJson(key, value) {
  if (!key) return
  try {
    const next = JSON.stringify(value)
    const prev = localStorage.getItem(key)
    localStorage.setItem(key, next)
    if (prev !== next) bumpUpdatedAt(localStorage, activeKeys)
  } catch { /* el estado sigue en memoria */ }
}

function readRoutineConfig() {
  return sanitizeConfig(readActiveJson(activeKeys.routineConfig) || seedFor(activeUserId))
}

function writeRoutineConfig(config) {
  writeActiveJson(activeKeys.routineConfig, sanitizeConfig(config))
}

function readGapsSaved() {
  const raw = readActiveJson(activeKeys.gaps)
  return {
    items: Array.isArray(raw?.items) ? raw.items.filter((item) => item && typeof item === 'object') : [],
    dismissed: Array.isArray(raw?.dismissed) ? raw.dismissed.filter((id) => typeof id === 'string') : [],
  }
}

function writeGapsSaved(saved) {
  writeActiveJson(activeKeys.gaps, {
    items: Array.isArray(saved?.items) ? saved.items : [],
    dismissed: Array.isArray(saved?.dismissed) ? saved.dismissed : [],
  })
}

function emptySpoterClock() {
  return { running: false, setStartedAt: null, restEndsAt: null, deadStartedAt: null, marks: [] }
}

function otherProfiles(ownerId = activeUserId) {
  return listUsers(localStorage).filter((user) => user.id !== ownerId)
}

function sanitizeSpoter(raw) {
  const others = otherProfiles()
  const base = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const broId = others.some((user) => user.id === base.broId) ? base.broId : (others[0]?.id ?? null)
  const on = base.on === true && broId != null
  return { on, broId, broCanSave: on && base.broCanSave === true }
}

function readSpoter() {
  return sanitizeSpoter(readActiveJson(activeKeys.spoter))
}

function writeSpoter(next) {
  writeActiveJson(activeKeys.spoter, sanitizeSpoter(next))
}

function spoterOn() {
  return readSpoter().on === true
}

function profileName(id) {
  if (id === SPOTER_DEAD) return 'Muerto'
  return listUsers(localStorage).find((user) => user.id === id)?.name || id
}

function fireCue(bucket, cue) {
  if (!cue?.type) return
  const key = `${cue.type}:${cue.label ?? ''}`
  if (bucket.has(key)) return
  bucket.add(key)
  try { playCue(cue.type) } catch { /* el reloj sigue */ }
}

function resetCueBucket(bucket) {
  bucket.clear()
}

function spoterPairIds() {
  const cfg = readSpoter()
  if (!cfg.on || !cfg.broId || !activeUserId) return []
  return [activeUserId, cfg.broId]
}

function clockOf(id) {
  const block = live.spoter
  if (!block || !id) return null
  const clock = block[id]
  if (!clock || typeof clock !== 'object') return null
  return clock
}

function ensureClock(id) {
  if (!live.spoter || typeof live.spoter !== 'object') live.spoter = {}
  if (!live.spoter[id] || typeof live.spoter[id] !== 'object') {
    live.spoter[id] = emptySpoterClock()
  }
  const clock = live.spoter[id]
  if (typeof clock.running !== 'boolean') clock.running = !!clock.running
  if (!Array.isArray(clock.marks)) clock.marks = []
  return clock
}

function ensureLiveSpoter() {
  const cfg = readSpoter()
  if (!cfg.on || !cfg.broId) return null
  if (!live.spoter || typeof live.spoter !== 'object') live.spoter = {}
  if (!live.spoter.nextId) live.spoter.nextId = activeUserId
  ensureClock(activeUserId)
  ensureClock(cfg.broId)
  ensureClock(SPOTER_DEAD)
  if (!live.bro || live.bro.broId !== cfg.broId) {
    const snap = sessionState?.planSnapshot || store.getPlan()
    const legsWeek = live.strength?.legsWeek ?? store.getSettings()?.legsWeek
    const startIndex = Number.isInteger(live.focusIndex) ? live.focusIndex : 0
    live.bro = createBroStrength({ planSnapshot: snap, legsWeek, broId: cfg.broId, startIndex })
    live.broSavedId = null
  }
  return live.spoter
}

/**
 * Quién sigue en la UI:
 * 1) quien está en serie
 * 2) quien ya puede jugar (libre)
 * 3) si nadie libre, quien tiene menos segundos de descanso
 */
function nextSpoterId(now) {
  if (!spoterOn()) return null
  const at = Number.isFinite(now) ? now : Date.now()
  const running = spoterRunningIds()
  if (running.length) {
    if (live.spoter?.focusId && running.includes(live.spoter.focusId)) return live.spoter.focusId
    return running[0]
  }
  const free = spoterPairIds().filter((id) => (
    !inSpoterSet(id) && (!clockOf(id)?.restEndsAt || restSettled(id, at))
  ))
  if (free.length) {
    const nextId = live.spoter?.nextId
    if (nextId && free.includes(nextId)) return nextId
    return free[0]
  }
  const resting = spoterPairIds().filter((id) => restLeftMs(id, at) > 0)
  if (resting.length) {
    resting.sort((a, b) => restLeftMs(a, at) - restLeftMs(b, at))
    return resting[0]
  }
  return live.spoter?.nextId || spoterPairIds()[0] || null
}

function whoseTurn(now) {
  if (!spoterOn()) return activeUserId
  const at = Number.isFinite(now) ? now : Date.now()
  return nextSpoterId(at) || live.spoter?.focusId || activeUserId
}

function stateOf(who) {
  if (spoterOn() && who && who !== activeUserId && live.bro?.state) return live.bro.state
  return live.strength
}

function setStateOf(who, next) {
  if (spoterOn() && who && who !== activeUserId) {
    if (!live.bro) return
    live.bro.state = next
    return
  }
  live.strength = next
}

function spoterPeopleDone() {
  const ownerIdx = personExerciseIndex(live.strength, 0)
  if (!spoterOn() || !live.bro) return ownerIdx < 0
  return ownerIdx < 0 && personExerciseIndex(live.bro.state, live.bro.startIndex) < 0
}

function personBoardProgress(id) {
  const isBro = Boolean(id && id !== activeUserId)
  const state = isBro ? live.bro?.state : live.strength
  const startIndex = isBro ? (live.bro?.startIndex ?? 0) : 0
  const idx = personExerciseIndex(state, startIndex)
  const exercises = Array.isArray(state?.exercises) ? state.exercises : []
  if (!exercises.length) return { n: 0, total: 0 }
  const exercise = idx < 0 ? exercises[exercises.length - 1] : exercises[idx]
  const total = exercise?.prescribedSets || 0
  if (!total) return { n: 0, total: 0 }
  if (idx < 0) return { n: total, total }
  const done = exercise.side === 'LR'
    ? Math.min(setsDone(exercise, 'L'), setsDone(exercise, 'R'))
    : setsDone(exercise)
  return { n: Math.min(done + 1, total), total }
}

function inSpoterSet(id) {
  return clockOf(id)?.running === true
}

function spoterRunningIds() {
  return spoterPairIds().filter((id) => inSpoterSet(id))
}

function restLeftMs(id, now = Date.now()) {
  const end = clockOf(id)?.restEndsAt
  if (!Number.isFinite(end)) return 0
  return Math.max(0, end - now)
}

function restSettled(id, now = Date.now()) {
  const end = clockOf(id)?.restEndsAt
  return Number.isFinite(end) && now >= end + REST_TAIL_MS
}

function bothResting(now = Date.now()) {
  const ids = spoterPairIds()
  return ids.length === 2 && ids.every((id) => {
    const end = clockOf(id)?.restEndsAt
    return Number.isFinite(end) && now < end
  })
}

function nearestRestId(now = Date.now()) {
  const ids = spoterPairIds().filter((id) => restLeftMs(id, now) > 0)
  ids.sort((a, b) => restLeftMs(a, now) - restLeftMs(b, now))
  return ids[0] || null
}

function playTargetId(now = Date.now()) {
  if (!spoterOn()) return null
  if (bothResting(now)) {
    // Quien termina antes; Play solo en la cola final del descanso.
    const near = nearestRestId(now)
    if (near && !inSpoterSet(near) && restLeftMs(near, now) <= SPOTER_PLAY_MS) return near
    return null
  }
  const free = spoterPairIds().filter((id) => (
    !inSpoterSet(id) && (!clockOf(id)?.restEndsAt || restSettled(id, now))
  ))
  const nextId = live.spoter?.nextId
  if (nextId && free.includes(nextId)) return nextId
  return free[0] || null
}

function deadShouldRun(now = Date.now()) {
  if (!spoterOn()) return false
  const ids = spoterPairIds()
  const scheduled = ids.filter((id) => Number.isFinite(clockOf(id)?.restEndsAt))
  if (!scheduled.length) return false
  const counting = scheduled.filter((id) => restLeftMs(id, now) > 0)
  if (counting.length >= 2) return false
  return scheduled.some((id) => restSettled(id, now))
}

function flushDead(now = Date.now()) {
  const dead = clockOf(SPOTER_DEAD)
  if (!dead || !Number.isFinite(dead.deadStartedAt)) return
  const sec = Math.max(1, Math.round((now - dead.deadStartedAt) / 1000))
  dead.marks.push({ who: 'dead', kind: 'dead', sec })
  dead.running = false
  dead.deadStartedAt = null
}

function syncSpoterDead(now = Date.now()) {
  const dead = ensureClock(SPOTER_DEAD)
  if (deadShouldRun(now)) {
    if (!Number.isFinite(dead.deadStartedAt)) {
      dead.running = true
      dead.deadStartedAt = now
    }
  } else {
    flushDead(now)
  }
}

function collectSpoterMarks(now = Date.now()) {
  const cfg = readSpoter()
  if (!live.spoter) return []
  const out = []
  const ids = [activeUserId, cfg.broId, SPOTER_DEAD].filter(Boolean)
  for (const id of ids) {
    const clock = clockOf(id)
    if (clock?.marks?.length) out.push(...clock.marks)
    if (id !== SPOTER_DEAD && clock?.running && Number.isFinite(clock.setStartedAt)) {
      out.push({ who: id, kind: 'set', sec: Math.max(1, Math.round((now - clock.setStartedAt) / 1000)) })
    }
  }
  const dead = clockOf(SPOTER_DEAD)
  if (dead && Number.isFinite(dead.deadStartedAt)) {
    out.push({ who: 'dead', kind: 'dead', sec: Math.max(1, Math.round((now - dead.deadStartedAt) / 1000)) })
  }
  return out
}

function spoterCueBucket(id) {
  if (!spoterCued.has(id)) spoterCued.set(id, new Set())
  return spoterCued.get(id)
}

function syncSpoterSounds(now = Date.now()) {
  for (const id of spoterPairIds()) {
    const end = clockOf(id)?.restEndsAt
    if (!Number.isFinite(end)) continue
    fireCue(spoterCueBucket(id), countdownCue(end - now, 'finish'))
  }
}

function clearSpoterTick() {
  if (spoterTimerId) {
    window.clearInterval(spoterTimerId)
    spoterTimerId = 0
  }
}

function paintSpoterBoard() {
  const host = el('spoter-live')
  const screen = document.querySelector('[data-screen="fuerza"]')
  const cfg = readSpoter()
  if (!host) return
  if (!cfg.on) {
    host.hidden = true
    host.replaceChildren()
    delete host.dataset.pair
    host.classList.remove('await-play')
    if (screen) {
      delete screen.dataset.duo
      delete screen.dataset.live
      delete screen.dataset.awaitPlay
    }
    clearSpoterTick()
    return
  }
  ensureLiveSpoter()
  syncSpoterDead()
  syncSpoterSounds()
  const now = Date.now()
  const pair = spoterPairIds()
  if (pair.length < 2) {
    host.hidden = true
    return
  }
  const [ownerId, broId] = pair
  const target = playTargetId(now)
  const nextUp = nextSpoterId(now)
  const running = spoterRunningIds()
  const dead = clockOf(SPOTER_DEAD)
  const deadLive = Number.isFinite(dead?.deadStartedAt) ? Math.round((now - dead.deadStartedAt) / 1000) : 0
  const deadSec = (dead?.marks || []).reduce((sum, mark) => sum + (mark.kind === 'dead' ? mark.sec : 0), 0) + deadLive
  host.hidden = false

  const fillCard = (article, id, slot) => {
    const clock = clockOf(id)
    const inSetNow = inSpoterSet(id)
    const end = clock?.restEndsAt
    const leftMs = restLeftMs(id, now)
    const inTail = Number.isFinite(end) && now >= end && now < end + REST_TAIL_MS
    const settled = restSettled(id, now)
    const liveSet = inSetNow && Number.isFinite(clock.setStartedAt)
      ? Math.max(0, Math.round((now - clock.setStartedAt) / 1000))
      : 0
    const serie = (clock?.marks || []).filter((mark) => mark.kind === 'set').reduce((sum, mark) => sum + mark.sec, 0) + liveSet
    let role = 'Espera'
    if (inSetNow) role = 'En serie'
    else if (leftMs > 0 || inTail) role = (nextUp === id ? 'Sigue' : 'Descanso')
    else if (settled && dead?.deadStartedAt) role = 'Muerto'
    else if (settled) role = 'Listo'
    else if (nextUp === id) role = 'Sigue'
    const cue = Number.isFinite(end) ? countdownCue(end - now, 'finish') : null
    const restLabel = leftMs > 0 ? formatClock(Math.ceil(leftMs / 1000)) : (end ? '0:00' : '—')
    const showPlay = target === id
    const { n, total } = personBoardProgress(id)
    const focused = live.spoter.focusId === id && running.length === 2
    const awaitTarget = Boolean(nextUp === id && !running.length)
    article.className = [
      'duo-person',
      inSetNow ? 'active' : '',
      focused ? 'focused' : '',
      running.length === 2 && inSetNow ? 'switchable' : '',
      awaitTarget ? 'await-target' : '',
      showPlay ? 'play-ready' : '',
    ].filter(Boolean).join(' ')
    article.dataset.who = slot
    article.dataset.spoterFocus = id
    const restText = cue?.label || restLabel
    const av = article.querySelector('.av')
    const nameEl = article.querySelector('b')
    const roleEl = article.querySelector('.role')
    if (av) av.textContent = avatarLetter(profileName(id))
    if (nameEl) nameEl.textContent = profileName(id)
    if (roleEl) roleEl.textContent = role
    const times = article.querySelector('.duo-times')
    if (times) times.hidden = showPlay
    const clockEl = article.querySelector('.clock')
    if (clockEl && !showPlay) {
      let main = clockEl.childNodes[0]
      if (!main || main.nodeType !== 3) {
        clockEl.replaceChildren()
        main = document.createTextNode(formatClock(serie))
        const smallSet = document.createElement('small')
        smallSet.textContent = 'su serie'
        clockEl.append(main, smallSet)
      } else {
        main.textContent = formatClock(serie)
      }
    }
    const restEl = article.querySelector('.restline')
    if (restEl && !showPlay) {
      restEl.classList.toggle('over', settled)
      let main = restEl.childNodes[0]
      if (!main || main.nodeType !== 3) {
        restEl.replaceChildren()
        main = document.createTextNode(restText)
        const smallRest = document.createElement('small')
        smallRest.textContent = 'descanso'
        restEl.append(main, smallRest)
      } else {
        main.textContent = restText
      }
    }
    let play = article.querySelector('[data-spoter-play]')
    let skipRest = article.querySelector('[data-spoter-skip-rest]')
    let setEl = article.querySelector('.duo-set')
    const foot = article.querySelector('.duo-foot')
    const showSkipRest = nextUp === id && leftMs > 0
    if (!play || !setEl || !skipRest) {
      if (foot) foot.replaceChildren()
      play = document.createElement('button')
      play.type = 'button'
      play.append(svgIcon('i-play'))
      play.querySelector('svg')?.classList.add('solid')
      skipRest = document.createElement('button')
      skipRest.type = 'button'
      skipRest.className = 'duo-skip-rest'
      skipRest.append(svgIcon('i-skip'))
      setEl = document.createElement('span')
      setEl.className = 'duo-set num'
      foot?.append(play, skipRest, setEl)
    }
    play.className = `duo-play${showPlay ? '' : ' is-off'}`
    play.dataset.spoterPlay = id
    play.setAttribute('aria-hidden', showPlay ? 'false' : 'true')
    play.setAttribute('aria-label', `Play serie ${n} de ${total}`)
    skipRest.dataset.spoterSkipRest = id
    skipRest.hidden = !showSkipRest
    skipRest.setAttribute('aria-label', 'Saltar descanso')
    skipRest.title = 'Saltar descanso'
    setEl.textContent = `${n}/${total}`
    setEl.hidden = false
  }

  const makeCard = (id, slot) => {
    const article = document.createElement('article')
    article.innerHTML = `<div class="who"><span class="av"></span><div><b></b><span class="role"></span></div></div>
      <div class="duo-times">
        <p class="clock num"></p>
        <p class="restline num"></p>
      </div>
      <div class="duo-foot"></div>`
    fillCard(article, id, slot)
    return article
  }

  const pairKey = `${ownerId}|${broId}`
  let ownerCard = host.querySelector('[data-who="a"]')
  let deadBox = host.querySelector('.duo-dead')
  let broCard = host.querySelector('[data-who="b"]')
  const rebuild = host.dataset.pair !== pairKey || !ownerCard || !deadBox || !broCard
  if (rebuild) {
    host.dataset.pair = pairKey
    host.replaceChildren()
    deadBox = document.createElement('div')
    deadBox.className = 'duo-dead'
    deadBox.innerHTML = '<span>Muerto</span><b class="num"></b>'
    ownerCard = makeCard(ownerId, 'a')
    broCard = makeCard(broId, 'b')
    host.append(ownerCard, deadBox, broCard)
  } else {
    fillCard(ownerCard, ownerId, 'a')
    fillCard(broCard, broId, 'b')
  }
  deadBox.className = `duo-dead${dead?.deadStartedAt ? ' on' : ''}`
  const deadNum = deadBox.querySelector('b')
  if (deadNum) deadNum.textContent = formatClock(deadSec)

  const awaiting = Boolean(nextUp && !running.length)
  host.classList.toggle('await-play', awaiting)

  if (screen) {
    const focusId = (live.spoter.focusId && inSpoterSet(live.spoter.focusId))
      ? live.spoter.focusId
      : (running[0] || nextUp || live.spoter.nextId || ownerId)
    const slot = focusId === ownerId ? 'a' : 'b'
    screen.dataset.duo = slot
    if (inSpoterSet(focusId)) screen.dataset.live = slot
    else delete screen.dataset.live
    if (awaiting) screen.dataset.awaitPlay = nextUp === ownerId ? 'a' : 'b'
    else delete screen.dataset.awaitPlay
  }
}

function onSpoterSkipRest(id) {
  if (!spoterOn() || !id) return
  ensureLiveSpoter()
  const now = Date.now()
  if (nextSpoterId(now) !== id) return
  const clock = ensureClock(id)
  if (!Number.isFinite(clock.restEndsAt) || now >= clock.restEndsAt) return
  if (id === activeUserId && live.restingExerciseId) {
    const startedAt = Number.isFinite(live.rest?.startedAt) ? live.rest.startedAt : now
    live.strength = attachRest(live.strength, live.restingExerciseId, { startedAt, endedAt: now })
    live.rest = {
      startedAt,
      endsAt: clock.restEndsAt,
      endedAt: now,
    }
    live.setStartedAt = now
  }
  clock.restEndsAt = null
  spoterCued.set(id, new Set())
  writeLive()
  paintSpoterBoard()
}

function onSpoterPlay(id) {
  if (!spoterOn() || !id) return
  ensureLiveSpoter()
  const clock = ensureClock(id)
  const now = Date.now()
  if (playTargetId(now) !== id) return
  if (Number.isFinite(clock.restEndsAt) && now < clock.restEndsAt && id === activeUserId && live.restingExerciseId) {
    const startedAt = Number.isFinite(live.rest?.startedAt) ? live.rest.startedAt : now
    live.strength = attachRest(live.strength, live.restingExerciseId, { startedAt, endedAt: now })
    if (live.rest) live.rest.endedAt = now
  }
  clock.restEndsAt = null
  clock.running = true
  clock.setStartedAt = now
  live.spoter.focusId = id
  live.spoter.nextId = id
  spoterCued.delete(id)
  flushDead(now)
  if (id === activeUserId) live.setStartedAt = now
  writeLive()
  renderStrength()
}

function onSpoterFocus(id) {
  if (!spoterOn() || !inSpoterSet(id)) return
  live.spoter.focusId = id
  writeLive()
  renderStrength()
}

function confirmSpoterSet(exercise, side) {
  ensureLiveSpoter()
  const id = live.spoter?.focusId
  const clock = clockOf(id)
  if (!id || !clock?.running) return false
  const now = Date.now()
  const startedAt = Number.isFinite(clock.setStartedAt) ? clock.setStartedAt : now
  const sec = Math.max(1, Math.round((now - startedAt) / 1000))
  clock.marks.push({ who: id, kind: 'set', sec })
  clock.running = false
  clock.setStartedAt = null
  const restSec = Math.max(1, Math.trunc(exercise.restSec) || 90)
  clock.restEndsAt = now + restSec * 1000
  spoterCued.set(id, new Set())
  const still = spoterRunningIds().filter((pid) => pid !== id)
  // Mantener al confirmante en foco: la tarjeta muestra la serie recién cargada
  // (si focusId queda null, whoseTurn salta al otro y parece que Confirmar no hizo nada).
  live.spoter.focusId = still[0] || id
  const [ownerId, broId] = spoterPairIds()
  live.spoter.nextId = id === ownerId ? broId : ownerId
  if (id === activeUserId) {
    live.strength = confirmSet(live.strength, exercise.id, side, { now, startedAt })
    live.restingExerciseId = exercise.id
    live.rest = { startedAt: now, endsAt: clock.restEndsAt, endedAt: null }
  } else if (live.bro?.state) {
    live.bro.state = confirmSet(live.bro.state, exercise.id, side, { now, startedAt })
  }
  writeLive()
  return true
}

function closeSpoterOwnerRest(now = Date.now()) {
  if (!spoterOn()) return
  const clock = clockOf(activeUserId)
  if (!clock || !Number.isFinite(clock.restEndsAt)) return
  if (now < clock.restEndsAt) return
  if (live.rest?.endedAt != null) return
  if (!live.strength || !live.restingExerciseId) return
  const startedAt = Number.isFinite(live.rest?.startedAt) ? live.rest.startedAt : clock.restEndsAt
  const endedAt = restClosedAt({ endsAt: clock.restEndsAt, now, skipped: false })
  live.rest = { startedAt, endsAt: clock.restEndsAt, endedAt }
  live.strength = attachRest(live.strength, live.restingExerciseId, { startedAt, endedAt })
  live.setStartedAt = restNextSetAt({ endsAt: clock.restEndsAt, now, skipped: false })
  writeLive()
}

function finishStrengthOrOpenSummary() {
  if (cardioFollowsStrength()) {
    renderStrength()
    return
  }
  // Handoff fuerza→cardio: el tick del partner no debe abrir el resumen.
  if (live.order === 'strength-first' && Number.isFinite(live.strengthEndedAt)) return
  if (live.view !== 'fuerza') return
  openSessionView('resumen', { replace: true })
}

function maybeFinishSpoterOwner(now = Date.now()) {
  if (!spoterOn() || !live.strength || live.view === 'resumen') return
  ensureLiveSpoter()
  const clock = clockOf(activeUserId)
  if (!clock || !Number.isFinite(clock.restEndsAt)) return
  if (now < clock.restEndsAt + REST_TAIL_MS) return
  closeSpoterOwnerRest(now)
  if (spoterPeopleDone()) finishStrengthOrOpenSummary()
}

function confirmLocked() {
  if (!spoterOn()) return false
  const id = live.spoter?.focusId
  return !(id && inSpoterSet(id))
}

function omitLocked() {
  if (!spoterOn()) return false
  const id = live.spoter?.focusId
  if (!id) return bothResting()
  const clock = clockOf(id)
  const now = Date.now()
  return Number.isFinite(clock?.restEndsAt) && now < clock.restEndsAt + REST_TAIL_MS
}

function ensureSpoterTick() {
  if (!spoterOn()) {
    clearSpoterTick()
    return
  }
  if (spoterTimerId) return
  spoterTimerId = window.setInterval(() => {
    if (!spoterOn()) {
      clearSpoterTick()
      return
    }
    const now = Date.now()
    closeSpoterOwnerRest(now)
    maybeFinishSpoterOwner(now)
    if (live.view === 'fuerza') paintSpoterBoard()
  }, 250)
}

function listedGaps() {
  const resolved = resolveRoutine(readRoutineConfig(), store.getPlan().levels)
  const saved = readGapsSaved()
  const base = effectiveGaps(resolved, saved)
  const seen = new Set(base.map((gap) => gap.id))
  const extras = []
  for (const item of saved.items) {
    if (!item || typeof item.id !== 'string' || seen.has(item.id)) continue
    if (saved.dismissed.includes(item.id)) continue
    if (!GAP_AFTER.includes(item.after)) continue
    const mode = item.mode === 'timed' ? 'timed' : 'libre'
    const row = {
      id: item.id,
      after: item.after,
      label: typeof item.label === 'string' && item.label.trim() ? item.label.trim() : 'Entre etapas',
      cta: typeof item.cta === 'string' && item.cta.trim() ? item.cta.trim() : 'Continuar',
      mode,
    }
    if (mode === 'timed') {
      const sec = Number(item.seconds)
      row.seconds = Number.isFinite(sec) && sec > 0 ? Math.trunc(sec) : 300
    }
    extras.push(row)
    seen.add(item.id)
  }
  return [...base, ...extras]
}

function readLive() {
  try {
    const raw = localStorage.getItem(activeKeys.live)
    if (!raw) return emptyLive()
    const data = JSON.parse(raw)
    if (!data || typeof data !== 'object') return emptyLive()
    const next = {
      strength: data.strength ?? null,
      view: data.view ?? null,
      scheduledIds: Array.isArray(data.scheduledIds) ? data.scheduledIds : [],
      focusIndex: Number.isInteger(data.focusIndex) ? data.focusIndex : 0,
    }
    if (data.rest && typeof data.rest === 'object') next.rest = data.rest
    if (Number.isFinite(data.strengthStartedAt)) next.strengthStartedAt = data.strengthStartedAt
    if (data.order === 'strength-first') next.order = 'strength-first'
    if (Number.isFinite(data.strengthEndedAt)) next.strengthEndedAt = data.strengthEndedAt
    if (Array.isArray(data.gapsRun)) next.gapsRun = data.gapsRun
    if (data.spoter != null) next.spoter = data.spoter
    if (Number.isFinite(data.setStartedAt)) next.setStartedAt = data.setStartedAt
    if (data.pendingGap && typeof data.pendingGap === 'object') next.pendingGap = data.pendingGap
    if (typeof data.restingExerciseId === 'string') next.restingExerciseId = data.restingExerciseId
    if (data.bro && typeof data.bro === 'object' && Array.isArray(data.bro.state?.exercises)) {
      next.bro = {
        state: data.bro.state,
        broId: data.bro.broId,
        startIndex: Number.isInteger(data.bro.startIndex) ? data.bro.startIndex : 0,
      }
    }
    if (typeof data.broSavedId === 'string' && data.broSavedId) next.broSavedId = data.broSavedId
    return next
  } catch {
    return emptyLive()
  }
}

function writeLive() {
  try {
    localStorage.setItem(activeKeys.live, JSON.stringify(live))
  } catch { /* el estado sigue en memoria */ }
}

function clearLive() {
  live = { strength: null, view: null, scheduledIds: live.scheduledIds || [], focusIndex: 0 }
  writeLive()
}

function clearRestTimer() {
  if (rest.timerId) {
    window.clearInterval(rest.timerId)
    window.clearTimeout(rest.timerId)
    rest.timerId = 0
  }
}

function clearRest() {
  clearRestTimer()
  rest = { timerId: 0, endsAt: 0, hint: '', active: false, closing: false }
  resetCueBucket(restCued)
  const overlay = el('rest-overlay')
  if (overlay) overlay.hidden = true
  const cueEl = el('rest-cue')
  if (cueEl) cueEl.textContent = ''
}

function clearGapClock() {
  if (gapTimerId) {
    window.clearInterval(gapTimerId)
    gapTimerId = 0
  }
  resetCueBucket(gapCued)
  const cueEl = el('gap-cue')
  if (cueEl) {
    cueEl.hidden = true
    cueEl.textContent = ''
  }
}

function restFollowLabel() {
  if (!live.strength || typeof live.restingExerciseId !== 'string') {
    return rest.hint || 'Siguiente serie'
  }
  const next = restNextUp(live.strength, live.restingExerciseId)
  if (next.kind === 'set') {
    return `Sigue: Serie ${next.setNumber} de ${next.totalSets} · ${next.name}`
  }
  if (next.kind === 'exercise') return `Sigue: ${next.name}`
  return 'Sigue: Resumen'
}

function paintRest() {
  const remainingMs = rest.endsAt - Date.now()
  const left = Math.max(0, Math.ceil(remainingMs / 1000))
  setText(el('rest-time'), formatClock(left))
  setText(el('rest-hint'), restFollowLabel())
  const cue = countdownCue(remainingMs, 'start')
  const cueEl = el('rest-cue')
  if (cueEl) cueEl.textContent = cue?.label || ''
  fireCue(restCued, cue)
  return remainingMs
}

function finishRest({ skipped = false } = {}) {
  if (!skipped && rest.closing) return
  const now = Date.now()
  const stamp = live.rest && typeof live.rest === 'object' ? live.rest : null
  const startedAt = Number.isFinite(stamp?.startedAt) ? stamp.startedAt : rest.endsAt
  const endsAt = Number.isFinite(stamp?.endsAt) ? stamp.endsAt : rest.endsAt
  const endedAt = restClosedAt({ endsAt, now, skipped })
  live.rest = { startedAt, endsAt, endedAt }
  if (live.strength && live.restingExerciseId) {
    live.strength = attachRest(live.strength, live.restingExerciseId, { startedAt, endedAt })
  }
  live.setStartedAt = restNextSetAt({ endsAt, now, skipped })
  writeLive()
  clearRestTimer()
  if (skipped) {
    clearRest()
    afterRestAdvance()
    return
  }
  rest.closing = true
  rest.active = true
  rest.endsAt = endsAt
  const overlay = el('rest-overlay')
  if (overlay) overlay.hidden = false
  paintRest()
  const wait = Math.max(0, endsAt + REST_TAIL_MS - now)
  rest.timerId = window.setTimeout(() => {
    rest.timerId = 0
    clearRest()
    vibrate([80, 40, 80])
    afterRestAdvance()
  }, wait)
}

function extendRest(seconds = 15) {
  if (!rest.active || rest.closing) return
  if (live.rest?.endedAt != null) return
  const addMs = Math.trunc(seconds) * 1000
  if (!Number.isFinite(rest.endsAt) || addMs <= 0) return
  rest.endsAt += addMs
  if (live.rest && typeof live.rest === 'object' && live.rest.endedAt == null) {
    live.rest = { ...live.rest, endsAt: rest.endsAt }
    writeLive()
  }
  paintRest()
}

function startRest(seconds, hint) {
  if (spoterOn()) return
  const sec = Math.max(1, Math.trunc(seconds) || 90)
  clearRest()
  const now = Date.now()
  const endsAt = now + sec * 1000
  live.rest = { startedAt: now, endsAt, endedAt: null }
  writeLive()
  rest = {
    timerId: 0,
    endsAt,
    hint: hint || 'Siguiente serie',
    active: true,
    closing: false,
  }
  const overlay = el('rest-overlay')
  if (overlay) overlay.hidden = false
  const skip = el('rest-skip')
  if (skip) skip.disabled = false
  paintRest()
  rest.timerId = window.setInterval(() => {
    if (paintRest() <= 0) finishRest({ skipped: false })
  }, 250)
}

function resumeRestIfNeeded() {
  if (spoterOn()) {
    clearRest()
    ensureLiveSpoter()
    ensureSpoterTick()
    return
  }
  if (rest.active) return
  const stamp = live.rest
  if (!stamp || stamp.endedAt != null) return
  const now = Date.now()
  if (now >= stamp.endsAt) {
    finishRest({ skipped: false })
    return
  }
  rest = {
    timerId: 0,
    endsAt: stamp.endsAt,
    hint: 'Siguiente serie',
    active: true,
    closing: false,
  }
  const overlay = el('rest-overlay')
  if (overlay) overlay.hidden = false
  const skip = el('rest-skip')
  if (skip) skip.disabled = false
  paintRest()
  rest.timerId = window.setInterval(() => {
    if (paintRest() <= 0) finishRest({ skipped: false })
  }, 250)
}

function clockForSet() {
  const now = Date.now()
  if (spoterOn()) {
    const clock = clockOf(live.spoter?.focusId)
    const startedAt = Number.isFinite(clock?.setStartedAt)
      ? clock.setStartedAt
      : (Number.isFinite(live.setStartedAt) ? live.setStartedAt : now)
    return { now, startedAt }
  }
  const startedAt = Number.isFinite(live.setStartedAt)
    ? live.setStartedAt
    : (Number.isFinite(live.strengthStartedAt) ? live.strengthStartedAt : now)
  return { now, startedAt }
}

function ensureStrengthFocus() {
  if (!live.strength) return
  const next = currentExerciseIndex(live.strength)
  if (next < 0) {
    live.focusIndex = Math.max(0, live.strength.exercises.length - 1)
  } else {
    live.focusIndex = next
  }
  writeLive()
}

function afterRestAdvance() {
  if (!live.strength) return
  if (spoterOn()) ensureLiveSpoter()
  ensureStrengthFocus()
  if (spoterPeopleDone()) {
    finishStrengthOrOpenSummary()
    return
  }
  renderStrength()
}

function onStrengthSetConfirmed(exercise) {
  ensureStrengthFocus()
  const fresh = live.strength.exercises.find((item) => item.id === exercise.id) || exercise
  live.restingExerciseId = fresh.id
  writeLive()
  if (spoterOn()) {
    ensureSpoterTick()
    renderStrength()
    return
  }
  const done = isExerciseComplete(fresh)
  const allDone = currentExerciseIndex(live.strength) < 0
  const restHint = allDone ? 'Siguiente: resumen' : (done ? 'Siguiente ejercicio' : 'Siguiente serie')
  startRest(fresh.restSec || 90, restHint)
}

function activeLevelOf(plan, settings) {
  const id = settings.activeLevelId
  return (plan.levels || []).find((level) => level.id === id) || plan.levels[0]
}

function snapshotForRun(routine) {
  const plan = store.getPlan()
  const settings = store.getSettings()
  const dayRoutine = routine || resolveStartRoutine()
  const dosed = applyResolvedDose(plan, { settings, resolved: null, source: 'manual' })
  dosed.selectedRoutineId = dayRoutine?.id || settings.selectedRoutineId
  return snapshotPlan(dosed)
}

function intervalViewOf(routine, routineId) {
  const cardio = cardioOf(routine)
  if (!cardio) return routine
  return {
    id: routineId || routine.id,
    name: routine.name,
    cardio,
    strength: routine.strength ?? null,
    warmupSec: cardio.warmupSec,
    jogSec: cardio.jogSec,
    walkSec: cardio.walkSec,
    blocks: cardio.blocks,
    cooldownSec: cardio.cooldownSec ?? null,
  }
}

function routineFromSession() {
  if (!sessionState) return null
  const snap = sessionState.planSnapshot || store.getPlan()
  const levelId = snap.levelId || store.getSettings().activeLevelId
  const level = (snap.levels || []).find((item) => item.id === levelId) || (snap.levels || [])[0]
  if (sessionState.mode === 'walk-only') {
    if (!level) return store.get(sessionState.routineId)
    return {
      id: sessionState.routineId,
      name: 'Solo caminata',
      warmupSec: level.warmupSec,
      jogSec: level.jogSec,
      walkSec: level.walkSec,
      blocks: 0,
      cooldownSec: null,
    }
  }
  const saved = store.get(sessionState.routineId)
    || store.get(snap.selectedRoutineId)
    || store.get(store.getSettings().selectedRoutineId)
  if (saved) return intervalViewOf(saved, sessionState.routineId)
  if (!level) return null
  return {
    id: sessionState.routineId,
    name: `Nivel ${level.id}`,
    warmupSec: level.warmupSec,
    jogSec: level.jogSec,
    walkSec: level.walkSec,
    blocks: level.blocks,
    cooldownSec: null,
  }
}

function notificationPermission() {
  if (typeof Notification === 'undefined') return 'denied'
  return Notification.permission
}

function cancelReminderTag(tag) {
  const timer = reminderTimers.get(tag)
  if (timer) clearTimeout(timer)
  reminderTimers.delete(tag)
}

onSignedOut(() => {
  for (const tag of [...reminderTimers.keys()]) cancelReminderTag(tag)
  live.scheduledIds = []
})

function scheduleReminderTag(tag, fireAtMs) {
  cancelReminderTag(tag)
  const delay = fireAtMs - Date.now()
  if (delay <= 0) return
  const timer = setTimeout(() => {
    reminderTimers.delete(tag)
    if (notificationPermission() !== 'granted') return
    try {
      new Notification(APP_NAME, { tag, body: 'Hora de la salida suave. Tocá Empezar.' })
    } catch { /* best-effort PWA */ }
  }, Math.min(delay, 2147483647))
  reminderTimers.set(tag, timer)
}

function applyReminderSync() {
  const settings = store.getSettings()
  const now = Date.now()
  const horizon = now + 7 * 24 * 60 * 60 * 1000
  // planReminders programa todas las futuras; el setTimeout corta a ~24,8 días.
  const dates = plannedCalendar(now).filter((day) => {
    const at = Date.parse(day.atIso)
    return at >= now && at <= horizon
  })
  const result = syncReminders({
    dates,
    enabled: settings.remindersEnabled,
    permission: notificationPermission(),
    now,
    scheduledIds: live.scheduledIds,
    schedule: scheduleReminderTag,
    cancel: cancelReminderTag,
  })
  live.scheduledIds = (result.scheduled || []).map((item) => item.id)
  writeLive()
  return result
}

function strengthVenuesLabel(strength) {
  const venues = Array.isArray(strength?.venues) ? strength.venues : []
  return venues.map((venue) => VENUE_LABEL[venue] || venue).join(' · ')
}

function librarySummary(routine) {
  const kind = kindOf(routine)
  const cardio = cardioOf(routine)
  const venues = strengthVenuesLabel(routine.strength)
  const count = Array.isArray(routine?.strength?.exercises) ? routine.strength.exercises.length : 0
  const legs = routine?.strength?.legsWeek === 2 ? 'piernas S2' : (routine?.strength?.legsWeek === 1 ? 'piernas S1' : '')
  const listBit = count > 0
    ? `${count} ejercicio${count === 1 ? '' : 's'}`
    : (routine?.strength?.usePlan === true ? 'ejercicios del plan' : '')
  const strengthBit = [venues && `Venues: ${venues}`, legs, listBit].filter(Boolean).join(' · ')
  if (kind === 'strength') return strengthBit || 'Fuerza'
  const cardioBit = cardio ? routineSummary(cardio) : ''
  if (kind === 'mixed') return [cardioBit, strengthBit].filter(Boolean).join(' · ')
  return cardioBit
}

function legsWeekForRoutine(routine, fallback) {
  const fromRoutine = routine?.strength?.legsWeek
  if (fromRoutine === 2 || fromRoutine === 1) return fromRoutine
  return fallback === 2 ? 2 : 1
}

function routineMinutes(routine) {
  const cardio = cardioOf(routine)
  if (!cardio) return null
  return Math.round(routineTotals(cardio).fixedSec / 60)
}

function listRoutineDurations() {
  return [...new Set(store.list().map(routineMinutes).filter((value) => value != null))].sort((a, b) => a - b)
}

function lengthLabel(routine) {
  const cardio = cardioOf(routine)
  if (!cardio) return strengthVenuesLabel(routine.strength) || 'Fuerza'
  const clock = formatClock(routineTotals(cardio).fixedSec)
  return cardio.cooldownSec == null ? `${clock} + libre` : clock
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

function stepRow(n, dim, title, sub, dur, options = {}) {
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
  if (options.exerciseId) {
    row.dataset.exHelp = options.exerciseId
    row.setAttribute('role', 'button')
    row.tabIndex = 0
    row.setAttribute('aria-label', `${HELP_TIP}: ${title}`)
  }
  return row
}

function renderSteps(host, timeline, options = {}) {
  if (options.append !== true) host.replaceChildren()
  let n = Number.isInteger(options.start) ? options.start : 1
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
  return n
}

function appendHomeStrength(host, dayRoutine, plan, settings, n) {
  const strength = createStrengthState({
    planSnapshot: plan,
    legsWeek: legsWeekForRoutine(dayRoutine, settings.legsWeek),
    routineExercises: ownedExercisesOf(dayRoutine),
  })
  for (const exercise of strength.exercises) {
    const group = exercise.group === 'upper' ? 'Sup.' : 'Inf.'
    const reps = exercise.side === 'LR'
      ? `${exercise.prescribedSets} × ${exercise.repsMin} por lado`
      : `${exercise.prescribedSets} × ${exercise.repsMin}${exercise.repsMax !== exercise.repsMin ? `–${exercise.repsMax}` : ''}`
    host.append(stepRow(n, exercise.group !== 'upper', exercise.name, reps, group, {
      exerciseId: exercise.id,
    }))
    n += 1
  }
  return n
}

function plannedCalendar(now = Date.now()) {
  const settings = store.getSettings()
  return plannedSlots({
    scheduleDays: settings.scheduleDays,
    scheduleTime: settings.scheduleTime,
    fromMs: now - 7 * 24 * 60 * 60 * 1000,
    toMs: now + 60 * 24 * 60 * 60 * 1000,
  })
}

/** Día 0–6 en America/Montevideo (`getUTCDay` sobre el YMD local). */
function localWeekday(isoOrMs) {
  const value = isoOrMs == null ? Date.now() : isoOrMs
  const iso = typeof value === 'string' ? value : new Date(value).toISOString()
  const ymd = localYmd(iso)
  const [year, month, day] = ymd.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay()
}

function startSuggestion(now) {
  const at = Number.isFinite(now) ? now : Date.now()
  const settings = store.getSettings()
  return suggestStart({
    week: activeWeekOf(settings),
    slots: plannedCalendar(at),
    sessions: store.listHistory(),
    now: at,
    skipped: settings.skippedSlots,
  })
}

function resolveStartRoutine(now) {
  const settings = store.getSettings()
  const { day, reason } = startSuggestion(now)
  if (reason === 'libre' || !Number.isInteger(day)) {
    return store.get(settings.selectedRoutineId) || store.list()[0] || null
  }
  const id = resolveRoutineIdForDay(settings, day)
  return store.get(id) || store.get(settings.selectedRoutineId) || store.list()[0] || null
}

function nextOuting() {
  const now = Date.now()
  return nextOutingSlot({
    slots: plannedCalendar(now),
    sessions: store.listHistory(),
    now,
  })
}

function outingView() {
  return commutePresentation(readRoutineConfig().commute)
}

function paintCommuteCopy(node) {
  const view = outingView()
  if (!node) return view
  node.hidden = view.hidden
  setText(node, view.hidden ? '' : view.copy)
  return view
}

function formatOuting(iso) {
  try {
    const date = new Date(iso)
    const dayPart = new Intl.DateTimeFormat('es-UY', {
      timeZone: TIME_ZONE,
      weekday: 'short',
      day: 'numeric',
      month: 'short',
    }).format(date)
    const timePart = new Intl.DateTimeFormat('es-UY', {
      timeZone: TIME_ZONE,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(date)
    const day = dayPart.replace(/\./g, '').replace(',', '').trim()
    const label = day ? `${day.charAt(0).toUpperCase()}${day.slice(1)}` : dayPart
    return `${label} · ${timePart}`
  } catch {
    return iso
  }
}

function paintHomeStrip(host, routine) {
  if (!host) return
  host.replaceChildren()
  const bars = buildTimeline(routine).filter((seg) => seg.durationMs != null && seg.durationMs > 0)
  if (!bars.length) return
  const strip = document.createElement('div')
  strip.className = 'strip'
  strip.setAttribute('role', 'img')
  strip.setAttribute('aria-label', 'Perfil de esfuerzo de la salida')
  let total = 0
  for (const seg of bars) {
    const sec = seg.durationMs / 1000
    total += sec
    const effort = HOME_EFFORT[seg.kind] ?? 2
    const bar = document.createElement('i')
    bar.className = `e${effort}`
    bar.style.flex = String(sec)
    bar.style.height = `${18 + effort * 8.2}%`
    strip.append(bar)
  }
  const axis = document.createElement('div')
  axis.className = 'axis'
  const start = document.createElement('span')
  start.className = 'num'
  start.textContent = '0:00'
  const end = document.createElement('span')
  end.className = 'num'
  end.textContent = formatClock(total)
  axis.append(start, end)
  host.append(strip, axis)
}

function clampEffort(n) {
  const effort = Math.round(Number(n))
  if (!Number.isFinite(effort)) return 2
  return Math.min(10, Math.max(0, effort))
}

function gapSeconds(gap) {
  if (Number.isFinite(gap?.endedAt) && Number.isFinite(gap?.startedAt)) {
    return Math.max(0, (gap.endedAt - gap.startedAt) / 1000)
  }
  return 0
}

function strengthSeconds(row) {
  const start = row?.strengthStartedAt
  const end = Number.isFinite(row?.strengthEndedAt) ? row.strengthEndedAt : row?.endedAt
  if (Number.isFinite(start) && Number.isFinite(end)) {
    return Math.max(0, (end - start) / 1000)
  }
  return 0
}

function effortSegments(row) {
  const cardio = []
  const gaps = []
  const strength = []
  const strengthOnly = sessionIsStrengthOnly(row)
  if (!strengthOnly) {
    for (const phase of cardioPhases(row)) {
      if (phase.sec > 0) cardio.push({ effort: phase.effort, sec: phase.sec })
    }
  }
  for (const gap of Array.isArray(row?.gapsRun) ? row.gapsRun : []) {
    const sec = gapSeconds(gap)
    if (sec > 0) gaps.push({ effort: 1, sec })
  }
  const hasStrength = strengthOnly
    || (Array.isArray(row?.strength) && row.strength.length > 0)
    || Number.isFinite(row?.strengthStartedAt)
  if (hasStrength) {
    const sec = strengthSeconds(row)
    if (sec > 0) strength.push({ effort: 7, sec })
    else if (strengthOnly && cardio.length === 0 && gaps.length === 0) {
      const fallback = outingDurationSec(row)
      if (fallback > 0) strength.push({ effort: 7, sec: fallback })
    }
  }
  const parts = row?.order === 'strength-first'
    ? [...strength, ...cardio, ...gaps]
    : [...cardio, ...gaps, ...strength]
  if (parts.length === 0) {
    const sec = outingDurationSec(row)
    if (sec > 0) parts.push({ effort: strengthOnly ? 7 : 2, sec })
  }
  return parts
}

function effortStripHtml(segments, height) {
  if (!segments.length) return ''
  const bars = segments.map((seg) => {
    const effort = clampEffort(seg.effort)
    const sec = Math.max(0.001, Number(seg.sec) || 0)
    return `<i class="e${effort}" style="flex:${sec} 1 0;height:${18 + effort * 8.2}%"></i>`
  }).join('')
  const style = height ? ` style="height:${height}px"` : ''
  return `<div class="strip" role="img" aria-label="Perfil de esfuerzo de la salida"${style}>${bars}</div>`
}

function segmentTotalSec(segments) {
  return segments.reduce((sum, seg) => sum + (Number(seg.sec) || 0), 0)
}

function stageEffort(stage) {
  if (Number.isFinite(stage?.effort)) return clampEffort(stage.effort)
  if (stage?.kind === 'strength') return 7
  if (stage?.kind === 'gap') return 1
  if (stage?.kind === 'cardio' && /calentamiento/i.test(stage.label || '')) return 2
  if (stage?.kind === 'cardio' && /caminata|enfriamiento/i.test(stage.label || '')) return 1
  if (stage?.kind === 'cardio') return 4
  return 2
}

function fillSummaryResult() {
  const host = el('summary-result')
  if (!host) return
  if (!sessionState) {
    host.replaceChildren()
    return
  }
  const routine = routineFromSession()
  const cardio = cardioOf(routine)
  const strengthOnly = sessionIsStrengthOnly(sessionState)
  const started = sessionState.startedAt
  const strengthFirstDone = live.order === 'strength-first' && Number.isFinite(live.strengthEndedAt)
  const journeyStart = strengthFirstDone && Number.isFinite(live.strengthStartedAt)
    ? live.strengthStartedAt
    : started
  const totalSec = Number.isFinite(journeyStart)
    ? Math.max(0, Math.floor((Date.now() - journeyStart) / 1000))
    : Math.floor((sessionState.actualJogMs || 0) / 1000)
  const jogSec = Math.floor((sessionState.actualJogMs || 0) / 1000)
  const levelId = sessionState.planSnapshot?.levelId
  const summaryRow = {
    planSnapshot: sessionState.planSnapshot,
    levelId,
    mode: sessionState.mode,
    status: sessionState.mode === 'walk-only' ? 'walk-only' : undefined,
    cardio: {
      mode: sessionState.mode,
      actualJogMs: sessionState.actualJogMs,
      arrivedAt: sessionState.arrivedAt,
    },
    startedAt: journeyStart,
    endedAt: Date.now(),
    pausedTotalMs: sessionState.pausedTotalMs,
    skippedMs: sessionState.skippedMs,
    strengthStartedAt: live.strengthStartedAt,
    ...(strengthFirstDone ? { strengthEndedAt: live.strengthEndedAt } : {}),
    ...(strengthFirstDone && Number.isFinite(started) ? { cardioStartedAt: started } : {}),
    ...(strengthFirstDone ? { order: 'strength-first' } : {}),
    strength: countedStrength(live.strength),
    gapsRun: live.gapsRun || [],
  }
  const segments = effortSegments(summaryRow)
  const phases = cardioPhases(summaryRow)
  host.replaceChildren()
  const meta = document.createElement('p')
  meta.className = 'summary-meta'
  const bits = [`${formatClock(totalSec)} en total`]
  if (!strengthOnly && levelId != null) bits.push(`nivel ${levelId}`)
  meta.textContent = bits.join(' · ')
  const stripHost = document.createElement('div')
  stripHost.className = 'summary-strip'
  stripHost.innerHTML = effortStripHtml(segments, 96)
  if (segments.length) {
    const axis = document.createElement('div')
    axis.className = 'axis'
    const start = document.createElement('span')
    start.className = 'num'
    start.textContent = '0:00'
    const end = document.createElement('span')
    end.className = 'num'
    end.textContent = formatClock(segmentTotalSec(segments) || totalSec)
    axis.append(start, end)
    stripHost.append(axis)
  }
  const stats = document.createElement('div')
  stats.className = 'stats'
  const cells = [[formatClock(totalSec), 'Tiempo total']]
  if (!strengthOnly) cells.push([formatClock(jogSec), 'Trote'])
  if (cardio && cardio.blocks > 0) {
    const fixed = (cardio.warmupSec || 0)
      + cardio.blocks * ((cardio.jogSec || 0) + (cardio.walkSec || 0))
      + (cardio.cooldownSec == null ? 0 : cardio.cooldownSec)
    const done = phases.reduce((sum, phase) => sum + phase.sec, 0)
    const early = phases.length > 0 && done < fixed
    const ran = phases.filter((phase) => phase.kind === 'jog' && phase.sec > 0).length
    const count = early ? ran : cardio.blocks
    const word = count === 1 ? 'bloque' : 'bloques'
    const walkDone = phases.filter((phase) => phase.kind === 'walk').reduce((sum, phase) => sum + phase.sec, 0)
    const detail = early
      ? `Trote ${formatClock(jogSec)} y caminata ${formatClock(walkDone)}`
      : `Trote ${formatClock(cardio.jogSec)} y caminata ${formatClock(cardio.walkSec)}`
    cells.push([`${count} ${word}`, detail])
  } else if (strengthOnly) {
    const n = countedStrength(live.strength).length
    cells.push([String(n), n === 1 ? 'Ejercicio' : 'Ejercicios'])
  }
  stats.innerHTML = cells.map(([value, label]) => `<div class="stat"><b class="num">${value}</b><span>${label}</span></div>`).join('')
  host.append(meta, stripHost, stats)
}

function syncHomePrimary() {
  const offer = el('offer-card')
  const offerOn = Boolean(offer && !offer.hidden)
  const start = el('start')
  const accept = el('offer-accept')
  if (accept) accept.classList.toggle('primary', offerOn)
  if (start) {
    start.classList.toggle('primary', !offerOn)
    start.classList.toggle('xl', !offerOn)
  }
}

function paintPendingCard() {
  const card = el('pending-card')
  if (!card) return
  const now = Date.now()
  const slot = !sessionState && hasActiveProfile()
    ? pendingSlot({
      slots: plannedCalendar(now),
      sessions: store.listHistory(),
      now,
      skipped: store.getSettings().skippedSlots,
    })
    : null
  card.hidden = !slot
  if (slot) setText(el('pending-title'), formatOuting(slot.atIso))
}

function renderHome() {
  const settings = store.getSettings()
  const plan = store.getPlan()
  const level = activeLevelOf(plan, settings)
  const { slot: outing, todayDone } = nextOuting()
  const reminder = applyReminderSync()
  const banner = el('manual-banner')
  if (banner) banner.hidden = reminder.mode !== 'manual'
  paintResumeCard()
  paintOtherSessionBanner()
  paintPendingCard()
  syncPlayFab()
  const todayNote = el('today-done-note')
  if (todayNote) todayNote.hidden = !todayDone
  const startLabel = el('start-label')
  if (startLabel) startLabel.textContent = todayDone ? 'Empezar otra' : 'Empezar'
  const dayRoutine = resolveStartRoutine()
  const stepsBox = el('h-steps-box')
  if (stepsBox) stepsBox.open = false
  const stepsTitle = el('h-steps-title')
  if (stepsTitle) stepsTitle.textContent = startSuggestion().reason === 'hoy' ? 'Hoy toca' : 'Próxima rutina'
  const cardio = cardioOf(dayRoutine)
  const strengthOnly = sessionModeOf(dayRoutine) === 'strength-only'
  const routineName = dayRoutine?.name || (strengthOnly ? 'Fuerza' : '')
  setText(el('h-title'), routineName || (outing ? 'Próxima salida' : 'Sin salida planificada'))
  const meta = el('h-meta')
  if (meta) {
    if (outing) {
      const levelBit = strengthOnly ? 'fuerza' : `nivel ${level.id}`
      meta.hidden = false
      meta.textContent = `Próxima salida · ${formatOuting(outing.atIso)} · ${levelBit}`
    } else if (routineName) {
      meta.hidden = false
      meta.textContent = 'Sin salida planificada'
    } else {
      meta.hidden = true
      meta.textContent = ''
    }
  }
  paintCommuteCopy(el('h-desc'))
  setText(el('h-level'), strengthOnly ? 'Fuerza' : `Nivel ${level.id}`)
  setText(el('h-blocks'), cardio ? `${cardio.blocks} bloques` : '—')
  setText(el('h-jog'), cardio ? formatClock(plannedJogSec(cardio)) : '—')
  const blocksLabel = el('h-blocks')?.nextElementSibling
  if (blocksLabel) {
    blocksLabel.textContent = cardio
      ? `Trote ${formatClock(cardio.jogSec)} y caminata ${formatClock(cardio.walkSec)}`
      : 'Bloques'
  }
  paintHomeStrip(el('h-strip'), dayRoutine)
  const host = el('h-steps')
  host.replaceChildren()
  const strengthFirst = orderOf(dayRoutine) === 'strength-first'
  let n = 1
  if (strengthFirst && hasStrengthPart(dayRoutine)) n = appendHomeStrength(host, dayRoutine, plan, settings, n)
  if (cardio) n = renderSteps(host, buildTimeline(dayRoutine), { start: n, append: true })
  if (!strengthFirst && hasStrengthPart(dayRoutine)) appendHomeStrength(host, dayRoutine, plan, settings, n)
  const stepsMeta = el('h-steps-meta')
  if (stepsMeta) {
    const count = host.children.length
    stepsMeta.textContent = count ? `${count} paso${count === 1 ? '' : 's'}` : ''
  }
  const sessions = listSessions(localStorage, activeKeys)
  const suggestion = suggestNext({
    level: level.id,
    recentSessions: sessions.map(hintForSuggest),
  })
  const offer = el('offer-card')
  if (offer) {
    const show = suggestion.action === 'offer-level'
    offer.hidden = !show
    if (show) {
      setText(el('offer-title'), `Pasar a nivel ${suggestion.level}`)
      setText(el('offer-copy'), 'Si las últimas se sintieron bien, podés subir de nivel. No se aplica solo. Las piernas siguen en semana 1 salvo que lo confirmes aparte.')
    }
  }
  paintTrainingHome()
  syncHomePrimary()
}

function paintTrainingHome() {
  const state = currentTrainingState()
  const box = el('hoy-empty')
  const next = el('next-card')
  const steps = el('h-steps')?.closest('.routine-list')
  const foot = document.querySelector('[data-screen="hoy"] .home-foot')
  const setup = state === 'sin-rutinas' || state === 'sin-semana'
  if (box) box.hidden = !setup
  if (next) next.hidden = setup || state === 'en-salida'
  if (steps) steps.hidden = setup
  if (foot) foot.hidden = setup || state === 'en-salida'
  const title = el('hoy-empty-title')
  const copy = el('hoy-empty-copy')
  const primary = el('hoy-primary')
  const secondary = el('hoy-secondary')
  if (state === 'sin-rutinas') {
    if (title) title.textContent = 'Todavía no hay rutinas'
    if (copy) copy.textContent = 'Cuando haya una rutina, Hoy muestra la próxima sesión.'
    if (primary) primary.textContent = 'Crear rutina'
    if (secondary) {
      secondary.hidden = false
      secondary.textContent = 'Usar plantilla 30/90'
    }
  } else if (state === 'sin-semana') {
    if (title) title.textContent = 'Falta armar la semana'
    if (copy) copy.textContent = 'Hay rutinas en la biblioteca. Ninguna semana tiene días asignados.'
    if (primary) primary.textContent = 'Armar semana'
    if (secondary) {
      secondary.hidden = false
      secondary.textContent = 'Empezar sin semana'
    }
  }
  syncPlayFab()
}

function routineAction(label, icon, onClick, { danger = false } = {}) {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = danger ? 'icon-btn danger' : 'icon-btn'
  button.setAttribute('aria-label', label)
  button.title = label
  button.append(svgIcon(icon))
  button.addEventListener('click', onClick)
  return button
}

function activateManualRoutine(id) {
  if (!store.get(id)) return false
  const config = readRoutineConfig()
  config.source = 'manual'
  writeRoutineConfig(config)
  store.saveSettings({ selectedRoutineId: id })
  return true
}

function routineFilterChip(value, label, pressed) {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'filter-chip'
  button.dataset.routineFilter = value
  button.setAttribute('aria-pressed', pressed ? 'true' : 'false')
  button.textContent = label
  return button
}

function syncRoutineFiltersUi(minutes) {
  const panel = el('routine-filters')
  const toggle = el('routine-filters-toggle')
  const chips = el('routine-filter-chips')
  if (panel) panel.hidden = !routineFiltersOpen
  const filterLabel = routineFilter === 'all' ? 'Filtros' : 'Filtros · 1'
  if (toggle) {
    toggle.setAttribute('aria-expanded', routineFiltersOpen ? 'true' : 'false')
    toggle.setAttribute('aria-label', filterLabel)
    toggle.title = filterLabel
  }
  if (!chips) return
  const allowed = new Set([
    'all',
    'preset',
    'custom',
    'kind-cardio',
    'kind-strength',
    'kind-mixed',
    ...minutes.map((n) => `min-${n}`),
  ])
  if (!allowed.has(routineFilter)) routineFilter = 'all'
  chips.replaceChildren(
    routineFilterChip('all', 'Todas', routineFilter === 'all'),
    routineFilterChip('kind-cardio', 'Cardio', routineFilter === 'kind-cardio'),
    routineFilterChip('kind-strength', 'Fuerza', routineFilter === 'kind-strength'),
    routineFilterChip('kind-mixed', 'Mixtas', routineFilter === 'kind-mixed'),
    routineFilterChip('preset', 'Predefinidas', routineFilter === 'preset'),
    routineFilterChip('custom', 'Personalizadas', routineFilter === 'custom'),
    ...minutes.map((duration) => (
      routineFilterChip(`min-${duration}`, `~${duration} min`, routineFilter === `min-${duration}`)
    )),
  )
}

function matchesRoutineFilter(row) {
  if (routineFilter === 'all') return true
  if (routineFilter === 'preset') return row.preset
  if (routineFilter === 'custom') return !row.preset
  if (routineFilter.startsWith('kind-')) return row.kind === routineFilter.slice(5)
  if (row.minutes != null && routineFilter === `min-${row.minutes}`) return true
  return false
}

function routineListItem(row, defaultId) {
  const { routine, kind } = row
  const isDefault = routine.id === defaultId
  const article = document.createElement('article')
  article.className = isDefault ? 'r-item card is-active' : 'r-item card'
  const link = document.createElement('a')
  link.className = 'r-link'
  link.href = `#editor/${encodeURIComponent(routine.id)}`
  const head = document.createElement('div')
  head.className = 'r-head'
  const name = document.createElement('span')
  name.className = 'r-name'
  name.append(document.createTextNode(routine.name))
  if (kind && KIND_LABEL[kind]) {
    const kindBadge = document.createElement('span')
    kindBadge.className = `r-badge kind-${kind}`
    kindBadge.textContent = KIND_LABEL[kind]
    name.append(kindBadge)
  }
  if (isDefault) {
    const badge = document.createElement('span')
    badge.className = 'r-badge default'
    badge.textContent = 'Default'
    name.append(badge)
  }
  const time = document.createElement('span')
  time.className = 'muted num'
  time.textContent = lengthLabel(routine)
  head.append(name, time)
  const sum = document.createElement('div')
  sum.className = 'opt-sum'
  sum.textContent = librarySummary(routine)
  link.append(head, sum)
  if (kind !== 'strength') {
    const bar = document.createElement('div')
    bar.className = 'tl'
    fillBar(bar, cardioOf(routine) || routine, -1)
    link.append(bar)
  }
  const actions = document.createElement('div')
  actions.className = 'r-actions'
  const markDefault = routineAction(
    isDefault ? `Default: ${routine.name}` : `Marcar ${routine.name} como default`,
    'i-check',
    () => {
      if (isDefault) return
      if (activateManualRoutine(routine.id)) renderRoutines()
    },
  )
  markDefault.title = isDefault
    ? 'Default para días sin asignación'
    : `Marcar ${routine.name} como default`
  if (isDefault) markDefault.classList.add('ok')
  const copy = routineAction(`Duplicar ${routine.name}`, 'i-copy', () => {
    store.duplicate(routine.id)
    renderRoutines()
  })
  const remove = routineAction(`Eliminar ${routine.name}`, 'i-trash', () => askDelete(routine.id), { danger: true })
  actions.append(markDefault, copy, remove)
  article.append(link, actions)
  return article
}

function renderRoutines() {
  paintViewSeg()
  const settings = store.getSettings()
  const defaultId = settings.selectedRoutineId
  const host = el('routine-list')
  const routines = store.list().map((routine) => ({
    routine,
    kind: kindOf(routine),
    preset: SEED_ROUTINES.some((seed) => seed.id === routine.id),
    minutes: routineMinutes(routine),
  }))
  syncRoutineFiltersUi(listRoutineDurations())
  host.replaceChildren()
  let shown = 0
  for (const group of LIBRARY_GROUPS) {
    const rows = routines.filter((row) => row.kind === group.kind && matchesRoutineFilter(row))
    if (!rows.length) continue
    const heading = document.createElement('p')
    heading.className = 'eyebrow section-label faint'
    heading.id = `routine-group-${group.kind}`
    heading.textContent = group.label
    const wrap = document.createElement('div')
    wrap.className = 'routine-group'
    wrap.setAttribute('role', 'list')
    wrap.setAttribute('aria-labelledby', heading.id)
    for (const row of rows) wrap.append(routineListItem(row, defaultId))
    host.append(heading, wrap)
    shown += rows.length
  }
  const libraryEmpty = el('library-empty')
  if (libraryEmpty) libraryEmpty.hidden = shown > 0 || routineFilter !== 'all'
  if (!shown && routineFilter !== 'all') {
    const empty = document.createElement('p')
    empty.className = 'muted'
    empty.textContent = 'No hay rutinas para este filtro.'
    host.append(empty)
  }
}

function askDelete(id) {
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
  else if (here.view === 'hoy') renderHome()
}

function editorHasCardio() {
  return editorKind === 'cardio' || editorKind === 'mixed'
}

function editorHasStrength() {
  return editorKind === 'strength' || editorKind === 'mixed'
}

function syncEditorExercisesFromDom() {
  const host = el('editor-ex-list')
  if (!host) return editorExercises
  const next = []
  for (const card of host.querySelectorAll('.ex-edit[data-ex-id]')) {
    const id = card.dataset.exId
    const prev = editorExercises.find((row) => row.id === id) || { id, group: 'upper' }
    next.push({ ...draftExerciseFromCard(card, prev), group: prev.group === 'lower' ? 'lower' : 'upper' })
  }
  editorExercises = next
  return editorExercises
}

function placeEditorExercise(items, from, to) {
  const next = items.slice()
  if (from < 0 || from >= next.length) return next
  const dest = Math.max(0, Math.min(to, next.length - 1))
  if (dest === from) return next
  const [item] = next.splice(from, 1)
  next.splice(dest, 0, item)
  return next
}

function editorDropIndex(midpoints, clientY) {
  for (let i = 0; i < midpoints.length; i += 1) {
    if (clientY < midpoints[i]) return i
  }
  return midpoints.length
}

function editorDragAnchor(host, card, clientY) {
  const others = [...host.querySelectorAll('.ex-edit[data-ex-id]')].filter((node) => node !== card)
  const midpoints = others.map((node) => {
    const rect = node.getBoundingClientRect()
    return rect.top + rect.height / 2
  })
  return others[editorDropIndex(midpoints, clientY)] || null
}

function prefersReducedEditorMotion() {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

let editorFlipGen = 0

function flipEditorCards(host, mutate) {
  if (prefersReducedEditorMotion()) {
    mutate()
    return
  }
  editorFlipGen += 1
  const gen = editorFlipGen
  for (const node of host.querySelectorAll('.ex-edit')) {
    node.style.transition = 'none'
    node.style.transform = ''
    node.classList.remove('is-shifting')
  }
  const before = new Map()
  for (const node of host.querySelectorAll('.ex-edit')) {
    before.set(node, node.getBoundingClientRect().top)
  }
  mutate()
  for (const node of host.querySelectorAll('.ex-edit')) {
    if (node.classList.contains('is-dragging')) continue
    const prev = before.get(node)
    if (prev == null) continue
    const dy = prev - node.getBoundingClientRect().top
    if (!dy) continue
    node.style.transition = 'none'
    node.style.transform = `translateY(${dy}px)`
    requestAnimationFrame(() => {
      if (gen !== editorFlipGen) return
      node.classList.add('is-shifting')
      node.style.transition = ''
      node.style.transform = ''
      const clear = () => {
        node.classList.remove('is-shifting')
        node.removeEventListener('transitionend', done)
      }
      const done = (event) => {
        if (event.propertyName !== 'transform') return
        clear()
      }
      node.addEventListener('transitionend', done)
      setTimeout(clear, 240)
    })
  }
}

function applyEditorExerciseDomOrder() {
  editorExercises = syncEditorExercisesFromDom()
  updateEditorPreview()
}

function announceEditorExercise(name, index, total) {
  const live = el('editor-ex-live')
  if (!live) return
  const label = String(name || '').trim() || 'Ejercicio'
  live.textContent = `${label}, posición ${index + 1} de ${total}`
}

function moveEditorExerciseWithKeyboard(card, delta) {
  syncEditorExercisesFromDom()
  const from = editorExercises.findIndex((row) => row.id === card.dataset.exId)
  const to = from + delta
  if (from < 0 || to < 0 || to >= editorExercises.length) return
  const moved = editorExercises[from]
  editorExercises = placeEditorExercise(editorExercises, from, to)
  renderEditorExerciseList()
  const handle = el('editor-ex-list')?.querySelector(`.ex-edit[data-ex-id="${CSS.escape(moved.id)}"] .drag`)
  handle?.focus()
  announceEditorExercise(moved.name, to, editorExercises.length)
}

function bindEditorExerciseDrag(card) {
  const handle = card.querySelector('.drag')
  if (!handle) return
  let dragging = false
  const finish = () => {
    if (!dragging) return
    dragging = false
    editorFlipGen += 1
    card.classList.remove('is-dragging')
    const host = el('editor-ex-list')
    for (const node of host?.querySelectorAll('.ex-edit') || []) {
      node.style.transform = ''
      node.style.transition = ''
      node.classList.remove('is-shifting')
    }
    applyEditorExerciseDomOrder()
  }
  handle.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || dragging) return
    const host = el('editor-ex-list')
    if (!host) return
    try {
      handle.setPointerCapture(event.pointerId)
    } catch {
      return
    }
    dragging = true
    card.classList.add('is-dragging')
    event.preventDefault()
    const move = (ev) => {
      if (!dragging || ev.pointerId !== event.pointerId) return
      const before = editorDragAnchor(host, card, ev.clientY)
      const parked = before ? card.nextElementSibling === before : host.lastElementChild === card
      if (parked) return
      flipEditorCards(host, () => {
        if (before) host.insertBefore(card, before)
        else host.append(card)
      })
    }
    const up = (ev) => {
      if (ev.pointerId !== event.pointerId) return
      handle.removeEventListener('pointermove', move)
      handle.removeEventListener('pointerup', up)
      handle.removeEventListener('pointercancel', up)
      finish()
    }
    handle.addEventListener('pointermove', move)
    handle.addEventListener('pointerup', up)
    handle.addEventListener('pointercancel', up)
  })
  handle.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
    event.preventDefault()
    moveEditorExerciseWithKeyboard(card, event.key === 'ArrowUp' ? -1 : 1)
  })
}

function editorExerciseSummary(item) {
  const sets = item.sets ?? ''
  const min = item.repsMin ?? ''
  const max = item.repsMax ?? ''
  const reps = String(min) === String(max) ? `${min}` : `${min}–${max}`
  const rest = Number.isFinite(Number(item.restSec)) ? `${item.restSec} s` : ''
  return `${sets} × ${reps}${rest ? ` · descanso ${rest}` : ''}`
}

function renderEditorExerciseCard(item) {
  const open = editorOpenExerciseId === item.id
  const card = document.createElement('div')
  card.className = open ? 'ex-edit glass ej abierto' : 'ex-edit glass ej'
  card.dataset.exId = item.id
  card.innerHTML = `<div class="ej-fila">
      <button class="drag" type="button" aria-label="Mover ejercicio"><svg aria-hidden="true"><use href="#i-grip"/></svg></button>
      <button class="ej-abrir" type="button" aria-expanded="false">
        <span class="fila-txt"><b></b><small></small></span>
        <svg aria-hidden="true"><use href="#i-chev"/></svg>
      </button>
      <input class="input" data-ex-name maxlength="40" autocomplete="off" aria-label="Nombre del ejercicio">
      <button class="ej-plegar" type="button" aria-expanded="true" aria-label="Cerrar"><svg aria-hidden="true"><use href="#i-chev"/></svg></button>
    </div>
    <div class="ej-body">
      <div class="ej-tres">
        <label>Series
          <input class="input num" data-ex-sets inputmode="numeric">
        </label>
        <label>Reps mín.
          <input class="input num" data-ex-reps-min inputmode="numeric">
        </label>
        <label>Reps máx.
          <input class="input num" data-ex-reps-max inputmode="numeric">
        </label>
      </div>
      <div class="fila">
        <span class="fila-txt"><b>Descanso</b></span>
        <div class="ex-rest-controls">
          <input class="input num" data-ex-rest inputmode="numeric" aria-label="Duración del descanso">
          <select class="input" data-ex-rest-unit aria-label="Unidad del descanso">
            <option value="s">s</option>
            <option value="min">min</option>
          </select>
        </div>
        <button class="icon-btn danger" type="button" data-ex-remove aria-label="Eliminar ejercicio"><svg aria-hidden="true"><use href="#i-trash"/></svg></button>
      </div>
    </div>`
  const summary = card.querySelector('.ej-abrir')
  summary.querySelector('b').textContent = item.name || 'Ejercicio'
  summary.querySelector('small').textContent = editorExerciseSummary(item)
  summary.hidden = open
  card.querySelector('[data-ex-name]').hidden = !open
  card.querySelector('.ej-plegar').hidden = !open
  card.querySelector('.ej-body').hidden = !open
  card.querySelector('[data-ex-name]').value = item.name || ''
  card.querySelector('[data-ex-sets]').value = String(item.sets ?? '')
  const rest = card.querySelector('[data-ex-rest]')
  const restUnit = card.querySelector('[data-ex-rest-unit]')
  rest.value = String(item.restSec ?? '')
  let previousUnit = restUnit.value
  restUnit.addEventListener('change', () => {
    const seconds = restSeconds(rest.value, previousUnit)
    if (rest.value.trim() && Number.isFinite(seconds)) {
      rest.value = restUnit.value === 'min' ? String(Number((seconds / 60).toFixed(4))) : String(seconds)
    }
    previousUnit = restUnit.value
    rest.inputMode = previousUnit === 'min' ? 'decimal' : 'numeric'
  })
  card.querySelector('[data-ex-reps-min]').value = String(item.repsMin ?? '')
  card.querySelector('[data-ex-reps-max]').value = String(item.repsMax ?? '')
  const persist = () => {
    syncEditorExercisesFromDom()
    updateEditorPreview()
  }
  for (const input of card.querySelectorAll('input, select')) {
    input.addEventListener('change', persist)
  }
  bindEditorExerciseDrag(card)
  summary.addEventListener('click', () => {
    syncEditorExercisesFromDom()
    editorOpenExerciseId = item.id
    renderEditorExerciseList()
  })
  card.querySelector('.ej-plegar')?.addEventListener('click', () => {
    syncEditorExercisesFromDom()
    editorOpenExerciseId = null
    renderEditorExerciseList()
  })
  card.querySelector('[data-ex-remove]')?.addEventListener('click', () => {
    syncEditorExercisesFromDom()
    editorExercises = editorExercises.filter((row) => row.id !== item.id)
    renderEditorExerciseList()
    updateEditorPreview()
  })
  return card
}

function renderEditorExerciseList() {
  const host = el('editor-ex-list')
  if (!host) return
  if (editorOpenExerciseId && !editorExercises.some((row) => row.id === editorOpenExerciseId)) {
    editorOpenExerciseId = null
  }
  host.replaceChildren()
  editorExercises.forEach((item) => {
    host.append(renderEditorExerciseCard(item))
  })
}

function editorHitRows(rows) {
  return (Array.isArray(rows) ? rows : []).map((row) => ({
    id: row.slug || row.exercise_id || '',
    name: row.title || row.slug || 'Ejercicio',
    nameEn: row.nameEn || '',
    category: row.category,
    level: row.level,
    equipment: row.equipment,
  }))
}

function paintEditorSearch({ focus = false } = {}) {
  if (!el('dlg-ex-search')) return
  const hits = editorHitRows(editorSearch.rows)
  const loading = editorSearch.message === 'Buscando…'
  const trimmed = editorSearch.q.trim().slice(0, 40)
  fillSheetModal('dlg-ex-search', searchPanelHtml({
    idPrefix: 'editor',
    headingId: 'dlg-ex-search-t',
    showLocal: false,
    q: editorSearch.q,
    filters: editorSearch,
    rows: hits,
    message: editorSearch.message,
    filtersOpen: editorSearch.filtersOpen,
    customName: loading || hits.length ? '' : trimmed,
  }))
  if (!focus) return
  const input = el('editor-search-q')
  if (!input) return
  input.focus()
  const len = input.value.length
  try { input.setSelectionRange(len, len) } catch { /* ok */ }
}

function setEditorPickerOpen(open) {
  const modal = el('dlg-ex-search')
  if (!modal) return
  if (!open) {
    closeModal(modal)
    return
  }
  editorSearch = {
    q: '',
    category: 'all',
    level: 'all',
    muscle: 'all',
    equipment: 'all',
    rows: [],
    message: 'Buscando…',
    filtersOpen: false,
  }
  paintEditorSearch()
  if (modal.hidden) openDialog('dlg-ex-search')
  el('editor-search-q')?.focus()
  void refreshEditorCatalogResults()
}

function addEditorCatalogHit(row) {
  syncEditorExercisesFromDom()
  const blank = blankOwnedExercise(editorExercises)
  blank.name = String(row?.title || row?.slug || 'Ejercicio').slice(0, 40)
  if (row?.exercise_id) blank.catalogExerciseId = row.exercise_id
  editorExercises.push(blank)
  editorOpenExerciseId = blank.id
  renderEditorExerciseList()
  setEditorPickerOpen(false)
  updateEditorPreview()
}

async function refreshEditorCatalogResults() {
  if (!el('dlg-ex-search')) return
  const seq = ++editorCatalogSeq
  const q = editorSearch.q
  const keepFocus = document.activeElement?.id === 'editor-search-q'
  editorSearch.message = 'Buscando…'
  paintEditorSearch({ focus: keepFocus })
  let result
  try {
    const client = await getClient()
    result = await searchExerciseCards(client, {
      query: q,
      limit: 20,
      category: editorSearch.category,
      level: editorSearch.level,
      muscle: editorSearch.muscle,
      equipment: editorSearch.equipment,
    })
  } catch {
    result = { ok: false, rows: [] }
  }
  if (seq !== editorCatalogSeq || el('dlg-ex-search')?.hidden) return
  if (editorSearch.q !== q) return
  if (!result?.ok || !Array.isArray(result.rows)) {
    editorSearch.rows = []
    editorSearch.message = 'No se pudo cargar el catálogo.'
    paintEditorSearch({ focus: document.activeElement?.id === 'editor-search-q' })
    return
  }
  editorSearch.rows = result.rows
  const filtersActive = ['category', 'level', 'muscle', 'equipment']
    .some((key) => editorSearch[key] && editorSearch[key] !== 'all')
  editorSearch.message = (result.rows.length || q.trim() || filtersActive) ? '' : 'Catálogo vacío.'
  paintEditorSearch({ focus: document.activeElement?.id === 'editor-search-q' })
}

function addCustomEditorExercise(name) {
  syncEditorExercisesFromDom()
  const blank = blankOwnedExercise(editorExercises)
  const label = String(name || '').trim().slice(0, 40)
  if (label) blank.name = label
  editorExercises.push(blank)
  editorOpenExerciseId = blank.id
  renderEditorExerciseList()
  setEditorPickerOpen(false)
  updateEditorPreview()
  const host = el('editor-ex-list')
  const last = host?.querySelector('.ex-edit:last-child [data-ex-name]')
  last?.focus()
}

function readDraft() {
  const includeCardio = editorHasCardio()
  const includeStrength = editorHasStrength()
  const cardio = includeCardio
    ? {
      warmupSec: parseLoose(el('f-warm').value),
      jogSec: parseLoose(el('f-jog').value),
      walkSec: parseLoose(el('f-walk').value),
      blocks: parseLoose(el('f-blocks').value),
      cooldownSec: el('cool-libre').checked ? null : parseLoose(el('f-cool').value),
    }
    : null
  const strength = includeStrength
    ? {
      venues: Array.from(
        document.querySelectorAll('input[name="editor-strength-venue"]:checked'),
        (input) => input.value,
      ),
      usePlan: false,
      exercises: syncEditorExercisesFromDom().map((item) => structuredClone(item)),
    }
    : null
  const draft = {
    name: el('f-name').value,
    cardio,
    strength,
    ...(cardio || {}),
  }
  if (editorKind === 'mixed') {
    draft.order = document.querySelector('input[name="editor-order"]:checked')?.value || 'cardio-first'
  }
  return draft
}

function syncCoolField() {
  const libre = el('cool-libre').checked
  el('cool-sec-field').hidden = libre
  el('cool-hint').hidden = !libre
}

function paintFieldError(inputId, errId, hintId, message) {
  const input = inputId ? el(inputId) : null
  const err = el(errId)
  const hint = hintId ? el(hintId) : null
  if (!err) return
  if (message) {
    err.hidden = false
    if (hint) hint.hidden = true
    err.replaceChildren(svgIcon('i-alert'), document.createTextNode(message))
    if (input) {
      input.setAttribute('aria-invalid', 'true')
      input.setAttribute('aria-describedby', errId)
    }
  } else {
    err.hidden = true
    err.replaceChildren()
    if (hint) hint.hidden = false
    if (input) {
      input.removeAttribute('aria-invalid')
      if (hint) input.setAttribute('aria-describedby', hintId)
      else input.removeAttribute('aria-describedby')
    }
  }
}

function showEditorErrors(errors) {
  const skipCardio = !editorHasCardio()
  for (const [key, inputId, errId, hintId] of EDITOR_FIELDS) {
    if (skipCardio && key !== 'name') {
      paintFieldError(inputId, errId, hintId, '')
      continue
    }
    paintFieldError(inputId, errId, hintId, errors[key] || '')
  }
  paintFieldError(null, 'e-venues', null, errors.venues || errors.usePlan || '')
  const rowKeys = Object.keys(errors).filter((key) => key.startsWith('exercises.'))
  const exerciseMsg = errors.exercises
    || (rowKeys.length ? 'Revisá el ejercicio abierto' : '')
  paintFieldError(null, 'e-exercises', null, exerciseMsg)
  if (!rowKeys.length || !editorHasStrength()) return
  const indices = rowKeys
    .map((key) => Number(key.slice('exercises.'.length)))
    .filter((index) => Number.isInteger(index) && index >= 0)
    .sort((a, b) => a - b)
  const first = indices[0]
  const item = editorExercises[first]
  if (!item) return
  if (editorOpenExerciseId !== item.id) {
    editorOpenExerciseId = item.id
    renderEditorExerciseList()
  }
  const fieldErrors = errors[`exercises.${first}`]
  if (!fieldErrors || typeof fieldErrors !== 'object') return
  const card = el('editor-ex-list')?.querySelector(`[data-ex-id="${item.id}"]`)
  if (!card) return
  const map = {
    name: '[data-ex-name]',
    sets: '[data-ex-sets]',
    reps: '[data-ex-reps-min]',
    restSec: '[data-ex-rest]',
  }
  for (const [key, sel] of Object.entries(map)) {
    if (!fieldErrors[key]) continue
    card.querySelector(sel)?.setAttribute('aria-invalid', 'true')
  }
  if (fieldErrors.reps) card.querySelector('[data-ex-reps-max]')?.setAttribute('aria-invalid', 'true')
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
  if (editorHasCardio()) updateHints(draft)
  const result = store.validateRoutine(draft)
  showEditorErrors(result.ok ? {} : result.errors)
  const label = el('preview-label')
  const bar = el('preview-bar')
  if (!label || !bar) return
  if (!editorHasCardio()) {
    setText(label, '')
    bar.replaceChildren()
    return
  }
  if (!result.ok) {
    setText(label, 'Revisa los campos')
    bar.replaceChildren()
    return
  }
  const routine = { ...draft, name: draft.name.trim() }
  setText(label, lengthLabel(routine))
  fillBar(bar, cardioOf(routine) || routine, -1)
}

function fillEditorVenues(venues) {
  const selected = new Set(Array.isArray(venues) ? venues : [])
  for (const input of document.querySelectorAll('input[name="editor-strength-venue"]')) {
    input.checked = selected.has(input.value)
  }
}

function editorBlockOrder() {
  const selected = document.querySelector('input[name="editor-order"]:checked')?.value
  const strengthFirst = editorKind === 'mixed' && selected === 'strength-first'
  return strengthFirst ? ['strength', 'cardio'] : ['cardio', 'strength']
}

function setEditorActions({ back, next }) {
  const backEl = el('editor-back')
  const nextEl = el('editor-save')
  if (backEl) backEl.textContent = back
  if (nextEl) nextEl.textContent = next
}

function paintEditorStep() {
  const mixed = editorKind === 'mixed'
  const datos = el('editor-datos')
  const paso = el('editor-paso')
  const orderField = el('editor-order-field')
  const cardioHost = el('editor-cardio')
  const strengthHost = el('editor-strength')
  const cardioLabel = el('l-editor-cardio')
  if (orderField) orderField.hidden = !mixed
  if (!mixed) {
    if (datos) datos.hidden = false
    if (paso) paso.hidden = true
    if (cardioHost) cardioHost.hidden = !editorHasCardio()
    if (strengthHost) strengthHost.hidden = !editorHasStrength()
    if (cardioLabel) cardioLabel.hidden = true
    setEditorActions({ back: 'Cancelar', next: 'Guardar' })
    return
  }
  const blocks = editorBlockOrder()
  const current = blocks[Math.min(editorStep, 1)]
  if (datos) datos.hidden = editorStep > 0
  if (paso) paso.hidden = false
  if (cardioHost) cardioHost.hidden = current !== 'cardio'
  if (strengthHost) strengthHost.hidden = current !== 'strength'
  if (cardioLabel) cardioLabel.hidden = current !== 'cardio'
  const names = { cardio: 'Cardio', strength: 'Fuerza' }
  setText(el('editor-paso-label'), `Paso ${editorStep + 1} de 2 · ${names[current]}`)
  el('editor-paso-2')?.classList.toggle('on', editorStep >= 1)
  if (editorStep === 0) setEditorActions({ back: 'Cancelar', next: `Siguiente: ${names[blocks[1]]}` })
  else setEditorActions({ back: 'Atrás', next: 'Guardar' })
  const screen = document.querySelector('[data-screen="editor"]')
  if (screen) {
    screen.scrollTop = 0
    screen.classList.remove('is-scrolled')
  }
}

function syncEditorParts() {
  paintEditorStep()
}

const EDITOR_CARDIO_ERROR_KEYS = ['warmupSec', 'jogSec', 'walkSec', 'blocks', 'cooldownSec']

function editorBlockHasErrors(errors, block, includeName) {
  if (includeName && (errors.name || errors.order)) return true
  if (block === 'cardio') return EDITOR_CARDIO_ERROR_KEYS.some((key) => errors[key])
  return Boolean(
    errors.venues
    || errors.usePlan
    || errors.exercises
    || Object.keys(errors).some((key) => key.startsWith('exercises.')),
  )
}

function advanceEditorStep() {
  if (editorKind !== 'mixed' || editorStep !== 0) return
  const result = store.validateRoutine(readDraft())
  const errors = result.ok ? {} : result.errors
  const block = editorBlockOrder()[0]
  if (editorBlockHasErrors(errors, block, true)) {
    showEditorErrors(errors)
    updateEditorPreview()
    el('editor-form').querySelector('[aria-invalid="true"]')?.focus()
    return
  }
  showEditorErrors({})
  editorStep = 1
  paintEditorStep()
}

function editorErrorStep(errors) {
  if (editorKind !== 'mixed') return 0
  const blocks = editorBlockOrder()
  const here = Math.min(editorStep, 1)
  if (editorBlockHasErrors(errors, blocks[here], here === 0)) return here
  const other = here === 0 ? 1 : 0
  if (editorBlockHasErrors(errors, blocks[other], other === 0)) return other
  return here
}

function renderEditor(id) {
  const createKind = NEW_EDITOR_KIND[id]
  const isNew = Boolean(createKind)
  editorId = isNew ? 'nueva' : id
  const routine = isNew ? null : store.get(id)
  if (!isNew && !routine) {
    if (location.hash !== '#rutinas') location.hash = '#rutinas'
    else route()
    return
  }
  editorKind = createKind || kindOf(routine) || 'cardio'
  const fill = (isNew ? cardioOf(SEED_ROUTINES[0]) : cardioOf(routine)) || cardioOf(SEED_ROUTINES[0])
  const strength = isNew
    ? (editorKind === 'cardio'
      ? null
      : ownedStrengthFromPlan(store.getPlan() || GENERIC_PLAN, { legsWeek: 1, venues: ['bars', 'bodyweight'] }))
    : routine.strength
  editorExercises = Array.isArray(strength?.exercises)
    ? strength.exercises.map((item) => structuredClone(item))
    : []
  editorOpenExerciseId = editorExercises[0]?.id || null
  editorStep = 0
  const selectedOrder = orderOf(isNew
    ? {
      cardio: editorKind === 'strength' ? null : fill,
      strength: editorKind === 'cardio' ? null : (strength || {}),
      order: 'cardio-first',
    }
    : routine)
  for (const input of document.querySelectorAll('input[name="editor-order"]')) {
    input.checked = input.value === selectedOrder
  }
  setText(el('editor-title'), isNew ? 'Nueva rutina' : 'Editar rutina')
  el('editor-delete').hidden = isNew
  el('f-name').value = isNew ? (NEW_ROUTINE_NAME[editorKind] || '') : routine.name
  el('f-warm').value = String(fill.warmupSec)
  el('f-jog').value = String(fill.jogSec)
  el('f-walk').value = String(fill.walkSec)
  el('f-blocks').value = String(fill.blocks)
  const libre = fill.cooldownSec == null
  el('cool-libre').checked = libre
  el('cool-fixed').checked = !libre
  el('f-cool').value = String(fill.cooldownSec ?? 120)
  fillEditorVenues(strength?.venues || (editorKind === 'cardio' ? [] : ['bars']))
  renderEditorExerciseList()
  setEditorPickerOpen(false)
  syncEditorParts()
  syncCoolField()
  updateEditorPreview()
}

function onEditorSubmit(event) {
  event.preventDefault()
  if (editorKind === 'mixed' && editorStep === 0) {
    advanceEditorStep()
    return
  }
  const draft = readDraft()
  const checked = store.validateRoutine(draft)
  if (!checked.ok && editorKind === 'mixed') {
    const step = editorErrorStep(checked.errors)
    if (step !== editorStep) {
      editorStep = step
      paintEditorStep()
    }
  }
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
  if (editorId === 'nueva' && store.list().length === 1) {
    openArmarSemana({ skipHome: true })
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
  renderCuenta()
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
  paintThemeControls()
  paintTrainingExtras()
}

function paintThemeControls() {
  const user = listUsers(localStorage).find((row) => row.id === activeUserId)
  const theme = normalizeTheme(user?.theme)
  const fieldset = el('profile-theme')
  if (fieldset) fieldset.disabled = !user
  document.querySelectorAll('input[name="theme"]').forEach((input) => {
    input.checked = input.value === theme
    input.disabled = !user
  })
  const help = el('profile-theme-help')
  if (help) {
    help.textContent = user
      ? 'El color se guarda en el perfil activo.'
      : 'Creá un perfil para elegir color.'
  }
}

function persistThemeFromUi(value) {
  if (!hasActiveProfile()) return
  const theme = normalizeTheme(value)
  updateProfile(localStorage, activeUserId, { theme })
  applyDocumentTheme(document, theme)
  paintThemeControls()
}

function renderSpoterSettings() {
  const cfg = readSpoter()
  const others = otherProfiles()
  const onEl = el('spoter-on')
  const fields = el('spoter-fields')
  const sel = el('spoter-bro')
  const saveEl = el('spoter-save')
  const help = el('spoter-help')
  if (onEl) {
    onEl.checked = cfg.on
    onEl.disabled = others.length === 0
  }
  if (saveEl) saveEl.checked = cfg.broCanSave
  if (fields) fields.hidden = !cfg.on
  if (sel) {
    sel.replaceChildren()
    for (const user of others) {
      const opt = document.createElement('option')
      opt.value = user.id
      opt.textContent = user.name
      if (user.id === cfg.broId) opt.selected = true
      sel.append(opt)
    }
  }
  if (help) {
    help.textContent = others.length === 0
      ? 'Creá otro perfil para asociarlo como partner.'
      : ''
    help.hidden = others.length > 0
  }
}

function addSpoterNow(broId, canSave) {
  writeSpoter({ on: true, broId, broCanSave: canSave === true })
  const cfg = readSpoter()
  const r = joinSpoterMidSession({
    strength: live.strength,
    rest: live.rest,
    ownerId: activeUserId,
    broId: cfg.broId,
    focusIndex: Number.isInteger(live.focusIndex) ? live.focusIndex : 0,
    planSnapshot: sessionState?.planSnapshot || store.getPlan(),
    legsWeek: live.strength?.legsWeek ?? store.getSettings()?.legsWeek,
    now: Date.now(),
  })
  if (!r) return
  live.spoter = r.spoter
  live.bro = r.bro
  if (r.endSoloRest) clearRest()
  ensureLiveSpoter()
  ensureSpoterTick()
  writeLive()
  renderStrength()
}

function paintSpoterAdd() {
  const inFuerza = Boolean(sessionState && live.view === 'fuerza')
  const on = spoterOn()
  const top = el('fuerza-spoter-btn')
  if (top) {
    top.hidden = !inFuerza
    const label = on ? 'Partner de la rutina' : 'Agregar partner'
    top.setAttribute('aria-label', label)
    top.title = label
  }
}

function removeSpoterNow() {
  if (!spoterOn()) return
  const cfg = readSpoter()
  writeSpoter({ on: false, broId: cfg.broId, broCanSave: cfg.broCanSave === true })
  clearLiveSpoter()
  renderSpoterSettings()
  if (sessionState && live.view === 'fuerza') renderStrength()
  else paintSpoterAdd()
}

function openSpoterPick() {
  const others = otherProfiles()
  if (!sessionState || spoterOn() || others.length === 0) return
  const list = el('spoter-pick-list')
  if (!list) return
  list.replaceChildren()
  others.forEach((user, index) => {
    const label = document.createElement('label')
    const input = document.createElement('input')
    input.type = 'radio'
    input.name = 'spoter-pick-bro'
    input.value = user.id
    if (index === 0) input.checked = true
    label.append(input, document.createTextNode(user.name))
    list.append(label)
  })
  const save = el('spoter-pick-save')
  if (save) save.checked = true
  openDialog('dlg-spoter-pick')
}

function confirmSpoterPick() {
  const others = otherProfiles()
  const broId = document.querySelector('input[name="spoter-pick-bro"]:checked')?.value || others[0]?.id || null
  const canSave = el('spoter-pick-save')?.checked === true
  closeModal(el('dlg-spoter-pick'))
  if (!broId) return
  addSpoterNow(broId, canSave)
  renderSpoterSettings()
}

function openSpoterManage() {
  if (!sessionState || !spoterOn()) return
  const others = otherProfiles()
  if (others.length === 0) return
  const cfg = readSpoter()
  const current = el('spoter-manage-current')
  if (current) current.textContent = `Ahora: ${profileName(cfg.broId)}`
  const list = el('spoter-manage-list')
  if (!list) return
  list.replaceChildren()
  others.forEach((user) => {
    const label = document.createElement('label')
    const input = document.createElement('input')
    input.type = 'radio'
    input.name = 'spoter-manage-bro'
    input.value = user.id
    if (user.id === cfg.broId) input.checked = true
    label.append(input, document.createTextNode(user.name))
    list.append(label)
  })
  if (!list.querySelector('input:checked')) {
    const first = list.querySelector('input')
    if (first) first.checked = true
  }
  const save = el('spoter-manage-save')
  if (save) save.checked = cfg.broCanSave === true
  openDialog('dlg-spoter-manage')
}

function confirmSpoterManage() {
  const others = otherProfiles()
  const broId = document.querySelector('input[name="spoter-manage-bro"]:checked')?.value || others[0]?.id || null
  const canSave = el('spoter-manage-save')?.checked === true
  closeModal(el('dlg-spoter-manage'))
  if (!broId || !spoterOn()) return
  const cfg = readSpoter()
  if (cfg.broId === broId) {
    writeSpoter({ on: true, broId, broCanSave: canSave })
    renderSpoterSettings()
    paintSpoterAdd()
    return
  }
  clearLiveSpoter()
  addSpoterNow(broId, canSave)
  renderSpoterSettings()
}

function removeSpoterFromManage() {
  closeModal(el('dlg-spoter-manage'))
  removeSpoterNow()
}

function clearLiveSpoter() {
  clearSpoterTick()
  live.spoter = null
  live.bro = null
  live.broSavedId = null
  const screen = document.querySelector('[data-screen="fuerza"]')
  if (screen) {
    delete screen.dataset.duo
    delete screen.dataset.live
    delete screen.dataset.awaitPlay
  }
  const host = el('spoter-live')
  if (host) {
    host.hidden = true
    host.replaceChildren()
    host.classList.remove('await-play')
    delete host.dataset.pair
  }
  writeLive()
}

function persistSpoterFromUi() {
  const others = otherProfiles()
  const wasOn = spoterOn()
  const on = el('spoter-on')?.checked === true && others.length > 0
  const broId = el('spoter-bro')?.value || others[0]?.id || null
  const broCanSave = el('spoter-save')?.checked === true
  if (sessionState && live.strength && !wasOn && on) {
    addSpoterNow(broId, broCanSave)
  } else {
    writeSpoter({ on, broId, broCanSave })
    if (wasOn && !on) {
      clearLiveSpoter()
      if (sessionState && live.view === 'fuerza') renderStrength()
    }
  }
  renderSpoterSettings()
  paintSpoterAdd()
}

function setRadio(name, value) {
  const node = document.querySelector(`input[name="${name}"][value="${value}"]`)
  if (node) node.checked = true
}

function selectedPrefs(name, previous) {
  const checked = new Set(Array.from(document.querySelectorAll(`input[name="${name}"]:checked`), (input) => input.value))
  return [...previous.filter((value) => checked.delete(value)), ...checked]
}

function readPrefsFromUi() {
  const current = readRoutineConfig()
  return sanitizeConfig({
    ...current,
    commute: document.querySelector('input[name="pref-commute"]:checked')?.value || current.commute,
    commuteModes: selectedPrefs('pref-cmode', current.commuteModes),
  })
}

function savePrefsFromUi() {
  const current = readRoutineConfig()
  const next = readPrefsFromUi()
  next.source = current.source === 'manual' ? 'manual' : 'config'
  writeRoutineConfig(next)
  const settings = store.getSettings()
  if (settings.levelPinned !== true && next.source !== 'manual') {
    const proposed = resolveRoutine(next, store.getPlan().levels).meta?.levelId
    if (proposed === 1 || proposed === 2 || proposed === 3) {
      store.saveSettings({ activeLevelId: proposed })
    }
  }
  renderRutina()
}

function resetToModelPlan() {
  const config = readRoutineConfig()
  config.source = 'config'
  writeRoutineConfig(config)
  const settings = store.getSettings()
  if (settings.levelPinned !== true) {
    const proposed = resolveRoutine(config, store.getPlan().levels).meta?.levelId
    if (proposed === 1 || proposed === 2 || proposed === 3) {
      store.saveSettings({ activeLevelId: proposed })
    }
  }
  renderRutina()
}

function upsertGapOverlay(gap) {
  const saved = readGapsSaved()
  const items = saved.items.filter((item) => item.id !== gap.id)
  const row = {
    id: gap.id,
    after: gap.after,
    label: gap.label,
    cta: gap.cta,
    mode: gap.mode,
  }
  if (gap.mode === 'timed' && Number.isFinite(gap.seconds)) row.seconds = gap.seconds
  items.push(row)
  writeGapsSaved({
    items,
    dismissed: saved.dismissed.filter((id) => id !== gap.id),
  })
}

function removeGap(id) {
  const saved = readGapsSaved()
  writeGapsSaved({
    items: saved.items.filter((item) => item.id !== id),
    dismissed: saved.dismissed.includes(id) ? saved.dismissed : [...saved.dismissed, id],
  })
  renderRutina()
}

function addGapFromForm() {
  const after = el('gap-new-after')?.value
  if (!GAP_AFTER.includes(after)) return
  const label = (el('gap-new-label')?.value || '').trim() || 'Entre etapas'
  const cta = (el('gap-new-cta')?.value || '').trim() || 'Continuar'
  const mode = document.querySelector('input[name="gap-new-mode"]:checked')?.value === 'timed' ? 'timed' : 'libre'
  const mins = Math.min(90, Math.max(1, Math.trunc(Number(el('gap-new-minutes')?.value) || 5)))
  const existing = listedGaps().find((gap) => gap.after === after)
  const candidate = (resolveRoutine(readRoutineConfig(), store.getPlan().levels).gaps || [])
    .find((gap) => gap.after === after)
  const id = existing?.id || candidate?.id || `g-custom-${after}`
  upsertGapOverlay({
    id,
    after,
    label,
    cta,
    mode,
    ...(mode === 'timed' ? { seconds: mins * 60 } : {}),
  })
  if (el('gap-new-label')) el('gap-new-label').value = ''
  if (el('gap-new-cta')) el('gap-new-cta').value = ''
  renderRutina()
}

function gapFromCard(card) {
  const id = card?.dataset.gapId
  if (!id) return null
  const after = card.dataset.gapAfter
  if (!GAP_AFTER.includes(after)) return null
  const label = (card.querySelector('[data-gap-label]')?.value || '').trim() || 'Entre etapas'
  const cta = (card.querySelector('[data-gap-cta]')?.value || '').trim() || 'Continuar'
  const mode = card.querySelector('input[data-gap-mode]:checked')?.value === 'timed' ? 'timed' : 'libre'
  const mins = Math.min(90, Math.max(1, Math.trunc(Number(card.querySelector('[data-gap-minutes]')?.value) || 5)))
  return {
    id,
    after,
    label,
    cta,
    mode,
    ...(mode === 'timed' ? { seconds: mins * 60 } : {}),
  }
}

function renderGapCard(gap) {
  const card = document.createElement('div')
  card.className = 'gap-card glass'
  card.dataset.gapId = gap.id
  card.dataset.gapAfter = gap.after
  const free = gap.mode !== 'timed'
  const minutes = free ? 5 : Math.max(1, Math.round((gap.seconds || 300) / 60))
  const modeName = `gap-mode-${gap.id}`
  card.innerHTML = `<div class="gap-head"><b>Después de ${GAP_AFTER_LABEL[gap.after] || gap.after}</b>
    <button class="ua-3 btn ghost" type="button" data-gap-remove>Quitar</button></div>
    <div class="ua-2 field"><label>Cómo lo llamás</label>
    <input class="input" data-gap-label maxlength="60" autocomplete="off"></div>
    <div class="ua-2 field"><label>Texto del botón al terminar</label>
    <input class="input" data-gap-cta maxlength="40" autocomplete="off"></div>
    <span class="set-title">Reloj</span>
    <div class="ua-4 seg" role="radiogroup">
      <label><input type="radio" name="${modeName}" data-gap-mode value="libre">Sin reloj</label>
      <label><input type="radio" name="${modeName}" data-gap-mode value="timed">Con minutos</label>
    </div>
    <div class="ua-5 field" data-gap-minutes-wrap>
      <label>Minutos orientativos</label>
      <input class="input num" data-gap-minutes inputmode="numeric">
    </div>`
  card.querySelector('[data-gap-label]').value = gap.label
  card.querySelector('[data-gap-cta]').value = gap.cta
  card.querySelector(`[data-gap-mode][value="${free ? 'libre' : 'timed'}"]`).checked = true
  card.querySelector('[data-gap-minutes]').value = String(minutes)
  card.querySelector('[data-gap-minutes-wrap]').hidden = free
  const persist = () => {
    const next = gapFromCard(card)
    if (!next) return
    const wrap = card.querySelector('[data-gap-minutes-wrap]')
    if (wrap) wrap.hidden = next.mode !== 'timed'
    upsertGapOverlay(next)
  }
  card.querySelector('[data-gap-label]').addEventListener('change', persist)
  card.querySelector('[data-gap-cta]').addEventListener('change', persist)
  card.querySelector('[data-gap-minutes]').addEventListener('change', persist)
  for (const input of card.querySelectorAll('[data-gap-mode]')) {
    input.addEventListener('change', persist)
  }
  card.querySelector('[data-gap-remove]').addEventListener('click', () => removeGap(gap.id))
  return card
}

function strengthListOf(plan, listKey) {
  const lists = collectStrengthItems(plan?.strength)
  if (listKey === 'upper') return lists.upper.slice()
  if (listKey === 'semana1') return lists.semana1.slice()
  return lists.semana2.slice()
}

function persistStrengthList(listKey, nextList) {
  const current = store.getPlan()
  const result = replaceStrengthList(current, listKey, nextList)
  if (!result.ok) return false
  store.savePlan(result.plan)
  return true
}

function fillSheetModal(dialogId, html) {
  const modal = el(dialogId)
  if (!modal) return null
  const sheet = modal.querySelector('.sheet')
  if (sheet) sheet.innerHTML = html
  return modal
}

function openSheetModal(dialogId, html) {
  const modal = fillSheetModal(dialogId, html)
  if (!modal) return
  if (modal.hidden) openDialog(dialogId)
}

function searchParamsFromFilters() {
  const params = { q: searchFilters.q, limit: 20 }
  for (const key of ['category', 'level', 'muscle', 'equipment']) {
    const value = searchFilters[key]
    if (value && value !== 'all') params[key] = value
  }
  return params
}

function peekSearchCache(params) {
  const key = cacheKeySearch(normalizeSearchParams(params))
  const hit = getExerciseLibrary().cache.get(key)
  return hit?.fresh ? hit.value : null
}

function lookupKeyFor(local) {
  const lookup = resolveLookup(local)
  return lookup.query || local?.id || ''
}

function fetchExerciseCounted(local) {
  const key = lookupKeyFor(local)
  if (key && helpInflight.has(key)) return helpInflight.get(key)
  const pending = getExerciseLibrary().getByLocal(local).then((result) => {
    if (result?.ok && result.data) persistHelpSummaryFrom(local, result.data)
    return result
  }).finally(() => {
    if (key) helpInflight.delete(key)
  })
  if (key) helpInflight.set(key, pending)
  return pending
}

function prefetchFocusHelp(exercise) {
  if (!exercise || !hasExerciseLink(exercise.exerciseRef)) return
  if (prefetchedHelp.has(exercise.id)) return
  if (!isExerciseCacheCold(getExerciseLibrary().cache, exercise)) return
  prefetchedHelp.add(exercise.id)
  fetchExerciseCounted(exercise).catch(() => {
    prefetchedHelp.delete(exercise.id)
  })
}

function paintHelpResult(local, result) {
  if (helpCtx) helpCtx.view = 'detail'
  const layer = { back: true }
  if (result?.ok && result.data) {
    fillSheetModal('dlg-exercise-help', sheetRichHtml({ local, detail: result.data }))
    wireVideoFallback(el('dlg-exercise-help'))
    persistHelpSummaryFrom(local, result.data)
    return
  }
  const code = result?.error?.code
  const status = result?.error?.status
  if (code === 'RATE_LIMIT_EXCEEDED' || status === 429) {
    fillSheetModal('dlg-exercise-help', sheetRateHtml(result.error, layer))
    return
  }
  if (code === 'NOT_FOUND' || status === 404) {
    fillSheetModal('dlg-exercise-help', sheetNotFoundHtml(local, layer))
    return
  }
  fillSheetModal('dlg-exercise-help', sheetEmptyHtml(local, layer))
}

function helpListKey(exercise) {
  return listKeyForExercise(exercise, live.strength?.legsWeek ?? store.getSettings().legsWeek)
}

function findHelpExercise(exerciseId) {
  if (!exerciseId) return null
  const fromLive = live.strength?.exercises?.find((item) => item.id === exerciseId)
  if (fromLive) return fromLive
  const state = createStrengthState({
    planSnapshot: store.getPlan(),
    legsWeek: store.getSettings().legsWeek,
  })
  return state.exercises.find((item) => item.id === exerciseId) || null
}

function patchLiveExercise(exerciseId, apply) {
  let wrote = false
  const patchState = (state) => {
    if (!state || !Array.isArray(state.exercises)) return state
    const next = structuredClone(state)
    const row = next.exercises.find((item) => item.id === exerciseId)
    if (!row) return state
    apply(row)
    wrote = true
    return next
  }
  if (live.strength) live.strength = patchState(live.strength)
  if (live.bro?.state) live.bro.state = patchState(live.bro.state)
  if (wrote) writeLive()
}

function applyHelpSummaryToSession(exerciseId, summary) {
  patchLiveExercise(exerciseId, (row) => {
    if (summary) row.helpSummary = structuredClone(summary)
    else delete row.helpSummary
  })
}

function persistHelpSummary(exerciseId, listKey, summary) {
  const compact = cloneHelpSummary(summary)
  if (!compact) return false
  const list = strengthListOf(store.getPlan(), listKey)
  const at = list.findIndex((row) => row.id === exerciseId)
  if (at < 0) return false
  const prev = cloneHelpSummary(list[at].helpSummary)
  if (prev && JSON.stringify(prev) === JSON.stringify(compact)) return true
  list[at] = { ...list[at], helpSummary: compact }
  const ok = persistStrengthList(listKey, list, { rerender: false })
  if (!ok) return false
  applyHelpSummaryToSession(exerciseId, compact)
  if (helpCtx?.local?.id === exerciseId) {
    helpCtx.local = { ...helpCtx.local, helpSummary: compact }
  }
  if (live.strength) renderStrength()
  return true
}

function persistHelpSummaryFrom(local, detail) {
  if (!local?.id) return false
  const summary = compactHelpSummary(detail, {
    name: local.name,
    providerId: local.exerciseRef?.providers?.[EXERCISEAPI_PROVIDER]?.id,
  })
  if (!summary) return false
  return persistHelpSummary(local.id, helpListKey(local), summary)
}

function openExerciseHelp(exercise, source = 'session') {
  if (!exercise) return
  const listKey = helpListKey(exercise)
  helpCtx = { source, local: exercise, listKey, view: 'brief' }
  const cache = getExerciseLibrary().cache
  const summary = helpSummaryFor(exercise, cache)
  if (summary && !cloneHelpSummary(exercise.helpSummary)) {
    persistHelpSummary(exercise.id, listKey, summary)
  }
  openSheetModal('dlg-exercise-help', sheetBriefHtml({ local: exercise, summary }))
}

function reopenHelpBrief() {
  const local = helpCtx?.local
  if (!local) {
    closeModal(el('dlg-exercise-help'))
    return
  }
  helpGen += 1
  openExerciseHelp(local, helpCtx.source || 'session')
}

async function openExerciseHelpDetail(exercise, trigger) {
  if (!exercise) return
  const listKey = helpListKey(exercise)
  helpCtx = {
    ...(helpCtx || {}),
    source: helpCtx?.source || 'session',
    local: exercise,
    listKey,
    view: 'detail',
  }
  const peek = peekFreshExerciseDetail(getExerciseLibrary().cache, exercise)
  if (peek?.detail) {
    paintHelpResult(exercise, { ok: true, data: peek.detail })
    return
  }
  return withBusy(trigger || null, async () => {
  const gen = ++helpGen
  openSheetModal('dlg-exercise-help', sheetLoadingHtml(exercise, { back: true }))
  const lookup = resolveLookup(exercise)
  if (!exercise.exerciseRef && lookup.method !== 'provider') {
    if (gen !== helpGen) return
    fillSheetModal('dlg-exercise-help', sheetEmptyHtml(exercise, { back: true }))
    return
  }
  const result = await fetchExerciseCounted(exercise)
  if (gen !== helpGen) return
  paintHelpResult(exercise, result)
  })
}

function restoreSearchCaret() {
  const input = el('exercise-search-q')
  if (!input) return
  input.focus()
  const len = input.value.length
  try { input.setSelectionRange(len, len) } catch { /* ok */ }
}

function paintSearchResults(rows, message, { keepQueryFocus = false } = {}) {
  const local = searchCtx?.local
  if (!local) return
  searchCtx.rows = rows
  fillSheetModal('dlg-exercise-search', searchPanelHtml({
    local,
    q: searchFilters.q,
    filters: searchFilters,
    rows,
    status: undefined,
    message,
    filtersOpen: searchFiltersOpen,
  }))
  if (keepQueryFocus) restoreSearchCaret()
}

async function runExerciseSearch() {
  if (!searchCtx?.local || searchCtx.view !== 'search') return
  const gen = ++searchGen
  const local = searchCtx.local
  const params = searchParamsFromFilters()
  const cached = peekSearchCache(params)
  if (cached) {
    if (gen !== searchGen) return
    const rows = searchHits(cached)
    paintSearchResults(rows, '', { keepQueryFocus: searchKeepFocus })
    searchKeepFocus = false
    return
  }
  paintSearchResults(searchCtx.rows || [], 'Buscando…', { keepQueryFocus: searchKeepFocus })
  const result = await getExerciseLibrary().search(params)
  if (gen !== searchGen) return
  const keep = searchKeepFocus
  searchKeepFocus = false
  if (!result.ok) {
    if (result.error?.code === 'RATE_LIMIT_EXCEEDED' || result.error?.status === 429) {
      fillSheetModal('dlg-exercise-search', searchRateHtml(result.error))
      return
    }
    paintSearchResults([], result.error?.message || 'No se pudo buscar', { keepQueryFocus: keep })
    return
  }
  paintSearchResults(searchHits(result.data), '', { keepQueryFocus: keep })
}

function scheduleExerciseSearch() {
  window.clearTimeout(searchTimer)
  searchKeepFocus = true
  searchTimer = window.setTimeout(() => { void runExerciseSearch() }, SEARCH_DEBOUNCE_MS)
}

function openExerciseSearch(ctx, { q } = {}) {
  const local = ctx?.local
  if (!local) return
  searchCtx = { source: ctx.source || 'editor', local, listKey: ctx.listKey, pick: null, view: 'search' }
  helpCtx = helpCtx || { source: searchCtx.source, local, listKey: ctx.listKey }
  searchFilters = {
    q: q != null ? q : defaultSearchQuery(local),
    category: 'all',
    level: 'all',
    muscle: 'all',
    equipment: 'all',
  }
  searchFiltersOpen = false
  openSheetModal('dlg-exercise-search', searchPanelHtml({
    local,
    q: searchFilters.q,
    filters: searchFilters,
    rows: [],
    status: undefined,
    message: 'Buscando…',
    filtersOpen: searchFiltersOpen,
  }))
  return runExerciseSearch()
}

function applyExerciseRefToSession(exerciseId, nextRef) {
  patchLiveExercise(exerciseId, (row) => {
    if (nextRef) row.exerciseRef = structuredClone(nextRef)
    else delete row.exerciseRef
  })
}

function persistExerciseRef(exerciseId, listKey, nextRef) {
  const list = strengthListOf(store.getPlan(), listKey)
  const at = list.findIndex((row) => row.id === exerciseId)
  if (at < 0) return false
  list[at] = { ...list[at], exerciseRef: nextRef }
  const ok = persistStrengthList(listKey, list, { rerender: searchCtx?.source !== 'session' })
  if (!ok) return false
  applyExerciseRefToSession(exerciseId, nextRef)
  if (searchCtx?.local?.id === exerciseId) {
    searchCtx.local = { ...searchCtx.local, exerciseRef: nextRef || undefined }
  }
  if (helpCtx?.local?.id === exerciseId) {
    helpCtx.local = { ...helpCtx.local, exerciseRef: nextRef || undefined }
  }
  return true
}

function paintMatchConfirm({ loading = false } = {}) {
  if (!searchCtx?.local || !searchCtx.pick) return
  searchCtx.view = 'match'
  fillSheetModal('dlg-exercise-search', matchConfirmHtml({
    local: searchCtx.local,
    pick: searchCtx.pick,
    detail: loading ? null : searchCtx.detail,
    linked: isPickLinked(searchCtx.local.exerciseRef, searchCtx.pick),
    loading,
  }))
  if (!loading) wireVideoFallback(el('dlg-exercise-search'))
}

function showMatchConfirm() {
  paintMatchConfirm()
}

async function openPickPreview(pick) {
  if (!searchCtx?.local || !pick?.id) return
  searchCtx.pick = pick
  searchCtx.detail = null
  paintMatchConfirm({ loading: true })
  const gen = ++searchGen
  const result = await getExerciseLibrary().getExercise(pick.id)
  if (gen !== searchGen || searchCtx?.pick?.id !== pick.id) return
  if (result?.ok && result.data) {
    searchCtx.detail = result.data
    searchCtx.pick = {
      ...pick,
      name: result.data.name || pick.name,
      category: result.data.category || pick.category,
      level: result.data.level || pick.level,
      equipment: result.data.equipment || pick.equipment,
    }
  }
  paintMatchConfirm()
}

function confirmExerciseMatch() {
  const ctx = searchCtx
  if (!ctx?.local || !ctx.pick) return
  const ref = buildExerciseRef({
    local: { id: ctx.local.id, name: ctx.local.name },
    pick: {
      id: ctx.pick.id,
      name: ctx.pick.name,
      canonicalName: ctx.pick.canonicalName || ctx.pick.name,
    },
    matchMethod: 'search',
  })
  const ok = persistExerciseRef(ctx.local.id, ctx.listKey, ref)
  if (!ok) return
  ctx.local = { ...ctx.local, exerciseRef: ref }
  showMatchConfirm()
  if (ctx.source === 'session') renderStrength()
}

function clearExerciseMatch() {
  const ctx = searchCtx
  if (!ctx?.local) return
  persistExerciseRef(ctx.local.id, ctx.listKey, null)
  ctx.pick = null
  ctx.view = 'search'
  if (ctx.source === 'session') renderStrength()
  openExerciseSearch(ctx)
}

function handleQuotaCta(kind) {
  if (kind === 'upgrade') {
    getExerciseQuota({ storage: localStorage }).upgradeToRegistered()
    const local = searchCtx?.local || helpCtx?.local
    const listKey = searchCtx?.listKey || helpCtx?.listKey
    if (searchCtx) openExerciseSearch({ source: searchCtx.source, local, listKey }, { q: searchFilters.q })
    else if (helpCtx?.local) void openExerciseHelpDetail(helpCtx.local)
    return
  }
  closeDialogs()
  route()
}

function restSeconds(value, unit) {
  return Math.round(Number(value.trim().replace(',', '.')) * (unit === 'min' ? 60 : 1))
}

function draftExerciseFromCard(card, fallback) {
  const name = card.querySelector('[data-ex-name]')?.value ?? fallback.name
  const sets = Math.trunc(Number(card.querySelector('[data-ex-sets]')?.value))
  const repsMin = Math.trunc(Number(card.querySelector('[data-ex-reps-min]')?.value))
  const repsMax = Math.trunc(Number(card.querySelector('[data-ex-reps-max]')?.value))
  const restSec = restSeconds(card.querySelector('[data-ex-rest]').value, card.querySelector('[data-ex-rest-unit]').value)
  return {
    ...fallback,
    id: fallback.id,
    name,
    sets,
    repsMin,
    repsMax,
    restSec,
  }
}

function routineStagesSummary(config, levels) {
  return resolveRoutine(config, levels).stages
    .filter((stage) => stage.kind !== 'transfer')
    .map((stage) => stage.label)
    .join(' → ')
}

function activeManualRoutine(config, settings) {
  return config.source === 'manual' ? store.get(settings.selectedRoutineId) : null
}

function weekDayBits(week, routinesById) {
  const bits = []
  for (const day of WEEKDAY_ORDER) {
    const id = week.assignments?.[day] ?? week.assignments?.[String(day)]
    if (!id) continue
    const name = routinesById.get(id)?.name || 'Rutina'
    bits.push(`${WEEKDAY_SHORT[day]} ${name}`)
  }
  return bits
}

function weekListItem(week, activeId, routinesById) {
  const isActive = week.id === activeId
  const article = document.createElement('article')
  article.className = isActive ? 'r-item card is-active' : 'r-item card'
  const link = document.createElement('a')
  link.className = 'r-link'
  link.href = `#semana/${encodeURIComponent(week.id)}`
  const head = document.createElement('div')
  head.className = 'r-head'
  const name = document.createElement('span')
  name.className = 'r-name'
  name.append(document.createTextNode(week.name))
  if (isActive) {
    const badge = document.createElement('span')
    badge.className = 'r-badge default'
    badge.textContent = 'Activa'
    name.append(badge)
  }
  head.append(name)
  const bits = weekDayBits(week, routinesById)
  const sum = document.createElement('div')
  sum.className = 'opt-sum'
  const n = bits.length
  const headLine = n === 1 ? '1 salida' : `${n} salidas`
  sum.textContent = week.goal
    ? `${headLine} · ${week.goal}`
    : `${headLine}${bits.length ? ` · ${bits.join(' · ')}` : ''}`
  link.append(head, sum)
  const actions = document.createElement('div')
  actions.className = 'r-actions'
  const mark = routineAction(
    isActive ? `Activa: ${week.name}` : `Activar ${week.name}`,
    'i-check',
    () => {
      if (isActive) return
      store.saveSettings({ activeWeekId: week.id })
      applyReminderSync()
      renderRutina()
      if (parseHash().view === 'hoy') renderHome()
    },
  )
  if (isActive) mark.classList.add('ok')
  const remove = routineAction(`Eliminar ${week.name}`, 'i-trash', () => askDeleteWeek(week.id), { danger: true })
  actions.append(mark, remove)
  article.append(link, actions)
  return article
}

function renderWeeksList() {
  const settings = store.getSettings()
  const host = el('weeks-list')
  if (!host) return
  const routinesById = new Map(store.list().map((routine) => [routine.id, routine]))
  const weeks = Array.isArray(settings.weeks) ? settings.weeks : []
  host.replaceChildren()
  for (const week of weeks) host.append(weekListItem(week, settings.activeWeekId, routinesById))
}

function paintViewSeg() {
  const view = parseHash().view
  for (const link of document.querySelectorAll('[data-view-seg]')) {
    const on = link.getAttribute('data-view-seg') === view
    if (on) link.setAttribute('aria-current', 'page')
    else link.removeAttribute('aria-current')
  }
}

function paintRemindersUi() {
  const settings = store.getSettings()
  const rem = el('reminders-enabled')
  if (rem) rem.checked = settings.remindersEnabled === true
  const reminder = applyReminderSync()
  const remStatus = el('reminders-status')
  if (!remStatus) return
  if (reminder.mode === 'off') remStatus.textContent = 'Apagados. Los avisos externos de la prueba no se duplican.'
  else if (reminder.mode === 'manual') remStatus.textContent = 'Sin permiso: modo manual en Hoy.'
  else remStatus.textContent = `${reminder.scheduled.length} aviso(s) de horario programados (best-effort con la app abierta).`
}

function paintTrainingExtras() {
  const config = readRoutineConfig()
  setRadio('pref-commute', config.commute)
  for (const input of document.querySelectorAll('input[name="pref-cmode"]')) {
    input.checked = config.commuteModes.includes(input.value)
  }
  const commuteWrap = el('pref-commute-mode-wrap')
  if (commuteWrap) commuteWrap.hidden = config.commute === 'none'
  const host = el('gaps-list')
  if (host) {
    host.replaceChildren()
    for (const gap of listedGaps()) host.append(renderGapCard(gap))
  }
  const addMinutes = el('gap-new-minutes-wrap')
  if (addMinutes) {
    addMinutes.hidden = document.querySelector('input[name="gap-new-mode"]:checked')?.value !== 'timed'
  }
  renderSpoterSettings()
}

function renderRutina() {
  paintViewSeg()
  renderWeeksList()
}

function fillWeekDaySelect(select, routines, selectedId) {
  select.replaceChildren()
  for (const routine of routines) {
    const opt = document.createElement('option')
    opt.value = routine.id
    const kind = KIND_LABEL[kindOf(routine)] || ''
    opt.textContent = kind ? `${routine.name} · ${kind.toLowerCase()}` : routine.name
    select.append(opt)
  }
  if (selectedId && [...select.options].some((opt) => opt.value === selectedId)) select.value = selectedId
  else if (select.options.length) select.selectedIndex = 0
}

function syncWeekDayRow(row) {
  const toggle = row.querySelector('.day-toggle input')
  const select = row.querySelector('select')
  const on = toggle?.checked === true
  row.classList.toggle('off', !on)
  if (select) select.disabled = !on
}

function renderWeekDays(assignments, defaultId) {
  const host = el('week-days')
  if (!host) return
  const routines = store.list()
  host.replaceChildren()
  for (const day of WEEKDAY_ORDER) {
    const assigned = assignments?.[day] ?? assignments?.[String(day)] ?? null
    const row = document.createElement('div')
    row.className = assigned ? 'day-row' : 'day-row off'
    row.dataset.day = String(day)
    const top = document.createElement('div')
    top.className = 'day-top'
    const strong = document.createElement('strong')
    strong.textContent = WEEKDAY_NAMES[day]
    const toggleLabel = document.createElement('label')
    toggleLabel.className = 'day-toggle'
    const toggle = document.createElement('input')
    toggle.type = 'checkbox'
    toggle.checked = Boolean(assigned)
    toggle.setAttribute('aria-label', `${WEEKDAY_NAMES[day]} sale`)
    toggle.addEventListener('change', () => syncWeekDayRow(row))
    toggleLabel.append(toggle, document.createTextNode(' Sale'))
    top.append(strong, toggleLabel)
    const fields = document.createElement('div')
    fields.className = 'day-fields'
    const select = document.createElement('select')
    select.className = 'input'
    select.setAttribute('aria-label', `Rutina del ${WEEKDAY_NAMES[day].toLowerCase()}`)
    fillWeekDaySelect(select, routines, assigned || defaultId)
    fields.append(select)
    row.append(top, fields)
    syncWeekDayRow(row)
    host.append(row)
  }
}

function readWeekDraft() {
  const assignments = {}
  for (const row of document.querySelectorAll('#week-days .day-row')) {
    const day = Number(row.dataset.day)
    const on = row.querySelector('.day-toggle input')?.checked === true
    const routineId = row.querySelector('select')?.value
    if (on && routineId) assignments[day] = routineId
  }
  return {
    name: el('week-name')?.value || '',
    goal: el('week-goal')?.value || '',
    scheduleTime: el('week-time')?.value || '16:30',
    assignments,
  }
}

function showWeekErrors(errors) {
  const map = { name: 'e-week-name', goal: 'e-week-goal', days: 'e-week-days' }
  for (const [key, id] of Object.entries(map)) {
    const node = el(id)
    if (!node) continue
    const msg = errors[key]
    node.hidden = !msg
    node.textContent = msg || ''
  }
}

function openWeekEditor(id) {
  const settings = store.getSettings()
  const isNew = !id || id === 'nueva'
  const week = isNew ? null : (settings.weeks || []).find((item) => item.id === id)
  if (!isNew && !week) {
    setHash('#rutina')
    return
  }
  weekEditorId = isNew ? 'nueva' : id
  showView('semana')
  const backHref = weekSkipHome ? '#hoy' : '#rutina'
  const backLabel = weekSkipHome ? 'Ahora no' : 'Semanas'
  const clearSkip = () => { weekSkipHome = false }
  const back = el('week-back')
  if (back) {
    back.href = backHref
    back.onclick = clearSkip
  }
  setText(el('week-back-label'), backLabel)
  const cancel = el('week-cancel')
  if (cancel) {
    cancel.href = backHref
    cancel.textContent = weekSkipHome ? 'Ahora no' : 'Cancelar'
    cancel.onclick = clearSkip
  }
  setText(el('week-title'), isNew ? 'Nueva semana' : 'Editar semana')
  const del = el('week-delete')
  if (del) del.hidden = isNew || (settings.weeks || []).length <= 1
  el('week-name').value = week?.name || ''
  el('week-goal').value = week?.goal || ''
  el('week-time').value = week?.scheduleTime || settings.scheduleTime || '16:30'
  showWeekErrors({})
  renderWeekDays(week?.assignments || {}, settings.selectedRoutineId)
  paintRemindersUi()
  el('week-name')?.focus()
}

function saveWeekFromUi(event) {
  event.preventDefault()
  const draft = readWeekDraft()
  const result = validateWeek(draft)
  if (!result.ok) {
    showWeekErrors(result.errors)
    el('week-form')?.querySelector('[aria-invalid="true"], .err:not([hidden])')
    return
  }
  const settings = store.getSettings()
  const weeks = Array.isArray(settings.weeks) ? settings.weeks.map((item) => ({ ...item, assignments: { ...item.assignments } })) : []
  if (weekEditorId === 'nueva') {
    const id = `w-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
    weeks.push({
      id,
      name: draft.name.trim(),
      goal: draft.goal.trim(),
      scheduleTime: draft.scheduleTime,
      assignments: draft.assignments,
    })
    const routineIds = store.list().map((routine) => routine.id)
    store.saveSettings({ weeks, activeWeekId: nextActiveWeekId(settings, id, routineIds) })
  } else {
    const index = weeks.findIndex((item) => item.id === weekEditorId)
    if (index < 0) {
      setHash('#rutina')
      return
    }
    weeks[index] = {
      ...weeks[index],
      name: draft.name.trim(),
      goal: draft.goal.trim(),
      scheduleTime: draft.scheduleTime,
      assignments: draft.assignments,
    }
    store.saveSettings({ weeks, activeWeekId: settings.activeWeekId })
  }
  applyReminderSync()
  const nextHash = weekSkipHome ? '#hoy' : '#rutina'
  weekSkipHome = false
  if (location.hash === nextHash) route()
  else setHash(nextHash)
}

function openArmarSemana({ skipHome = false } = {}) {
  weekSkipHome = skipHome
  const settings = store.getSettings()
  const ids = store.list().map((routine) => routine.id)
  const week = activeWeekOf(settings)
  const target = week && !weekHasRoutineDay(week, ids) ? week.id : 'nueva'
  const hash = `#semana/${encodeURIComponent(target)}`
  if (location.hash === hash) openWeekEditor(target)
  else setHash(hash)
}

function useTemplate3090() {
  if (!store.get('s1')) store.resetSeeds(['s1'])
  openArmarSemana({ skipHome: true })
}

function askDeleteWeek(id) {
  const settings = store.getSettings()
  const weeks = Array.isArray(settings.weeks) ? settings.weeks : []
  if (weeks.length <= 1) return
  const next = weeks.filter((week) => week.id !== id)
  const activeWeekId = settings.activeWeekId === id ? next[0].id : settings.activeWeekId
  store.saveSettings({ weeks: next, activeWeekId })
  applyReminderSync()
  const here = parseHash()
  if (here.view === 'semana' && here.id === id) setHash('#rutina')
  else if (here.view === 'rutina') renderRutina()
}

function goNewWeek() {
  weekSkipHome = false
  const hash = '#semana/nueva'
  if (location.hash === hash) openWeekEditor('nueva')
  else setHash(hash)
}

function hasActiveProfile() {
  return Boolean(activeUserId) && listUsers(localStorage).some((row) => row.id === activeUserId)
}

function requireProfile() {
  if (hasActiveProfile()) return true
  setHash('#perfil')
  return false
}

let jornadaPreferPending = false

function routineIdForDayAssignment(week, day) {
  const assignments = week?.assignments
  if (!assignments || typeof assignments !== 'object' || Array.isArray(assignments)) return null
  const value = assignments[day] ?? assignments[String(day)]
  return typeof value === 'string' && value ? value : null
}

function routineIdForSlot(week, slot) {
  if (!slot || typeof slot.atIso !== 'string') return null
  let day
  try {
    day = localWeekday(slot.atIso)
  } catch {
    return null
  }
  return routineIdForDayAssignment(week, day)
}

function routineCanStart(routine, settings) {
  if (sessionModeOf(routine) !== 'strength-only') return true
  const owned = ownedExercisesOf(routine)
  if (Array.isArray(owned) && owned.length > 0) return true
  if (routine?.strength?.usePlan === false) return false
  const snap = snapshotForRun(routine)
  return hasApplicableStrength(snap, legsWeekForRoutine(routine, settings.legsWeek))
}

function jornadaContext(now = Date.now()) {
  const settings = store.getSettings()
  const slots = plannedCalendar(now)
  const sessions = store.listHistory()
  const skipped = settings.skippedSlots
  const week = activeWeekOf(settings)
  const suggestion = suggestStart({ week, slots, sessions, now, skipped })
  const pending = pendingSlot({ slots, sessions, now, skipped })
  let todayYmd = ''
  try {
    todayYmd = localYmd(new Date(now).toISOString())
  } catch { /* sin zona */ }
  const todaySlot = slots.find((slot) => {
    try {
      return localYmd(slot.atIso) === todayYmd
    } catch {
      return false
    }
  }) || null
  const outing = nextOutingSlot({ slots, sessions, now })
  return { settings, week, slots, sessions, now, suggestion, pending, todaySlot, outing }
}

function offeredRoutineId(ctx) {
  if (jornadaPreferPending && ctx.pending) {
    const pendingId = routineIdForSlot(ctx.week, ctx.pending)
    if (pendingId) return pendingId
  }
  const { day, reason } = ctx.suggestion
  if (reason !== 'libre' && Number.isInteger(day)) {
    const assigned = routineIdForDayAssignment(ctx.week, day)
    if (assigned) return assigned
  }
  return store.get(ctx.settings.selectedRoutineId)?.id || store.list()[0]?.id || null
}

function fillJornadaPick(ctx) {
  const select = el('dlg-j-pick')
  if (!select) return
  const todayId = ctx.outing?.todayDone ? null : routineIdForSlot(ctx.week, ctx.todaySlot)
  let nextId = null
  if (todayId && ctx.todaySlot) {
    let todayYmd = ''
    try {
      todayYmd = localYmd(ctx.todaySlot.atIso)
    } catch { /* sin zona */ }
    const later = ctx.slots.filter((slot) => {
      try {
        return localYmd(slot.atIso) !== todayYmd
      } catch {
        return false
      }
    })
    nextId = routineIdForSlot(ctx.week, nextOutingSlot({
      slots: later,
      sessions: ctx.sessions,
      now: ctx.now,
    }).slot)
  } else {
    nextId = routineIdForSlot(ctx.week, ctx.outing?.slot)
  }
  if (nextId === todayId) nextId = null
  select.replaceChildren()
  for (const routine of store.list()) {
    const option = document.createElement('option')
    option.value = routine.id
    let label = routine.name || routine.id
    if (routine.id === todayId) label = `${label} · toca hoy`
    else if (nextId && routine.id === nextId) label = `${label} · próxima`
    option.textContent = label
    select.append(option)
  }
  const preferred = offeredRoutineId(ctx) || ''
  if (preferred) select.value = preferred
  select.onchange = () => paintJornadaDialog()
}

function paintJornadaDialog() {
  const ctx = jornadaContext()
  const selected = store.get(el('dlg-j-pick')?.value) || resolveStartRoutine()
  const settings = ctx.settings
  const snap = snapshotForRun(selected)
  const strengthOnly = sessionModeOf(selected) === 'strength-only'
  const canStart = routineCanStart(selected, settings)
  const levelId = snap.levelId || settings.activeLevelId
  const level = (snap.levels || []).find((row) => row.id === levelId) || activeLevelOf(snap, settings)
  const cardio = cardioOf(selected)
  const plannedFor = plannedForRoutine({
    week: ctx.week,
    routineId: selected?.id,
    slots: ctx.slots,
    sessions: ctx.sessions,
    now: ctx.now,
    skipped: settings.skippedSlots,
    preferPending: jornadaPreferPending,
  })
  const fulfills = plannedFor === ctx.todaySlot?.atIso || plannedFor === ctx.pending?.atIso
  const other = !fulfills && selected?.id !== offeredRoutineId(ctx)
  let reason = ctx.suggestion.reason
  if (plannedFor && plannedFor === ctx.pending?.atIso) reason = 'pendiente'
  else if (plannedFor && plannedFor === ctx.todaySlot?.atIso) reason = 'hoy'
  const eyebrows = {
    hoy: 'Toca hoy',
    pendiente: 'Salida pendiente',
    proxima: 'Hoy no toca',
    libre: 'Jornada',
  }
  setText(el('dlg-j-eyebrow'), other ? 'Otra rutina' : (eyebrows[reason] || 'Jornada'))
  let title = selected?.name || 'Empezar salida'
  if (!other) {
    if (reason === 'hoy' && ctx.todaySlot) title = formatOuting(ctx.todaySlot.atIso)
    else if (reason === 'pendiente' && ctx.pending) title = formatOuting(ctx.pending.atIso)
    else if (reason === 'proxima' && ctx.outing?.slot) {
      const dayLabel = formatOuting(ctx.outing.slot.atIso).split(' · ')[0]
      title = `Próxima: ${dayLabel}`
    }
  }
  setText(el('dlg-j-t'), title)
  const todayDone = Boolean(ctx.outing?.todayDone)
  const todayDoneNote = el('dlg-j-today-done')
  if (todayDoneNote) {
    todayDoneNote.hidden = !todayDone
    todayDoneNote.textContent = todayDone ? 'Hoy ya registraste una salida' : ''
  }
  const resume = el('dlg-j-resume')
  if (resume) {
    let today = ''
    try {
      today = localYmd(new Date(ctx.now).toISOString())
    } catch { /* sin zona */ }
    const show = !other && typeof plannedFor === 'string' && plannedFor !== 'libre' && localYmd(plannedFor) !== today
    resume.hidden = !show
    resume.textContent = show ? `Retomás la salida del ${formatOuting(plannedFor)}` : ''
  }
  const copy = el('dlg-j-copy')
  if (strengthOnly) {
    if (copy) copy.hidden = false
    setText(copy, canStart
      ? 'Sin cronómetro de cardio. Abrís la fuerza del plan con la rutina del día.'
      : 'Agregá al menos un ejercicio de fuerza en Rutina para iniciar.')
    setText(el('dlg-j-level'), 'Fuerza')
    setText(el('dlg-j-jog'), '—')
    setText(el('dlg-j-blocks'), '—')
    const blocksCaption = el('dlg-j-blocks')?.nextElementSibling
    if (blocksCaption) blocksCaption.textContent = 'Bloques'
  } else {
    paintCommuteCopy(copy)
    setText(el('dlg-j-level'), `Nivel ${level.id}`)
    setText(el('dlg-j-jog'), formatClock(plannedJogSec(cardio || level)))
    const interval = cardio || level
    setText(el('dlg-j-blocks'), `${interval.blocks} bloques`)
    const blocksCaption = el('dlg-j-blocks')?.nextElementSibling
    if (blocksCaption && interval?.jogSec != null) {
      blocksCaption.textContent = `Trote ${formatClock(interval.jogSec)} y caminata ${formatClock(interval.walkSec)}`
    }
  }
  const walk = el('dlg-walk')
  if (walk) walk.hidden = strengthOnly
  const startBtn = el('dlg-start')
  if (startBtn) startBtn.disabled = !canStart
}

function openJornadaDialog(options) {
  if (sessionState) {
    openSessionView(sessionTarget(), { replace: true })
    return
  }
  if (!requireProfile()) return
  jornadaPreferPending = options?.preferPending === true
  fillJornadaPick(jornadaContext())
  paintJornadaDialog()
  openDialog('dlg-jornada')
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
    location.hash = 'hoy'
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

function flashCopyFeedback(button, okText = 'Copiado') {
  if (!button) return
  const prev = button.dataset.copyLabel || button.textContent
  if (!button.dataset.copyLabel) button.dataset.copyLabel = prev
  button.textContent = okText
  button.disabled = true
  window.setTimeout(() => {
    button.textContent = button.dataset.copyLabel || prev
    button.disabled = false
  }, 1600)
}

async function copyStatusJson(trigger) {
  const status = el('diag-copy-status')
  const btn = trigger instanceof Element
    ? trigger.closest('button')
    : (el('copy-status-json') || el('bug-copy-status'))
  const payload = JSON.stringify(collectSnapshot(), null, 2)
  try {
    await navigator.clipboard.writeText(payload)
    if (status) status.textContent = 'Estado JSON copiado'
    flashCopyFeedback(btn, 'Copiado')
  } catch {
    if (status) status.textContent = 'No se pudo copiar el JSON; probá de nuevo'
    flashCopyFeedback(btn, 'No se pudo copiar')
  }
}

function openBugDialog() {
  const area = el('bug-text')
  if (area) area.value = ''
  const status = el('diag-copy-status')
  if (status) status.textContent = ''
  openDialog('dlg-bug')
  queueMicrotask(() => area?.focus())
}

function submitBugReport() {
  const text = el('bug-text')?.value?.trim() || ''
  const status = el('diag-copy-status')
  if (!text) {
    if (status) status.textContent = 'Escribí qué pasó antes de crear el ticket'
    el('bug-text')?.focus()
    return
  }
  const report = el('diag')?.textContent || buildReport(collectSnapshot())
  const title = bugTitleFromText(text)
  const body = buildBugIssueBody({ text, report, app: 'getFit PWA' })
  const url = buildBugIssueUrl({ title, body })
  closeModal(el('dlg-bug'))
  const opened = window.open(url, '_blank', 'noopener,noreferrer')
  if (status) {
    status.textContent = opened
      ? 'Ticket armado en GitHub — confirmá «Create» si pedía login.'
      : 'No se pudo abrir GitHub. Revisá el bloqueador de ventanas.'
  }
}

function currentRoutine() {
  return routineFromSession()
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
  if (seg.durationMs == null) {
    if (seg.kind === 'cooldown' && !isFreeRun(pos, routine)) return 'Enfriamiento.'
    const label = arriveControlLabel()
    return `Caminá hasta llegar. Sin temporizador. Tocá ${label} para pasar a fuerza.`
  }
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
  if (seg?.durationMs == null) {
    if (seg?.kind === 'cooldown' && !isFreeRun(pos, routine)) return 'Enfriamiento'
    return `Rutina completada · ${formatClock(routineTotals(routine).fixedSec)}`
  }
  return 'Enfriamiento'
}

function headTitle(pos) {
  if (sessionState.pausedAt != null) return 'En pausa'
  const kind = pos.segment?.kind
  if (kind === 'jog') return 'Trota'
  if (kind === 'walk' || kind === 'warmup') return 'Camina'
  if (kind === 'cooldown' && !isFreeRun(pos, currentRoutine())) return 'Enfriamiento'
  if (pos.openEnded) return 'Caminá hasta llegar'
  return 'Enfriamiento'
}

function ringLabel(pos) {
  if (sessionState.pausedAt != null) return 'Detenido'
  const kind = pos.segment?.kind
  if (kind === 'warmup') return 'Calentamiento'
  if (kind === 'jog') return 'Trote'
  if (kind === 'walk') return 'Caminata'
  if (kind === 'cooldown' && !isFreeRun(pos, currentRoutine())) return 'Enfriamiento'
  if (pos.openEnded) return 'Caminando'
  return 'Enfriamiento'
}

function renderNext(pos, timeline) {
  const node = el('run-next')
  const freeRun = isFreeRun(pos, currentRoutine())
  const sig = sessionState.pausedAt != null ? 'paused' : freeRun ? 'free' : String(pos.index)
  if (node.dataset.sig === sig) return
  node.dataset.sig = sig
  node.replaceChildren()
  node.classList.toggle('muted', sessionState.pausedAt != null)
  if (sessionState.pausedAt != null) {
    node.textContent = 'Sin pitidos en pausa'
    return
  }
  if (freeRun) {
    node.textContent = 'Sin temporizador'
    return
  }
  const next = timeline[pos.index + 1]
  if (!next) return
  const dot = document.createElement('i')
  dot.className = 'dot'
  dot.style.setProperty('--c', PHASE_COLOR[next.kind] || 'var(--muted)')
  let word = 'enfriamiento'
  if (next.kind === 'jog') word = 'trotar'
  else if (next.kind === 'walk') word = 'caminar'
  const line = document.createElement('span')
  line.className = 'ring-next-line'
  line.append(dot, document.createTextNode(`Sigue: ${word}`))
  node.append(line)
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

function controlFace(label) {
  if (label === 'Pasar a fuerza') return { text: 'Fuerza', aria: 'Pasar a fuerza' }
  if (typeof label === 'string' && label.startsWith('Llegué')) return { text: 'Llegué', aria: label }
  if (label === 'Saltar tramo') return { text: 'Saltar', aria: 'Saltar tramo' }
  return { text: label, aria: label }
}

function tileButton(label, icon, stop, onClick) {
  const face = controlFace(label)
  const button = document.createElement('button')
  button.type = 'button'
  button.className = stop ? 'tile stop' : 'tile'
  button.setAttribute('aria-label', face.aria)
  button.append(svgIcon(icon), document.createTextNode(face.text))
  button.addEventListener('click', onClick)
  return button
}

function arriveControlLabel() {
  const view = outingView()
  if (live.order === 'strength-first' && Number.isFinite(live.strengthEndedAt)) return view.arriveLabel
  if (hasStrengthPart(store.get(sessionState?.routineId)) && view.hidden) return 'Pasar a fuerza'
  return view.arriveLabel
}

function effortWord(n) {
  if (n <= 1) return 'muy suave'
  if (n <= 3) return 'suave'
  if (n <= 5) return 'moderado'
  if (n <= 7) return 'fuerte'
  return 'muy fuerte'
}

/** Salida libre: caminata sin intervalos, o el tramo abierto que no es el enfriamiento de una rutina con bloques. */
function isFreeRun(pos, routine) {
  if (!pos?.openEnded) return false
  if (sessionState?.mode === 'walk-only') return true
  const blocks = Number(routine?.blocks ?? routine?.cardio?.blocks ?? 0)
  if (!(blocks > 0)) return true
  return pos.segment?.kind !== 'cooldown'
}

function paintRunPhase(pos, title) {
  const freeRun = isFreeRun(pos, currentRoutine())
  const effort = freeRun ? null : (HOME_EFFORT[pos.segment?.kind] ?? 2)
  const head = title.closest('.run-head')
  const phaseKey = `${sessionState.pausedAt != null ? 'paused' : 'run'}:${pos.index}:${effort ?? 'free'}`
  if (head?.dataset.phase === phaseKey) return
  const first = !head?.dataset.phase
  if (head) head.dataset.phase = phaseKey
  const chip = el('run-effort')
  if (chip) {
    if (effort == null) {
      chip.hidden = true
      chip.className = 'chip lg phase-chip'
    } else {
      chip.hidden = false
      chip.className = `chip lg phase-chip e${effort}`
      chip.textContent = String(effort)
      chip.setAttribute('role', 'img')
      chip.setAttribute('aria-label', `Esfuerzo ${effort} de 10, ${effortWord(effort)}`)
    }
  }
  const note = el('run-phase-note')
  if (note) {
    let text = 'Sin fases · marcás vos el final'
    if (sessionState.pausedAt != null) text = 'El reloj no corre'
    else if (!freeRun) text = effortWord(effort ?? 2)
    setText(note, text)
  }
  if (!head || first) return
  head.classList.remove('phase-in')
  void head.offsetWidth
  head.classList.add('phase-in')
}

function syncControls(mode) {
  const arriveLabel = arriveControlLabel()
  const arriveIconId = arriveLabel === 'Pasar a fuerza' ? 'i-dumb' : 'i-flag'
  const key = `${mode}|${arriveLabel}`
  if (key === controlsKey) return
  controlsKey = key
  const box = el('run-controls')
  box.replaceChildren()
  box.className = 'controls stack-2'
  box.style.gridTemplateColumns = ''
  const primary = document.createElement('div')
  primary.className = 'controls-row'
  const secondary = document.createElement('div')
  secondary.className = 'controls-row duo'
  if (mode === 'paused') {
    primary.className = 'controls-row'
    primary.style.gridTemplateColumns = '1fr'
    primary.append(goButton('Reanudar', 'i-play', false, resumeSession))
    secondary.className = 'controls-row icons'
    secondary.append(
      tileButton('Bloquear', 'i-lock', false, () => setLocked(true)),
      tileButton('Saltar tramo', 'i-skip', false, skipCurrent),
      tileButton(arriveLabel, arriveIconId, false, arriveSession),
      tileButton('Parar', 'i-stop', true, askStopSession),
    )
  } else if (mode === 'free') {
    box.classList.add('free-arrive')
    primary.className = 'controls-row'
    primary.style.gridTemplateColumns = '1fr'
    primary.append(
      goButton(arriveLabel, 'i-flag', false, arriveSession),
    )
    secondary.className = 'controls-row duo'
    secondary.append(
      tileButton('Bloquear', 'i-lock', false, () => setLocked(true)),
      tileButton('Parar', 'i-stop', true, askStopSession),
    )
  } else {
    primary.className = 'controls-row'
    primary.style.gridTemplateColumns = '1fr'
    primary.append(goButton('Pausar', 'i-pause', true, pauseSession))
    secondary.className = 'controls-row icons'
    secondary.append(
      tileButton('Bloquear', 'i-lock', false, () => setLocked(true)),
      tileButton('Saltar tramo', 'i-skip', false, skipCurrent),
      tileButton(arriveLabel, arriveIconId, false, arriveSession),
      tileButton('Parar', 'i-stop', true, askStopSession),
    )
  }
  box.append(primary, secondary)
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
  const titleText = sessionState.pausedAt != null ? 'En pausa' : ringLabel(pos)
  const eyebrowText = headEyebrow(pos, routine)
  const eyebrow = el('run-eyebrow')
  setText(eyebrow, eyebrowText)
  eyebrow.hidden = eyebrowText === titleText
  const title = el('run-title')
  setText(title, titleText)
  title.classList.toggle('compact', isFreeRun(pos, routine) && sessionState.pausedAt == null)
  title.classList.toggle('white', sessionState.pausedAt != null)
  paintRunPhase(pos, title)
  setText(el('run-time'), timeText(pos))
  renderNext(pos, timeline)
  const duration = pos.segment?.durationMs
  const progress = duration ? Math.max(0, Math.min(1, pos.inSegmentMs / duration)) : 1
  el('run-prog').style.strokeDasharray = `${(75 * progress).toFixed(2)} 100`
  const mode = sessionState.pausedAt != null ? 'paused' : isFreeRun(pos, routine) ? 'free' : 'run'
  syncControls(mode)
  renderLockStatus(pos)
  announce(pos, routine)
}

function tickUI() {
  if (!sessionState) return
  const onHoy = Boolean(document.querySelector('[data-screen="hoy"]:not([hidden])'))
  if (onHoy) paintResumeCard()
  if (sessionState.mode === 'strength-only') return
  if (cardioFollowsStrength()) return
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
  if (onHoy) return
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
  const head = el('run-title')?.closest('.run-head')
  if (head) {
    delete head.dataset.phase
    head.classList.remove('phase-in')
  }
}

function armAudio(mode, { soft = false } = {}) {
  const settings = store.getSettings()
  setVolume(settings.volume)
  audioReady = true
  const ready = unlockAudio({ mode, engine: settings.engine, soft })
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
    'Tocá para reanudar el sonido',
    'La sesión sigue; el sonido espera un toque.',
    () => {
      armAudio(store.getSettings().audioMode, { soft: true })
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
    'Tocá para reactivar el sonido',
    reason || 'El iPhone pausó los pitidos al salir de la app',
    () => {
      armAudio(store.getSettings().audioMode, { soft: true })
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
  strong.textContent = 'Mantené la pantalla encendida'
  const small = document.createElement('small')
  small.textContent = 'No se pudo evitar el apagado; el cronómetro sigue.'
  span.append(strong, small)
  wakeBanner.append(svgIcon('i-pocket'), span)
  el('banners').append(wakeBanner)
}

function cardioFollowsStrength() {
  return live.order === 'strength-first' && !Number.isFinite(live.strengthEndedAt)
}

function inCardioPhase() {
  if (cardioFollowsStrength()) return false
  return Boolean(
    sessionState &&
    sessionState.pausedAt == null &&
    sessionState.mode !== 'strength-only' &&
    !sessionState.arrivedAt,
  )
}

function scheduleNow() {
  const routine = currentRoutine()
  if (!routine || !sessionState || sessionState.pausedAt != null) return
  const timeline = buildTimeline(routine)
  const cues = cuesFor(timeline)
  const fromMs = session.elapsed(sessionState, Date.now())
  scheduler.setCues(cues)
  scheduler.tick(fromMs)
}

function strengthStateForSession(planSnapshot) {
  const routine = store.get(sessionState?.routineId)
  return createStrengthState({
    planSnapshot,
    legsWeek: legsWeekForRoutine(routine, store.getSettings().legsWeek),
    routineExercises: ownedExercisesOf(routine),
  })
}

function beginRun(mode, routine) {
  clearEditableHistory()
  const settings = store.getSettings()
  const dayRoutine = routine || resolveStartRoutine()
  const snap = snapshotForRun(dayRoutine)
  const levelId = snap.levelId || settings.activeLevelId
  const now = Date.now()
  const plannedFor = plannedForRoutine({
    week: activeWeekOf(settings),
    routineId: dayRoutine?.id,
    slots: plannedCalendar(now),
    sessions: store.listHistory(),
    now,
    skipped: settings.skippedSlots,
    preferPending: jornadaPreferPending,
  })
  jornadaPreferPending = false
  sessionState = session.start(dayRoutine?.id || `level-${levelId}`, now, { mode, planSnapshot: snap, plannedFor })
  live.strength = strengthStateForSession(snap)
  live.gapsRun = []
  live.rest = null
  live.pendingGap = null
  live.restingExerciseId = null
  live.spoter = null
  live.bro = null
  live.broSavedId = null
  delete live.order
  delete live.strengthEndedAt
  if (mode === 'strength-only') {
    const now = Date.now()
    live.view = 'fuerza'
    live.strengthStartedAt = now
    live.setStartedAt = now
    if (spoterOn()) ensureLiveSpoter()
    writeLive()
    writeSession(sessionState)
    resetRunChrome()
    setLocked(false)
    clearBanners()
    goToStrength()
    return
  }
  if (mode === 'intervals' && orderOf(dayRoutine) === 'strength-first') {
    live.order = 'strength-first'
    live.view = 'fuerza'
    live.strengthStartedAt = now
    live.setStartedAt = now
    if (spoterOn()) ensureLiveSpoter()
    writeLive()
    writeSession(sessionState)
    resetRunChrome()
    setLocked(false)
    clearBanners()
    goToStrength()
    return
  }
  live.view = 'curso'
  live.strengthStartedAt = null
  live.setStartedAt = null
  if (spoterOn()) ensureLiveSpoter()
  writeLive()
  writeSession(sessionState)
  resetRunChrome()
  setLocked(false)
  clearBanners()
  armAudio(settings.audioMode)
  askWake()
  watchAudioAfterStart()
  startLoops()
  openSessionView('curso', { replace: true })
  el('run-controls').querySelector('.go')?.focus()
}

function routineFromPick() {
  const picked = store.get(el('dlg-j-pick')?.value)
  return picked || resolveStartRoutine()
}

function startSession() {
  const settings = store.getSettings()
  const routine = routineFromPick()
  if (sessionModeOf(routine) === 'strength-only') {
    if (!routineCanStart(routine, settings)) {
      paintJornadaDialog()
      return
    }
    beginRun('strength-only', routine)
    return
  }
  beginRun('intervals', routine)
}

function startWalkOnly() {
  const routine = routineFromPick()
  beginRun('walk-only', routine)
}

function skipCurrent() {
  if (!sessionState) return
  const routine = currentRoutine()
  if (!routine) return
  const timeline = buildTimeline(routine)
  sessionState = session.skipSegment(sessionState, timeline, Date.now())
  writeSession(sessionState)
  clearTestTimers(true)
  if (sessionState.pausedAt == null) scheduleNow()
  tickUI()
}

function cardioGapForRun() {
  return gapAfterCardio(listedGaps())
}

function arriveSession() {
  if (!sessionState) return
  const routine = currentRoutine()
  const timeline = routine ? buildTimeline(routine) : []
  sessionState = session.arrive(sessionState, timeline, Date.now())
  writeSession(sessionState)
  clearTestTimers(true)
  const arrivedAt = sessionState.arrivedAt
  const lib = store.get(sessionState.routineId)
  if (live.order === 'strength-first' && Number.isFinite(live.strengthEndedAt)) {
    live.pendingGap = null
    writeLive()
    stopLoops()
    setLocked(false)
    clearBanners()
    clearAudioWatch()
    Promise.resolve(releaseWakeLock()).catch(() => {})
    openSessionView('resumen', { replace: true })
    return
  }
  if (!hasStrengthPart(lib)) {
    live.strengthStartedAt = arrivedAt
    live.setStartedAt = arrivedAt
    live.pendingGap = null
    writeLive()
    stopLoops()
    setLocked(false)
    clearBanners()
    clearAudioWatch()
    Promise.resolve(releaseWakeLock()).catch(() => {})
    openSessionView('resumen', { replace: true })
    return
  }
  const next = startGapRun(cardioGapForRun(), arrivedAt)
  if (next.pendingGap) {
    live.pendingGap = next.pendingGap
    live.strengthStartedAt = null
    writeLive()
    stopLoops()
    setLocked(false)
    clearBanners()
    clearAudioWatch()
    Promise.resolve(releaseWakeLock()).catch(() => {})
    openSessionView('traslado', { replace: true })
    return
  }
  live.strengthStartedAt = next.strengthStartedAt
  live.setStartedAt = next.strengthStartedAt
  writeLive()
  goToStrength()
}

function completeTraslado() {
  const gap = live.pendingGap
  if (!gap) return
  const now = Date.now()
  const timed = gap.mode === 'timed' && Number.isFinite(gap.seconds) && Number.isFinite(gap.startedAt)
  const scheduledEnd = timed ? gap.startedAt + gap.seconds * 1000 : now
  const endedAt = timed && scheduledEnd - now <= 0 ? scheduledEnd : now
  const done = finishGapRun(gap, endedAt)
  if (done.gapRun) {
    live.gapsRun = [...(live.gapsRun || []), done.gapRun]
  }
  live.strengthStartedAt = done.strengthStartedAt
  live.setStartedAt = done.strengthStartedAt
  live.pendingGap = null
  writeLive()
  clearGapClock()
  goToStrength()
}

function paintGapTime() {
  const gap = live.pendingGap
  const timed = gap && gap.mode === 'timed' && Number.isFinite(gap.seconds) && Number.isFinite(gap.startedAt)
  const timer = el('gap-time')
  const cueEl = el('gap-cue')
  if (!timer) return 0
  if (!gap) {
    timer.hidden = true
    if (cueEl) {
      cueEl.hidden = true
      cueEl.textContent = ''
    }
    return 0
  }
  if (!timed) {
    timer.hidden = false
    const started = Number.isFinite(gap.startedAt) ? gap.startedAt : Date.now()
    const elapsed = Math.max(0, Math.floor((Date.now() - started) / 1000))
    setText(timer, formatClock(elapsed))
    if (cueEl) {
      cueEl.hidden = true
      cueEl.textContent = ''
    }
    return 0
  }
  timer.hidden = false
  const endsAt = gap.startedAt + gap.seconds * 1000
  const remainingMs = endsAt - Date.now()
  const left = Math.max(0, Math.ceil(remainingMs / 1000))
  setText(timer, formatClock(left))
  const cue = countdownCue(remainingMs, 'start')
  if (cueEl) {
    cueEl.hidden = !cue?.label
    cueEl.textContent = cue?.label || ''
  }
  fireCue(gapCued, cue)
  return remainingMs
}

function startGapClock() {
  clearGapClock()
  resetCueBucket(gapCued)
  const gap = live.pendingGap
  if (!gap) return
  const timed = gap.mode === 'timed' && Number.isFinite(gap.seconds) && Number.isFinite(gap.startedAt)
  if (!timed) {
    paintGapTime()
    gapTimerId = window.setInterval(() => paintGapTime(), 250)
    return
  }
  if (paintGapTime() <= -REST_TAIL_MS) {
    completeTraslado()
    return
  }
  gapTimerId = window.setInterval(() => {
    if (paintGapTime() <= -REST_TAIL_MS) completeTraslado()
  }, 250)
}

function renderTraslado() {
  const gap = live.pendingGap
  if (!gap) {
    if (Number.isFinite(live.strengthStartedAt)) {
      goToStrength()
      return
    }
    live.strengthStartedAt = sessionState?.arrivedAt ?? Date.now()
    live.setStartedAt = live.strengthStartedAt
    writeLive()
    goToStrength()
    return
  }
  const timed = gap.mode === 'timed' && Number.isFinite(gap.seconds) && Number.isFinite(gap.startedAt)
  setText(el('gap-title'), gap.label || 'Traslado')
  setText(el('gap-cta'), gap.cta || 'Continuar')
  const skip = el('gap-skip')
  if (skip) skip.hidden = timed
  setText(el('gap-eyebrow'), timed ? `Después del cardio · ${gap.seconds}s` : 'Después del cardio')
  setText(
    el('gap-copy'),
    timed
      ? 'Podés terminar antes con el botón. Al cero pasa solo.'
      : 'Seguí a tu ritmo. Tocá el botón cuando estés listo para la siguiente etapa.',
  )
  paintGapTime()
  startGapClock()
}

function goToStrength() {
  stopLoops()
  setLocked(false)
  clearBanners()
  clearAudioWatch()
  clearRest()
  clearGapClock()
  clearTestTimers(true)
  ensureStrengthFocus()
  if (spoterOn()) {
    ensureLiveSpoter()
    ensureSpoterTick()
  }
  openSessionView('fuerza', { replace: true })
}

function startCardioAfterStrength() {
  if (!sessionState) return
  const now = Date.now()
  clearRest()
  clearSpoterTick()
  live.strengthEndedAt = now
  live.view = 'curso'
  sessionState = session.rebase(sessionState, now)
  writeLive()
  writeSession(sessionState)
  resetRunChrome()
  setLocked(false)
  clearBanners()
  armAudio(store.getSettings().audioMode)
  askWake()
  watchAudioAfterStart()
  startLoops()
  openSessionView('curso', { replace: true })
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

function abortSession() {
  if (ending) return
  ending = true
  sessionState = null
  clearAudioWatch()
  clearTestTimers(true)
  clearRest()
  clearGapClock()
  clearSpoterTick()
  Promise.resolve(releaseWakeLock()).catch(() => {})
  clearStoredSession()
  clearLive()
  stopLoops()
  setLocked(false)
  clearBanners()
  resetRunChrome()
  audioReady = false
  ending = false
  syncSessionFab(false)
  setHash('#hoy', true)
  route()
  // El aviso solo si la red trae otro CACHE. Mostrarlo acá lo dejaba fijo al volver a Hoy.
  void offerUpdateIfRemoteNewer()
}

function leaveSessionToTabs() {
  if (!sessionState) return
  clearRest()
  clearGapClock()
  clearSpoterTick()
  // No pausar: el contador sigue en Hoy / tabs; Pausar queda en los controles de la ronda.
  setHash('#hoy', true)
  route()
}

function paintStopToStrength() {
  const button = el('stop-to-strength')
  if (!button) return
  const view = live.view
  const inCardio = sessionState?.mode !== 'strength-only' && (view === 'curso' || view === 'traslado')
  const strengthAhead = !(live.order === 'strength-first' && Number.isFinite(live.strengthEndedAt))
  button.hidden = !(inCardio && strengthAhead && hasStrengthPart(store.get(sessionState?.routineId)))
}

function askStopSession() {
  if (!sessionState) return
  paintStopToStrength()
  openDialog('dlg-stop')
}

function finishSession() {
  abortSession()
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

function flushLiveSession() {
  if (!sessionState) return
  writeLive()
  writeSession(sessionState)
}

function onVisibilityChange() {
  clearEditableHistory()
  if (document.visibilityState === 'hidden') {
    flushLiveSession()
    return
  }
  onVisible()
}

function onVisible() {
  if (document.visibilityState !== 'visible' || !sessionState) return
  const strengthFocus =
    sessionState.mode === 'strength-only' ||
    live.view === 'fuerza' ||
    (live.rest && live.rest.endedAt == null && Number.isFinite(live.rest.endsAt))
  if (strengthFocus) {
    resumeRestIfNeeded()
    if (spoterOn()) {
      ensureLiveSpoter()
      ensureSpoterTick()
    }
    if (live.view === 'fuerza') renderStrength()
    if (live.view !== 'resumen') askWake()
    if (sessionState.mode === 'strength-only') return
  }
  if (cardioFollowsStrength()) return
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
      if (inCardioPhase()) scheduleNow()
    }
  }
  tickUI()
}

function restoreOrRoute() {
  const state = accessState(readAccessInput())
  if (state !== 'app') {
    if (sessionState) releaseAccountChrome()
    route()
    return
  }
  ensureBoundProfile()
  live = { ...live, ...readLive() }
  const raw = readSessionRaw()
  const restored = raw ? session.restore(raw) : null
  if (!restored || !restored.planSnapshot) {
    if (raw) clearStoredSession()
    maybeOpenProfileGate()
    route()
    applyReminderSync()
    return
  }
  sessionState = restored
  if (!live.strength) {
    live.strength = strengthStateForSession(restored.planSnapshot)
  }
  resetRunChrome()
  if (restored.mode === 'strength-only') {
    const view = live.view === 'resumen' ? 'resumen' : 'fuerza'
    openSessionView(view, { replace: true })
    return
  }
  if (live.order === 'strength-first' && !Number.isFinite(live.strengthEndedAt) && live.view !== 'resumen') {
    openSessionView('fuerza', { replace: true })
    return
  }
  if (live.view === 'fuerza' || live.view === 'resumen' || live.view === 'traslado') {
    openSessionView(live.view, { replace: true })
    return
  }
  showResumeBanner()
  startLoops()
  showView('curso')
  tickUI()
  resumeBanner?.focus()
}

function noteUpdate(worker) {
  if (!worker || !navigator.serviceWorker.controller) return
  updateWorker = worker
  // No mostrar banner aquí: registration.waiting puede existir con el mismo CACHE.
  void offerUpdateIfRemoteNewer()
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
  small.textContent = 'Tocá para actualizar'
  span.append(strong, small)
  updateBanner.append(span)
  updateBanner.addEventListener('click', () => { void forceAppUpdate() })
  host.append(updateBanner)
}

function hideUpdateBanner() {
  removeNode(updateBanner)
  updateBanner = null
}

/** Solo ofrece update si el CACHE de red difiere del que corre esta página. */
async function offerUpdateIfRemoteNewer() {
  if (sessionState) return false
  try {
    const remote = await remoteCacheName()
    if (!remoteIsNewer(remote, CACHE_NAME)) {
      hideUpdateBanner()
      updateWorker = null
      return false
    }
    showUpdateBanner()
    return true
  } catch {
    return false
  }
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
    if (registration) {
      try {
        await withTimeout(registration.update(), 4000, 'sw-update')
      } catch { /* iOS standalone a veces cuelga update() */ }
      if (registration.waiting) {
        const activated = new Promise((resolve) => {
          navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true })
        })
        registration.waiting.postMessage({ type: 'SKIP_WAITING' })
        await Promise.race([activated, new Promise((r) => setTimeout(r, 2000))])
      } else if (registration.installing) {
        await new Promise((resolve) => {
          const worker = registration.installing
          worker.addEventListener('statechange', () => {
            if (worker.state === 'installed' || worker.state === 'activated') resolve()
          })
          setTimeout(resolve, 4000)
        })
        if (registration.waiting) {
          registration.waiting.postMessage({ type: 'SKIP_WAITING' })
          await new Promise((r) => setTimeout(r, 500))
        }
      }
    }
    const regs = await navigator.serviceWorker.getRegistrations()
    await Promise.all(regs.map((reg) => reg.unregister()))
    await clearSiteCaches()
  } catch { /* igual se recarga */ }
  // Cache-bust de navegación: en PWA iOS reload() puede reabrir el shell viejo.
  const next = new URL(location.href)
  next.searchParams.set('_up', String(Date.now()))
  location.replace(next.href)
}

function watchRegistration(registration) {
  if (!registration || registration.__getfitWatch) return
  registration.__getfitWatch = true
  if (registration.waiting) noteUpdate(registration.waiting)
  registration.addEventListener('updatefound', () => {
    const installing = registration.installing
    if (!installing) return
    installing.addEventListener('statechange', () => {
      if (installing.state === 'installed') noteUpdate(installing)
      if (installing.state === 'activated' && !sessionState) {
        // Solo recargar si la red trae otro CACHE; si no, era ruido de iOS.
        void (async () => {
          const remote = await remoteCacheName().catch(() => null)
          if (remoteIsNewer(remote, CACHE_NAME)) location.reload()
        })()
      }
    })
  })
}

async function remoteCacheName() {
  const response = await fetch(`./sw.js?t=${Date.now()}`, {
    cache: 'no-store',
    headers: { 'Cache-Control': 'no-cache' },
  })
  if (!response.ok) return null
  return parseCacheName(await response.text())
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
      try {
        await withTimeout(registration.update(), 4000, 'sw-update')
      } catch { /* iOS PWA: update() cuelga; seguimos con comparación de CACHE */ }
      await waitInstalled
      if (registration.waiting) updateWorker = registration.waiting
    }
    // Fuente de verdad: literal CACHE de la red vs el de esta página.
    return offerUpdateIfRemoteNewer()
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
    navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then((registration) => {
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

function paintFuerzaDone(button) {
  if (!button) return
  const follow = cardioFollowsStrength()
  const label = follow ? 'Seguir con cardio' : 'Ir al resumen'
  const icon = follow ? 'i-runner' : 'i-check'
  const sig = `${icon}|${label}`
  if (button.dataset.sig === sig) return
  button.dataset.sig = sig
  button.replaceChildren(svgIcon(icon), document.createTextNode(label))
}

function renderStrength() {
  const host = el('fuerza-list')
  if (!host) return
  if (!live.strength) {
    live.strength = strengthStateForSession(sessionState?.planSnapshot || store.getPlan())
  }
  if (spoterOn()) ensureLiveSpoter()
  ensureStrengthFocus()
  const who = whoseTurn()
  const whoState = stateOf(who) || live.strength
  const whoStart = (spoterOn() && who !== activeUserId) ? (live.bro?.startIndex ?? 0) : 0
  const pendingWho = personExerciseIndex(whoState, whoStart)
  const exercises = whoState.exercises
  const total = exercises.length
  const index = (spoterOn() && who !== activeUserId)
    ? (pendingWho < 0 ? Math.max(0, total - 1) : pendingWho)
    : Math.min(Math.max(0, live.focusIndex), Math.max(0, total - 1))
  const exercise = exercises[index]
  const ownerPending = personExerciseIndex(live.strength, 0)
  const followCardio = cardioFollowsStrength()
  setText(
    el('fuerza-progress'),
    spoterPeopleDone()
      ? (followCardio ? 'Listo · seguir con cardio' : 'Listo · ir al resumen')
      : `Ejercicio ${index + 1} de ${total}`,
  )
  const doneBtn = el('fuerza-done')
  if (doneBtn) {
    doneBtn.hidden = ownerPending >= 0
    paintFuerzaDone(doneBtn)
  }
  host.replaceChildren()
  paintSpoterAdd()
  if (!exercise) return
  const label = document.createElement('p')
  label.className = 'eyebrow block-label'
  label.textContent = exercise.group === 'upper'
    ? 'Tren superior'
    : `Tren inferior · semana ${whoState.legsWeek ?? live.strength.legsWeek}`
  const awaitingPlay = spoterOn() && confirmLocked()
  host.append(label)
  host.append(strengthCard(exercise, {
    focus: true,
    resting: rest.active && !spoterOn(),
    awaiting: awaitingPlay,
    who,
  }))
  const follow = exercises[index + 1]
  if (follow && !spoterOn()) {
    const next = document.createElement('p')
    next.className = 'ex-next'
    const tag = document.createElement('span')
    tag.textContent = 'Sigue'
    const name = document.createElement('b')
    name.textContent = follow.name
    next.append(tag, name)
    host.append(next)
  }
  prefetchFocusHelp(exercise)
  paintSpoterBoard()
  if (spoterOn()) ensureSpoterTick()
}

function setMarks(exercise, side) {
  const total = Math.max(0, exercise?.prescribedSets || 0)
  if (!total) return null
  const done = setsDone(exercise, side)
  const row = document.createElement('div')
  row.className = 'marks'
  row.setAttribute('role', 'list')
  row.setAttribute('aria-label', 'Series')
  for (let i = 1; i <= total; i += 1) {
    const mark = document.createElement('div')
    const state = i <= done ? 'hecha' : i === done + 1 ? 'actual' : 'por hacer'
    mark.className = i <= done ? 'mark ok' : i === done + 1 ? 'mark now' : 'mark'
    mark.setAttribute('role', 'listitem')
    mark.setAttribute('aria-label', `Serie ${i} ${state}`)
    mark.textContent = String(i)
    row.append(mark)
  }
  return row
}

function strengthCard(exercise, options = {}) {
  const resting = Boolean(options.resting)
  const awaiting = Boolean(options.awaiting)
  const locked = resting || awaiting
  const who = options.who || activeUserId
  const article = document.createElement('article')
  article.className = exercise.omitted ? 'ex card omitted' : 'ex card'
  if (options.focus) article.classList.add('focus')
  if (resting) article.classList.add('is-resting')
  if (awaiting) article.classList.add('is-await')
  article.dataset.ex = exercise.id
  article.dataset.who = who || ''
  if (spoterOn() && who) {
    const turn = document.createElement('p')
    turn.className = 'eyebrow'
    turn.textContent = `Turno de ${profileName(who)}`
    article.append(turn)
  }
  const title = document.createElement('div')
  title.className = 'ex-title'
  const phase = document.createElement('div')
  phase.className = 'phase-row'
  const chip = document.createElement('span')
  chip.className = 'chip lg e7'
  chip.setAttribute('role', 'img')
  chip.setAttribute('aria-label', 'Esfuerzo 7 de 10, fuerte')
  chip.textContent = '7'
  const h2 = document.createElement('h2')
  h2.textContent = exercise.name
  const copy = document.createElement('div')
  copy.className = 'phase-copy'
  copy.append(h2)
  phase.append(chip, copy)
  const help = document.createElement('button')
  help.type = 'button'
  help.className = 'help-q'
  help.dataset.exHelp = exercise.id
  help.dataset.tip = HELP_TIP
  help.setAttribute('aria-label', HELP_TIP)
  help.title = HELP_TIP
  help.textContent = '?'
  title.append(phase, help)
  article.append(title)
  if (exercise.variants.length > 1) {
    const seg = document.createElement('div')
    seg.className = 'seg'
    seg.setAttribute('role', 'radiogroup')
    seg.setAttribute('aria-label', `Variante de ${exercise.name}`)
    for (const variant of exercise.variants) {
      const lab = document.createElement('label')
      const input = document.createElement('input')
      input.type = 'radio'
      input.name = `v-${exercise.id}`
      input.value = variant
      input.checked = exercise.variant === variant
      input.disabled = locked
      input.addEventListener('change', () => {
        if (!input.checked) return
        setStateOf(who, setVariant(stateOf(who), exercise.id, variant))
        writeLive()
        renderStrength()
      })
      lab.append(input, document.createTextNode(variantLabel(variant)))
      seg.append(lab)
    }
    article.append(seg)
  }
  const tech = document.createElement('p')
  tech.className = 'tech'
  tech.textContent = exercise.cue
  article.append(tech)
  const omitFlag = document.createElement('p')
  omitFlag.className = 'omit-flag'
  omitFlag.textContent = 'Ejercicio omitido'
  article.append(omitFlag)
  const body = document.createElement('div')
  body.className = 'ex-body'
  if (exercise.side === 'LR') {
    body.append(sideStepper(exercise, 'L', 'Izquierda', locked, who))
    body.append(sideStepper(exercise, 'R', 'Derecha', locked, who))
  } else {
    const done = setsDone(exercise)
    const marks = setMarks(exercise)
    if (marks) body.append(marks)
    const meta = document.createElement('p')
    meta.className = 'ex-meta'
    const reps = `${exercise.repsMin}${exercise.repsMax !== exercise.repsMin ? `–${exercise.repsMax}` : ''}`
    meta.textContent = `Serie ${Math.min(done + 1, exercise.prescribedSets)} de ${exercise.prescribedSets} · ${reps} reps · descanso ${formatClock(exercise.restSec || 90)}`
    body.append(meta)
    body.append(repStepper(exercise, null, locked, who))
    if (exercise.variant === 'negative') {
      const field = document.createElement('div')
      field.className = 'field'
      const lab = document.createElement('label')
      const fid = `ecc-${exercise.id}`
      lab.htmlFor = fid
      lab.textContent = 'Segundos de bajada (opcional)'
      const input = document.createElement('input')
      input.className = 'input num'
      input.id = fid
      input.inputMode = 'numeric'
      lockEditAssist(input)
      input.disabled = locked
      input.value = exercise.currentEccentricsSec != null ? String(exercise.currentEccentricsSec) : ''
      input.addEventListener('change', () => {
        const n = Number(input.value)
        setStateOf(who, setEccentrics(stateOf(who), exercise.id, Number.isFinite(n) ? n : 0))
        writeLive()
      })
      field.append(lab, input)
      body.append(field)
    }
    if (!isExerciseComplete(exercise)) {
      if (spoterOn() && locked) {
        const tip = document.createElement('p')
        tip.className = 'muted spoter-confirm-tip'
        const target = playTargetId()
        const nextUp = nextSpoterId()
        const nextLeft = nextUp ? restLeftMs(nextUp) : 0
        if (target) tip.textContent = `Tocá ▶ en el tablero de ${profileName(target)} para iniciar la serie`
        else if (nextUp && nextLeft > 0) {
          tip.textContent = `Sigue ${profileName(nextUp)} · descanso ${formatClock(Math.ceil(nextLeft / 1000))}`
        } else if (restLeftMs(who) > 0) tip.textContent = `Descanso de ${profileName(who)}…`
        else tip.textContent = 'Esperá el turno en el tablero'
        body.append(tip)
      }
      const confirm = document.createElement('button')
      confirm.type = 'button'
      confirm.className = 'btn primary xl block'
      confirm.textContent = spoterOn() && who
        ? `Confirmar · ${profileName(who)}`
        : 'Terminé la serie'
      confirm.disabled = confirmLocked() || locked
      confirm.addEventListener('click', () => {
        if (spoterOn()) {
          const actor = live.spoter?.focusId
          if (!confirmSpoterSet(exercise, undefined)) {
            renderStrength()
            return
          }
          if (actor === activeUserId) {
            const fresh = live.strength.exercises.find((item) => item.id === exercise.id)
            onStrengthSetConfirmed(fresh)
          } else {
            renderStrength()
          }
          return
        }
        setStateOf(who, confirmSet(stateOf(who), exercise.id, undefined, clockForSet()))
        writeLive()
        const fresh = stateOf(who).exercises.find((item) => item.id === exercise.id)
        onStrengthSetConfirmed(fresh)
        renderStrength()
      })
      body.append(confirm)
    }
  }
  body.append(setsList(exercise, locked, who))
  article.append(body)
  const omit = document.createElement('button')
  omit.type = 'button'
  omit.className = 'btn ghost block'
  omit.textContent = exercise.omitted ? 'Deshacer omitir' : 'Omitir'
  omit.disabled = omitLocked() || locked
  omit.addEventListener('click', () => {
    setStateOf(who, omitExercise(stateOf(who), exercise.id))
    if (who === activeUserId) ensureStrengthFocus()
    writeLive()
    if (spoterPeopleDone()) {
      finishStrengthOrOpenSummary()
      return
    }
    renderStrength()
  })
  article.append(omit)
  return article
}

function sideStepper(exercise, side, title, locked = false, who = null) {
  const wrap = document.createElement('div')
  const done = setsDone(exercise, side)
  const complete = done >= exercise.prescribedSets
  const marks = setMarks(exercise, side)
  const meta = document.createElement('p')
  meta.className = 'ex-meta'
  meta.textContent = `${title} · serie ${Math.min(done + 1, exercise.prescribedSets)} de ${exercise.prescribedSets} · ${exercise.repsMin} reps`
  wrap.append(meta)
  if (marks) wrap.append(marks)
  wrap.append(repStepper(exercise, side, locked, who))
  if (!complete) {
    if (spoterOn() && locked) {
      const tip = document.createElement('p')
      tip.className = 'muted spoter-confirm-tip'
      const target = playTargetId()
      const nextUp = nextSpoterId()
      const nextLeft = nextUp ? restLeftMs(nextUp) : 0
      if (target) tip.textContent = `Tocá ▶ en el tablero de ${profileName(target)} para iniciar la serie`
      else if (nextUp && nextLeft > 0) {
        tip.textContent = `Sigue ${profileName(nextUp)} · descanso ${formatClock(Math.ceil(nextLeft / 1000))}`
      } else if (restLeftMs(who) > 0) tip.textContent = `Descanso de ${profileName(who)}…`
      else tip.textContent = 'Esperá el turno en el tablero'
      wrap.append(tip)
    }
    const confirm = document.createElement('button')
    confirm.type = 'button'
    confirm.className = 'btn primary xl block'
    confirm.textContent = spoterOn() && who
      ? `Confirmar · ${profileName(who)}`
      : `Terminé ${title.toLowerCase()}`
    confirm.disabled = confirmLocked() || locked
    confirm.addEventListener('click', () => {
      if (spoterOn()) {
        const actor = live.spoter?.focusId
        if (!confirmSpoterSet(exercise, side)) {
          renderStrength()
          return
        }
        if (actor === activeUserId) {
          const fresh = live.strength.exercises.find((item) => item.id === exercise.id)
          onStrengthSetConfirmed(fresh)
        } else {
          renderStrength()
        }
        return
      }
      setStateOf(who, confirmSet(stateOf(who), exercise.id, side, clockForSet()))
      writeLive()
      const fresh = stateOf(who).exercises.find((item) => item.id === exercise.id)
      onStrengthSetConfirmed(fresh)
      renderStrength()
    })
    wrap.append(confirm)
  }
  return wrap
}

function repStepper(exercise, side, resting = false, who = null) {
  const row = document.createElement('div')
  row.className = 'rep-stepper'
  const minus = document.createElement('button')
  minus.type = 'button'
  minus.className = 'icon-btn'
  minus.textContent = '−'
  minus.disabled = resting
  minus.setAttribute('aria-label', 'Quitar una repetición')
  const value = document.createElement('span')
  value.className = 'rep num'
  const figure = document.createElement('span')
  figure.textContent = String(side === 'L' ? exercise.currentRepsL : side === 'R' ? exercise.currentRepsR : exercise.currentReps)
  const cap = document.createElement('small')
  cap.textContent = 'reps'
  value.append(figure, cap)
  const plus = document.createElement('button')
  plus.type = 'button'
  plus.className = 'icon-btn'
  plus.textContent = '+'
  plus.disabled = resting
  plus.setAttribute('aria-label', 'Sumar una repetición')
  minus.addEventListener('click', () => {
    setStateOf(who, bumpReps(stateOf(who), exercise.id, -1, side))
    writeLive()
    renderStrength()
  })
  plus.addEventListener('click', () => {
    setStateOf(who, bumpReps(stateOf(who), exercise.id, 1, side))
    writeLive()
    renderStrength()
  })
  row.append(minus, value, plus)
  return row
}

function setsList(exercise, resting = false, who = null) {
  const list = document.createElement('ul')
  list.className = 'sets'
  list.setAttribute('aria-label', 'Series ya contadas')
  for (const set of exercise.sets) {
    const li = document.createElement('li')
    const label = document.createElement('span')
    label.className = 'set-label'
    const side = set.side === 'L' ? 'Izq · ' : set.side === 'R' ? 'Der · ' : ''
    const variant = variantLabel(set.variant)
    label.textContent = variant
      ? `${side}Serie ${set.setIndex} · ${variant}`
      : `${side}Serie ${set.setIndex}`
    const input = document.createElement('input')
    input.className = 'num'
    input.inputMode = 'numeric'
    lockEditAssist(input)
    input.disabled = resting
    input.value = String(set.reps)
    input.setAttribute('aria-label', `Repeticiones serie ${set.setIndex}`)
    input.addEventListener('change', () => {
      setStateOf(who, editSet(stateOf(who), exercise.id, set.setIndex, { reps: Number(input.value) }))
      writeLive()
      renderStrength()
    })
    li.append(label, input)
    list.append(li)
  }
  if (exercise.sets.length > 0) {
    const undo = document.createElement('button')
    undo.type = 'button'
    undo.className = 'btn ghost block'
    undo.textContent = 'Deshacer última serie'
    undo.disabled = resting
    undo.addEventListener('click', () => {
      setStateOf(who, undoLastSet(stateOf(who), exercise.id))
      writeLive()
      renderStrength()
    })
    list.after?.()
    const wrap = document.createElement('div')
    wrap.append(list, undo)
    return wrap
  }
  return list
}

function hintForSuggest(row) {
  return {
    level: row.level ?? row.levelId,
    feel: row.feel,
    discomfort: row.discomfort,
    mode: row.mode ?? row.cardio?.mode,
  }
}

function sessionIsStrengthOnly(row) {
  return row?.mode === 'strength-only' || row?.cardio?.mode === 'strength-only'
}

function strengthLabel(row, exerciseId, extras = {}) {
  return exerciseDisplayName(exerciseId, {
    planSnapshot: row?.planSnapshot,
    extras: {
      legsWeek: extras.legsWeek ?? row?.legsWeek ?? row?.planSnapshot?.legsWeek,
      group: extras.group,
    },
    itemName: extras.itemName,
    routines: extras.routines ?? store.list(),
  })
}

function strengthSetRowsHtml(items, sourceState, cardio) {
  if (!items.length) return '<div class="row"><span>Sin series</span><b>—</b></div>'
  return items.map((item) => {
    const liveEx = sourceState?.exercises?.find((ex) => ex.id === item.exerciseId)
    const name = strengthLabel(cardio, item.exerciseId, {
      group: liveEx?.group,
      legsWeek: sourceState?.legsWeek ?? cardio.planSnapshot?.legsWeek,
      itemName: liveEx?.name ?? item.name,
    })
    if (item.omitted && item.sets.length === 0) return `<div class="row"><span>${name}</span><b>Omitido</b></div>`
    const parts = item.sets.map((set) => {
      const side = set.side ? `${set.side} ` : ''
      const setMs = Number.isFinite(set.startedAt) && Number.isFinite(set.endedAt)
        ? set.endedAt - set.startedAt
        : null
      const restMs = set.rest && Number.isFinite(set.rest.startedAt) && Number.isFinite(set.rest.endedAt)
        ? set.rest.endedAt - set.rest.startedAt
        : null
      const setClock = setMs != null ? ` · ${formatClock(Math.floor(setMs / 1000))}` : ''
      const restClock = restMs != null ? ` descanso ${formatClock(Math.floor(restMs / 1000))}` : ''
      return `${side}${set.reps}${setClock}${restClock}`
    }).join(', ')
    const variant = variantLabel(item.variant)
    const title = name && variant ? `${name} · ${variant}` : (name || variant)
    return `<div class="row"><span>${title}</span><b>${parts || '—'}</b></div>`
  }).join('')
}

function paintBroSaveButton() {
  const broSave = el('spoter-bro-save')
  if (!broSave) return
  const cfg = readSpoter()
  if (!cfg.broCanSave) {
    broSave.hidden = true
    return
  }
  broSave.hidden = false
  const name = profileName(cfg.broId)
  if (live.broSavedId) {
    broSave.disabled = true
    broSave.textContent = `Guardado en ${name}`
    return
  }
  broSave.disabled = false
  broSave.textContent = `Guardar turno de ${name}`
}

function saveSpoterSession() {
  const cfg = readSpoter()
  if (live.broSavedId) {
    paintBroSaveButton()
    return true
  }
  const broId = resolveSpoterSaveBroId({
    cfg,
    bro: live.bro,
    users: listUsers(localStorage),
  })
  if (!broId) return false
  const broStartedAt = live.order === 'strength-first' && Number.isFinite(live.strengthStartedAt)
    ? live.strengthStartedAt
    : (sessionState?.startedAt ?? live.strengthStartedAt)
  const payload = broSessionPayload({
    bro: live.bro,
    planSnapshot: sessionState?.planSnapshot,
    startedAt: broStartedAt,
    endedAt: Date.now(),
    marks: collectSpoterMarks(),
  })
  if (!payload) return false
  const saved = persistHistory(localStorage, payload, spaceKeys(broId))
  live.broSavedId = saved?.id || broId
  writeLive()
  paintBroSaveButton()
  return true
}

function renderSummary() {
  fillSummaryResult()
  const cardio = sessionState || {}
  const strength = countedStrength(live.strength)
  const feel = document.querySelector('input[name="feel"]:checked')?.value || 'comfortable'
  const hurt = document.querySelector('input[name="hurt"]:checked')?.value === 'yes'
  const sessions = listSessions(localStorage, activeKeys)
  const levelId = cardio.planSnapshot?.levelId || store.getSettings().activeLevelId
  const strengthOnly = sessionIsStrengthOnly(cardio)
  const suggestion = suggestNext({
    level: levelId,
    recentSessions: [
      ...sessions.map(hintForSuggest),
      hintForSuggest({ ...cardio, level: levelId, feel, discomfort: hurt }),
    ],
  })
  if (strengthOnly) {
    setText(el('summary-next-title'), 'Fuerza')
    setText(el('summary-next-copy'), 'Esta salida no cuenta para subir el nivel de trote.')
  } else if (suggestion.action === 'offer-level') {
    setText(el('summary-next-title'), `Ofrecer nivel ${suggestion.level}`)
    setText(el('summary-next-copy'), 'No se aplica solo. Las piernas siguen en semana 1.')
  } else if (hurt || feel === 'too_hard') {
    setText(el('summary-next-title'), 'Repetir este nivel')
    setText(el('summary-next-copy'), 'Con molestias o demasiado esfuerzo no se ofrece subida.')
  } else {
    setText(el('summary-next-title'), 'Repetir este nivel')
    setText(el('summary-next-copy'), 'Hace falta otra salida cómoda y sin molestias. No se aplica solo.')
  }
  const host = el('summary-body')
  host.replaceChildren()
  if (!strengthOnly) {
    const cardioCard = document.createElement('div')
    cardioCard.className = 'summary-card card'
    const jog = formatClock(Math.floor((cardio.actualJogMs || 0) / 1000))
    const status = cardio.arrivedAt ? 'Adaptada' : cardio.mode === 'walk-only' ? 'Solo caminata' : 'Completa'
    cardioCard.innerHTML = `<div class="sess-head"><span class="sess-name">Cardio</span><span class="badge">${status}</span></div>
    <div class="rows"><div class="row"><span>Trote real</span><b class="num">${jog}</b></div>
    <div class="row"><span>Nivel usado</span><b>${levelId}</b></div></div>`
    host.append(cardioCard)
  }
  const gaps = live.gapsRun || []
  if (gaps.length > 0) {
    const gapCard = document.createElement('div')
    gapCard.className = 'summary-card card'
    const gapRows = gaps.map((gap) => {
      const ms = (Number.isFinite(gap.endedAt) && Number.isFinite(gap.startedAt))
        ? gap.endedAt - gap.startedAt
        : 0
      return `<div class="row"><span>${gap.label || 'Traslado'}</span><b class="num">${formatClock(Math.floor(ms / 1000))}</b></div>`
    }).join('')
    gapCard.innerHTML = `<div class="sess-head"><span class="sess-name">Tramos</span></div><div class="rows">${gapRows}</div>`
    host.append(gapCard)
  }
  const forceCard = document.createElement('div')
  forceCard.className = 'summary-card card'
  const rows = strengthSetRowsHtml(strength, live.strength, cardio)
  forceCard.innerHTML = `<div class="sess-head"><span class="sess-name">Fuerza</span></div><div class="rows">${rows}</div>`
  host.append(forceCard)
  const cfg = readSpoter()
  const sumBox = el('sum-spoter')
  const sumBody = el('sum-spoter-body')
  const broStrength = countedStrength(live.bro?.state)
  if (sumBox) {
    const marks = collectSpoterMarks()
    const show = cfg.on && (marks.length > 0 || broStrength.length > 0)
    sumBox.hidden = !show
    if (show && sumBody) {
      const [ownerId, broId] = spoterPairIds()
      const sumKind = (who, kind) => marks.filter((mark) => mark.who === who && mark.kind === kind).reduce((a, m) => a + m.sec, 0)
      const broRows = strengthSetRowsHtml(broStrength, live.bro?.state, cardio)
      const note = cfg.broCanSave
        ? ''
        : '<div class="row"><span>No se guardan: activá Guardar en Rutina › Partner</span><b></b></div>'
      sumBody.innerHTML = `<div class="sess-head"><span class="sess-name">Partner · ${profileName(broId)}</span></div>
        <div class="rows">
          <div class="row"><span></span><b class="num">${formatClock(sumKind(ownerId, 'set'))}</b></div>
          <div class="row"><span></span><b class="num">${formatClock(sumKind(broId, 'set'))}</b></div>
          <div class="row"><span>Tiempo muerto</span><b class="num">${formatClock(sumKind('dead', 'dead'))}</b></div>
          ${broRows}
          ${note}
        </div>`
      const [ownerLabel, partnerLabel] = sumBody.querySelectorAll('.row span')
      ownerLabel.textContent = `${profileName(ownerId)} · series`
      partnerLabel.textContent = `${profileName(broId)} · series`
    }
  }
  paintBroSaveButton()
}

function saveCurrentSession() {
  if (!sessionState) return
  const cfg = readSpoter()
  if (cfg.broCanSave && !live.broSavedId) saveSpoterSession()
  const feel = document.querySelector('input[name="feel"]:checked')?.value || 'comfortable'
  const hurt = document.querySelector('input[name="hurt"]:checked')?.value === 'yes'
  const strengthFirstDone = live.order === 'strength-first' && Number.isFinite(live.strengthEndedAt)
  const journeyStart = strengthFirstDone && Number.isFinite(live.strengthStartedAt)
    ? live.strengthStartedAt
    : sessionState.startedAt
  persistHistory(localStorage, {
    startedAt: journeyStart,
    endedAt: Date.now(),
    pausedTotalMs: sessionState.pausedTotalMs,
    skippedMs: sessionState.skippedMs,
    planSnapshot: sessionState.planSnapshot,
    levelId: sessionState.planSnapshot?.levelId,
    legsWeek: sessionState.planSnapshot?.legsWeek,
    cardio: {
      mode: sessionState.mode,
      actualJogMs: sessionState.actualJogMs,
      arrivedAt: sessionState.arrivedAt,
      jogEstimated: sessionState.jogEstimated,
    },
    strength: countedStrength(live.strength),
    strengthStartedAt: live.strengthStartedAt,
    ...(strengthFirstDone ? { strengthEndedAt: live.strengthEndedAt } : {}),
    ...(strengthFirstDone && Number.isFinite(sessionState.startedAt)
      ? { cardioStartedAt: sessionState.startedAt }
      : {}),
    ...(strengthFirstDone ? { order: 'strength-first' } : {}),
    gapsRun: live.gapsRun || [],
    spoterMarks: collectSpoterMarks(),
    feel,
    discomfort: hurt,
    discomfortNote: el('hurt-note')?.value || undefined,
    status: sessionState.mode === 'strength-only'
      ? 'complete'
      : sessionState.arrivedAt ? 'adapted' : sessionState.mode === 'walk-only' ? 'walk-only' : 'complete',
    ...(typeof sessionState.plannedFor === 'string' ? { plannedFor: sessionState.plannedFor } : {}),
  }, activeKeys)
  abortSession()
}

function outingMs(row) {
  return sessionDateMs(row)
}

function plannedForNote(row) {
  const plannedFor = row?.plannedFor
  if (typeof plannedFor !== 'string' || !Number.isFinite(Date.parse(plannedFor))) return null
  const startMs = outingMs(row)
  if (!Number.isFinite(startMs)) return null
  const startIso = new Date(startMs).toISOString()
  const shifted = Math.abs(Date.parse(plannedFor) - startMs) >= 60 * 60 * 1000
  const otherDay = localYmd(plannedFor) !== localYmd(startIso)
  if (!shifted && !otherDay) return null
  return { plannedFor, startIso }
}

function addYmdKey(key, delta) {
  const [y, m, d] = String(key).split('-').map(Number)
  const utc = new Date(Date.UTC(y, m - 1, d + delta))
  return `${utc.getUTCFullYear()}-${String(utc.getUTCMonth() + 1).padStart(2, '0')}-${String(utc.getUTCDate()).padStart(2, '0')}`
}

function ymdParts(key) {
  const [y, m, d] = String(key).split('-').map(Number)
  return { y, m, d }
}

function mondayIndexYmd(key) {
  const { y, m, d } = ymdParts(key)
  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7
}

function sessionsInHistoryRange(sessions, grain, anchor) {
  const { start, end } = rangeBounds(grain, anchor)
  return sessions.filter((row) => {
    const ts = outingMs(row)
    return ts != null && ts >= start && ts < end
  })
}

function formatRangeLabel(grain, start, end) {
  const from = localYmd(new Date(start).toISOString())
  const to = localYmd(new Date(end - 1).toISOString())
  const a = ymdParts(from)
  const b = ymdParts(to)
  if (grain === 'day') {
    if (from === localYmd(new Date().toISOString())) return 'Hoy'
    return `${DOW_SHORT[mondayIndexYmd(from)]} ${a.d} ${MONTHS_SHORT[a.m - 1]}`
  }
  if (grain === 'week') {
    if (a.m === b.m) return `${a.d}–${b.d} ${MONTHS_SHORT[b.m - 1]}`
    return `${a.d} ${MONTHS_SHORT[a.m - 1]} – ${b.d} ${MONTHS_SHORT[b.m - 1]}`
  }
  if (grain === 'month') return `${MONTHS_SHORT[a.m - 1]} ${a.y}`
  return String(a.y)
}

function outingTitle(row) {
  if (sessionIsStrengthOnly(row)) return 'Fuerza'
  if (row.status === 'walk-only' || row.cardio?.mode === 'walk-only') return 'Solo caminata'
  const level = row.levelId ?? row.level
  return level != null ? `Nivel ${level}` : 'Jornada'
}

function outingDurationSec(row) {
  if (Number.isFinite(row.startedAt) && Number.isFinite(row.endedAt)) {
    return Math.max(0, Math.floor((row.endedAt - row.startedAt) / 1000))
  }
  return Math.floor((row.cardio?.actualJogMs || 0) / 1000)
}

function shiftHistoryAnchor(dir) {
  historyFocus = null
  const grain = store.getSettings().historyGrain
  const { start, end } = rangeBounds(grain, histAnchorMs)
  histAnchorMs = dir < 0 ? start - 1 : end
  renderHistory()
}

function cycleHistoryGrain() {
  historyFocus = null
  const cur = store.getSettings().historyGrain
  const index = HIST_GRAINS.indexOf(cur)
  const next = HIST_GRAINS[(index < 0 ? 0 : index + 1) % HIST_GRAINS.length]
  store.saveSettings({ historyGrain: next })
  renderHistory()
}

function paintHistCal(grain, range, counts, focusKey, intensity = {}) {
  const host = el('hist-cal')
  if (!host) return
  const todayKey = localYmd(new Date().toISOString())
  if (grain === 'day') {
    host.hidden = true
    host.replaceChildren()
    return
  }
  host.hidden = false
  if (grain === 'year') {
    const startKey = localYmd(new Date(range.start).toISOString())
    const year = ymdParts(startKey).y
    const byMonth = Array.from({ length: 12 }, () => 0)
    const monthSec = Array.from({ length: 12 }, () => 0)
    const monthEffort = Array.from({ length: 12 }, () => 0)
    for (const [key, n] of Object.entries(counts)) {
      if (!key.startsWith(`${year}-`)) continue
      const index = Number(key.slice(5, 7)) - 1
      byMonth[index] += n
      const info = intensity[key]
      if (info?.sec) monthSec[index] += info.sec
      if (info?.effort) monthEffort[index] = Math.max(monthEffort[index], info.effort)
    }
    const maxMonth = Math.max(1, ...monthSec)
    const wrap = document.createElement('div')
    wrap.className = 'cal-year'
    MONTHS_SHORT.forEach((name, i) => {
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'cal-month-card'
      btn.setAttribute('aria-pressed', ymdParts(focusKey).m === i + 1 ? 'true' : 'false')
      const ratio = monthSec[i] ? Math.max(0.28, monthSec[i] / maxMonth) : 0
      const meter = ratio
        ? `<span class="cal-meter" aria-hidden="true"><i class="e${clampEffort(monthEffort[i] || 2)}" style="width:${Math.round(ratio * 100)}%;height:100%"></i></span>`
        : ''
      btn.innerHTML = `<b>${name}</b>${meter}<small>${byMonth[i] ? `${byMonth[i]} salida${byMonth[i] === 1 ? '' : 's'}` : '—'}</small>`
      btn.addEventListener('click', () => {
        historyFocus = null
        histAnchorMs = Date.parse(zonedIso(year, i + 1, 15, 12, 0))
        renderHistory()
      })
      wrap.append(btn)
    })
    host.replaceChildren(wrap)
    return
  }
  const startKey = localYmd(new Date(range.start).toISOString())
  const parts = ymdParts(startKey)
  const month = parts.m
  let cellCount = 7
  let gridStart = startKey
  if (grain === 'month') {
    const first = `${parts.y}-${String(month).padStart(2, '0')}-01`
    const offset = mondayIndexYmd(first)
    const days = new Date(Date.UTC(parts.y, month, 0)).getUTCDate()
    cellCount = Math.ceil((offset + days) / 7) * 7
    gridStart = addYmdKey(first, -offset)
  }
  const maxSec = Math.max(1, ...Object.values(intensity).map((info) => info?.sec || 0))
  const weekdays = document.createElement('div')
  weekdays.className = 'cal-weekdays'
  weekdays.innerHTML = DOW_SHORT.map((d) => `<span>${d}</span>`).join('')
  const grid = document.createElement('div')
  grid.className = 'cal-grid'
  if (grain === 'month') grid.dataset.grain = 'month'
  for (let i = 0; i < cellCount; i += 1) {
    const key = addYmdKey(gridStart, i)
    const { y, m, d } = ymdParts(key)
    const n = counts[key] || 0
    const inMonth = grain === 'week' || m === month
    const info = inMonth ? intensity[key] : null
    const ratio = info?.sec > 0 ? Math.max(0.28, info.sec / maxSec) : 0
    const strong = grain === 'month' && inMonth && info?.sec > 0 && info.sec / maxSec >= 0.5
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = `cal-cell${inMonth ? '' : ' muted'}${n ? ' has' : ''}${strong ? ' strong' : ''}${key === todayKey ? ' today' : ''}`
    btn.setAttribute('aria-pressed', key === focusKey ? 'true' : 'false')
    const dow = grain === 'week' ? `<span class="cal-dow">${DOW_SHORT[i % 7]}</span>` : ''
    const meter = grain === 'month' || !ratio
      ? ''
      : `<span class="cal-meter" aria-hidden="true"><i class="e${clampEffort(info.effort || 2)}" style="height:${Math.round(ratio * 100)}%"></i></span>`
    const dot = grain === 'month' || !(n && inMonth) ? '' : '<span class="cal-dot" aria-hidden="true"></span>'
    btn.setAttribute('aria-label', n ? `${d}, ${n} salida${n === 1 ? '' : 's'}` : String(d))
    btn.innerHTML = `${dow}<span class="n num">${d}</span>${meter}${dot}`
    btn.addEventListener('click', () => {
      historyFocus = null
      histAnchorMs = Date.parse(zonedIso(y, m, d, 12, 0))
      renderHistory()
    })
    grid.append(btn)
  }
  host.replaceChildren(...(grain === 'week' ? [grid] : [weekdays, grid]))
}

function syncHistoryFocus() {
  if (!historyFocus) return null
  const session = getSession(localStorage, historyFocus.sessionId, activeKeys)
  const resolved = resolveHistoryFocus(historyFocus, { profileId: activeUserId, session })
  if (!resolved.ok) {
    historyFocus = null
    return null
  }
  return resolved
}

function rememberOutingFocus(row) {
  historyFocus = buildHistoryFocus({
    profileId: activeUserId,
    sessionId: row.id,
    dateMs: sessionDateMs(row),
    filtered: true,
  })
}

function openOuting(sessionId) {
  const row = getSession(localStorage, sessionId, activeKeys)
  if (!row) {
    historyFocus = null
    setHash('#historial')
    return
  }
  rememberOutingFocus(row)
  setHash(`#jornada/${row.id}`)
}

function returnFromOuting() {
  const focused = syncHistoryFocus()
  if (focused?.ok && Number.isFinite(focused.dateMs)) histAnchorMs = focused.dateMs
  setHash('#historial')
}

function renderHistory() {
  const focused = syncHistoryFocus()
  if (focused?.filtered && Number.isFinite(focused.dateMs)) histAnchorMs = focused.dateMs
  const grain = store.getSettings().historyGrain
  const sessions = listSessions(localStorage, activeKeys)
  const range = rangeBounds(grain, histAnchorMs)
  const inRange = sessionsInHistoryRange(sessions, grain, histAnchorMs)
    .slice()
    .sort((a, b) => (outingMs(b) ?? 0) - (outingMs(a) ?? 0))
  const selectedId = focused?.ok ? focused.session.id : null
  const filtered = Boolean(focused?.filtered)
  const listRows = filtered ? inRange.filter((row) => row.id === selectedId) : inRange
  const counts = {}
  const intensity = {}
  for (const row of inRange) {
    const ts = outingMs(row)
    const key = localYmd(new Date(ts).toISOString())
    counts[key] = (counts[key] || 0) + 1
    const segments = effortSegments(row)
    const sec = segmentTotalSec(segments) || outingDurationSec(row)
    const effort = segments.reduce((max, seg) => Math.max(max, seg.effort || 0), 0)
    const cur = intensity[key] || { sec: 0, effort: 0 }
    cur.sec += sec
    cur.effort = Math.max(cur.effort, effort)
    intensity[key] = cur
  }
  const focusKey = localYmd(new Date(histAnchorMs).toISOString())
  const grainBtn = el('hist-grain')
  if (grainBtn) {
    grainBtn.textContent = HIST_GRAIN_LABEL[grain] || grain
    grainBtn.dataset.grain = grain
  }
  const user = listUsers(localStorage).find((row) => row.id === activeUserId)
  setText(el('hist-chip-name'), user?.name || '')
  const av = el('hist-chip-av')
  if (av) av.textContent = avatarLetter(user?.name)
  setText(el('hist-range-label'), formatRangeLabel(grain, range.start, range.end))
  setText(el('hist-range-sub'), `${listRows.length} salida${listRows.length === 1 ? '' : 's'}`)
  paintHistCal(grain, range, counts, focusKey, intensity)
  const label = el('hist-act-label')
  if (label) setText(label, listRows.length ? `${listRows.length} actividad${listRows.length === 1 ? '' : 'es'}` : 'Actividades')
  const clearBtn = el('hist-clear-session')
  if (clearBtn) clearBtn.hidden = !filtered
  const list = el('history-list')
  if (!list) return
  list.replaceChildren()
  if (listRows.length === 0) {
    const empty = document.createElement('div')
    empty.className = 'hist-empty'
    empty.textContent = 'Nada en este recorte. Probá otro periodo.'
    list.append(empty)
    return
  }
  for (const row of listRows) {
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = row.id === selectedId ? 'act-item is-focus' : 'act-item'
    if (row.id === selectedId) btn.setAttribute('aria-current', 'true')
    const ts = outingMs(row)
    const when = ts != null ? formatOuting(new Date(ts).toISOString()) : 'Sesión'
    const dur = formatClock(outingDurationSec(row))
    const strip = effortStripHtml(effortSegments(row), 26)
    btn.innerHTML = `<div><b>${outingTitle(row)}</b><small class="num">${when}</small></div><em class="dur num">${dur}</em>${strip}`
    const note = plannedForNote(row)
    if (note) {
      const small = document.createElement('small')
      small.className = 'plan-note'
      small.textContent = `Retomada · planificada ${formatOuting(note.plannedFor)}`
      btn.querySelector('div')?.append(small)
    }
    btn.addEventListener('click', () => openOuting(row.id))
    list.append(btn)
  }
}

function coverOf(row) {
  const style = COVER_CYCLE.includes(row?.cover?.style) ? row.cover.style : 'foto'
  if (style === 'custom' && typeof row.cover?.dataUrl === 'string') {
    return { style: 'custom', dataUrl: row.cover.dataUrl }
  }
  return { style: style === 'custom' ? 'foto' : style }
}

function applyOutingBanner(row) {
  const banner = el('outing-banner')
  const backdrop = el('outing-backdrop')
  if (!banner) return
  const cover = coverOf(row)
  banner.dataset.style = cover.style
  if (backdrop) backdrop.dataset.style = cover.style
  const customBg = cover.style === 'custom' && cover.dataUrl
    ? `linear-gradient(180deg, rgba(7,9,8,.25), rgba(7,9,8,.55)), url("${cover.dataUrl}")`
    : ''
  if (backdrop) backdrop.style.backgroundImage = ''
  banner.style.backgroundImage = customBg
}

const FEEL_LABEL = {
  comfortable: 'Cómodo',
  ok: 'Justo',
  too_hard: 'Demasiado',
}

const COVER_FRAME_ICON = `<svg class="cover-frame-icon" viewBox="0 0 24 24" aria-hidden="true">
  <rect x="3" y="4" width="18" height="16" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"/>
  <rect x="6" y="7" width="12" height="10" rx="1" fill="none" stroke="currentColor" stroke-width="1.5"/>
  <circle cx="9.2" cy="10.2" r="1.2" fill="currentColor" stroke="none"/>
  <path d="M6.5 15.5 10 12.2l2.2 2.1 2.3-2.8 2.9 4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`

function persistOutingCover(sessionId, cover) {
  const before = getSession(localStorage, sessionId, activeKeys)
  const result = editSession(localStorage, sessionId, { cover }, activeKeys)
  const error = el('outing-cover-error')
  if (!result) {
    if (error) error.textContent = 'No se pudo guardar la portada. Se mantiene la anterior.'
    return false
  }
  const sameStyle = result.cover?.style === cover.style
  const sameCustom = cover.style !== 'custom' || result.cover?.dataUrl === cover.dataUrl
  if (!sameStyle || !sameCustom) {
    if (error) error.textContent = 'No se pudo guardar la portada. Se mantiene la anterior.'
    applyOutingBanner(before || result)
    return false
  }
  if (error) error.textContent = ''
  if (cover.style === 'custom' && cover.dataUrl) lastCustomCover.set(sessionId, cover.dataUrl)
  applyOutingBanner(result)
  return true
}

function cycleOutingCover() {
  if (!openOutingId) return
  const row = getSession(localStorage, openOutingId, activeKeys)
  const current = coverOf(row).style
  const index = COVER_CYCLE_UI.indexOf(current)
  const next = COVER_CYCLE_UI[(index < 0 ? 0 : index + 1) % COVER_CYCLE_UI.length]
  persistOutingCover(openOutingId, { style: next })
}

function openOutingCoverFile() {
  const input = el('outing-cover-file')
  if (!input || !openOutingId) return
  input.value = ''
  input.click()
}

function resizeCoverFile(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      let width = img.naturalWidth || img.width
      let height = img.naturalHeight || img.height
      if (width > COVER_MAX_PX || height > COVER_MAX_PX) {
        if (width >= height) {
          height = Math.max(1, Math.round(height * COVER_MAX_PX / width))
          width = COVER_MAX_PX
        } else {
          width = Math.max(1, Math.round(width * COVER_MAX_PX / height))
          height = COVER_MAX_PX
        }
      }
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext('2d')
      if (!ctx) {
        URL.revokeObjectURL(url)
        reject(new Error('canvas'))
        return
      }
      ctx.drawImage(img, 0, 0, width, height)
      URL.revokeObjectURL(url)
      resolve(canvas.toDataURL('image/jpeg', 0.85))
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('imagen'))
    }
    img.src = url
  })
}

function renderJornada(sessionId) {
  const row = getSession(localStorage, sessionId, activeKeys)
  if (!row) {
    openOutingId = null
    historyFocus = null
    setHash('#historial', true)
    showView('historial')
    renderHistory()
    return
  }
  openOutingId = row.id
  const error = el('outing-cover-error')
  if (error) error.textContent = ''
  applyOutingBanner(row)
  const coverHost = el('outing-cover-strip')
  if (coverHost) coverHost.innerHTML = effortStripHtml(effortSegments(row), 100)
  const summary = buildOutingSummary(row)
  const ts = outingMs(row)
  const when = ts != null ? formatOuting(new Date(ts).toISOString()) : 'Jornada'
  const levelId = row.levelId ?? row.level
  const levelBit = levelId != null && levelId !== '' ? ` · nivel ${levelId}` : ''
  setText(el('outing-eyebrow'), `${when} · ${formatClock(summary.totalSec)}${levelBit}`)
  setText(el('outing-title'), outingTitle(row))
  const planLine = el('outing-plan')
  if (planLine) {
    const note = plannedForNote(row)
    if (note) {
      planLine.hidden = false
      planLine.textContent = `Planificada: ${formatOuting(note.plannedFor)} · Empezó: ${formatOuting(note.startIso)}`
    } else {
      planLine.hidden = true
      planLine.textContent = ''
    }
  }
  const host = el('outing-body')
  if (!host) return
  host.replaceChildren()

  const timeline = buildOutingTimeline(row)
  const partner = buildOutingPartner(row)

  const coverRow = document.createElement('div')
  coverRow.className = 'cover-toolbar'
  const coverBtn = document.createElement('button')
  coverBtn.type = 'button'
  coverBtn.className = 'cover-frame-btn'
  coverBtn.setAttribute('aria-label', 'Cambiar imagen o color de fondo')
  coverBtn.title = 'Cambiar portada'
  coverBtn.innerHTML = `${COVER_FRAME_ICON}<span>Portada</span>`
  coverBtn.addEventListener('click', () => cycleOutingCover())
  const photoBtn = document.createElement('button')
  photoBtn.type = 'button'
  photoBtn.className = 'cover-frame-btn'
  photoBtn.setAttribute('aria-label', 'Elegir foto de portada')
  photoBtn.title = 'Elegir foto'
  photoBtn.textContent = 'Foto'
  photoBtn.addEventListener('click', () => openOutingCoverFile())
  coverRow.append(coverBtn, photoBtn)
  host.append(coverRow)

  const sum = document.createElement('div')
  sum.className = 'outing-stats'
  sum.innerHTML = [
    [formatClock(summary.totalSec), 'Duración'],
    [formatClock(summary.cardioSec), 'Cardio'],
    [formatClock(summary.strengthSec), 'Fuerza'],
    [String(summary.setCount), 'Series'],
    [String(summary.repCount), 'Reps'],
  ].map(([value, label]) => `<div><b class="num">${value}</b><span>${label}</span></div>`).join('')
  host.append(sum)

  const chips = document.createElement('div')
  chips.className = 'outing-chips'
  const feelText = FEEL_LABEL[summary.feel] || summary.feel || '—'
  chips.innerHTML = `
    <span class="outing-chip ok">${feelText}</span>
    <span class="outing-chip ${summary.discomfort ? 'warn' : 'ok'}">${summary.discomfort ? 'Con molestia' : 'Sin molestia'}</span>`
  host.append(chips)
  if (summary.notes.discomfort) {
    const note = document.createElement('p')
    note.className = 'outing-note'
    note.textContent = summary.notes.discomfort
    host.append(note)
  }
  if (summary.notes.recovery) {
    const note = document.createElement('p')
    note.className = 'outing-note'
    note.textContent = summary.notes.recovery
    host.append(note)
  }

  const tlTitle = document.createElement('p')
  tlTitle.className = 'outing-section-title'
  tlTitle.textContent = 'Línea de tiempo'
  host.append(tlTitle)
  const tl = document.createElement('div')
  tl.className = 'outing-timeline'
  const origin = timeline.reduce((min, st) => {
    if (st.startMs == null) return min
    return min == null ? st.startMs : Math.min(min, st.startMs)
  }, null)
  tl.innerHTML = timeline.map((st) => {
    const effort = stageEffort(st)
    const offset = origin != null && st.startMs != null
      ? formatClock(Math.max(0, Math.floor((st.startMs - origin) / 1000)))
      : '—'
    const dur = st.durSec != null ? formatClock(st.durSec) : '—'
    return `<div class="outing-tl-item">
      <span class="when num">${offset}</span>
      <span class="chip sm e${effort}" role="img" aria-label="Esfuerzo ${effort} de 10, ${effortWord(effort)}">${effort}</span>
      <b>${st.label}<em class="num">${dur}</em></b>
    </div>`
  }).join('') || '<p class="muted">Sin etapas con hora</p>'
  host.append(tl)

  if ((row.strength || []).length === 0) {
    const none = document.createElement('p')
    none.className = 'outing-note'
    none.textContent = 'Sin fuerza en esta salida.'
    host.append(none)
  }
  const exTitle = document.createElement('p')
  exTitle.className = 'outing-section-title'
  exTitle.textContent = 'Series'
  if ((row.strength || []).length > 0) host.append(exTitle)

  for (const item of row.strength || []) {
    const card = document.createElement('div')
    const omitted = item.omitted && (!item.sets || item.sets.length === 0)
    card.className = `outing-ex${omitted ? ' omitted' : ''}`
    const name = strengthLabel(row, item.exerciseId, {
      legsWeek: row.legsWeek ?? row.planSnapshot?.legsWeek,
      itemName: item.name,
    })
    if (omitted) {
      card.innerHTML = `<div class="outing-ex-head"><span class="name">${name}</span><span class="variant">Omitido</span></div>`
      host.append(card)
      continue
    }
    const cols = outingSetColumns(item)
    const colCount = 4 + (cols.side ? 1 : 0) + (cols.ecc ? 1 : 0)
    const rows = (item.sets || []).map((set, idx) => {
      const work = setWorkSec(set)
      const rest = setRestSec(set)
      const sideCell = cols.side ? `<td>${set.side || '—'}</td>` : ''
      const eccCell = cols.ecc
        ? `<td class="num">${Number.isFinite(set.eccentricsSec) ? `${set.eccentricsSec} s` : '—'}</td>`
        : ''
      return `<tr class="${set.omitted ? 'omitted' : ''}">
        <td class="num">${set.setIndex ?? idx + 1}</td>
        ${sideCell}
        <td class="num">${set.reps ?? '—'}</td>
        <td class="num">${work != null ? formatClock(work) : '—'}</td>
        <td class="num">${rest != null ? formatClock(rest) : '—'}</td>
        ${eccCell}
      </tr>`
    }).join('')
    const variantText = variantLabel(item.variant)
    const variantSpan = variantText ? `<span class="variant">${variantText}</span>` : ''
    const headSide = cols.side ? '<th>Lado</th>' : ''
    const headEcc = cols.ecc ? '<th>Bajada</th>' : ''
    card.innerHTML = `<div class="outing-ex-head">
        <span class="name">${name}</span>
        ${variantSpan}
      </div>
      <table class="outing-sets">
        <thead>
          <tr><th>#</th>${headSide}<th>Reps</th><th>Tiempo</th><th>Desc.</th>${headEcc}</tr>
        </thead>
        <tbody>${rows || `<tr><td colspan="${colCount}">Sin series</td></tr>`}</tbody>
      </table>`
    host.append(card)
  }

  if (partner.people.length || partner.deadSec > 0) {
    const pTitle = document.createElement('p')
    pTitle.className = 'outing-section-title'
    pTitle.textContent = 'Partner'
    host.append(pTitle)
    const box = document.createElement('div')
    box.className = 'outing-partner'
    box.innerHTML = partner.people.map((p) => {
      const label = listUsers(localStorage).find((u) => u.id === p.who)?.name || p.who
      return `<div class="row"><span>${label}</span><b class="num">${p.sets} series · ${formatClock(p.sec)}</b></div>`
    }).join('') + (partner.deadSec > 0
      ? `<div class="row"><span>Tiempo muerto</span><b class="num">${formatClock(partner.deadSec)}</b></div>`
      : '')
    host.append(box)
  }

  const del = document.createElement('button')
  del.type = 'button'
  del.className = 'btn ghost danger block'
  del.style.marginTop = '24px'
  del.textContent = 'Eliminar jornada'
  del.addEventListener('click', () => openDialog('dlg-outing-delete'))
  host.append(del)
}

function confirmDeleteOuting() {
  const id = openOutingId
  closeModal(el('dlg-outing-delete'))
  if (!id) return
  deleteSession(localStorage, id, activeKeys)
  historyFocus = null
  openOutingId = null
  renderHome()
  if (location.hash === '#historial') {
    showView('historial')
    renderHistory()
    return
  }
  setHash('#historial')
}

function parseScheduleTime(value) {
  const match = String(value || '').match(/^(\d{1,2}):(\d{2})$/)
  if (!match) return { hour: 16, minute: 30 }
  return {
    hour: Math.min(23, Math.max(0, Number(match[1]))),
    minute: Math.min(59, Math.max(0, Number(match[2]))),
  }
}

function fillTimeSelects(value) {
  const hourEl = el('hora-h')
  const minuteEl = el('hora-m')
  if (!hourEl || !minuteEl) return
  if (hourEl.options.length === 0) {
    for (let hour = 0; hour < 24; hour += 1) {
      const opt = document.createElement('option')
      opt.value = String(hour).padStart(2, '0')
      opt.textContent = opt.value
      hourEl.append(opt)
    }
  }
  if (minuteEl.options.length === 0) {
    for (let minute = 0; minute < 60; minute += 5) {
      const opt = document.createElement('option')
      opt.value = String(minute).padStart(2, '0')
      opt.textContent = opt.value
      minuteEl.append(opt)
    }
  }
  const { hour, minute } = parseScheduleTime(value)
  const snapped = Math.round(minute / 5) * 5 % 60
  hourEl.value = String(hour).padStart(2, '0')
  minuteEl.value = String(snapped).padStart(2, '0')
}

function readScheduleTime() {
  const hour = el('hora-h')?.value || '16'
  const minute = el('hora-m')?.value || '30'
  return `${hour.padStart(2, '0')}:${minute.padStart(2, '0')}`
}

function saveScheduleFromUi() {
  const days = [...document.querySelectorAll('input[name="sched-day"]:checked')].map((input) => Number(input.value))
  const time = readScheduleTime()
  store.saveSettings({ scheduleDays: days, scheduleTime: time })
  applyReminderSync()
  if (parseHash().view === 'hoy') renderHome()
}

async function toggleReminders(on) {
  if (on && notificationPermission() !== 'granted' && typeof Notification !== 'undefined') {
    try { await Notification.requestPermission() } catch { /* modo manual */ }
  }
  store.saveSettings({ remindersEnabled: on })
  applyReminderSync()
  renderRutina()
}

function maybeOpenProfileGate() {
  const users = listUsers(localStorage)
  // El activo vive en meta (local). No repreguntar en cada arranque/update;
  // el chip de Historial sigue pudiendo abrir el gate a mano.
  profileGate = users.length > 1 && (!activeUserId || !users.some((user) => user.id === activeUserId))
}

function hideProfileGate() {
  const gate = el('gate')
  if (gate) gate.hidden = true
}

function showProfileGate() {
  syncSessionFab(false)
  el('app').dataset.tabs = '0'
  refreshTabbarClear()
  document.querySelectorAll('.screen').forEach((screen) => {
    screen.hidden = true
  })
  const gate = el('gate')
  if (gate) gate.hidden = false
  renderGate()
}

function setProfileStatus(id, text) {
  const node = el(id)
  if (node) node.textContent = text || ''
}

function avatarLetter(name) {
  const letter = String(name || '').trim().charAt(0)
  return letter ? letter.toUpperCase() : '?'
}

function isDefaultProfile(user) {
  return Boolean(user?.isDefault) && !user?.email
}

function fillProfileSubtitle(small, user, active) {
  small.replaceChildren()
  if (user.email) {
    small.textContent = user.email
    return
  }
  const isDefault = isDefaultProfile(user)
  if (isDefault && active) {
    small.append(document.createTextNode('Default · '))
    const tag = document.createElement('span')
    tag.className = 'profile-active-tag'
    tag.textContent = 'Activo'
    small.append(tag)
    return
  }
  if (isDefault) {
    small.textContent = 'Default'
    return
  }
  if (active) {
    const tag = document.createElement('span')
    tag.className = 'profile-active-tag'
    tag.textContent = 'Activo'
    small.append(tag)
    return
  }
  small.textContent = '\u00a0'
}

function fillProfileList(host, { actions }) {
  if (!host) return
  host.replaceChildren()
  const users = listUsers(localStorage)
  for (const user of users) {
    const active = user.id === activeUserId
    const card = document.createElement('div')
    card.className = active ? 'profile-card is-active' : 'profile-card'
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'profile'
    button.dataset.userSwitch = user.id
    button.setAttribute('aria-pressed', active ? 'true' : 'false')
    const avatar = document.createElement('span')
    avatar.className = 'avatar'
    avatar.dataset.theme = normalizeTheme(user.theme)
    avatar.textContent = avatarLetter(user.name)
    const meta = document.createElement('span')
    meta.className = 'meta'
    const name = document.createElement('b')
    name.textContent = user.name
    const small = document.createElement('small')
    fillProfileSubtitle(small, user, active)
    meta.append(name, small)
    button.append(avatar, meta)
    card.append(button)
    if (actions) {
      const tools = document.createElement('div')
      tools.className = 'profile-actions'
      const rename = document.createElement('button')
      rename.type = 'button'
      rename.className = 'icon-btn'
      rename.dataset.userRename = user.id
      rename.setAttribute('aria-label', `Renombrar ${user.name}`)
      rename.title = 'Renombrar'
      rename.append(svgIcon('i-pencil'))
      const remove = document.createElement('button')
      remove.type = 'button'
      remove.className = 'icon-btn danger'
      remove.dataset.userDelete = user.id
      remove.setAttribute('aria-label', `Borrar ${user.name}`)
      remove.title = 'Borrar'
      remove.append(svgIcon('i-trash'))
      tools.append(rename, remove)
      card.append(tools)
    }
    host.append(card)
  }
}

function renderGate() {
  fillProfileList(el('gate-list'), { actions: false })
}

function renderProfiles() {
  const users = listUsers(localStorage)
  const empty = el('profiles-empty')
  if (empty) empty.hidden = users.length > 0
  fillProfileList(el('profiles-list'), { actions: users.length > 0 })
}

function fillActHost(host, nodes, emptyText) {
  if (!host) return
  host.replaceChildren()
  if (!nodes.length) {
    const empty = document.createElement('div')
    empty.className = 'hist-empty'
    empty.textContent = emptyText || 'Todavía no hay nada acá.'
    host.append(empty)
    return
  }
  host.append(...nodes)
}

function profileLinkItem({ title, subtitle, href, onClick, current }) {
  const node = href ? document.createElement('a') : document.createElement('button')
  if (href) node.href = href
  else node.type = 'button'
  node.className = current ? 'act-item is-focus' : 'act-item'
  const wrap = document.createElement('div')
  const name = document.createElement('b')
  name.textContent = title
  const small = document.createElement('small')
  small.textContent = subtitle
  wrap.append(name, small)
  node.append(wrap, svgIcon('i-chev'))
  node.querySelector('svg')?.classList.add('chev')
  if (onClick) node.addEventListener('click', onClick)
  return node
}

function renderProfileTraining() {
  const recentHost = el('profile-recent')
  if (recentHost) {
    const recent = listSessions(localStorage, activeKeys)
      .slice()
      .sort((a, b) => (sessionDateMs(b) ?? 0) - (sessionDateMs(a) ?? 0))
      .slice(0, 5)
    fillActHost(recentHost, recent.map((row) => {
      const ts = sessionDateMs(row)
      const when = ts != null ? formatOuting(new Date(ts).toISOString()) : 'Sesión'
      return profileLinkItem({
        title: outingTitle(row),
        subtitle: when,
        onClick: () => openOuting(row.id),
      })
    }), 'Todavía no hay sesiones guardadas.')
  }
}

function renderPersonalData() {
  const user = listUsers(localStorage).find((row) => row.id === activeUserId)
  const name = el('profile-name')
  const city = el('profile-city')
  const sex = el('profile-sex')
  if (name) name.value = user?.name || ''
  if (city) city.value = user?.city || ''
  if (sex) sex.value = user?.sex || ''
  setProfileStatus('profile-data-status', '')
}

function renderProfile() {
  renderCuenta()
  renderProfiles()
  const has = hasActiveProfile()
  const training = el('profile-training')
  const personal = el('profile-personal')
  if (training) training.hidden = !has
  if (personal) personal.hidden = !has
  if (has) {
    renderProfileTraining()
    renderPersonalData()
  }
}

function resetPasswordToggles() {
  el('dlg-password')?.querySelectorAll('[data-reveal]').forEach((button) => {
    const input = el(button.getAttribute('data-reveal'))
    if (input) input.type = 'password'
    button.setAttribute('aria-pressed', 'false')
    button.setAttribute('aria-label', 'Mostrar contraseña')
  })
}

function setPasswordDialogStatus(text, error) {
  const node = el('password-status')
  if (!node) return
  node.textContent = text || ''
  if (error && text) node.dataset.error = 'true'
  else delete node.dataset.error
}

function announcePasswordUpdated(message) {
  const perfilVisible = document.querySelector('[data-screen="perfil"]:not([hidden])')
  if (perfilVisible) return
  const node = el('password-announce')
  if (!node) return
  node.textContent = ''
  node.textContent = message
}

function openPasswordDialog() {
  if (!getSignedInUser()) return
  el('password-form')?.reset()
  resetPasswordToggles()
  setPasswordDialogStatus('')
  openDialog('dlg-password')
  el('new-password')?.focus()
}

function openAccountForm(name) {
  if (name === 'password') {
    openPasswordDialog()
    return
  }
  if (name === 'login') {
    getExerciseQuota({ storage: localStorage }).clearPendingKind()
  }
  const forms = {
    login: el('account-login'),
    signup: el('account-signup'),
    recover: el('account-recover'),
  }
  for (const [key, form] of Object.entries(forms)) {
    if (!form) continue
    const open = key === name
    form.hidden = !open
    form.reset()
    if (open) form.querySelector('input')?.focus()
  }
}

function readStoredSession(userId) {
  try {
    const raw = localStorage.getItem(spaceKeys(userId).session)
    if (!raw) return null
    // session.restore espera el string crudo (parsea adentro)
    return session.restore(raw)
  } catch {
    return null
  }
}

function otherBusyProfiles() {
  return listUsers(localStorage).filter((user) => {
    if (!user?.id || user.id === activeUserId) return false
    return Boolean(readStoredSession(user.id))
  })
}

function paintHomeStartCtas() {
  const start = el('start')
  const walk = el('walk-only')
  const stack = start?.closest('.cta-stack') || walk?.closest('.cta-stack')
  const hide = Boolean(sessionState)
  if (stack) stack.hidden = hide
  if (start) start.hidden = hide
  if (walk) walk.hidden = hide
}

function paintResumeCard() {
  const resumeCard = el('resume-card')
  const copy = el('resume-copy')
  const openBtn = el('resume-open')
  paintHomeStartCtas()
  if (!resumeCard) return
  if (!sessionState) {
    resumeCard.hidden = true
    return
  }
  resumeCard.hidden = false
  const paused = sessionState.pausedAt != null
  const elapsedSec = Math.floor(session.elapsed(sessionState, Date.now()) / 1000)
  const clock = formatClock(elapsedSec)
  const routine = currentRoutine()
  let detail = 'Salida en curso'
  if (live.view === 'fuerza') detail = 'En fuerza'
  else if (live.view === 'traslado') detail = 'En traslado'
  else if (live.view === 'resumen') detail = 'En resumen'
  else if (routine) {
    const pos = positionAt(buildTimeline(routine), session.elapsed(sessionState, Date.now()))
    detail = paused ? 'Sesión en pausa' : (headTitle(pos) || phaseWord(pos) || 'En curso')
  } else if (paused) {
    detail = 'Sesión en pausa'
  }
  setText(copy, `${detail} · ${clock}`)
  if (openBtn) {
    openBtn.replaceChildren()
    openBtn.append(svgIcon(sessionFabIcon()), document.createTextNode(sessionFabLabel()))
  }
}

function syncPlayFab() {
  const play = el('tab-play')
  if (!play) return
  const state = currentTrainingState()
  const liveSession = state === 'en-salida'
  play.classList.toggle('is-session', liveSession)
  const label = liveSession
    ? 'Continuar'
    : state === 'sin-rutinas'
      ? 'Crear rutina'
      : state === 'sin-semana'
        ? 'Armar semana'
        : 'Empezar'
  play.setAttribute('aria-label', label)
  play.title = label
  const use = play.querySelector('use')
  const icon = liveSession ? sessionFabIcon() : 'i-play'
  if (use) use.setAttribute('href', `#${icon}`)
}

function paintOtherSessionBanner() {
  const banner = el('other-session-banner')
  const copy = el('other-session-copy')
  if (!banner) return
  const others = otherBusyProfiles()
  if (!others.length || sessionState) {
    banner.hidden = true
    return
  }
  const names = others.map((user) => user.name || user.id).join(', ')
  setText(copy, `${names} tiene una salida en curso. Este perfil no la ve en el historial.`)
  banner.hidden = false
}

function commitActivateProfile(userId, { force = false } = {}) {
  if (userId !== activeUserId) {
    if (force && sessionState) {
      // Deja la sesión del perfil actual en sus claves; solo suelta el estado en memoria.
      stopLoops()
      clearRest()
      try { clearGapClock() } catch { /* ok */ }
      try { clearSpoterTick() } catch { /* ok */ }
      try { clearAudioWatch() } catch { /* ok */ }
      try { cancelAll() } catch { /* ok */ }
      Promise.resolve(releaseWakeLock()).catch(() => {})
      sessionState = null
      live = { strength: null, view: null, scheduledIds: [], focusIndex: 0 }
    }
    const result = setActiveUser(localStorage, userId)
    if (!result.ok) {
      setProfileStatus('profiles-status', result.error)
      setProfileStatus('gate-status', result.error)
      return false
    }
    bindUser(userId)
    live = { strength: null, view: null, scheduledIds: [], focusIndex: 0, ...readLive() }
    const restored = session.restore(readSessionRaw())
    sessionState = restored || null
    setVolume(store.getSettings().volume)
    applyReminderSync()
  }
  profileGate = false
  pendingSwitchUserId = null
  setProfileStatus('profiles-status', '')
  setProfileStatus('gate-status', '')
  const here = parseHash()
  if (here.view !== 'perfil' && here.view !== 'ajustes') setHash('#hoy', true)
  route()
  return true
}

function activateProfile(userId) {
  if (sessionState && userId !== activeUserId) {
    pendingSwitchUserId = userId
    const name = listUsers(localStorage).find((row) => row.id === userId)?.name || userId
    setText(el('dlg-switch-busy-copy'), `Seguir deja la salida acá. Cambiar igual pasa a ${name} y deja la rutina en este perfil.`)
    openDialog('dlg-switch-busy')
    return
  }
  commitActivateProfile(userId)
}

function onCreateProfile(name, { select, statusId, inputId, email, external, theme } = {}) {
  const extras = {}
  if (external) extras.email = email
  if (theme) extras.theme = theme
  const result = createUser(localStorage, name, extras)
  if (!result.ok) {
    setProfileStatus(statusId, result.error)
    return false
  }
  const input = el(inputId)
  if (input) input.value = ''
  setProfileStatus(statusId, '')
  if (select) activateProfile(result.user.id)
  else {
    renderProfiles()
    renderSpoterSettings()
    if (parseHash().view === 'perfil') renderProfile()
  }
  return true
}

function syncProfileCreateKind() {
  const external = document.querySelector('input[name="profile-kind"]:checked')?.value === 'external'
  const wrap = el('profile-create-email-wrap')
  if (wrap) wrap.hidden = !external
  const copy = el('dlg-profile-create-copy')
  if (copy) {
    copy.textContent = external
      ? 'Asocia un usuario real existente con su correo.'
      : 'Queda en este teléfono, sin cuenta de correo.'
  }
  return external
}

function openProfileFromSpoterEmpty() {
  spoterCreatePending = true
  openProfileCreateDialog()
}

function openProfileCreateDialog() {
  const name = el('profile-create-name')
  const email = el('profile-create-email')
  const local = document.querySelector('input[name="profile-kind"][value="local"]')
  if (name) name.value = ''
  if (email) email.value = ''
  if (local) local.checked = true
  setProfileStatus('profile-create-status', '')
  setProfileStatus('profiles-status', '')
  syncProfileCreateKind()
  openDialog('dlg-profile-create')
  queueMicrotask(() => name?.focus())
}

async function confirmProfileCreate() {
  const name = el('profile-create-name')?.value
  const external = syncProfileCreateKind()
  const email = el('profile-create-email')?.value
  let theme
  let note = 'Perfil creado'
  if (external) {
    const hit = await lookupPartnerTheme(email)
    if (hit?.theme) {
      theme = hit.theme
      note = `Perfil creado · acento ${hit.theme}`
    } else {
      note = 'Perfil creado · sin cuenta remota, acento Lima'
    }
  }
  const ok = onCreateProfile(name, {
    select: !hasActiveProfile(),
    statusId: 'profile-create-status',
    inputId: 'profile-create-name',
    external,
    email,
    theme,
  })
  if (!ok) return
  const fromSpoterEmpty = spoterCreatePending
  spoterCreatePending = false
  setProfileStatus('profiles-status', note)
  if (fromSpoterEmpty) openSpoterPick()
  if (!el('dlg-profile-create')?.hidden) closeModal(el('dlg-profile-create'))
}

function onProfileClick(event) {
  const switchBtn = event.target.closest('[data-user-switch]')
  if (switchBtn) {
    activateProfile(switchBtn.dataset.userSwitch)
    return
  }
  const renameBtn = event.target.closest('[data-user-rename]')
  if (renameBtn) {
    pendingProfileId = renameBtn.dataset.userRename
    const user = listUsers(localStorage).find((row) => row.id === pendingProfileId)
    const input = el('profile-rename-input')
    if (input) input.value = user?.name || ''
    openDialog('dlg-profile-rename')
    input?.focus()
    input?.select()
    return
  }
  const deleteBtn = event.target.closest('[data-user-delete]')
  if (!deleteBtn) return
  pendingProfileId = deleteBtn.dataset.userDelete
  const users = listUsers(localStorage)
  if (users.length <= 1) {
    setProfileStatus('profiles-status', 'No se puede eliminar el último perfil')
    return
  }
  const user = users.find((row) => row.id === pendingProfileId)
  const copy = el('dlg-profile-del-copy')
  if (copy) copy.textContent = user
    ? `Se borra el perfil «${user.name}» y sus datos de este teléfono.`
    : 'Se borra el perfil y sus datos de este teléfono.'
  openDialog('dlg-profile-delete')
}

function confirmRenameProfile() {
  const name = el('profile-rename-input')?.value
  const result = renameUser(localStorage, pendingProfileId, name)
  if (!result.ok) {
    setProfileStatus('profiles-status', result.error)
    return
  }
  pendingProfileId = null
  closeModal(el('dlg-profile-rename'))
  renderProfiles()
  renderGate()
  if (parseHash().view === 'perfil') renderProfile()
}

function confirmDeleteProfile() {
  const deletedId = pendingProfileId
  const result = deleteUser(localStorage, deletedId)
  closeModal(el('dlg-profile-delete'))
  pendingProfileId = null
  if (!result.ok) {
    setProfileStatus('profiles-status', result.error)
    return
  }
  setProfileStatus('profiles-status', '')
  if (deletedId === activeUserId) {
    bindUser(result.meta.activeUserId)
    live = { strength: null, view: null, scheduledIds: [], focusIndex: 0, ...readLive() }
    setVolume(store.getSettings().volume)
    applyReminderSync()
    setHash('#hoy', true)
    route()
    return
  }
  renderProfiles()
  renderGate()
}

function bindBarScroll() {
  if (typeof document.querySelectorAll !== 'function') return
  for (const screen of document.querySelectorAll('.screen.scroll')) {
    const hasBar = screen.querySelector(':scope > .page-top') || screen.querySelector('#outing-back-wrap')
    if (!hasBar) continue
    const paint = () => {
      screen.classList.toggle('is-scrolled', screen.scrollTop > 0)
    }
    screen.addEventListener('scroll', paint, { passive: true })
    paint()
  }
}

function boot() {
  // Quita el cache-bust de forceAppUpdate y el retorno de recuperación sin disparar otra navegación.
  let openRecovery = false
  try {
    const url = new URL(location.href)
    const hadUp = url.searchParams.has('_up')
    const hadRecovery = url.searchParams.has('recovery')
    const authHash = /access_token=/.test(url.hash) || /(?:^|#|&)type=recovery(?:&|$)/.test(url.hash)
    if (hadUp) url.searchParams.delete('_up')
    if (hadRecovery) {
      url.searchParams.delete('recovery')
      openRecovery = true
    }
    if (hadUp || hadRecovery) {
      history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`)
    }
  } catch { /* ignore */ }
  applyViewport()
  bindBarScroll()
  const meta = migrateLegacyIfNeeded(localStorage)
  bindUser(meta.activeUserId)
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
  el('start').addEventListener('click', openJornadaDialog)
  el('start-another')?.addEventListener('click', openJornadaDialog)
  el('walk-only')?.addEventListener('click', openJornadaDialog)
  el('pending-start')?.addEventListener('click', () => openJornadaDialog({ preferPending: true }))
  el('pending-skip')?.addEventListener('click', () => {
    const now = Date.now()
    const settings = store.getSettings()
    const slot = pendingSlot({
      slots: plannedCalendar(now),
      sessions: store.listHistory(),
      now,
      skipped: settings.skippedSlots,
    })
    if (!slot) return
    const skipped = Array.isArray(settings.skippedSlots) ? settings.skippedSlots : []
    store.saveSettings({ skippedSlots: [...skipped, slot.id] })
    renderHome()
  })
  el('tab-play')?.addEventListener('click', () => {
    if (sessionState) {
      openSessionView(sessionTarget(), { replace: true })
      return
    }
    const state = currentTrainingState()
    if (state === 'sin-rutinas') {
      openKindDialog()
      return
    }
    if (state === 'sin-semana') {
      openArmarSemana()
      return
    }
    openJornadaDialog()
  })
  el('dlg-start')?.addEventListener('click', startSession)
  el('dlg-walk')?.addEventListener('click', startWalkOnly)
  el('resume-open')?.addEventListener('click', () => {
    if (!sessionState) return
    if (sessionState.pausedAt != null) resumeSession()
    openSessionView(sessionTarget(), { replace: true })
  })
  el('curso-back')?.addEventListener('click', leaveSessionToTabs)
  el('fuerza-back')?.addEventListener('click', leaveSessionToTabs)
  el('resumen-back')?.addEventListener('click', () => {
    if (!sessionState) return
    openSessionView('fuerza', { replace: true })
  })
  el('fuerza-stop')?.addEventListener('click', askStopSession)
  el('resumen-stop')?.addEventListener('click', askStopSession)
  el('stop-to-strength')?.addEventListener('click', () => {
    closeDialogs()
    if (sessionState?.arrivedAt != null || live.view === 'traslado') {
      if (live.pendingGap) completeTraslado()
      else goToStrength()
      return
    }
    arriveSession()
  })
  el('stop-confirm')?.addEventListener('click', () => {
    closeDialogs()
    abortSession()
  })
  el('rest-skip')?.addEventListener('click', () => {
    if (!rest.active) return
    if (live.rest?.endedAt != null) return
    finishRest({ skipped: true })
  })
  el('rest-add')?.addEventListener('click', () => extendRest(15))
  el('spoter-live')?.addEventListener('click', (event) => {
    const skipRest = event.target.closest('[data-spoter-skip-rest]')
    if (skipRest && !skipRest.hidden) {
      onSpoterSkipRest(skipRest.getAttribute('data-spoter-skip-rest'))
      return
    }
    const play = event.target.closest('[data-spoter-play]')
    if (play && !play.classList.contains('is-off')) {
      onSpoterPlay(play.getAttribute('data-spoter-play'))
      return
    }
    const card = event.target.closest('[data-spoter-focus]')
    if (card) onSpoterFocus(card.getAttribute('data-spoter-focus'))
  })
  el('spoter-on')?.addEventListener('change', persistSpoterFromUi)
  el('spoter-save')?.addEventListener('change', persistSpoterFromUi)
  el('spoter-bro')?.addEventListener('change', persistSpoterFromUi)
  el('fuerza-spoter-btn')?.addEventListener('click', () => {
    if (otherProfiles().length === 0) {
      openDialog('dlg-spoter-empty')
      return
    }
    if (spoterOn()) openSpoterManage()
    else openSpoterPick()
  })
  el('spoter-empty-profile')?.addEventListener('click', openProfileFromSpoterEmpty)
  el('spoter-pick-confirm')?.addEventListener('click', confirmSpoterPick)
  el('spoter-manage-save-btn')?.addEventListener('click', confirmSpoterManage)
  el('spoter-manage-remove')?.addEventListener('click', removeSpoterFromManage)
  el('spoter-bro-save')?.addEventListener('click', saveSpoterSession)
  document.querySelectorAll('input[name="theme"]').forEach((input) => {
    input.addEventListener('change', () => persistThemeFromUi(input.value))
  })
  el('gap-cta')?.addEventListener('click', () => {
    if (!live.pendingGap) return
    completeTraslado()
  })
  el('gap-skip')?.addEventListener('click', () => {
    if (!live.pendingGap) return
    completeTraslado()
  })
  el('traslado-back')?.addEventListener('click', leaveSessionToTabs)
  el('traslado-stop')?.addEventListener('click', askStopSession)
  el('fuerza-done')?.addEventListener('click', () => {
    clearRest()
    if (live.order === 'strength-first' && !Number.isFinite(live.strengthEndedAt)) {
      startCardioAfterStrength()
      return
    }
    openSessionView('resumen', { replace: true })
  })
  el('save-session')?.addEventListener('click', saveCurrentSession)
  el('summary-home')?.addEventListener('click', abortSession)
  el('hist-grain')?.addEventListener('click', cycleHistoryGrain)
  el('hist-prev')?.addEventListener('click', () => shiftHistoryAnchor(-1))
  el('hist-next')?.addEventListener('click', () => shiftHistoryAnchor(1))
  el('hist-chip')?.addEventListener('click', () => {
    if (listUsers(localStorage).length > 1) {
      profileGate = true
      showProfileGate()
      return
    }
    setHash('#perfil')
  })
  el('hist-clear-session')?.addEventListener('click', () => {
    historyFocus = null
    renderHistory()
  })
  el('outing-back')?.addEventListener('click', () => returnFromOuting())
  el('outing-cover-file')?.addEventListener('change', (event) => {
    const file = event.target.files && event.target.files[0]
    event.target.value = ''
    if (!file || !openOutingId) return
    const error = el('outing-cover-error')
    const busyHost = el('outing-body') || el('outing-banner')
    void withBusy(busyHost, async () => {
      try {
        const dataUrl = await resizeCoverFile(file)
        persistOutingCover(openOutingId, { style: 'custom', dataUrl })
      } catch {
        if (error) error.textContent = 'No se pudo leer la imagen.'
      }
    })
  })
  el('offer-accept')?.addEventListener('click', () => {
    const settings = store.getSettings()
    const suggestion = suggestNext({
      level: settings.activeLevelId,
      recentSessions: listSessions(localStorage, activeKeys).map(hintForSuggest),
    })
    if (suggestion.action !== 'offer-level') return
    const patch = acceptLevel(settings, suggestion.level)
    store.saveSettings(patch)
    renderHome()
  })
  el('offer-reject')?.addEventListener('click', () => {
    const offer = el('offer-card')
    if (offer) offer.hidden = true
    syncHomePrimary()
  })
  el('reminders-enabled')?.addEventListener('change', () => {
    toggleReminders(el('reminders-enabled').checked)
  })
  for (const name of ['pref-commute', 'pref-cmode']) {
    for (const input of document.querySelectorAll(`input[name="${name}"]`)) {
      input.addEventListener('change', savePrefsFromUi)
    }
  }
  el('new-week')?.addEventListener('click', goNewWeek)
  el('new-week-cta')?.addEventListener('click', goNewWeek)
  el('week-form')?.addEventListener('submit', saveWeekFromUi)
  el('week-delete')?.addEventListener('click', () => {
    if (weekEditorId && weekEditorId !== 'nueva') askDeleteWeek(weekEditorId)
  })
  el('gap-add')?.addEventListener('click', addGapFromForm)
  for (const input of document.querySelectorAll('input[name="gap-new-mode"]')) {
    input.addEventListener('change', () => {
      if (!input.checked) return
      const wrap = el('gap-new-minutes-wrap')
      if (wrap) wrap.hidden = input.value !== 'timed'
    })
  }
  for (const input of document.querySelectorAll('input[name="feel"], input[name="hurt"]')) {
    input.addEventListener('change', () => {
      if (el('summary-body')) renderSummary()
    })
  }
  el('end-confirm').addEventListener('click', finishSession)
  el('delete-confirm').addEventListener('click', confirmDelete)
  el('outing-delete-confirm')?.addEventListener('click', confirmDeleteOuting)
  el('editor-delete').addEventListener('click', () => {
    if (editorId && editorId !== 'nueva') askDelete(editorId)
  })
  el('restore-seeds').addEventListener('click', () => {
    store.resetSeeds()
    renderRoutines()
  })
  const goNewRoutine = () => {
    openDialog('dlg-kind')
  }
  el('new-routine')?.addEventListener('click', goNewRoutine)
  el('new-routine-icon')?.addEventListener('click', goNewRoutine)
  el('dlg-kind')?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-new-kind]')
    if (!button) return
    const kind = button.dataset.newKind
    if (!KIND_LABEL[kind]) return
    closeModal(el('dlg-kind'), { fromHistory: true })
    setHash(`#editor/nueva-${kind}`, true)
    // replaceState no dispara hashchange: sin esto el hash cambia y sigue la biblioteca.
    route()
  })
  el('editor-form').addEventListener('submit', onEditorSubmit)
  el('editor-form').addEventListener('input', () => {
    syncCoolField()
    updateEditorPreview()
  })
  el('editor-ex-add')?.addEventListener('click', () => {
    setEditorPickerOpen(true)
  })
  el('editor-ex-add')?.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    setEditorPickerOpen(true)
  })
  el('dlg-ex-search')?.addEventListener('input', (event) => {
    if (event.target?.id !== 'editor-search-q') return
    editorSearch.q = event.target.value
    window.clearTimeout(editorPickerTimer)
    editorPickerTimer = window.setTimeout(() => {
      void refreshEditorCatalogResults()
    }, SEARCH_DEBOUNCE_MS)
  })
  el('dlg-ex-search')?.addEventListener('click', (event) => {
    if (event.target.closest('[data-close]')) return
    const toggle = event.target.closest('[data-toggle-filters]')
    if (toggle) {
      editorSearch.filtersOpen = !editorSearch.filtersOpen
      paintEditorSearch()
      return
    }
    const filter = event.target.closest('[data-filter]')
    if (filter?.dataset?.filter) {
      editorSearch[filter.dataset.filter] = filter.dataset.value || 'all'
      void refreshEditorCatalogResults()
      return
    }
    const custom = event.target.closest('[data-editor-custom]')
    if (custom) {
      addCustomEditorExercise(custom.dataset.editorCustom || editorSearch.q)
      return
    }
    const pick = event.target.closest('[data-pick-id]')
    if (!pick) return
    const id = pick.dataset.pickId
    const row = editorSearch.rows.find((item) => item.slug === id)
      || editorSearch.rows.find((item) => item.exercise_id === id)
    if (row) addEditorCatalogHit(row)
  })
  el('editor-form').addEventListener('change', (event) => {
    syncCoolField()
    updateEditorPreview()
    if (event.target?.name === 'editor-order') paintEditorStep()
  })
  el('editor-back')?.addEventListener('click', (event) => {
    if (editorKind !== 'mixed' || editorStep < 1) return
    event.preventDefault()
    editorStep = 0
    paintEditorStep()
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
      const audioMode = input.value === 'transient' ? 'transient' : 'ambient'
      store.saveSettings({ audioMode })
      renderSettings()
      void armAudio(audioMode)
    })
  }
  for (const input of document.querySelectorAll('input[name="engine"]')) {
    input.addEventListener('change', () => {
      if (!input.checked) return
      const engine = input.value === 'media' ? 'media' : 'webaudio'
      store.saveSettings({ engine })
      renderSettings()
      void armAudio(store.getSettings().audioMode)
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
  el('test-cycle-start')?.addEventListener('click', () => { playTestCycle('start') })
  el('test-cycle-finish')?.addEventListener('click', () => { playTestCycle('finish') })
  el('test-sound').addEventListener('click', () => {
    void withBusy(el('test-sound'), async () => {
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
  })
  el('grant')?.addEventListener('click', () => {
    void withBusy(el('grant'), () => runGrant())
  })
  el('install-skip')?.addEventListener('click', skipInstall)
  wireOnboarding()
  el('install-native')?.addEventListener('click', () => {
    promptNativeInstall()
  })
  el('reopen-install')?.addEventListener('click', reopenInstall)
  el('check-update')?.addEventListener('click', () => {
    void withBusy(el('check-update'), async () => {
    const status = el('diag-copy-status')
    if (status) status.textContent = 'Buscando…'
    let found = false
    try {
      found = await withTimeout(checkForUpdate(), 10000, 'check-update')
    } catch {
      if (status) status.textContent = 'La búsqueda tardó demasiado; forzando recarga…'
      await forceAppUpdate()
      return
    }
    if (found || updateWorker) {
      if (status) status.textContent = 'Hay versión nueva: actualizando…'
      await forceAppUpdate()
      return
    }
    // Comparación directa con la red por si el SW de iOS no avisó.
    try {
      const remote = await remoteCacheName()
      if (remoteIsNewer(remote, CACHE_NAME)) {
        if (status) status.textContent = `Red tiene ${remote}: forzando…`
        await forceAppUpdate()
        return
      }
      if (status) {
        status.textContent = remote
          ? `Al día (${remote}).`
          : 'No pude leer sw.js de la red. Probá con Wi‑Fi o abrí la URL en Safari una vez.'
      }
    } catch {
      if (status) {
        status.textContent = 'Sin red para comprobar. Si sabés que hay versión nueva, tocá de nuevo.'
      }
    }
    })
  })
  el('report-bug')?.addEventListener('click', () => {
    openBugDialog()
  })
  el('bug-submit')?.addEventListener('click', () => {
    submitBugReport()
  })
  el('bug-copy-status')?.addEventListener('click', (event) => {
    void copyStatusJson(event.currentTarget)
  })
  el('copy-status-json')?.addEventListener('click', (event) => {
    void copyStatusJson(event.currentTarget)
  })
  el('copy-diag')?.addEventListener('click', () => {
    copyDiag()
  })
  el('gate-list')?.addEventListener('click', onProfileClick)
  el('profiles-list')?.addEventListener('click', onProfileClick)
  el('gate-create')?.addEventListener('click', () => {
    void withBusy(el('gate-create'), () => {
      onCreateProfile(el('gate-name')?.value, { select: true, statusId: 'gate-status', inputId: 'gate-name' })
    })
  })
  el('profile-create')?.addEventListener('click', () => {
    openProfileCreateDialog()
  })
  for (const input of document.querySelectorAll('input[name="profile-kind"]')) {
    input.addEventListener('change', () => {
      syncProfileCreateKind()
      setProfileStatus('profile-create-status', '')
    })
  }
  el('profile-create-confirm')?.addEventListener('click', () => {
    void withBusy(el('profile-create-confirm'), () => {
      confirmProfileCreate()
    })
  })
  el('profile-data')?.addEventListener('submit', (event) => {
    event.preventDefault()
    if (!hasActiveProfile()) return
    void withBusy(event.currentTarget, () => {
      const result = updateProfile(localStorage, activeUserId, {
        name: el('profile-name')?.value,
        city: el('profile-city')?.value,
        sex: el('profile-sex')?.value,
      })
      if (!result.ok) {
        setProfileStatus('profile-data-status', result.error)
        return
      }
      renderProfiles()
      renderPersonalData()
      renderGate()
      setProfileStatus('profile-data-status', 'Datos guardados')
    })
  })
  el('profile-data')?.addEventListener('input', () => {
    setProfileStatus('profile-data-status', '')
  })
  el('profile-rename-save')?.addEventListener('click', () => {
    void withBusy(el('profile-rename-save'), () => { confirmRenameProfile() })
  })
  el('profile-delete-confirm')?.addEventListener('click', () => {
    void withBusy(el('profile-delete-confirm'), () => { confirmDeleteProfile() })
  })
  el('switch-busy-force')?.addEventListener('click', () => {
    const target = pendingSwitchUserId
    closeModal(el('dlg-switch-busy'))
    if (target) commitActivateProfile(target, { force: true })
  })
  el('switch-busy-stay')?.addEventListener('click', () => {
    pendingSwitchUserId = null
  })
  document.querySelectorAll('[data-account-form]').forEach((button) => {
    button.addEventListener('click', () => openAccountForm(button.dataset.accountForm))
  })
  el('routine-filters-toggle')?.addEventListener('click', () => {
    routineFiltersOpen = !routineFiltersOpen
    syncRoutineFiltersUi(listRoutineDurations())
  })
  el('routine-filters')?.addEventListener('click', (event) => {
    const chip = event.target.closest('[data-routine-filter]')
    if (!chip) return
    routineFilter = chip.dataset.routineFilter || 'all'
    renderRoutines()
  })
  document.querySelectorAll('[data-acceso]').forEach((button) => {
    button.addEventListener('click', () => {
      showAccesoConfirm(false)
      openAccountForm(button.dataset.acceso)
      document.querySelectorAll('[data-acceso]').forEach((tab) => {
        if (tab === button) tab.setAttribute('aria-current', 'true')
        else tab.removeAttribute('aria-current')
      })
    })
  })
  el('access-retry')?.addEventListener('click', () => {
    void withBusy(el('access-retry'), () => retryAccess())
  })
  el('import-go')?.addEventListener('click', () => {
    void withBusy(el('import-go'), () => confirmImport())
  })
  el('import-skip')?.addEventListener('click', () => dismissImport())
  el('crear-perfil-form')?.addEventListener('submit', (event) => {
    event.preventDefault()
    const theme = document.querySelector('input[name="crear-color"]:checked')?.value || 'lima'
    void withBusy(event.currentTarget, () => {
      onCreateProfile(el('crear-perfil-name')?.value, {
        select: true,
        statusId: 'crear-perfil-status',
        inputId: 'crear-perfil-name',
        theme,
      })
    })
  })
  el('hoy-primary')?.addEventListener('click', () => {
    const state = currentTrainingState()
    if (state === 'sin-semana') openArmarSemana()
    else openKindDialog()
  })
  el('hoy-secondary')?.addEventListener('click', () => {
    const state = currentTrainingState()
    if (state === 'sin-semana') openJornadaDialog()
    else useTemplate3090()
  })
  el('generate-password')?.addEventListener('click', () => {
    const field = el('signup-password')
    if (!field) return
    field.value = generateSuggestedPassword()
    field.focus()
    field.select()
  })
  el('account-login')?.addEventListener('submit', (event) => {
    event.preventDefault()
    const form = event.currentTarget
    getExerciseQuota({ storage: localStorage }).clearPendingKind()
    void withBusy(form, async () => {
      accessAuthBusy = true
      route()
      setAccountStatus('Entrando…')
      const result = await cuentaSignIn(form.elements.email?.value, form.elements.password?.value, cuentaCtx())
      applyAuthResult(result, form)
    })
  })
  el('account-signup')?.addEventListener('submit', (event) => {
    event.preventDefault()
    const form = event.currentTarget
    void withBusy(form, async () => {
      accessAuthBusy = true
      route()
      setAccountStatus('Creando la cuenta…')
      const result = await cuentaSignUp(form.elements.email?.value, form.elements.password?.value, {
        ...cuentaCtx(),
        accountKind: 'registered',
      })
      applyAuthResult(result, form)
    })
  })
  el('account-recover')?.addEventListener('submit', (event) => {
    event.preventDefault()
    const form = event.currentTarget
    void withBusy(form, async () => {
      setAccountStatus('Enviando el correo…')
      await cuentaRecover(form.elements.email?.value)
    })
  })
  document.addEventListener('click', (event) => {
    const toggle = event.target.closest('[data-reveal]')
    if (!toggle) return
    const input = el(toggle.getAttribute('data-reveal'))
    if (!input) return
    const reveal = input.type === 'password'
    input.type = reveal ? 'text' : 'password'
    toggle.setAttribute('aria-pressed', reveal ? 'true' : 'false')
    toggle.setAttribute('aria-label', reveal ? 'Ocultar contraseña' : 'Mostrar contraseña')
  })
  el('password-form')?.addEventListener('submit', (event) => {
    event.preventDefault()
    const form = event.currentTarget
    void withBusy(form, async () => {
      const outcome = await runPasswordChange(
        el('new-password')?.value,
        el('confirm-password')?.value,
        (password) => cuentaUpdatePassword(password),
      )
      if (!outcome.close) {
        setPasswordDialogStatus(outcome.error, true)
        return
      }
      form.reset()
      resetPasswordToggles()
      setPasswordDialogStatus('')
      closeModal(el('dlg-password'))
      announcePasswordUpdated(outcome.message)
    })
  })
  el('account-signout')?.addEventListener('click', () => {
    void withBusy(el('account-signout'), async () => {
      await cuentaSignOut()
      accessAuthBusy = false
      accessBooted = true
      accessPull = 'ok'
      releaseAccountChrome()
      rebindFromMeta()
      restoreOrRoute()
      renderCuenta()
    })
  })
  document.addEventListener('click', (event) => {
    if (event.target.id === 'dlg-exercise-help' || event.target.id === 'dlg-exercise-search' || event.target.id === 'dlg-ex-search') {
      if (event.target.id === 'dlg-exercise-help' && helpCtx?.view === 'detail') {
        reopenHelpBrief()
        return
      }
      closeModal(event.target)
      return
    }
    const closer = event.target.closest('[data-close]')
    if (closer) {
      const modal = closer.closest('.modal')
      if (modal?.id === 'dlg-exercise-help' && helpCtx?.view === 'detail') {
        reopenHelpBrief()
        return
      }
      if (modal) closeModal(modal)
      return
    }
    const helpBtn = event.target.closest('[data-ex-help]')
    if (helpBtn) {
      const exercise = findHelpExercise(helpBtn.dataset.exHelp)
      const source = helpBtn.closest('#h-steps') ? 'hoy' : 'session'
      if (exercise) openExerciseHelp(exercise, source)
      return
    }
    const helpRoot = event.target.closest('#dlg-exercise-help')
    if (helpRoot) {
      const backHelp = event.target.closest('[data-ex-help-back]')
      if (backHelp) {
        reopenHelpBrief()
        return
      }
      const more = event.target.closest('[data-ex-help-more]')
      if (more) {
        const local = helpCtx?.local
        if (local) void openExerciseHelpDetail(local, more)
        return
      }
      const opener = event.target.closest('[data-open-search]')
      if (opener) {
        const local = helpCtx?.local
        if (local) void withBusy(opener, () => openExerciseSearch({ source: helpCtx.source || 'session', local, listKey: helpCtx.listKey }))
        return
      }
      if (event.target.closest('[data-quota-upgrade]')) {
        handleQuotaCta('upgrade')
        return
      }
      if (event.target.closest('[data-quota-account]')) {
        handleQuotaCta('account')
        return
      }
      const varBtn = event.target.closest('[data-search-q]')
      if (varBtn) {
        const local = helpCtx?.local
        if (local) void withBusy(varBtn, () => openExerciseSearch({ source: helpCtx.source || 'session', local, listKey: helpCtx.listKey }, { q: varBtn.dataset.searchQ }))
      }
      return
    }
    const searchRoot = event.target.closest('#dlg-exercise-search')
    if (!searchRoot || !searchCtx) return
    const toggleFilters = event.target.closest('[data-toggle-filters]')
    if (toggleFilters) {
      searchFiltersOpen = !searchFiltersOpen
      const panel = el('exercise-search-filters')
      const btn = el('exercise-search-filters-toggle')
      if (panel) panel.hidden = !searchFiltersOpen
      if (btn) {
        btn.setAttribute('aria-expanded', searchFiltersOpen ? 'true' : 'false')
        let active = 0
        for (const key of ['category', 'level', 'muscle', 'equipment']) {
          if (searchFilters[key] && searchFilters[key] !== 'all') active += 1
        }
        const label = active > 0 ? `Filtros · ${active}` : 'Filtros'
        btn.setAttribute('aria-label', label)
        btn.title = label
      }
      return
    }
    const filter = event.target.closest('[data-filter]')
    if (filter) {
      searchFilters[filter.dataset.filter] = filter.dataset.value
      searchCtx.view = 'search'
      void withBusy(filter, () => runExerciseSearch())
      return
    }
    const pick = event.target.closest('[data-pick-id]')
    if (pick) {
      const rows = searchCtx.rows || searchHits(peekSearchCache(searchParamsFromFilters()))
      const row = rows.find((item) => item.id === pick.dataset.pickId)
        || { id: pick.dataset.pickId, name: pick.querySelector('b')?.textContent }
      void withBusy(pick, () => openPickPreview(row))
      return
    }
    if (event.target.closest('[data-confirm-match]')) {
      confirmExerciseMatch()
      return
    }
    const backSearch = event.target.closest('[data-back-search]')
    if (backSearch) {
      searchCtx.view = 'search'
      void withBusy(backSearch, () => runExerciseSearch())
      return
    }
    if (event.target.closest('[data-clear-ref]')) {
      clearExerciseMatch()
      return
    }
    if (event.target.closest('[data-quota-upgrade]')) {
      handleQuotaCta('upgrade')
      return
    }
    if (event.target.closest('[data-quota-account]')) {
      handleQuotaCta('account')
    }
  })
  el('dlg-exercise-search')?.addEventListener('input', (event) => {
    if (event.target?.id !== 'exercise-search-q' || !searchCtx) return
    searchFilters.q = event.target.value
    searchCtx.view = 'search'
    scheduleExerciseSearch()
  })
  document.addEventListener('keydown', (event) => {
    const open = document.querySelector('.modal:not([hidden])')
    if (!open) return
    if (event.key === 'Escape') {
      event.preventDefault()
      if (open.id === 'dlg-exercise-help' && helpCtx?.view === 'detail') {
        reopenHelpBrief()
        return
      }
      closeModal(open)
      return
    }
    if (event.key !== 'Tab') return
    const items = dialogFocusables(open)
    if (!items.length) {
      event.preventDefault()
      return
    }
    const first = items[0]
    const last = items[items.length - 1]
    if (event.shiftKey && (document.activeElement === first || !open.contains(document.activeElement))) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && (document.activeElement === last || !open.contains(document.activeElement))) {
      event.preventDefault()
      first.focus()
    }
  })
  window.addEventListener('popstate', () => {
    if (ignoreDialogPop) {
      ignoreDialogPop = false
      return
    }
    const open = openModals()
    if (!open.length) return
    closeDialogs({ fromHistory: true })
  })
  function ensureFieldVisible(field) {
    if (!field?.isConnected) return
    const scroller = field.closest('.sheet-body, .modal-card, .screen.scroll')
    if (!scroller) return
    const vv = window.visualViewport
    const visibleBottom = (vv?.height || window.innerHeight) + (vv?.offsetTop || 0) - 16
    const form = field.closest('form')
    const submit = form?.querySelector('button[type="submit"], .btn.primary')
    const fieldBottom = field.getBoundingClientRect().bottom
    const submitBottom = submit?.getBoundingClientRect().bottom || 0
    const targetBottom = Math.max(fieldBottom, submitBottom)
    if (targetBottom > visibleBottom) scroller.scrollTop += targetBottom - visibleBottom + 24
  }
  document.addEventListener('focusin', (event) => {
    const field = event.target
    if (!field?.matches?.('input, textarea, select')) return
    requestAnimationFrame(() => ensureFieldVisible(field))
    const vv = window.visualViewport
    if (!vv) return
    const onResize = () => {
      ensureFieldVisible(field)
      vv.removeEventListener('resize', onResize)
    }
    vv.addEventListener('resize', onResize)
    setTimeout(() => {
      ensureFieldVisible(field)
      vv.removeEventListener('resize', onResize)
    }, 350)
  })
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    const row = event.target.closest?.('[data-ex-help]')
    if (!row || row.tagName === 'BUTTON') return
    event.preventDefault()
    row.click()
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
    // soft: reanudar sin pelear el foco con la música (desbloquear UI, toque en overlay).
    armAudio(store.getSettings().audioMode, { soft: true })
  }, true)
  document.addEventListener('visibilitychange', onVisibilityChange)
  window.addEventListener('pagehide', flushLiveSession)
  registerServiceWorker()
  window.addEventListener('hashchange', () => {
    route()
  })
  accessPull = 'pending'
  accessBooted = false
  restoreOrRoute()
  void (async () => {
    const result = await bootCuenta(cuentaCtx(), { onApplied: () => { rebindFromMeta() } })
    noteBootResult(result)
    rebindFromMeta()
    restoreOrRoute()
    if (!openRecovery) return
    if (getSignedInUser()) {
      try {
        const url = new URL(location.href)
        const authHash = /access_token=/.test(url.hash) || /(?:^|#|&)type=recovery(?:&|$)/.test(url.hash)
        if (authHash) history.replaceState(null, '', `${url.pathname}${url.search}`)
      } catch { /* ignore */ }
      route()
      openPasswordDialog()
      return
    }
    setAccountStatus('El enlace de recuperación no se pudo usar. Pedí uno nuevo.', { error: true })
  })()
}

boot()
