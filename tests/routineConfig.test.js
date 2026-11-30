import { test } from 'node:test'
import assert from 'node:assert/strict'
import { keysFor, STORAGE_KEYS } from '../src/config.js'
import { ARMANDO_PLAN, GENERIC_PLAN, SEED_PLAN } from '../src/plan.js'
import {
  sanitizeConfig,
  seedFor,
  resolveRoutine,
  resolveRunMode,
  effectiveGaps,
} from '../src/routineConfig.js'
import { createUser, migrateLegacyIfNeeded } from '../src/users.js'

const levels = SEED_PLAN.levels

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

function kindsOf(resolved) {
  return resolved.stages.map((stage) => stage.kind)
}

test('seedFor armando, novia y neutro', () => {
  assert.deepEqual(seedFor('armando'), {
    name: '',
    commute: 'home_park',
    commuteModes: ['walk'],
    cardio: 'outdoor_intervals',
    strengthVenues: ['bars'],
    order: 'cardio_then_strength',
    timeBudgetMin: 30,
    intensity: 'easy',
    daysPerWeek: 3,
    source: 'config',
  })
  assert.deepEqual(seedFor('novia'), {
    name: '',
    commute: 'home_work',
    commuteModes: ['walk'],
    cardio: 'none',
    strengthVenues: [],
    order: 'cardio_then_strength',
    timeBudgetMin: 20,
    intensity: 'easy',
    daysPerWeek: 5,
    source: 'config',
  })
  assert.deepEqual(seedFor('invitado'), {
    name: '',
    commute: 'none',
    commuteModes: ['walk'],
    cardio: 'outdoor_intervals',
    strengthVenues: ['bars'],
    order: 'cardio_then_strength',
    timeBudgetMin: 30,
    intensity: 'easy',
    daysPerWeek: 3,
    source: 'config',
  })
  assert.notEqual(seedFor('armando'), seedFor('armando'))
})

test('Armando resuelto: commute, cardio, transfer, strength y gap g-park-bars', () => {
  const resolved = resolveRoutine(seedFor('armando'), levels)
  assert.deepEqual(kindsOf(resolved), ['commute', 'cardio', 'transfer', 'strength'])
  assert.equal(resolved.gaps.length, 1)
  assert.equal(resolved.gaps[0].id, 'g-park-bars')
  assert.equal(resolved.gaps[0].after, 'cardio')
  assert.equal(resolved.gaps[0].mode, 'libre')
  assert.equal(resolved.gaps[0].label, 'Caminá hasta las barras')
  assert.equal(resolved.gaps[0].cta, 'Empezar fuerza')
  assert.equal(resolved.meta.levelId, 1)
  assert.equal(resolved.blocks, 4)
})

test('Novia resuelta: solo commute', () => {
  const resolved = resolveRoutine(seedFor('novia'), levels)
  assert.deepEqual(kindsOf(resolved), ['commute'])
  assert.deepEqual(resolved.gaps, [])
})

test('gym y cinta con strength_then_cardio inserta transfer', () => {
  const resolved = resolveRoutine({
    commute: 'none',
    cardio: 'machine',
    strength: 'gym',
    order: 'strength_then_cardio',
    timeBudgetMin: 30,
    intensity: 'easy',
    daysPerWeek: 3,
    source: 'config',
  }, levels)
  assert.deepEqual(kindsOf(resolved), ['strength', 'transfer', 'cardio'])
  assert.equal(resolved.gaps[0].id, 'g-gym-machine')
  assert.equal(resolved.gaps[0].after, 'strength')
  assert.equal(resolved.gaps[0].label, 'Pasá a la cinta')
  assert.equal(resolved.gaps[0].cta, 'Continuar')
})

test('nivel 3 usa walk 90 del plan, no el catálogo del prototipo', () => {
  const resolved = resolveRoutine({
    commute: 'none',
    cardio: 'outdoor_intervals',
    strength: 'none',
    order: 'cardio_then_strength',
    timeBudgetMin: 45,
    intensity: 'hard',
    daysPerWeek: 3,
    source: 'config',
  }, levels)
  assert.equal(resolved.meta.levelId, 3)
  assert.equal(resolved.walkSec, 90)
  assert.equal(resolved.jogSec, 60)
  assert.equal(resolved.warmupSec, 300)
  assert.equal(resolved.blocks, 5)
  const cardio = resolved.stages.find((stage) => stage.kind === 'cardio')
  assert.equal(cardio.walkSec, 90)
  assert.notEqual(cardio.walkSec, 75)
})

