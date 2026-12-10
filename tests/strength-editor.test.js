import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { keysFor } from '../src/config.js'
import { GENERIC_PLAN, snapshotPlan, validateStrengthExercise, validateStrengthCatalog, replaceStrengthList, exerciseNameFromSnapshot, blankStrengthExercise } from '../src/plan.js'
import { SEED_PLAN } from './fixtures/plan-completo.js'
import { createStore } from '../src/store.js'
import { start, serialize, restore } from '../src/session.js'
import { createUser } from '../src/users.js'
import { seedFor } from '../src/routineConfig.js'
import { hasApplicableStrength, createStrengthState } from '../src/strength.js'
import { saveSession, getSession } from '../src/history.js'
import { suggestNext } from '../src/progression.js'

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

const validEx = {
  id: 'pushup',
  name: 'Flexiones',
  sets: 2,
  repsMin: 6,
  repsMax: 8,
  restSec: 90,
}

test('editor rechaza nombre vacío, rango invertido y valores no positivos', () => {
  assert.equal(validateStrengthExercise({ ...validEx, name: '' }).ok, false)
  assert.equal(validateStrengthExercise({ ...validEx, name: '   ' }).ok, false)
  assert.equal(validateStrengthExercise({ ...validEx, sets: 0 }).ok, false)
  assert.equal(validateStrengthExercise({ ...validEx, sets: -1 }).ok, false)
  assert.equal(validateStrengthExercise({ ...validEx, sets: 1.5 }).ok, false)
  assert.equal(validateStrengthExercise({ ...validEx, repsMin: 8, repsMax: 5 }).ok, false)
  assert.equal(validateStrengthExercise({ ...validEx, repsMin: 0, repsMax: 5 }).ok, false)
  assert.equal(validateStrengthExercise({ ...validEx, restSec: 0 }).ok, false)
  assert.equal(validateStrengthExercise({ ...validEx, restSec: -30 }).ok, false)
  assert.equal(validateStrengthExercise(validEx).ok, true)
})

test('catálogo inválido no pisa el plan previo vía savePlan', () => {
  const store = createStore(memory())
  const before = store.getPlan()
  const originName = before.strength.upper[0].name
  const bad = structuredClone(before)
  bad.strength.upper[0].name = ''
  assert.equal(validateStrengthCatalog(bad.strength).ok, false)
  const rejected = replaceStrengthList(before, 'upper', bad.strength.upper)
  assert.equal(rejected.ok, false)
  assert.equal(store.getPlan().strength.upper[0].name, originName)
  assert.equal(GENERIC_PLAN.strength.upper[0].name, originName)
})

test('editar conserva ID, lateralidad y variantes; savePlan no toca la semilla ni otro perfil', () => {
  const storage = memory()
  const a = createStore(storage, keysFor('ana'))
  const b = createStore(storage, keysFor('beto'))
  a.savePlan(snapshotPlan(SEED_PLAN))
  const planA = a.getPlan()
  b.getPlan()
  const upper = planA.strength.upper.map((item) => (
    item.id === 'assisted-pullup' ? { ...item, name: 'Dominada casa', sets: 4 } : item
  ))
  const result = replaceStrengthList(planA, 'upper', upper)
  assert.equal(result.ok, true)
  const pull = result.plan.strength.upper.find((item) => item.id === 'assisted-pullup')
  assert.equal(pull.id, 'assisted-pullup')
  assert.equal(pull.name, 'Dominada casa')
  assert.equal(pull.sets, 4)
  assert.deepEqual(pull.variants, SEED_PLAN.strength.upper[0].variants)
  const legs = planA.strength.lower.semana1.map((item) => (
    item.id === 'reverse-lunge' ? { ...item, name: 'Zancada', repsMin: 6, repsMax: 6 } : item
  ))
  const legsResult = replaceStrengthList(result.plan, 'semana1', legs)
  assert.equal(legsResult.ok, true)
  const lunge = legsResult.plan.strength.lower.semana1.find((item) => item.id === 'reverse-lunge')
  assert.equal(lunge.side, 'LR')
  assert.equal(lunge.id, 'reverse-lunge')
  a.savePlan(legsResult.plan)
  assert.equal(a.getPlan().strength.upper[0].name, 'Dominada casa')
  assert.equal(b.getPlan().strength.upper[0].name, GENERIC_PLAN.strength.upper[0].name)
  assert.equal(SEED_PLAN.strength.upper[0].name, 'Dominada asistida')
  assert.equal(SEED_PLAN.strength.lower.semana1.find((item) => item.id === 'reverse-lunge').name, 'Zancada hacia atrás con apoyo')
})

