import { test, mock } from 'node:test'
import assert from 'node:assert/strict'
import { cueWav } from '../src/wav.js'

let seq = 0

function loadAudio() {
  seq += 1
  return import(`../src/audio.js?case=${seq}`)
}

function snapshot() {
  return {
    AudioContext: Object.getOwnPropertyDescriptor(globalThis, 'AudioContext'),
    webkitAudioContext: Object.getOwnPropertyDescriptor(globalThis, 'webkitAudioContext'),
    Audio: Object.getOwnPropertyDescriptor(globalThis, 'Audio'),
    navigator: Object.getOwnPropertyDescriptor(globalThis, 'navigator'),
  }
}

function restore(saved) {
  for (const key of Object.keys(saved)) {
    const desc = saved[key]
    if (desc) Object.defineProperty(globalThis, key, desc)
    else delete globalThis[key]
  }
}

function installFakes({ hang = false, rejectPlay = false, rejectAfter = null } = {}) {
  const started = []
  const contexts = []
  const audios = []
  const plays = []
  const saved = snapshot()
  const session = { type: 'playback' }

  class FakeAudioContext {
    constructor() {
      this.state = 'suspended'
      this.sampleRate = 44100
      this.currentTime = 10
      this.destination = {}
      this.listeners = {}
      contexts.push(this)
    }

    createGain() {
      return {
        gain: {
          value: 1,
          setValueAtTime() {},
          linearRampToValueAtTime() {},
        },
        connect() {},
      }
    }

    createOscillator() {
      const osc = {
        type: 'sine',
        frequency: { setValueAtTime(freq) { osc.freq = freq } },
        connect() {},
        start(when) { started.push({ freq: osc.freq, when }) },
        stop() {},
      }
      return osc
    }

    createBuffer() {
      return {}
    }

    createBufferSource() {
      return {
        connect() {},
        start() {},
      }
    }

    addEventListener(type, cb) {
      this.listeners[type] = cb
    }

    resume() {
      if (hang) return new Promise(() => {})
      this.state = 'running'
      if (this.listeners.statechange) this.listeners.statechange()
      return Promise.resolve()
    }
  }

  class FakeAudio {
    constructor() {
      this.src = ''
      this.currentTime = 0
      this.listeners = {}
      audios.push(this)
    }

    addEventListener(type, cb) {
      if (!this.listeners[type]) this.listeners[type] = []
      this.listeners[type].push(cb)
    }

    dispatch(type) {
      for (const cb of this.listeners[type] || []) cb()
    }

    play() {
      plays.push(this.src)
      if (rejectPlay || (rejectAfter != null && plays.length > rejectAfter)) {
        const err = new Error('bloqueado')
        err.name = 'NotAllowedError'
        return Promise.reject(err)
      }
      this.paused = false
      return Promise.resolve()
    }

    pause() {
      this.paused = true
      this.dispatch('pause')
    }
  }

  globalThis.AudioContext = FakeAudioContext
  globalThis.webkitAudioContext = FakeAudioContext
  globalThis.Audio = FakeAudio
  Object.defineProperty(globalThis, 'navigator', {
    value: { audioSession: session },
    configurable: true,
    writable: true,
  })

  return { started, contexts, audios, plays, session, restore: () => restore(saved) }
}

test('E13 unlockAudio queda running y testSound agenda toJog', async () => {
  const audio = await loadAudio()
  const fakes = installFakes()
  try {
    const result = await audio.unlockAudio({ mode: 'ambient' })
    assert.equal(result.ok, true)
    assert.equal(result.ctxState, 'running')
    assert.equal(result.error, null)
    assert.equal(result.engine, 'webaudio')
    assert.equal(result.sessionType, 'ambient')
    assert.equal(fakes.session.type, 'ambient')
    assert.equal(fakes.started.length, 0)
    const status = await audio.testSound()
    assert.equal(status.ok, true)
    assert.deepEqual(status.engine, 'webaudio')
    assert.deepEqual(fakes.started.map((item) => item.freq), [1200])
  } finally {
    fakes.restore()
  }
})