test('la dificultad Media permanece en nivel 2 aun con 45 minutos', () => {
  const resolved = resolveRoutine({ ...seedFor(), intensity: 'firm', timeBudgetMin: 45 }, levels)
  assert.equal(resolved.meta.levelId, 2)
})

test('normaliza preferencias legadas y conserva las nuevas al volver del almacenamiento', () => {
  const legacy = sanitizeConfig({ commuteMode: 'jog', strength: 'bars', intensity: 'easy' })
  assert.deepEqual(legacy.commuteModes, ['jog'])
  assert.deepEqual(legacy.strengthVenues, ['bars'])
  assert.equal(resolveRoutine(legacy, levels).meta.levelId, 1)
  assert.deepEqual(sanitizeConfig({ strength: 'none' }).strengthVenues, [])
  const config = sanitizeConfig({
    name: `  ${'a'.repeat(43)}  `,
    commuteModes: ['jog', 'walk', 'jog'],
    strengthVenues: ['gym', 'bars', 'unknown'],
    intensity: 'hard',
  })
  assert.equal(config.name, 'a'.repeat(40))
  assert.deepEqual(config.commuteModes, ['jog', 'walk'])
  assert.deepEqual(config.strengthVenues, ['gym', 'bars'])
  assert.deepEqual(sanitizeConfig(JSON.parse(JSON.stringify(config))), config)
})

test('varios modos y lugares se resumen en sus etapas y el primer lugar determina el traslado', () => {
  const result = resolveRoutine({
    commute: 'home_park', commuteModes: ['walk', 'jog'], strengthVenues: ['bars', 'bodyweight'],
  }, levels)
  const commute = result.stages.find((stage) => stage.kind === 'commute')
  assert.match(commute.label, /caminata \+ trote suave/)
  const strength = result.stages.filter((stage) => stage.kind === 'strength')
  assert.equal(strength.length, 1)
  assert.match(strength[0].label, /barras \+ peso corporal/)
  assert.equal(strength[0].venue, 'bars')
  assert.equal(result.gaps[0].id, 'g-park-bars')
})

test('opciones vacías o desconocidas tienen valores aplicables', () => {
  const config = sanitizeConfig({ commute: 'home_work', commuteModes: [], strengthVenues: [], intensity: 'brutal' })
  assert.deepEqual(config.commuteModes, ['walk'])
  assert.deepEqual(config.strengthVenues, [])
  assert.equal(config.intensity, 'easy')
  const resolved = resolveRoutine(config, levels)
  assert.equal(resolved.meta.levelId, 1)
  assert.ok(!resolved.stages.some((stage) => stage.kind === 'strength'))
})

test('sanitizeConfig recorta daysPerWeek y cardio desconocido', () => {
  const low = sanitizeConfig({ daysPerWeek: 0, cardio: ' millas ' })
  assert.equal(low.daysPerWeek, 1)
  assert.equal(low.cardio, 'outdoor_intervals')
  const high = sanitizeConfig({ daysPerWeek: 9, cardio: 'unknown' })
  assert.equal(high.daysPerWeek, 7)
  assert.equal(high.cardio, 'outdoor_intervals')
})

test('resolveRoutine no tira con config inválida', () => {
  const resolved = resolveRoutine({ daysPerWeek: 0, cardio: 'nope', order: 'zzz' }, levels)
  assert.ok(Array.isArray(resolved.stages))
  assert.equal(resolved.daysPerWeek, 1)
})

test('effectiveGaps pisa label/cta/mode/seconds y omite dismissed', () => {
  const resolved = resolveRoutine(seedFor('armando'), levels)
  const patched = effectiveGaps(resolved, {
    items: [{
      id: 'g-park-bars',
      label: 'Andá a las barras',
      cta: 'Listo',
      mode: 'timed',
      seconds: 180,
    }],
    dismissed: [],
  })
  assert.equal(patched.length, 1)
  assert.equal(patched[0].id, 'g-park-bars')
  assert.equal(patched[0].after, 'cardio')
  assert.equal(patched[0].label, 'Andá a las barras')
  assert.equal(patched[0].cta, 'Listo')
  assert.equal(patched[0].mode, 'timed')
  assert.equal(patched[0].seconds, 180)
  const hidden = effectiveGaps(resolved, { items: [], dismissed: ['g-park-bars'] })
  assert.deepEqual(hidden, [])
})

