import { test } from 'node:test'
import assert from 'node:assert/strict'
import { probeWakeLock, requestWakeLock, releaseWakeLock } from '../src/device.js'

function fakeDocument() {
  const created = []
  const body = {
    children: [],
    appendChild(el) {
      el.parentNode = this
      this.children.push(el)
      return el
    },
    removeChild(el) {
      this.children = this.children.filter((child) => child !== el)
      el.parentNode = null
      return el
    },
  }
  return {
    created,
    body,
    visibilityState: 'visible',
    createElement(tag) {
      const el = {
        tagName: String(tag).toUpperCase(),
        src: '',
        muted: false,
        defaultMuted: false,
        loop: false,
        playsInline: false,
        volume: 1,
        paused: true,
        playCalls: 0,
        pauseCalls: 0,
        attrs: {},
        style: { cssText: '' },
        setAttribute(name, value) { this.attrs[name] = value },
        play() {
          this.playCalls += 1
          this.paused = false
          return Promise.resolve()
        },
        pause() {
          this.pauseCalls += 1
          this.paused = true
        },
        remove() {
          if (this.parentNode && typeof this.parentNode.removeChild === 'function') {
            this.parentNode.removeChild(this)
          }
        },
      }
      created.push(el)
      return el
    },
    addEventListener() {},
  }
}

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

test('requestWakeLock sin API reproduce el video oculto y release lo pausa', async () => {
  const device = await import(`../src/device.js?video=missing`)
  const originalNav = globalThis.navigator
  const originalDoc = Object.getOwnPropertyDescriptor(globalThis, 'document')
  const doc = fakeDocument()
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {},
  })
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: doc,
  })
  try {
    await device.requestWakeLock()
    assert.equal(doc.created.length, 1)
    const video = doc.created[0]
    assert.equal(video.tagName, 'VIDEO')
    assert.equal(video.attrs.playsinline, '')
    assert.equal(video.attrs.loop, '')
    assert.equal(video.muted, true)
    assert.equal(video.loop, true)
    assert.ok(String(video.src).startsWith('data:video/mp4'))
    assert.equal(video.playCalls, 1)
    assert.equal(doc.body.children.length, 1)
    await device.releaseWakeLock()
    assert.equal(video.pauseCalls, 1)
    assert.equal(video.paused, true)
    assert.equal(doc.body.children.length, 0)
  } finally {
    await device.releaseWakeLock()
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: originalNav,
    })
    if (originalDoc) Object.defineProperty(globalThis, 'document', originalDoc)
    else delete globalThis.document
  }
})

test('requestWakeLock en iOS standalone suma video aunque wakeLock conceda', async () => {
  const device = await import(`../src/device.js?video=ios`)
  const originalNav = globalThis.navigator
  const originalDoc = Object.getOwnPropertyDescriptor(globalThis, 'document')
  const doc = fakeDocument()
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: doc,
  })
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      standalone: true,
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X)',
      wakeLock: {
        request: async () => ({
          addEventListener() {},
          release: async () => {},
        }),
      },
    },
  })
  try {
    await device.requestWakeLock()
    assert.equal(doc.created.length, 1)
    assert.equal(doc.created[0].playCalls, 1)
    await device.releaseWakeLock()
    assert.equal(doc.created[0].pauseCalls, 1)
  } finally {
    await device.releaseWakeLock()
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: originalNav,
    })
    if (originalDoc) Object.defineProperty(globalThis, 'document', originalDoc)
    else delete globalThis.document
  }
})

test('NoSleep se reproduce antes de await wakeLock.request en el mismo gesto', async () => {
  const device = await import(`../src/device.js?video=before-await`)
  const originalNav = globalThis.navigator
  const originalDoc = Object.getOwnPropertyDescriptor(globalThis, 'document')
  const doc = fakeDocument()
  let releaseGate
  const gate = new Promise((resolve) => { releaseGate = resolve })
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: doc,
  })
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      standalone: true,
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X)',
      wakeLock: {
        request: () => gate.then(() => ({
          addEventListener() {},
          release: async () => {},
        })),
      },
    },
  })
  try {
    const pending = device.requestWakeLock()
    await Promise.resolve()
    assert.equal(doc.created.length, 1)
    assert.equal(doc.created[0].playCalls, 1)
    releaseGate()
    await pending
  } finally {
    await device.releaseWakeLock()
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: originalNav,
    })
    if (originalDoc) Object.defineProperty(globalThis, 'document', originalDoc)
    else delete globalThis.document
  }
})

test('wakeLock rechazado tarde sin iOS standalone no arranca NoSleep', async () => {
  const device = await import(`../src/device.js?video=late-reject`)
  const originalNav = globalThis.navigator
  const originalDoc = Object.getOwnPropertyDescriptor(globalThis, 'document')
  const doc = fakeDocument()
  let rejectGate
  const gate = new Promise((_, reject) => { rejectGate = reject })
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: doc,
  })
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
      wakeLock: {
        request: () => gate,
      },
    },
  })
  try {
    const pending = device.requestWakeLock()
    await Promise.resolve()
    assert.equal(doc.created.length, 0)
    rejectGate(new DOMException('denied', 'NotAllowedError'))
    await pending
    assert.equal(doc.created.length, 0)
  } finally {
    await device.releaseWakeLock()
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: originalNav,
    })
    if (originalDoc) Object.defineProperty(globalThis, 'document', originalDoc)
    else delete globalThis.document
  }
})