test('X6 resume que no resuelve corta a los 1500 ms y no agenda', async () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  const audio = await loadAudio()
  const fakes = installFakes({ hang: true })
  try {
    let done = false
    const pending = audio.unlockAudio({ mode: 'ambient' }).then((value) => {
      done = true
      return value
    })
    mock.timers.tick(1499)
    assert.equal(done, false)
    mock.timers.tick(1)
    const result = await pending
    assert.equal(result.ok, false)
    assert.equal(result.ctxState, 'suspended')
    assert.match(result.error, /suspended/)
    assert.equal(fakes.started.length, 0)
    audio.scheduler.setCues([{ id: 'a', atMs: 0, type: 'tick' }])
    audio.scheduler.tick(0)
    audio.playCue('tick', 0)
    assert.equal(fakes.started.length, 0)
    assert.match(audio.getAudioStatus().lastError, /suspended/)
    const again = audio.testSound()
    mock.timers.tick(1500)
    const sounded = await again
    assert.equal(sounded.ok, false)
    assert.equal(fakes.started.length, 0)
    fakes.contexts[0].state = 'running'
    audio.scheduler.tick(0)
    assert.deepEqual(fakes.started.map((item) => item.freq), [880])
  } finally {
    mock.timers.reset()
    fakes.restore()
  }
})

test('X7 play rechazado en el motor media deja NotAllowedError y no lanza', async () => {
  const audio = await loadAudio()
  const fakes = installFakes({ rejectPlay: true })
  try {
    const result = await audio.unlockAudio({ engine: 'media', mode: 'ambient' })
    assert.equal(result.ok, false)
    assert.equal(result.error, 'NotAllowedError')
    assert.equal(audio.getAudioStatus().lastError, 'NotAllowedError')
    assert.doesNotThrow(() => audio.playCue('tick'))
    assert.doesNotThrow(() => {
      audio.scheduler.setCues([{ id: 'm', atMs: 0, type: 'toJog' }])
      audio.scheduler.tick(0)
    })
    await Promise.resolve()
    await Promise.resolve()
    assert.equal(audio.getAudioStatus().lastError, 'NotAllowedError')
    assert.equal(fakes.audios.length, 1)
  } finally {
    fakes.restore()
  }
})

test('X8 sin AudioContext ni Audio devuelve sin audio y no lanza', async () => {
  const audio = await loadAudio()
  const saved = snapshot()
  delete globalThis.AudioContext
  delete globalThis.webkitAudioContext
  delete globalThis.Audio
  Object.defineProperty(globalThis, 'navigator', {
    value: {},
    configurable: true,
    writable: true,
  })
  try {
    const result = await audio.unlockAudio({ mode: 'ambient', engine: 'media' })
    assert.equal(result.ok, false)
    assert.equal(result.error, 'sin audio')
    const viaAlias = await audio.initAudio({ mode: 'transient' })
    assert.equal(viaAlias.ok, false)
    assert.equal(viaAlias.error, 'sin audio')
  } finally {
    restore(saved)
  }
})

test('B9 dos desbloqueos crean un solo contexto y un solo Audio, sin tonos duplicados', async () => {
  const audio = await loadAudio()
  const fakes = installFakes()
  try {
    await audio.unlockAudio({ engine: 'webaudio', mode: 'ambient' })
    await audio.unlockAudio({ engine: 'webaudio', mode: 'ambient' })
    assert.equal(fakes.contexts.length, 1)
    assert.equal(fakes.audios.length, 0)
    assert.equal(fakes.started.length, 0)
    await audio.testSound()
    assert.deepEqual(fakes.started.map((item) => item.freq), [1200])
    await audio.unlockAudio({ engine: 'media' })
    await audio.unlockAudio({ engine: 'media' })
    assert.equal(fakes.contexts.length, 1)
    assert.equal(fakes.audios.length, 1)
    const plays = fakes.plays.length
    await audio.testSound()
    assert.equal(fakes.contexts.length, 1)
    assert.equal(fakes.audios.length, 1)
    assert.equal(fakes.started.length, 1)
    assert.equal(fakes.plays.length, plays + 2)
  } finally {
    fakes.restore()
  }
})