test('agregar y reordenar mantiene IDs estables y exige ≥1 ejercicio aplicable', () => {
  const plan = snapshotPlan(SEED_PLAN)
  const extra = blankStrengthExercise(plan.strength)
  const added = replaceStrengthList(plan, 'upper', [...plan.strength.upper, extra])
  assert.equal(added.ok, true)
  assert.equal(added.plan.strength.upper.at(-1).id, extra.id)
  assert.match(extra.id, /^ex-/)
  const reversed = [...added.plan.strength.upper].reverse()
  const ids = added.plan.strength.upper.map((item) => item.id)
  const reordered = replaceStrengthList(added.plan, 'upper', reversed)
  assert.deepEqual(reordered.plan.strength.upper.map((item) => item.id), ids.slice().reverse())
  assert.equal(hasApplicableStrength(SEED_PLAN, 1), true)
  const empty = replaceStrengthList(plan, 'upper', [])
  const noLegs1 = replaceStrengthList(empty.plan, 'semana1', [])
  const noLegs2 = replaceStrengthList(noLegs1.plan, 'semana2', [])
  assert.equal(hasApplicableStrength(noLegs2.plan, 1), false)
  assert.equal(createStrengthState({ catalog: noLegs2.plan.strength, legsWeek: 1 }).exercises.length, 0)
})

test('perfiles nuevos Armando/Michelle arrancan con plantilla genérica y catálogo editable', () => {
  const storage = memory()
  const created = createUser(storage, 'Armando')
  assert.equal(created.user.id, 'armando')
  assert.deepEqual(JSON.parse(storage.getItem(keysFor('armando').routineConfig)), seedFor())
  const store = createStore(storage, keysFor('armando'))
  assert.deepEqual(
    store.getPlan().strength.upper.map((item) => item.id),
    GENERIC_PLAN.strength.upper.map((item) => item.id),
  )
  assert.equal(store.getPlan().strength.upper.some((item) => item.name === 'Dominada asistida'), false)
  const michelle = createUser(storage, 'Michelle')
  assert.deepEqual(JSON.parse(storage.getItem(keysFor(michelle.user.id).routineConfig)), seedFor())
})

test('session start/restore conserva modo strength-only y snapshot del plan', () => {
  const snap = snapshotPlan(SEED_PLAN)
  const started = start('level-1', 1000, { mode: 'strength-only', planSnapshot: snap })
  assert.equal(started.mode, 'strength-only')
  assert.equal(started.planSnapshot.strength.upper[0].name, 'Dominada asistida')
  const restored = restore(serialize(started))
  assert.equal(restored.mode, 'strength-only')
  assert.equal(restored.planSnapshot.strength.upper[0].id, 'assisted-pullup')
  assert.equal(restore(serialize(start('s1', 1, { mode: 'intervals' }))).mode, 'intervals')
})

