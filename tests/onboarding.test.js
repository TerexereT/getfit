import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { GUEST_SPACE, META_KEY, ONBOARDING_KEY, accountSpaceId, onboardingKeyFor } from '../src/config.js'
import { createUser, migrateLegacyIfNeeded, setAccountContext } from '../src/users.js'
import {
  isOnboardingSeen,
  markOnboardingSeen,
  readOnboarding,
  shouldShowOnboarding,
} from '../src/onboarding.js'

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

test('onboardingKeyFor: invitado global, cuenta namespaced', () => {
  assert.equal(onboardingKeyFor('guest'), ONBOARDING_KEY)
  assert.equal(onboardingKeyFor(accountSpaceId('uid-1')), 'getfit.onboarding.acct.uid-1.v1')
})

test('flag no visto: meta vacía y seen !== true muestra tutorial', () => {
  const storage = memory()
  migrateLegacyIfNeeded(storage)
  assert.deepEqual(JSON.parse(storage.getItem(ONBOARDING_KEY)), { seen: false })
  assert.equal(readOnboarding(storage).seen, false)
  assert.equal(isOnboardingSeen(storage), false)
  assert.equal(shouldShowOnboarding(storage), true)
})

test('Empezar marca seen y no reabre', () => {
  const storage = memory()
  migrateLegacyIfNeeded(storage)
  assert.equal(shouldShowOnboarding(storage), true)
  markOnboardingSeen(storage)
  assert.deepEqual(JSON.parse(storage.getItem(ONBOARDING_KEY)), { seen: true })
  assert.equal(isOnboardingSeen(storage), true)
  assert.equal(shouldShowOnboarding(storage), false)
})

test('tutorial ya visto sin perfiles no reabre', () => {
  const storage = memory({
    [META_KEY]: JSON.stringify({ activeUserId: null, users: [] }),
    [ONBOARDING_KEY]: JSON.stringify({ seen: true }),
  })
  assert.equal(shouldShowOnboarding(storage), false)
  assert.equal(isOnboardingSeen(storage), true)
})

test('el tutorial se muestra una vez por dispositivo aunque ya haya perfiles', () => {
  const storage = memory()
  migrateLegacyIfNeeded(storage)
  const created = createUser(storage, 'Ana')
  assert.equal(created.ok, true)
  assert.equal(isOnboardingSeen(storage), false)
  assert.equal(shouldShowOnboarding(storage), true)
})

test('el tutorial visto en el dispositivo no se repite al abrir una cuenta', () => {
  const storage = memory()
  migrateLegacyIfNeeded(storage)
  markOnboardingSeen(storage)
  assert.equal(shouldShowOnboarding(storage), false)
  const spaceId = setAccountContext(storage, 'uid-new')
  assert.equal(shouldShowOnboarding(storage, spaceId), false)
  assert.deepEqual(JSON.parse(storage.getItem(ONBOARDING_KEY)), { seen: true })
  const other = memory()
  migrateLegacyIfNeeded(other)
  const accountOnly = setAccountContext(other, 'uid-2')
  markOnboardingSeen(other, accountOnly)
  assert.equal(shouldShowOnboarding(other), true)
  assert.equal(isOnboardingSeen(other, GUEST_SPACE), false)
})

test('HTML del tutorial: 4 slides, pager, Saltar, Anterior, Siguiente y engranaje a ajustes', () => {
  const html = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'index.html'), 'utf8')
  const match = html.match(/<section[^>]*data-screen="onboarding"[\s\S]*?<\/section>/)
  assert.ok(match, 'data-screen="onboarding"')
  const section = match[0]
  assert.doesNotMatch(section, /has-tabs/)
  assert.equal((section.match(/data-onb-slide/g) || []).length, 4)
  assert.match(section, />Hoy toca</)
  assert.match(section, />Tu rutina</)
  assert.match(section, />Fuerza con guía</)
  assert.match(section, />Perfiles y cuenta</)
  assert.ok(section.includes('id="onboarding-skip"'))
  assert.ok(section.includes('id="onboarding-prev"'))
  assert.ok(section.includes('id="onboarding-next"'))
  assert.ok(section.includes('id="onboarding-pager"'))
  assert.ok(section.includes('id="onboarding-settings"'))
  assert.match(section, /href="#ajustes"/)
  assert.match(section, />Saltar</)
  assert.match(section, />Anterior</)
  assert.match(section, />Siguiente</)
  assert.match(section, /aria-label="Pasos del tutorial"/)
})