test('createUser escribe semilla si no hay config y no pisa si ya hay', () => {
  const storage = memory()
  const created = createUser(storage, 'Ana')
  assert.equal(created.ok, true)
  const keys = keysFor(created.user.id)
  assert.deepEqual(JSON.parse(storage.getItem(keys.routineConfig)), seedFor())
  assert.deepEqual(JSON.parse(storage.getItem(keys.plan)), JSON.parse(JSON.stringify(GENERIC_PLAN)))

  const custom = { ...seedFor('invitado'), timeBudgetMin: 60, commute: 'home_gym' }
  const customPlan = { version: 1, levels: [{ id: 1, jogSec: 15, walkSec: 90, blocks: 3, warmupSec: 300, maxJogSec: 60 }], strength: { upper: [], lower: { semana1: [], semana2: [] } } }
  const reserved = memory({
    [keysFor('ana').routineConfig]: JSON.stringify(custom),
    [keysFor('ana').plan]: JSON.stringify(customPlan),
  })
  const again = createUser(reserved, 'Ana')
  assert.equal(again.ok, true)
  assert.equal(again.user.id, 'ana')
  assert.deepEqual(JSON.parse(reserved.getItem(keysFor('ana').routineConfig)), custom)
  assert.deepEqual(JSON.parse(reserved.getItem(keysFor('ana').plan)), customPlan)
})

test('migración escribe semillas de armando y novia sin pisar', () => {
  const empty = memory()
  migrateLegacyIfNeeded(empty)
  assert.equal(empty.getItem(keysFor('armando').routineConfig), null)
  assert.equal(empty.getItem(keysFor('novia').routineConfig), null)
  assert.deepEqual(JSON.parse(empty.getItem('getfit.meta.v1')), { activeUserId: null, users: [] })

  const customArmando = { ...seedFor('armando'), timeBudgetMin: 45 }
  const withGlobals = memory({
    [STORAGE_KEYS.routines]: JSON.stringify([{ id: 'r-old' }]),
    [keysFor('armando').routineConfig]: JSON.stringify(customArmando),
  })
  migrateLegacyIfNeeded(withGlobals)
  assert.deepEqual(JSON.parse(withGlobals.getItem(keysFor('armando').routineConfig)), customArmando)
  assert.deepEqual(JSON.parse(withGlobals.getItem(keysFor('novia').routineConfig)), seedFor('novia'))
  assert.deepEqual(
    JSON.parse(withGlobals.getItem(keysFor('armando').plan)),
    JSON.parse(JSON.stringify(ARMANDO_PLAN)),
  )
})

test('createUser Armando o Michelle recibe plantilla genérica, no la personal', () => {
  const storage = memory()
  const armando = createUser(storage, 'Armando')
  const michelle = createUser(storage, 'Michelle')
  assert.equal(armando.ok, true)
  assert.equal(michelle.ok, true)
  assert.deepEqual(JSON.parse(storage.getItem(keysFor(armando.user.id).routineConfig)), seedFor())
  assert.deepEqual(JSON.parse(storage.getItem(keysFor(michelle.user.id).routineConfig)), seedFor())
  assert.notDeepEqual(seedFor(), seedFor('armando'))
})

test('resolveRunMode es strength-only con cardio No o con orden Solo fuerza', () => {
  const noneCardio = resolveRoutine({
    commute: 'none',
    cardio: 'none',
    strength: 'bars',
    order: 'cardio_then_strength',
    timeBudgetMin: 30,
    intensity: 'easy',
    daysPerWeek: 3,
    source: 'config',
  }, levels)
  assert.deepEqual(kindsOf(noneCardio), ['strength'])
  assert.equal(resolveRunMode({
    cardio: 'none',
    strength: 'bars',
    order: 'cardio_then_strength',
  }, levels), 'strength-only')
  assert.equal(resolveRunMode({
    cardio: 'outdoor_intervals',
    strength: 'bars',
    order: 'strength_only',
  }, levels), 'strength-only')
  assert.equal(resolveRunMode(seedFor('armando'), levels), 'intervals')
})

test('dayPattern reparte n días con lun=0 y round(i*6/(n-1))', () => {
  const three = resolveRoutine({ ...seedFor('armando'), daysPerWeek: 3 }, levels)
  assert.deepEqual(three.dayPattern, [1, 0, 0, 1, 0, 0, 1])
  const one = resolveRoutine({ ...seedFor('armando'), daysPerWeek: 1 }, levels)
  assert.deepEqual(one.dayPattern, [1, 0, 0, 0, 0, 0, 0])
  const seven = resolveRoutine({ ...seedFor('armando'), daysPerWeek: 7 }, levels)
  assert.deepEqual(seven.dayPattern, [1, 1, 1, 1, 1, 1, 1])
})
