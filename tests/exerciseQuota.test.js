import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  ACCOUNT_KIND,
  ACCOUNT_KIND_META_KEY,
  EXERCISE_QUOTA_STORAGE_KEY,
  QUOTA_LIMITS,
  UNLIMITED_QUOTA_EMAILS,
  accountKindLabel,
  createExerciseQuota,
  isUnlimitedQuotaUser,
  quotaBarHtml,
  quotaBlockedCopy,
  quotaCountsFrom,
  quotaLimitFor,
  readAccountKindFromUser,
  renderQuotaBar,
  signupMetadataForKind,
} from '../src/exerciseQuota.js'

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

function accountUser(id, kind) {
  const meta = {}
  if (kind) meta[ACCOUNT_KIND_META_KEY] = kind
  return { id, user_metadata: meta }
}

function quotaFor(kind, { id = 'u1', storage = memory() } = {}) {
  const q = createExerciseQuota({
    storage,
    signedIn: kind !== 'guest',
    spaceId: kind === 'guest' ? 'guest' : `acct.${id}`,
    user: kind === 'guest' ? null : accountUser(id, kind === 'guest' ? '' : kind),
  })
  return { q, storage }
}

test('límites: guest 0, trial 1, registered 3', () => {
  assert.equal(QUOTA_LIMITS.guest, 0)
  assert.equal(QUOTA_LIMITS.trial, 1)
  assert.equal(QUOTA_LIMITS.registered, 3)
  assert.equal(quotaLimitFor('guest'), 0)
  assert.equal(quotaLimitFor('trial'), 1)
  assert.equal(quotaLimitFor('registered'), 3)
  assert.equal(quotaLimitFor('otro'), 0)
})

test('signup nuevo default registered; trial solo con marca', () => {
  assert.deepEqual(signupMetadataForKind(), { [ACCOUNT_KIND_META_KEY]: 'registered' })
  assert.deepEqual(signupMetadataForKind('guest'), { [ACCOUNT_KIND_META_KEY]: 'registered' })
  assert.deepEqual(signupMetadataForKind('registered'), { [ACCOUNT_KIND_META_KEY]: 'registered' })
  assert.deepEqual(signupMetadataForKind('trial'), { [ACCOUNT_KIND_META_KEY]: 'trial' })
  assert.equal(readAccountKindFromUser(accountUser('u1', 'trial')), 'trial')
  assert.equal(readAccountKindFromUser(accountUser('u1')), '')
})

test('guest 0: no consume y barra de desarrollo', () => {
  const { q } = quotaFor('guest')
  const status = q.getStatus()
  assert.equal(status.kind, ACCOUNT_KIND.guest)
  assert.equal(status.limit, 0)
  assert.equal(status.used, 0)
  assert.equal(status.canConsume, false)
  assert.equal(q.canConsume(), false)
  assert.equal(q.consume({ quotaCounts: true, fromNetwork: true }), false)
  assert.equal(q.getStatus().used, 0)
  const html = quotaBarHtml(status)
  assert.match(html, /Estamos en desarrollo|sin cupo|Registrate/i)
  assert.match(html, /role="status"/)
})

test('registrado 3 usos red → 4º bloqueado', () => {
  const { q, storage } = quotaFor('registered')
  assert.equal(q.getStatus().limit, 3)
  assert.equal(q.consume({ quotaCounts: true, cacheHit: false, fromNetwork: true }), true)
  assert.equal(q.consume({ quotaCounts: true }), true)
  assert.equal(q.consume({ quotaCounts: true }), true)
  assert.equal(q.getStatus().used, 3)
  assert.equal(q.getStatus().remaining, 0)
  assert.equal(q.canConsume(), false)
  assert.equal(q.consume({ quotaCounts: true }), false)
  assert.equal(q.getStatus().used, 3)
  assert.equal(q.getStatus().exhausted, true)
  assert.match(q.getStatus().title, /desarrollo/i)
  const persisted = JSON.parse(storage.getItem(EXERCISE_QUOTA_STORAGE_KEY))
  assert.equal(persisted.accounts.u1.used, 3)
  assert.equal(persisted.accounts.u1.kind, 'registered')
})

test('trial 1 uso de red → 2º bloqueado', () => {
  const { q } = quotaFor('trial')
  assert.equal(q.getStatus().limit, 1)
  assert.equal(q.consume({ quotaCounts: true }), true)
  assert.equal(q.getStatus().used, 1)
  assert.equal(q.canConsume(), false)
  assert.equal(q.consume({ quotaCounts: true }), false)
  assert.equal(q.getStatus().used, 1)
  const copy = quotaBlockedCopy(q.getStatus())
  assert.equal(copy.upgrade, true)
  assert.match(copy.body, /prueba/i)
})

test('cache hit no suma (quotaCounts false)', () => {
  const { q } = quotaFor('registered')
  assert.equal(quotaCountsFrom({ quotaCounts: false, cacheHit: true }), false)
  assert.equal(q.consume({ quotaCounts: false, cacheHit: true, fromNetwork: false }), false)
  assert.equal(q.consume({ cacheHit: true }), false)
  assert.equal(q.consume(), false)
  assert.equal(q.getStatus().used, 0)
  assert.equal(q.canConsume(), true)
  assert.equal(q.consume({ quotaCounts: true }), true)
  assert.equal(q.getStatus().used, 1)
})