test('motor media queda ok si resume no arranca y testSound reproduce toJog', async () => {
  const audio = await loadAudio()
  const fakes = installFakes({ hang: true })
  const blobs = new Map()
  const createUrl = URL.createObjectURL
  URL.createObjectURL = (blob) => {
    const url = createUrl.call(URL, blob)
    blobs.set(url, blob)
    return url
  }
  try {
    const result = await audio.unlockAudio({ engine: 'media', mode: 'ambient' })
    assert.equal(result.ok, true)
    assert.equal(result.ctxState, 'suspended')
    assert.equal(result.error, null)
    const status = await audio.testSound()
    assert.equal(status.ok, true)
    assert.equal(status.ctxState, 'suspended')
    const src = fakes.plays.at(-1)
    const bytes = new Uint8Array(await blobs.get(src).arrayBuffer())
    assert.deepEqual(bytes, cueWav('toJog', { volume: 1 }))
  } finally {
    URL.createObjectURL = createUrl
    fakes.restore()
  }
})

test('testSound media espera el play de toJog y falla si el segundo play rechaza', async () => {
  const audio = await loadAudio()
  const fakes = installFakes({ rejectAfter: 1 })
  try {
    const status = await audio.testSound({ engine: 'media', mode: 'ambient' })
    assert.equal(status.ok, false)
    assert.equal(status.error, 'NotAllowedError')
    assert.equal(status.lastError, 'NotAllowedError')
    assert.equal(fakes.plays.length, 2)
  } finally {
    fakes.restore()
  }
})

test('motor media sin AudioContext desbloquea si Audio.play resuelve', async () => {
  const audio = await loadAudio()
  const saved = snapshot()
  delete globalThis.AudioContext
  delete globalThis.webkitAudioContext
  const plays = []
  class FakeAudio {
    constructor() {
      this.src = ''
    }

    play() {
      plays.push(this.src)
      return Promise.resolve()
    }

    pause() {}
  }
  globalThis.Audio = FakeAudio
  Object.defineProperty(globalThis, 'navigator', {
    value: {},
    configurable: true,
    writable: true,
  })
  try {
    const result = await audio.unlockAudio({ engine: 'media', mode: 'ambient' })
    assert.equal(result.ok, true)
    assert.equal(result.error, null)
    assert.equal(result.ctxState, null)
    assert.equal(plays.length, 1)
  } finally {
    restore(saved)
  }
})

test('E22 unlockAudio con playback fija audioSession', async () => {
  const audio = await loadAudio()
  const fakes = installFakes()
  try {
    fakes.session.type = 'transient'
    const result = await audio.unlockAudio({ mode: 'playback' })
    assert.equal(result.ok, true)
    assert.equal(result.sessionType, 'playback')
    assert.equal(fakes.session.type, 'playback')
    assert.equal(audio.getAudioStatus().sessionType, 'playback')
  } finally {
    fakes.restore()
  }
})

test('X11 playCue de un tipo desconocido no lanza', async () => {
  const audio = await loadAudio()
  const fakes = installFakes()
  try {
    await audio.unlockAudio({ mode: 'playback' })
    assert.doesNotThrow(() => audio.playCue('nope'))
    assert.equal(fakes.started.length, 0)
  } finally {
    fakes.restore()
  }
})

