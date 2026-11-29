import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  EXERCISE_REF_SCHEMA,
  EXERCISEAPI_PROVIDER,
  SEED_ALIASES,
  canonicalFromAlias,
  buildExerciseRef,
  resolveLookup,
  pickBestMatch,
  isExerciseRef,
} from '../src/exerciseMatch.js'

const assisted = { id: 'assisted-pullup', name: 'Dominada asistida' }

const apiAssisted = {
  id: 'Assisted_Pull_Up',
  name: 'Assisted Pull-up',
  canonicalName: 'assisted pull-up',
}

test('alias seed assisted-pullup resuelve canonical EN', () => {
  assert.equal(SEED_ALIASES['assisted-pullup'], 'assisted pull-up')
  assert.equal(canonicalFromAlias(assisted), 'assisted pull-up')
  assert.equal(canonicalFromAlias('Dominada asistida'), 'assisted pull-up')
  const lookup = resolveLookup(assisted)
  assert.equal(lookup.method, 'alias')
  assert.equal(lookup.query, 'assisted pull-up')
  assert.equal(lookup.providerId, undefined)
})

test('nombres ES del seed apuntan a canonical EN', () => {
  assert.equal(canonicalFromAlias({ id: 'pushup', name: 'Flexiones' }), 'push-up')
  assert.equal(canonicalFromAlias({ id: 'dips', name: 'Fondos en paralelas' }), 'dip')
  assert.equal(canonicalFromAlias({ id: 'australian-row', name: 'Remo australiano' }), 'inverted row')
  assert.equal(canonicalFromAlias({ id: 'box-squat', name: 'Sentadilla a banco' }), 'box squat')
  assert.equal(canonicalFromAlias({ id: 'reverse-lunge', name: 'Zancada hacia atrás con apoyo' }), 'reverse lunge')
  assert.equal(canonicalFromAlias({ id: 'glute-bridge', name: 'Puente de glúteos' }), 'glute bridge')
  assert.equal(canonicalFromAlias({ id: 'calf-raise', name: 'Elevación de talones' }), 'calf raise')
})

test('resolveLookup prioriza provider id → canonical → alias → name', () => {
  const withProvider = {
    ...assisted,
    exerciseRef: {
      schema: EXERCISE_REF_SCHEMA,
      localId: 'assisted-pullup',
      localName: 'Dominada asistida',
      canonicalName: 'assisted pull-up',
      providers: {
        [EXERCISEAPI_PROVIDER]: {
          id: 'Assisted_Pull_Up',
          name: 'Assisted Pull-up',
          matchedAt: '2026-11-29T15:30:00.000Z',
          matchMethod: 'search',
        },
      },
    },
  }
  const providerLookup = resolveLookup(withProvider)
  assert.equal(providerLookup.method, 'provider')
  assert.equal(providerLookup.providerId, 'Assisted_Pull_Up')
  assert.equal(providerLookup.query, 'Assisted_Pull_Up')

  const withCanonical = {
    ...assisted,
    exerciseRef: {
      schema: EXERCISE_REF_SCHEMA,
      localId: 'assisted-pullup',
      localName: 'Dominada asistida',
      canonicalName: 'assisted pull-up',
      providers: {},
    },
  }
  assert.equal(resolveLookup(withCanonical).method, 'canonical')
  assert.equal(resolveLookup(withCanonical).query, 'assisted pull-up')
  assert.equal(resolveLookup(assisted).method, 'alias')

  const custom = { id: 'ex-combo', name: 'Combo de living' }
  const nameLookup = resolveLookup(custom)
  assert.equal(nameLookup.method, 'name')
  assert.equal(nameLookup.query, 'Combo de living')
})

test('pickBestMatch usa canonical EN del alias y no inventa id', () => {
  const lookup = resolveLookup(assisted)
  const hit = pickBestMatch([
    { id: 'Pull_Up', name: 'Pull-up', canonicalName: 'pull-up' },
    apiAssisted,
  ], lookup)
  assert.equal(hit.id, 'Assisted_Pull_Up')
  assert.equal(pickBestMatch([], lookup), null)
  assert.equal(pickBestMatch([apiAssisted], { method: 'name', query: 'Combo de living' }), null)
})

test('sin match no inventa provider id', () => {
  const local = { id: 'ex-custom', name: 'Combo de living' }
  const lookup = resolveLookup(local)
  assert.equal(lookup.method, 'name')
  assert.equal(lookup.providerId, undefined)
  const ref = buildExerciseRef({ local, matchMethod: 'name', now: '2026-11-29T15:30:00.000Z' })
  assert.equal(ref.schema, EXERCISE_REF_SCHEMA)
  assert.deepEqual(ref.providers, {})
  assert.equal(isExerciseRef(ref), true)
  assert.equal(pickBestMatch([apiAssisted], lookup), null)
})

test('buildExerciseRef copia pick.id real y no inventa si falta', () => {
  const withPick = buildExerciseRef({
    local: assisted,
    pick: apiAssisted,
    matchMethod: 'alias',
    now: '2026-11-29T15:30:00.000Z',
  })
  assert.equal(withPick.canonicalName, 'assisted pull-up')
  assert.deepEqual(withPick.providers[EXERCISEAPI_PROVIDER], {
    id: 'Assisted_Pull_Up',
    name: 'Assisted Pull-up',
    matchedAt: '2026-11-29T15:30:00.000Z',
    matchMethod: 'alias',
  })
  const namelessPick = buildExerciseRef({
    local: assisted,
    pick: { name: 'Assisted Pull-up', canonicalName: 'assisted pull-up' },
    matchMethod: 'search',
  })
  assert.deepEqual(namelessPick.providers, {})
  assert.equal(namelessPick.canonicalName, 'assisted pull-up')
})
