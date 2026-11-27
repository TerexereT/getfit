import { test } from 'node:test'
import assert from 'node:assert/strict'
import { probeWakeLock, requestWakeLock, releaseWakeLock } from '../src/device.js'

test('X10 wake lock ausente → unsupported; rechazo → denied; sin alterar el activo', async () => {
  const original = globalThis.navigator
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {},
  })
  assert.equal(await probeWakeLock(), 'unsupported')

  let failCalls = 0
  let requests = 0
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      wakeLock: {
        request: async () => {
          requests += 1
          throw new DOMException('denied', 'NotAllowedError')
        },
      },
    },
  })
  requestWakeLock({
    onFail: () => {
      failCalls += 1
    },
  })
  await Promise.resolve()
  const failsAfterSession = failCalls
  const requestsAfterSession = requests
  assert.equal(await probeWakeLock(), 'denied')
  assert.equal(failCalls, failsAfterSession)
  assert.equal(requests, requestsAfterSession + 1)
  await releaseWakeLock()

  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: original,
  })
})
