import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseCacheName, remoteIsNewer, withTimeout } from '../src/update.js'

test('parseCacheName lee el literal CACHE', () => {
  assert.equal(parseCacheName("const CACHE = 'getfit-v13'\n"), 'getfit-v13')
  assert.equal(parseCacheName('const CACHE = "getfit-v2"'), 'getfit-v2')
  assert.equal(parseCacheName('sin cache'), null)
  assert.equal(parseCacheName(null), null)
})

test('remoteIsNewer solo si difieren y ambos existen', () => {
  assert.equal(remoteIsNewer('getfit-v13', 'getfit-v12'), true)
  assert.equal(remoteIsNewer('getfit-v13', 'getfit-v13'), false)
  assert.equal(remoteIsNewer(null, 'getfit-v13'), false)
  assert.equal(remoteIsNewer('getfit-v13', ''), false)
})

test('withTimeout resuelve a tiempo o corta', async () => {
  assert.equal(await withTimeout(Promise.resolve(7), 1000), 7)
  await assert.rejects(
    () => withTimeout(new Promise(() => {}), 20, 'boom'),
    /boom/,
  )
})