test('startCueTrack usa playback, silencia el tick y stopCueTrack restaura el modo', async () => {
  const audio = await loadAudio()
  const fakes = installFakes()
  const metadata = []
  Object.defineProperty(globalThis, 'navigator', {
    value: {
      audioSession: fakes.session,
      mediaSession: {
        set metadata(value) { metadata.push(value) },
        get metadata() { return metadata.at(-1) ?? null },
      },
    },
    configurable: true,
    writable: true,
  })
  globalThis.MediaMetadata = class {
    constructor(init) { Object.assign(this, init) }
  }
  try {
    await audio.unlockAudio({ mode: 'ambient' })
    assert.equal(audio.getAudioStatus().sessionType, 'ambient')
    const ok = await audio.startCueTrack({
      cues: [{ id: 'a', atMs: 1000, type: 'tick' }],
      fromMs: 0,
      toMs: 2000,
      volume: 1,
    })
    assert.equal(ok, true)
    assert.equal(audio.isCueTrackActive(), true)
    assert.equal(audio.getAudioStatus().sessionType, 'playback')
    assert.equal(fakes.session.type, 'playback')
    assert.equal(metadata.at(-1)?.title, 'getFit · jornada')
    const before = fakes.started.length
    audio.scheduler.setCues([{ id: 'a', atMs: 0, type: 'tick' }])
    audio.scheduler.tick(0)
    assert.equal(fakes.started.length, before)
    audio.stopCueTrack()
    assert.equal(audio.isCueTrackActive(), false)
    assert.equal(audio.getAudioStatus().sessionType, 'ambient')
    assert.equal(fakes.session.type, 'ambient')
    assert.equal(metadata.at(-1), null)
  } finally {
    delete globalThis.MediaMetadata
    fakes.restore()
  }
})

test('startCueTrack sin Audio devuelve false y el tick sigue el camino actual', async () => {
  const audio = await loadAudio()
  const fakes = installFakes()
  try {
    await audio.unlockAudio({ mode: 'ambient' })
    delete globalThis.Audio
    let result
    assert.doesNotThrow(() => {
      result = audio.startCueTrack({
        cues: [{ id: 'a', atMs: 0, type: 'tick' }],
        fromMs: 0,
        toMs: 1000,
        volume: 1,
      })
    })
    assert.equal(await result, false)
    assert.equal(audio.isCueTrackActive(), false)
    audio.scheduler.setCues([{ id: 't', atMs: 0, type: 'tick' }])
    audio.scheduler.tick(0)
    assert.deepEqual(fakes.started.map((item) => item.freq), [880])
  } finally {
    fakes.restore()
  }
})

test('startCueTrack con play rechazado devuelve false y no lanza', async () => {
  const audio = await loadAudio()
  const fakes = installFakes({ rejectPlay: true })
  try {
    await audio.unlockAudio({ mode: 'ambient', engine: 'webaudio' })
    const ok = await audio.startCueTrack({
      cues: [{ id: 'a', atMs: 0, type: 'tick' }],
      fromMs: 0,
      toMs: 1000,
      volume: 1,
    })
    assert.equal(ok, false)
    assert.equal(audio.isCueTrackActive(), false)
    assert.equal(audio.getAudioStatus().sessionType, 'ambient')
  } finally {
    fakes.restore()
  }
})

test('cancelAll detiene la pista de pitidos', async () => {
  const audio = await loadAudio()
  const fakes = installFakes()
  try {
    await audio.unlockAudio({ mode: 'transient' })
    const ok = await audio.startCueTrack({
      cues: [{ id: 'a', atMs: 0, type: 'tick' }],
      fromMs: 0,
      toMs: 1000,
      volume: 1,
    })
    assert.equal(ok, true)
    audio.cancelAll()
    assert.equal(audio.isCueTrackActive(), false)
    assert.equal(audio.getAudioStatus().sessionType, 'transient')
  } finally {
    fakes.restore()
  }
})

test('ended de la pista restaura el modo y el tick puede retomar', async () => {
  const audio = await loadAudio()
  const fakes = installFakes()
  try {
    await audio.unlockAudio({ mode: 'ambient' })
    const ok = await audio.startCueTrack({
      cues: [{ id: 'a', atMs: 0, type: 'tick' }],
      fromMs: 0,
      toMs: 1000,
      volume: 1,
    })
    assert.equal(ok, true)
    const track = fakes.audios.at(-1)
    track.dispatch('ended')
    assert.equal(audio.isCueTrackActive(), false)
    assert.equal(audio.getAudioStatus().sessionType, 'ambient')
    audio.scheduler.setCues([{ id: 't', atMs: 0, type: 'tick' }])
    audio.scheduler.tick(0)
    assert.deepEqual(fakes.started.map((item) => item.freq), [880])
  } finally {
    fakes.restore()
  }
})

