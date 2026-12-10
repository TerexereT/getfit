import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { keysFor } from '../src/config.js'
import { confirmSet, createStrengthState } from '../src/strength.js'
import { GENERIC_PLAN, snapshotPlan } from '../src/plan.js'
import { createBroStrength } from '../src/spoterSession.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const appSrc = readFileSync(join(root, 'src/app.js'), 'utf8')

function memory(initial = {}) {
  const data = new Map(Object.entries(initial))
  return {
    getItem(key) {
      return data.has(key) ? data.get(key) : null
    },
    setItem(key, value) {
      data.set(key, String(value))
    },
    removeItem(key) {
      data.delete(key)
    },
  }
}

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

function emptyLive() {
  return { strength: null, view: null, scheduledIds: [], focusIndex: 0 }
}

function readLiveShape(raw) {
  try {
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

test('round-trip live con series confirmadas y rest.endsAt', () => {
  const keys = keysFor('u1')
  const plan = snapshotPlan(GENERIC_PLAN, { legsWeek: 1 })
  const strength = createStrengthState({ planSnapshot: plan, legsWeek: 1 })
  const ex = strength.exercises[0]
  assert.ok(ex, 'plan genérico trae al menos un ejercicio')
  ex.sets = [{ reps: 8, at: 1_700_000_000_000 }]
  const endsAt = Date.now() + 60_000
  const live = {
    strength,
    view: 'fuerza',
    scheduledIds: [],
    focusIndex: 0,
    rest: { startedAt: Date.now() - 5_000, endsAt, endedAt: null },
    restingExerciseId: ex.id,
    strengthStartedAt: Date.now() - 120_000,
    setStartedAt: Date.now() - 30_000,
  }
  const store = memory()
  store.setItem(keys.live, JSON.stringify(live))
  const restored = readLiveShape(store.getItem(keys.live))
  assert.equal(restored.view, 'fuerza')
  assert.equal(restored.focusIndex, 0)
  assert.equal(restored.restingExerciseId, ex.id)
  assert.equal(restored.rest.endsAt, endsAt)
  assert.equal(restored.rest.endedAt, null)
  assert.deepEqual(restored.strength.exercises[0].sets, [{ reps: 8, at: 1_700_000_000_000 }])
})

test('X3 live corrupto descarta order y strengthEndedAt basura', () => {
  const body = fnBody('readLive')
  assert.match(body, /data\.order === 'strength-first'/)
  assert.match(body, /Number\.isFinite\(data\.strengthEndedAt\)/)
  const junk = readLiveShape(JSON.stringify({
    view: 'curso',
    order: 'otro',
    strengthEndedAt: 'abc',
  }))
  assert.equal(junk.order, undefined)
  assert.equal(junk.strengthEndedAt, undefined)
  assert.equal(junk.view, 'curso')
  const kept = readLiveShape(JSON.stringify({
    view: 'fuerza',
    order: 'strength-first',
    strengthEndedAt: 5000,
  }))
  assert.equal(kept.order, 'strength-first')
  assert.equal(kept.strengthEndedAt, 5000)
})

test('live corrupto cae a emptyLive sin lanzar', () => {
  assert.deepEqual(readLiveShape('{no-json'), emptyLive())
  assert.deepEqual(readLiveShape('null'), emptyLive())
  assert.deepEqual(readLiveShape('"x"'), emptyLive())
})

test('round-trip live.bro y broSavedId; exercises inválido se descarta', () => {
  const plan = snapshotPlan(GENERIC_PLAN, { legsWeek: 1 })
  const bro = createBroStrength({ planSnapshot: plan, legsWeek: 1, broId: 'bro-1', startIndex: 1 })
  bro.state = confirmSet(bro.state, bro.state.exercises[1].id, null, { startedAt: 1_000, now: 4_000 })
  const restored = readLiveShape(JSON.stringify({
    strength: null,
    view: 'fuerza',
    scheduledIds: [],
    focusIndex: 1,
    bro,
    broSavedId: 'sess-bro',
  }))
  assert.equal(restored.bro.broId, 'bro-1')
  assert.equal(restored.bro.startIndex, 1)
  assert.equal(restored.broSavedId, 'sess-bro')
  assert.equal(restored.bro.state.exercises[1].sets.length, 1)
  const dropped = readLiveShape(JSON.stringify({
    view: 'fuerza',
    bro: { broId: 'bro-1', startIndex: 0, state: { exercises: null } },
    broSavedId: 12,
  }))
  assert.equal(dropped.bro, undefined)
  assert.equal(dropped.broSavedId, undefined)
})

test('partner: turno, confirm del bro, n/N por ejercicio, resumen y guardado', () => {
  const next = fnBody('nextSpoterId')
  assert.match(next, /restLeftMs/)
  assert.match(next, /resting\.sort/)
  assert.match(fnBody('whoseTurn'), /nextSpoterId/)
  assert.match(fnBody('whoseTurn'), /activeUserId/)
  assert.match(fnBody('stateOf'), /live\.bro\?\.state/)
  assert.match(fnBody('setStateOf'), /live\.bro\.state = next/)
  const confirm = fnBody('confirmSpoterSet')
  assert.match(confirm, /id === activeUserId/)
  assert.match(confirm, /live\.bro\.state = confirmSet\(\s*live\.bro\.state/)
  assert.match(confirm, /focusId = still\[0\] \|\| id/)
  assert.match(fnBody('paintSpoterBoard'), /fillCard/)
  assert.match(fnBody('paintSpoterBoard'), /dataset\.pair/)
  assert.match(fnBody('paintSpoterBoard'), /await-play/)
  assert.match(fnBody('paintSpoterBoard'), /await-target/)
  assert.match(fnBody('paintSpoterBoard'), /nextSpoterId/)
  assert.match(fnBody('paintSpoterBoard'), /Sigue/)
  assert.match(fnBody('paintSpoterBoard'), /dataset\.awaitPlay/)
  assert.match(appSrc, /spoter-confirm-tip/)
  assert.match(appSrc, /Sigue \$\{profileName\(nextUp\)\}/)
  assert.match(fnBody('ensureLiveSpoter'), /live\.bro\.broId !== cfg\.broId/)
  assert.match(fnBody('ensureLiveSpoter'), /createBroStrength/)
  assert.match(fnBody('personBoardProgress'), /personExerciseIndex/)
  assert.match(fnBody('personBoardProgress'), /setsDone/)
  assert.doesNotMatch(fnBody('paintSpoterBoard'), /marks \|\| \[\]\)\.filter\(\(mark\) => mark\.kind === 'set'\)\.length \+ 1/)
  assert.match(fnBody('paintSpoterBoard'), /personBoardProgress/)
  assert.match(fnBody('afterRestAdvance'), /spoterPeopleDone/)
  assert.match(appSrc, /function maybeFinishSpoterOwner[\s\S]*?spoterPeopleDone/)
  assert.match(fnBody('renderStrength'), /personExerciseIndex\(whoState/)
  assert.match(fnBody('renderStrength'), /doneBtn\.hidden = ownerPending >= 0/)
  assert.match(fnBody('renderStrength'), /awaitingPlay/)
  assert.match(fnBody('renderStrength'), /awaiting:\s*awaitingPlay/)
  assert.match(fnBody('renderStrength'), /confirmLocked\(\)/)
  assert.match(fnBody('paintSpoterBoard'), /play-ready/)
  assert.match(fnBody('paintSpoterBoard'), /data-spoter-skip-rest|spoterSkipRest|showSkipRest/)
  assert.match(appSrc, /function onSpoterSkipRest/)
  assert.match(appSrc, /copyStatusJson/)
  assert.match(appSrc, /function flashCopyFeedback/)
  assert.match(fnBody('copyStatusJson'), /flashCopyFeedback/)
  assert.match(fnBody('armAudio'), /soft/)
  assert.match(appSrc, /armAudio\([^\n]*\{\s*soft:\s*true\s*\}/)
  assert.match(appSrc, /is-await/)
  assert.match(appSrc, /Turno de \$\{profileName\(who\)\}/)
  assert.match(appSrc, /function strengthCard[\s\S]*?setStateOf\(who/)
  assert.match(fnBody('renderSummary'), /strengthSetRowsHtml\(broStrength/)
  assert.match(fnBody('renderSummary'), /No se guardan: activá Guardar en Rutina › Partner/)
  assert.match(fnBody('saveSpoterSession'), /broSessionPayload/)
  assert.match(fnBody('saveSpoterSession'), /resolveSpoterSaveBroId/)
  assert.match(fnBody('saveSpoterSession'), /spaceKeys\(broId\)/)
  assert.doesNotMatch(fnBody('saveSpoterSession'), /spaceKeys\(cfg\.broId\)/)
  assert.match(fnBody('saveCurrentSession'), /saveSpoterSession/)
  assert.match(fnBody('applyHelpSummaryToSession'), /patchLiveExercise/)
  assert.match(fnBody('applyExerciseRefToSession'), /patchLiveExercise/)
  assert.match(fnBody('patchLiveExercise'), /live\.bro\?\.state/)
  assert.match(appSrc, /spoter-bro-save[\s\S]*?addEventListener\('click',\s*saveSpoterSession\)/)
  assert.match(fnBody('persistSpoterFromUi'), /clearLiveSpoter/)
  assert.match(fnBody('clearLiveSpoter'), /live\.spoter = null/)
  assert.match(fnBody('paintSpoterAdd'), /fuerza-spoter-btn/)
  assert.match(fnBody('paintSpoterAdd'), /spoterOn\(\)/)
  assert.match(appSrc, /function removeSpoterNow/)
  assert.match(appSrc, /function openSpoterManage/)
  assert.match(appSrc, /fuerza-spoter-btn[\s\S]*?openSpoterManage/)
  assert.match(appSrc, /spoter-manage-remove[\s\S]*?removeSpoterFromManage/)
})

test('addSpoterNow siembra join y persistSpoterFromUi usa off→on en sesión', () => {
  const add = fnBody('addSpoterNow')
  assert.match(add, /writeSpoter\(\s*\{\s*on:\s*true/)
  assert.match(add, /joinSpoterMidSession/)
  assert.match(add, /live\.spoter = r\.spoter/)
  assert.match(add, /live\.bro = r\.bro/)
  assert.match(add, /if \(r\.endSoloRest\) clearRest\(\)/)
  assert.doesNotMatch(add, /live\.rest\s*=/)
  assert.match(add, /ensureLiveSpoter\(\)/)
  assert.match(add, /ensureSpoterTick\(\)/)
  assert.match(add, /writeLive\(\)/)
  assert.match(add, /renderStrength\(\)/)
  const persist = fnBody('persistSpoterFromUi')
  assert.match(persist, /wasOn/)
  assert.match(persist, /sessionState && live\.strength && !wasOn && on/)
  assert.match(persist, /addSpoterNow\(broId, broCanSave\)/)
  const paint = fnBody('paintSpoterAdd')
  assert.match(paint, /sessionState && live\.view === 'fuerza'/)
  assert.match(paint, /top\.hidden = !inFuerza/)
  assert.match(paint, /Agregar partner/)
  assert.doesNotMatch(paint, /spoter-add/)
  assert.doesNotMatch(paint, /dlg-spoter/)
  assert.match(appSrc, /otherProfiles\(\)\.length === 0\) \{\s*openDialog\('dlg-spoter-empty'\)/)
  assert.match(appSrc, /fuerza-spoter-btn[\s\S]*?openSpoterPick/)
  assert.match(appSrc, /spoter-pick-confirm[\s\S]*?addEventListener\('click',\s*confirmSpoterPick\)/)
  assert.match(fnBody('openSpoterPick'), /name = 'spoter-pick-bro'/)
  assert.match(fnBody('openSpoterPick'), /save\.checked = true/)
  assert.match(fnBody('openSpoterManage'), /name = 'spoter-manage-bro'/)
  assert.match(fnBody('openSpoterManage'), /dlg-spoter-manage/)
  assert.match(fnBody('confirmSpoterManage'), /clearLiveSpoter/)
  assert.match(fnBody('confirmSpoterManage'), /addSpoterNow/)
  assert.match(fnBody('removeSpoterFromManage'), /removeSpoterNow/)
})

test('marca partner vacío: crear abre el pick; cancelar o cerrar la limpia', () => {
  const openFrom = fnBody('openProfileFromSpoterEmpty')
  assert.match(openFrom, /spoterCreatePending = true/)
  assert.match(openFrom, /openProfileCreateDialog\(\)/)
  assert.doesNotMatch(openFrom, /setHash/)
  assert.doesNotMatch(openFrom, /sessionState/)
  const confirm = fnBody('confirmProfileCreate')
  const failAt = confirm.indexOf('if (!ok) return')
  const readAt = confirm.indexOf('const fromSpoterEmpty = spoterCreatePending')
  const clearAt = confirm.indexOf('spoterCreatePending = false')
  const pickAt = confirm.indexOf('if (fromSpoterEmpty) openSpoterPick()')
  assert.ok(failAt >= 0 && readAt > failAt && clearAt > readAt && pickAt > clearAt, 'el fallo conserva la marca; el éxito abre el pick')
  assert.match(confirm, /select: !hasActiveProfile\(\)/)
  assert.doesNotMatch(confirm, /setHash/)
  assert.doesNotMatch(confirm, /focusIndex/)
  const drop = fnBody('dropSpoterCreateMark')
  assert.match(drop, /dlg-profile-create/)
  assert.match(drop, /spoterCreatePending = false/)
  assert.doesNotMatch(drop, /openSpoterPick/)
  assert.match(fnBody('closeModal'), /dropSpoterCreateMark\(modal\)/)
  assert.match(appSrc, /for \(const modal of open\) \{\s*dropSpoterCreateMark\(modal\)/)
  assert.match(appSrc, /spoter-empty-profile[\s\S]*?addEventListener\('click', openProfileFromSpoterEmpty\)/)
})

test('syncControls running y paused: Pausar/Reanudar y cuatro tiles', () => {
  const body = fnBody('syncControls')
  const pausedAt = body.indexOf("mode === 'paused'")
  const freeAt = body.indexOf("mode === 'free'")
  const runAt = body.indexOf("goButton('Pausar', 'i-pause', true, pauseSession)")
  assert.ok(pausedAt >= 0 && freeAt > pausedAt && runAt > freeAt, 'ramas paused, free y running')
  const paused = body.slice(pausedAt, freeAt)
  assert.match(paused, /goButton\('Reanudar', 'i-play', false, resumeSession\)/)
  assert.match(paused, /controls-row icons/)
  const pausedLock = paused.indexOf('Bloquear')
  const pausedSkip = paused.indexOf('Saltar')
  const pausedArrive = paused.indexOf('arriveLabel')
  const pausedStop = paused.indexOf('Parar')
  assert.ok(
    pausedLock >= 0 && pausedSkip > pausedLock && pausedArrive > pausedSkip && pausedStop > pausedArrive,
    'pausa: Bloquear · Saltar · arriveLabel · Parar',
  )
  const running = body.slice(runAt)
  assert.match(running, /controls-row icons/)
  const lockAt = running.indexOf('Bloquear')
  const skipAt = running.indexOf('Saltar')
  const arriveAt = running.indexOf('arriveLabel')
  const stopAt = running.indexOf('Parar')
  assert.ok(lockAt >= 0 && skipAt > lockAt && arriveAt > skipAt && stopAt > arriveAt, 'running: Bloquear · Saltar · arriveLabel · Parar')
  assert.match(running, /pauseSession/)
  assert.match(running, /skipCurrent/)
  assert.match(running, /arriveSession/)
  assert.match(running, /askStopSession/)
})

test('syncControls free: Llegué arriba, Bloquear y Parar juntos abajo', () => {
  const body = fnBody('syncControls')
  const freeAt = body.indexOf("mode === 'free'")
  assert.ok(freeAt >= 0, 'rama free')
  const free = body.slice(freeAt, freeAt + 700)
  assert.match(free, /free-arrive/)
  assert.match(free, /arriveLabel/)
  assert.match(free, /Bloquear/)
  assert.match(free, /Parar/)
  const goAt = free.indexOf('arriveLabel')
  const lockAt = free.indexOf('Bloquear')
  const stopAt = free.indexOf('Parar')
  assert.ok(goAt >= 0 && lockAt > goAt && stopAt > lockAt, 'orden Llegué → Bloquear → Parar')
  assert.match(free, /controls-row duo/)
})

test('scheduleNow arma el scheduler de pitidos sin pista de fondo', () => {
  const sched = fnBody('scheduleNow')
  assert.doesNotMatch(sched, /startCueTrack/)
  assert.doesNotMatch(sched, /bgBeeps/)
  assert.match(sched, /scheduler\.setCues\(cues\)/)
  assert.match(sched, /scheduler\.tick\(fromMs\)/)
  assert.doesNotMatch(sched, /scheduler\.setCues\(\[\]\)/)
  assert.match(fnBody('onVisible'), /inCardioPhase\(\)\s*\)\s*scheduleNow\(\)/)
})

test('commitActivateProfile force corta la pista como dropInMemorySession', () => {
  const start = appSrc.indexOf('function commitActivateProfile')
  const forceAt = appSrc.indexOf('force && sessionState', start)
  assert.ok(forceAt >= 0, 'branch force')
  const slice = appSrc.slice(forceAt, forceAt + 900)
  assert.match(slice, /cancelAll\s*\(/)
  assert.match(fnBody('dropInMemorySession'), /cancelAll\s*\(/)
})

test('goToStrength no suelta wake; el resumen sí', () => {
  const go = fnBody('goToStrength')
  assert.doesNotMatch(go, /releaseWakeLock/)
  assert.match(go, /openSessionView\('fuerza'/)
  assert.match(appSrc, /if \(view === 'fuerza'\) \{[\s\S]*?askWake\(\)/)
  assert.match(appSrc, /else if \(view === 'resumen'\) \{[\s\S]*?releaseWakeLock/)
})

test('onVisible reanuda fuerza: no early-return ciego en strength-only', () => {
  const body = fnBody('onVisible')
  const resumeAt = body.indexOf('resumeRestIfNeeded')
  const wakeAt = body.indexOf('askWake()')
  const returnAt = body.indexOf("mode === 'strength-only') return")
  assert.ok(resumeAt >= 0, 'debe llamar resumeRestIfNeeded')
  assert.ok(wakeAt >= 0, 'debe pedir wake también en fuerza')
  assert.ok(returnAt > resumeAt, 'el return strength-only va después de reanudar')
  assert.ok(returnAt > wakeAt, 'askWake va antes del return strength-only')
  assert.match(body, /if \(live\.view !== 'resumen'\) askWake\(\)/)
  assert.match(body, /ensureLiveSpoter\s*\(/)
  assert.match(body, /ensureSpoterTick\s*\(/)
  assert.match(body, /renderStrength\s*\(/)
})

test('paintRest arma Sigue con restNextUp; renderStrength no toca el overlay', () => {
  const paint = fnBody('paintRest')
  assert.match(paint, /restFollowLabel\s*\(/)
  const follow = fnBody('restFollowLabel')
  assert.match(follow, /restNextUp\s*\(\s*live\.strength\s*,\s*live\.restingExerciseId\s*\)/)
  assert.match(follow, /rest\.hint/)
  const render = fnBody('renderStrength')
  assert.doesNotMatch(render, /rest-overlay/)
  assert.doesNotMatch(render, /overlay\.hidden/)
  assert.match(render, /awaitingPlay/)
  assert.match(render, /rest\.active\s*&&\s*!spoterOn\(\)/)
  assert.match(render, /awaiting:\s*awaitingPlay/)
  assert.match(render, /confirmLocked\(\)/)
  assert.match(fnBody('startRest'), /overlay\.hidden\s*=\s*false/)
  assert.match(fnBody('clearRest'), /overlay\.hidden\s*=\s*true/)
  assert.match(fnBody('resumeRestIfNeeded'), /overlay\.hidden\s*=\s*false/)
  const persist = fnBody('persistHelpSummary')
  assert.match(persist, /if \(live\.strength\) renderStrength\(\)/)
  assert.doesNotMatch(persist, /restCued/)
  assert.doesNotMatch(fnBody('confirmExerciseMatch'), /restCued|clearRest|startRest/)
  assert.doesNotMatch(fnBody('clearExerciseMatch'), /restCued|clearRest|startRest/)
})

test('visibilitychange y pagehide flushean live+session', () => {
  assert.match(appSrc, /document\.addEventListener\('visibilitychange',\s*onVisibilityChange\)/)
  assert.match(appSrc, /window\.addEventListener\('pagehide',\s*flushLiveSession\)/)
  const flush = fnBody('flushLiveSession')
  assert.match(flush, /writeLive\s*\(/)
  assert.match(flush, /writeSession\s*\(/)
  const change = fnBody('onVisibilityChange')
  assert.match(change, /visibilityState === 'hidden'/)
  assert.match(change, /flushLiveSession\s*\(/)
  assert.match(change, /onVisible\s*\(/)
})

test('la fuerza de la sesión sale de ownedExercisesOf en arranque, restore y render', () => {
  const helper = fnBody('strengthStateForSession')
  assert.match(helper, /store\.get\(sessionState\?\.routineId\)/)
  assert.match(helper, /legsWeekForRoutine\(routine, store\.getSettings\(\)\.legsWeek\)/)
  assert.match(helper, /ownedExercisesOf\(routine\)/)
  assert.match(fnBody('beginRun'), /strengthStateForSession\(snap\)/)
  assert.match(fnBody('restoreOrRoute'), /strengthStateForSession\(restored\.planSnapshot\)/)
  assert.match(fnBody('renderStrength'), /strengthStateForSession\(sessionState\?\.planSnapshot \|\| store\.getPlan\(\)\)/)
})

test('syncControls: Pasar a fuerza solo sin traslado; la clave incluye la etiqueta', () => {
  const label = fnBody('arriveControlLabel')
  assert.match(label, /hasStrengthPart\(store\.get\(sessionState\?\.routineId\)\) && view\.hidden\) return 'Pasar a fuerza'/)
  assert.match(label, /return view\.arriveLabel/)
  const body = fnBody('syncControls')
  assert.match(body, /arriveControlLabel\(\)/)
  assert.match(body, /\$\{mode\}\|\$\{arriveLabel\}/)
  assert.match(body, /controlsKey/)
})

test('Parar en cardio ofrece Pasar a fuerza sin borrar; strength-only no', () => {
  const paint = fnBody('paintStopToStrength')
  assert.match(paint, /mode !== 'strength-only'/)
  assert.match(paint, /view === 'curso' \|\| view === 'traslado'/)
  assert.match(paint, /hasStrengthPart\(store\.get\(sessionState\?\.routineId\)\)/)
  assert.match(fnBody('askStopSession'), /paintStopToStrength\(\)/)
  const at = appSrc.indexOf("el('stop-to-strength')?.addEventListener")
  const end = appSrc.indexOf("el('stop-confirm')", at)
  assert.ok(at >= 0 && end > at, 'handler stop-to-strength')
  const slice = appSrc.slice(at, end)
  assert.match(slice, /closeDialogs\(\)/)
  assert.match(slice, /sessionState\?\.arrivedAt != null \|\| live\.view === 'traslado'/)
  assert.match(slice, /if \(live\.pendingGap\) completeTraslado\(\)/)
  assert.match(slice, /else goToStrength\(\)/)
  const branch = slice.indexOf("arrivedAt != null || live.view === 'traslado'")
  const completeAt = slice.indexOf('completeTraslado()')
  const goAt = slice.indexOf('goToStrength()')
  const arriveAt = slice.indexOf('arriveSession()')
  assert.ok(branch >= 0 && completeAt > branch && goAt > completeAt && arriveAt > goAt, 'arriveSession solo si aún no se llegó')
  assert.doesNotMatch(slice, /abortSession/)
})

test('Nueva rutina cierra el diálogo sin deshacer el hash del editor', () => {
  const at = appSrc.indexOf("el('dlg-kind')?.addEventListener")
  const end = appSrc.indexOf("el('editor-form')", at)
  assert.ok(at >= 0 && end > at, 'handler dlg-kind')
  const slice = appSrc.slice(at, end)
  assert.match(slice, /closeModal\(el\('dlg-kind'\), \{ fromHistory: true \}\)/)
  assert.match(slice, /setHash\(`#editor\/nueva-\$\{kind\}`, true\)/)
  assert.match(slice, /route\(\)/)
  assert.doesNotMatch(slice, /location\.hash = `#editor\/nueva-/)
})

test('el historial no pisa el grano guardado al volver de una salida', () => {
  for (const name of ['returnFromOuting', 'renderHistory']) {
    assert.doesNotMatch(fnBody(name), /historyGrain:\s*'day'/)
  }
})

test('fuerza primero: beginRun sin loops, seguir con cardio y restaurar', () => {
  const begin = fnBody('beginRun')
  const at = begin.indexOf("orderOf(dayRoutine) === 'strength-first'")
  assert.ok(at > begin.indexOf("mode === 'strength-only'"), 'strength-only queda antes')
  const ret = begin.indexOf('return', at)
  const branch = begin.slice(at, ret)
  assert.match(branch, /live\.order = 'strength-first'/)
  assert.match(branch, /strengthStartedAt = now/)
  assert.match(branch, /goToStrength\s*\(/)
  assert.doesNotMatch(branch, /startLoops\s*\(/)
  assert.match(begin.slice(ret), /startLoops\s*\(/)
  const startCardio = fnBody('startCardioAfterStrength')
  assert.match(startCardio, /session\.rebase\(/)
  assert.match(startCardio, /armAudio\(/)
  assert.match(startCardio, /startLoops\(/)
  assert.match(startCardio, /openSessionView\('curso'/)
  const rebaseAt = startCardio.indexOf('session.rebase')
  const audioAt = startCardio.indexOf('armAudio')
  const loopsAt = startCardio.indexOf('startLoops')
  const openAt = startCardio.indexOf("openSessionView('curso'")
  assert.ok(rebaseAt >= 0 && audioAt > rebaseAt && loopsAt > audioAt && openAt > loopsAt)
  const clickAt = appSrc.indexOf("el('fuerza-done')?.addEventListener")
  const click = appSrc.slice(clickAt, clickAt + 400)
  assert.match(click, /startCardioAfterStrength\(\)/)
  assert.match(fnBody('paintFuerzaDone'), /Seguir con cardio/)
  assert.match(fnBody('paintFuerzaDone'), /i-runner/)
  assert.match(fnBody('paintFuerzaDone'), /Ir al resumen/)
  const arrive = fnBody('arriveControlLabel')
  assert.match(arrive, /strengthEndedAt/)
  assert.match(arrive, /hasStrengthPart\(store\.get\(sessionState\?\.routineId\)\) && view\.hidden\) return 'Pasar a fuerza'/)
  const paint = fnBody('paintStopToStrength')
  assert.match(paint, /strengthEndedAt/)
  assert.match(paint, /strengthAhead/)
  const arriveSession = fnBody('arriveSession')
  assert.match(arriveSession, /strength-first/)
  assert.match(arriveSession, /openSessionView\('resumen'/)
  const restore = fnBody('restoreOrRoute')
  const pending = restore.indexOf("live.order === 'strength-first'")
  const loops = restore.indexOf('startLoops')
  assert.ok(pending >= 0 && pending < loops, 'fuerza pendiente no arranca loops')
  assert.match(restore, /strengthEndedAt/)
  const css = readFileSync(join(root, 'styles.css'), 'utf8')
  assert.match(css, /\.ex \.chip\.lg\s*\{[^}]*width:\s*24px/)
  assert.match(css, /\.ex \.chip\.lg\s*\{[^}]*height:\s*24px/)
  assert.match(css, /\.ex h2\s*\{[^}]*font-size:\s*var\(--fs-3xl\)/)
  assert.match(css, /\.ex \.phase-copy\s*\{[^}]*order:\s*-1/)
  const save = fnBody('saveCurrentSession')
  assert.match(save, /cardioStartedAt/)
  assert.match(save, /strengthEndedAt/)
  assert.match(save, /order: 'strength-first'/)
  assert.match(save, /strengthStartedAt/)
})

test('parar no deja el aviso de versión nueva si el CACHE no cambió', () => {
  const body = fnBody('abortSession')
  assert.doesNotMatch(body, /showUpdateBanner\(\)/)
  assert.match(body, /offerUpdateIfRemoteNewer\(\)/)
})