test('beginRun strength-only abre fuerza sin cronómetro ni cues de cardio', () => {
  const begin = fnBody('beginRun')
  assert.match(begin, /mode === 'strength-only'/)
  assert.match(begin, /goToStrength\s*\(/)
  assert.doesNotMatch(begin.slice(begin.indexOf("mode === 'strength-only'"), begin.indexOf('return')), /startLoops\s*\(/)
  assert.doesNotMatch(begin.slice(begin.indexOf("mode === 'strength-only'"), begin.indexOf('return')), /armAudio\s*\(/)
  const startBody = fnBody('startSession')
  assert.match(startBody, /sessionModeOf/)
  assert.match(startBody, /routineCanStart/)
  assert.match(startBody, /beginRun\('strength-only'/)
  assert.match(fnBody('routineCanStart'), /hasApplicableStrength/)
  const restoreBody = fnBody('restoreOrRoute')
  assert.match(restoreBody, /restored\.mode === 'strength-only'/)
  assert.match(restoreBody, /openSessionView\(view/)
  assert.ok(restoreBody.indexOf("restored.mode === 'strength-only'") < restoreBody.indexOf('startLoops'))
  const tick = fnBody('tickUI')
  assert.match(tick, /mode === 'strength-only'/)
})

test('snapshot histórico conserva el nombre aunque el plan vivo cambie', () => {
  const storage = memory()
  const snap = snapshotPlan(SEED_PLAN)
  const saved = saveSession(storage, {
    planSnapshot: snap,
    cardio: { mode: 'strength-only', actualJogMs: 0 },
    strength: [{
      exerciseId: 'pushup',
      variant: 'standard',
      sets: [{ setIndex: 1, reps: 6, variant: 'standard', rest: { startedAt: 10, endedAt: 100010 } }],
    }],
    status: 'complete',
  })
  assert.equal(exerciseNameFromSnapshot(saved.planSnapshot, 'pushup'), 'Flexiones')
  const live = structuredClone(SEED_PLAN)
  live.strength.upper.find((item) => item.id === 'pushup').name = 'Flexión de casa'
  assert.equal(exerciseNameFromSnapshot(getSession(storage, saved.id).planSnapshot, 'pushup'), 'Flexiones')
  assert.equal(exerciseNameFromSnapshot(live, 'pushup'), 'Flexión de casa')
  assert.equal(exerciseNameFromSnapshot(saved.planSnapshot, 'id-desaparecido'), 'id-desaparecido')
})

test('suggestNext ignora salidas strength-only al ofrecer nivel de trote', () => {
  const result = suggestNext({
    level: 1,
    recentSessions: [
      { level: 1, feel: 'comfortable', discomfort: false, mode: 'strength-only' },
      { level: 1, feel: 'comfortable', discomfort: false, cardio: { mode: 'strength-only' } },
      { level: 1, feel: 'comfortable', discomfort: false },
    ],
  })
  assert.notEqual(result.action, 'offer-level')
  const ready = suggestNext({
    level: 1,
    recentSessions: [
      { level: 1, feel: 'comfortable', discomfort: false, mode: 'strength-only' },
      { level: 1, feel: 'comfortable', discomfort: false },
      { level: 1, feel: 'comfortable', discomfort: false },
    ],
  })
  assert.equal(ready.action, 'offer-level')
  assert.equal(ready.level, 2)
})

function hintForSuggest(row) {
  return {
    level: row.level ?? row.levelId,
    feel: row.feel,
    discomfort: row.discomfort,
    mode: row.mode ?? row.cardio?.mode,
  }
}

test('dos sesiones strength-only comfortable no ofrecen nivel (mapper mode ?? cardio.mode)', () => {
  const rows = [
    { level: 1, feel: 'comfortable', discomfort: false, cardio: { mode: 'strength-only' } },
    { levelId: 1, feel: 'comfortable', discomfort: false, cardio: { mode: 'strength-only' } },
  ]
  const result = suggestNext({ level: 1, recentSessions: rows.map(hintForSuggest) })
  assert.notEqual(result.action, 'offer-level')
  assert.equal(result.action, 'none')
  assert.match(fnBody('hintForSuggest'), /mode:\s*row\.mode\s*\?\?\s*row\.cardio\?\.mode/)
  assert.match(fnBody('renderHome'), /sessions\.map\(hintForSuggest\)/)
  assert.match(appSrc, /listSessions\(localStorage, activeKeys\)\.map\(hintForSuggest\)/)
})

test('mismo id usa nombre de semana2 si legsWeek es 2', () => {
  const snap = {
    version: 1,
    legsWeek: 2,
    strength: {
      upper: [],
      lower: {
        semana1: [{ id: 'box-squat', name: 'Sentadilla s1' }],
        semana2: [{ id: 'box-squat', name: 'Sentadilla s2' }],
      },
    },
  }
  assert.equal(exerciseNameFromSnapshot(snap, 'box-squat'), 'Sentadilla s1')
  assert.equal(exerciseNameFromSnapshot(snap, 'box-squat', { legsWeek: 1 }), 'Sentadilla s1')
  assert.equal(exerciseNameFromSnapshot(snap, 'box-squat', { legsWeek: 2 }), 'Sentadilla s2')
  assert.equal(exerciseNameFromSnapshot(snap, 'box-squat', { group: 'lower', legsWeek: 2 }), 'Sentadilla s2')
  assert.match(appSrc, /legsWeek: extras\.legsWeek \?\? row\?\.legsWeek \?\? row\?\.planSnapshot\?\.legsWeek/)
})

test('buscador: catálogo no disponible muestra mensaje y Agregar con texto', () => {
  const help = readFileSync(join(root, 'src/exerciseHelp.js'), 'utf8')
  const body = fnBody('refreshEditorCatalogResults')
  assert.match(body, /No se pudo cargar el catálogo\./)
  assert.match(body, /category: editorSearch\.category/)
  assert.match(body, /muscle: editorSearch\.muscle/)
  assert.match(body, /equipment: editorSearch\.equipment/)
  assert.match(body, /searchCtx|editorSearch\.rows = result\.rows/)
  assert.match(body, /message = 'Buscando…'/)
  assert.match(appSrc, /if \(row\?\.exercise_id\) blank\.catalogExerciseId = row\.exercise_id/)
  assert.match(help, /Agregar «\$\{escapeHelpHtml\(label\)\}»/)
  assert.match(help, /Ejercicio propio con ese nombre/)
  assert.match(appSrc, /idPrefix: 'editor'/)
  assert.match(appSrc, /searchCtx\.rows \|\| \[\]/)
})

function loadFn(name) {
  return new Function(`return (${fnBody(name)})`)()
}

test('arrastrar la 3.ª a la 1.ª y soltar bajo la última reordena sin duplicar', () => {
  const editorDropIndex = loadFn('editorDropIndex')
  const placeEditorExercise = loadFn('placeEditorExercise')
  const items = [
    { id: 'a', name: 'Press' },
    { id: 'b', name: 'Remo' },
    { id: 'c', name: 'Plancha' },
  ]
  const toFirst = editorDropIndex([120, 220], 40)
  assert.equal(toFirst, 0)
  const raised = placeEditorExercise(items, 2, toFirst)
  assert.deepEqual(raised.map((row) => row.id), ['c', 'a', 'b'])
  const belowLast = editorDropIndex([120, 220], 900)
  assert.equal(belowLast, 2)
  const sunk = placeEditorExercise(items, 0, belowLast)
  assert.deepEqual(sunk.map((row) => row.id), ['b', 'c', 'a'])
  assert.equal(sunk.length, items.length)
  assert.equal(new Set(sunk.map((row) => row.id)).size, items.length)
  const alreadyLast = placeEditorExercise(items, 2, belowLast)
  assert.deepEqual(alreadyLast.map((row) => row.id), ['a', 'b', 'c'])
  const card = fnBody('renderEditorExerciseCard')
  assert.match(card, /class="drag"[^>]*aria-label="Mover ejercicio"/)
  assert.match(card, /class="icon-btn danger"[^>]*data-ex-remove/)
  assert.match(card, /aria-label="Eliminar ejercicio"/)
  assert.match(card, /#i-trash/)
  assert.doesNotMatch(card, /data-ex-up|data-ex-down/)
  assert.doesNotMatch(card, /confirm\s*\(|alert\s*\(|prompt\s*\(/)
  assert.match(card, /editorExercises = editorExercises\.filter\(\(row\) => row\.id !== item\.id\)/)
  assert.match(card, /bindEditorExerciseDrag\(card\)/)
  const drag = fnBody('bindEditorExerciseDrag')
  assert.match(drag, /pointerdown/)
  assert.match(drag, /setPointerCapture\(event\.pointerId\)/)
  assert.match(drag, /editorDragAnchor\(/)
  assert.match(drag, /applyEditorExerciseDomOrder\(\)/)
  assert.match(drag, /ArrowUp/)
  assert.match(drag, /ArrowDown/)
  assert.match(fnBody('editorDragAnchor'), /editorDropIndex\(/)
  assert.match(fnBody('applyEditorExerciseDomOrder'), /syncEditorExercisesFromDom\(\)/)
  assert.match(fnBody('moveEditorExerciseWithKeyboard'), /placeEditorExercise\(/)
  assert.match(fnBody('moveEditorExerciseWithKeyboard'), /announceEditorExercise\(/)
  assert.match(fnBody('announceEditorExercise'), /editor-ex-live/)
  const flip = fnBody('flipEditorCards')
  assert.match(fnBody('prefersReducedEditorMotion'), /prefers-reduced-motion: reduce/)
  assert.ok(flip.indexOf('prefersReducedEditorMotion()') < flip.indexOf('translateY'))
  assert.match(flip, /is-shifting/)
  assert.match(fnBody('readDraft'), /exercises: syncEditorExercisesFromDom\(\)/)
  assert.match(fnBody('readDraft'), /draft\.order/)
  assert.match(fnBody('renderEditor'), /orderOf\(/)
  assert.match(fnBody('renderEditorExerciseCard'), /class="ej-abrir"/)
  const html = readFileSync(join(root, 'index.html'), 'utf8')
  assert.match(html, /id="editor-ex-live"[^>]*aria-live="polite"/)
  assert.ok(html.indexOf('id="editor-ex-list"') < html.indexOf('id="editor-ex-add"'))
  const list = fnBody('renderEditorExerciseList')
  assert.match(list, /host\.replaceChildren\(\)/)
  assert.doesNotMatch(list, /editor-ex-add/)
  const css = readFileSync(join(root, 'styles.css'), 'utf8')
  assert.match(css, /\.ex-edit \{[^}]*border-radius:\s*var\(--r-card\)/)
  assert.match(css, /#editor-ex-list \.drag \{[^}]*min-height:\s*var\(--tap-sm\)[^}]*touch-action:\s*none/)
  assert.match(css, /#editor-ex-list \.icon-btn\.danger \{[^}]*min-height:\s*var\(--tap-sm\)[^}]*border-radius:\s*var\(--r-field\)/)
  assert.match(css, /#editor-ex-list \.input \{[^}]*min-height:\s*var\(--tap-sm\)[^}]*box-shadow:\s*var\(--well\)/)
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*#editor-ex-list \.ex-edit\.is-shifting \{ transition: none; \}/)
  assert.doesNotMatch(css, /\.ex-edit-tools \.icon-btn/)
  assert.doesNotMatch(css, /\.ex-edit \{[^}]*touch-action:\s*none/)
})