test('pause inesperada de la pista libera el tick', async () => {
  const audio = await loadAudio()
  const fakes = installFakes()
  try {
    await audio.unlockAudio({ mode: 'ambient' })
    const ok = await audio.startCueTrack({
      cues: [{ id: 'a', atMs: 0, type: 'tick' }],
      fromMs: 0,
      toMs: 1000,
      volume: 1,
    })
    assert.equal(ok, true)
    assert.equal(audio.isCueTrackActive(), true)
    const track = fakes.audios.at(-1)
    track.pause()
    assert.equal(audio.isCueTrackActive(), false)
    assert.equal(audio.getAudioStatus().sessionType, 'ambient')
    audio.scheduler.setCues([{ id: 't', atMs: 0, type: 'tick' }])
    audio.scheduler.tick(0)
    assert.deepEqual(fakes.started.map((item) => item.freq), [880])
  } finally {
    fakes.restore()
  }
})

test('tick recupera pista pausada sin evento si paused=true', async () => {
  const audio = await loadAudio()
  const fakes = installFakes()
  try {
    await audio.unlockAudio({ mode: 'ambient' })
    const ok = await audio.startCueTrack({
      cues: [{ id: 'a', atMs: 0, type: 'tick' }],
      fromMs: 0,
      toMs: 1000,
      volume: 1,
    })
    assert.equal(ok, true)
    const track = fakes.audios.at(-1)
    track.paused = true
    audio.scheduler.setCues([{ id: 't', atMs: 0, type: 'tick' }])
    audio.scheduler.tick(0)
    assert.equal(audio.isCueTrackActive(), false)
    assert.deepEqual(fakes.started.map((item) => item.freq), [880])
  } finally {
    fakes.restore()
  }
})

test('error tras stopCueTrack no restaura dos veces', async () => {
  const audio = await loadAudio()
  const fakes = installFakes()
  try {
    await audio.unlockAudio({ mode: 'transient' })
    await audio.startCueTrack({
      cues: [{ id: 'a', atMs: 0, type: 'tick' }],
      fromMs: 0,
      toMs: 1000,
      volume: 1,
    })
    audio.stopCueTrack()
    assert.equal(audio.getAudioStatus().sessionType, 'transient')
    fakes.session.type = 'playback'
    fakes.audios.at(-1).dispatch('error')
    assert.equal(audio.isCueTrackActive(), false)
    assert.equal(fakes.session.type, 'playback')
  } finally {
    fakes.restore()
  }
})

test('unlockAudio no baja playback mientras la pista está activa', async () => {
  const audio = await loadAudio()
  const fakes = installFakes()
  try {
    await audio.unlockAudio({ mode: 'ambient' })
    const ok = await audio.startCueTrack({
      cues: [{ id: 'a', atMs: 0, type: 'tick' }],
      fromMs: 0,
      toMs: 1000,
      volume: 1,
    })
    assert.equal(ok, true)
    const again = await audio.unlockAudio({ mode: 'ambient' })
    assert.equal(again.ok, true)
    assert.equal(audio.isCueTrackActive(), true)
    assert.equal(audio.getAudioStatus().sessionType, 'playback')
    assert.equal(fakes.session.type, 'playback')
    audio.stopCueTrack()
    await audio.unlockAudio({ mode: 'ambient' })
    assert.equal(audio.getAudioStatus().sessionType, 'ambient')
  } finally {
    fakes.restore()
  }
})

test('X12 sin audioSession unlockAudio playback no lanza', async () => {
  const audio = await loadAudio()
  const fakes = installFakes()
  Object.defineProperty(globalThis, 'navigator', {
    value: {},
    configurable: true,
    writable: true,
  })
  try {
    const result = await audio.unlockAudio({ mode: 'playback' })
    assert.equal(result.ok, true)
    assert.equal(result.error, null)
  } finally {
    fakes.restore()
  }
})
