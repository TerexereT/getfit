import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { keysFor } from '../src/config.js'
import { sanitizeConfig } from '../src/routineConfig.js'
import { createStore } from '../src/store.js'

const fixture = JSON.parse(readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'cuenta-existente.json'),
  'utf8',
))
const blob = fixture.profile.blob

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
    dump() {
      return [...data.entries()]
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([key, value]) => `${key}=${value}`)
        .join('\n')
    },
  }
}

function snapshot(store, storage, keys) {
  const settings = store.getSettings()
  return {
    routines: store.list().map((routine) => ({ id: routine.id, name: routine.name })),
    activeWeekId: settings.activeWeekId,
    weeks: settings.weeks.map((week) => ({ id: week.id, assignments: { ...week.assignments } })),
    history: store.listHistory(),
    plan: JSON.parse(JSON.stringify(store.getPlan())),
    calendar: store.getCalendar(),
    routineConfig: sanitizeConfig(JSON.parse(storage.getItem(keys.routineConfig))),
  }
}

test('cuenta existente: lecturas equivalentes y localStorage intacto', () => {
  const keys = keysFor('demo')
  const storage = memory({
    [keys.routines]: JSON.stringify(blob.routines),
    [keys.settings]: JSON.stringify(blob.settings),
    [keys.plan]: JSON.stringify(blob.plan),
    [keys.calendar]: JSON.stringify(blob.calendar),
    [keys.history]: JSON.stringify(blob.history),
    [keys.routineConfig]: JSON.stringify(blob.routineConfig),
    [keys.gaps]: JSON.stringify(blob.gaps),
    [keys.spoter]: JSON.stringify(blob.spoter),
  })
  const before = storage.dump()
  const store = createStore(storage, keys)
  const first = snapshot(store, storage, keys)
  const second = snapshot(store, storage, keys)
  assert.deepEqual(second, first)
  assert.equal(storage.dump(), before)
  assert.deepEqual(first.routines, blob.routines.map((routine) => ({ id: routine.id, name: routine.name })))
  assert.equal(first.activeWeekId, blob.settings.activeWeekId)
  assert.deepEqual(first.weeks[0].assignments, blob.settings.weeks[0].assignments)
  assert.deepEqual(first.history, blob.history)
  assert.deepEqual(first.plan, blob.plan)
  assert.deepEqual(first.calendar, blob.calendar)
  assert.equal(first.routineConfig.commute, blob.routineConfig.commute)
  assert.deepEqual(first.routineConfig, sanitizeConfig(blob.routineConfig))
})