test('pendingKind trial no convierte login de cuenta existente sin metadata', () => {
  const storage = memory()
  const q = createExerciseQuota({ storage })
  assert.equal(q.markPendingKind('trial'), 'trial')
  assert.deepEqual(signupMetadataForKind(q.getPendingKind()), { [ACCOUNT_KIND_META_KEY]: 'trial' })
  const status = q.setSession({
    signedIn: true,
    spaceId: 'acct.existente',
    user: { id: 'existente', user_metadata: {} },
  })
  assert.equal(status.kind, 'registered')
  assert.equal(status.limit, 3)
  assert.equal(status.canConsume, true)
  const persisted = JSON.parse(storage.getItem(EXERCISE_QUOTA_STORAGE_KEY))
  assert.equal(persisted.accounts.existente.kind, 'registered')
  assert.notEqual(persisted.accounts.existente.kind, 'trial')
})

test('CTA pending solo alimenta signup; Auth trial sí queda trial', () => {
  const storage = memory()
  const q = createExerciseQuota({ storage })
  assert.equal(q.markPendingKind('trial'), 'trial')
  assert.equal(q.getPendingKind(), 'trial')
  const afterSignup = q.setSession({
    signedIn: true,
    spaceId: 'acct.u-trial',
    user: accountUser('u-trial', 'trial'),
  })
  assert.equal(afterSignup.kind, 'trial')
  assert.equal(afterSignup.limit, 1)

  const other = createExerciseQuota({ storage: memory() })
  other.markPendingKind('trial')
  other.clearPendingKind()
  const registered = other.setSession({
    signedIn: true,
    spaceId: 'acct.u2',
    user: accountUser('u2', 'registered'),
  })
  assert.equal(registered.kind, 'registered')
  assert.equal(registered.limit, 3)
})

test('default sin marca de prueba es registered', () => {
  const { q } = quotaFor('registered')
  const bare = createExerciseQuota({
    storage: memory(),
    signedIn: true,
    spaceId: 'acct.nuevo',
    user: { id: 'nuevo', user_metadata: {} },
  })
  assert.equal(bare.getStatus().kind, 'registered')
  assert.equal(bare.getStatus().limit, 3)
  assert.equal(q.getStatus().kind, 'registered')
})

test('usos se persisten por cuenta; renderQuotaBar deja el host listo', () => {
  const storage = memory()
  const first = createExerciseQuota({
    storage,
    signedIn: true,
    spaceId: 'acct.u1',
    user: accountUser('u1', 'registered'),
  })
  first.consume({ quotaCounts: true })
  first.consume({ quotaCounts: true })
  const again = createExerciseQuota({
    storage,
    signedIn: true,
    spaceId: 'acct.u1',
    user: accountUser('u1', 'registered'),
  })
  assert.equal(again.getStatus().used, 2)

  const host = { innerHTML: '', hidden: true }
  const painted = renderQuotaBar(host, again.getStatus())
  assert.equal(painted.used, 2)
  assert.match(host.innerHTML, /quota-bar/)
  assert.equal(host.hidden, false)
  assert.match(accountKindLabel('trial'), /prueba/i)
})

test('email titular no tiene tope ni consume usos', () => {
  assert.ok(UNLIMITED_QUOTA_EMAILS.includes('armando130694@gmail.com'))
  assert.equal(isUnlimitedQuotaUser({ email: 'Armando130694@gmail.com' }), true)
  assert.equal(isUnlimitedQuotaUser({ email: 'otro@example.com' }), false)

  const storage = memory()
  const q = createExerciseQuota({
    storage,
    signedIn: true,
    spaceId: 'acct.owner',
    user: {
      id: 'owner-uid',
      email: 'armando130694@gmail.com',
      user_metadata: { [ACCOUNT_KIND_META_KEY]: 'registered' },
    },
  })
  const status = q.getStatus()
  assert.equal(status.unlimited, true)
  assert.equal(status.canConsume, true)
  assert.equal(status.exhausted, false)
  assert.equal(status.limit, Number.POSITIVE_INFINITY)
  assert.equal(status.chip, '∞')
  assert.equal(quotaBarHtml(status), '')
  const host = { innerHTML: 'x', hidden: false }
  renderQuotaBar(host, status)
  assert.equal(host.innerHTML, '')
  assert.equal(host.hidden, true)
  for (let i = 0; i < 10; i += 1) {
    assert.equal(q.consume({ quotaCounts: true }), true)
  }
  assert.equal(q.getStatus().canConsume, true)
  const persisted = JSON.parse(storage.getItem(EXERCISE_QUOTA_STORAGE_KEY))
  assert.equal(persisted.accounts['owner-uid']?.used ?? 0, 0)
})

test('el cupo sigue en la cuenta y la app ya no abre el gate por falta de cuenta', () => {
  const app = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'app.js'), 'utf8')
  assert.equal(quotaLimitFor('guest'), 0)
  assert.equal(quotaLimitFor('trial'), 1)
  assert.equal(quotaLimitFor('registered'), 3)
  assert.doesNotMatch(app, /openAccountGate/)
  assert.doesNotMatch(app, /dlg-account-gate/)
  assert.doesNotMatch(app, /gate-signup/)
})
