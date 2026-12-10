import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { SEED_ROUTINES } from '../src/routine.js'
import { planActiveMeta } from '../src/store.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const css = readFileSync(join(root, 'styles.css'), 'utf8')
const appSrc = readFileSync(join(root, 'src/app.js'), 'utf8')
const s1 = SEED_ROUTINES[0]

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

function rule(selector) {
  const re = new RegExp(`${selector}\\s*\\{[^}]*\\}`)
  const match = css.match(re)
  assert.ok(match, selector)
  return match[0]
}

test('spinner de danger-fill usa --on-danger, igual que primary con --on-accent', () => {
  const primary = rule('button\\.btn\\.primary\\[aria-busy="true"\\]')
  const danger = rule('button\\.btn\\.danger-fill\\[aria-busy="true"\\]')
  assert.match(primary, /var\(--accent\)/)
  assert.match(danger, /background:\s*color-mix\(in srgb,\s*var\(--danger\)\s*72%,\s*var\(--bg\)\)/)
  assert.match(danger, /border-color:\s*transparent/)
  assert.match(danger, /box-shadow:\s*0 8px 28px color-mix\(in srgb,\s*var\(--danger\)\s*14%,\s*transparent\)/)
  assert.doesNotMatch(danger, /--accent/)

  const primaryBefore = rule('button\\.btn\\.primary\\[aria-busy="true"\\]::before')
  const dangerBefore = rule('button\\.btn\\.danger-fill\\[aria-busy="true"\\]::before')
  assert.match(primaryBefore, /color:\s*var\(--on-accent\)/)
  assert.match(dangerBefore, /color:\s*var\(--on-danger\)/)
  assert.match(dangerBefore, /border-color:\s*color-mix\(in srgb,\s*currentColor\s*35%,\s*transparent\)/)
  assert.match(dangerBefore, /border-top-color:\s*var\(--on-danger\)/)
  assert.doesNotMatch(dangerBefore, /--accent/)

  const befores = [...css.matchAll(/button\.btn\.danger-fill\[aria-busy="true"\]::before\s*\{[^}]*\}/g)]
  assert.equal(befores.length, 2)
  const reduced = befores[1][0]
  const mediaAt = css.lastIndexOf('@media', befores[1].index)
  assert.match(css.slice(mediaAt, befores[1].index), /prefers-reduced-motion:\s*reduce/)
  assert.match(reduced, /background:\s*var\(--on-danger\)/)
  assert.match(reduced, /box-shadow:\s*-12px 0 0 var\(--on-danger\),\s*12px 0 0 var\(--on-danger\)/)
  assert.doesNotMatch(reduced, /--accent/)
})

test('planActiveMeta lista los días asignados y la suma del cardio', () => {
  const week = { assignments: { 1: 's1', 4: 's1', 2: 's2' } }
  assert.equal(planActiveMeta(s1, week), 'Lun · Jue · 13:00')
  assert.equal(planActiveMeta(SEED_ROUTINES[1], week), 'Mar · 14:00')
  assert.equal(planActiveMeta(s1, { assignments: { 0: 's1', 1: 's1' } }), 'Lun · Dom · 13:00')
  assert.equal(planActiveMeta(s1, { assignments: { '1': 's1', '4': 's1' } }), 'Lun · Jue · 13:00')
  assert.equal(planActiveMeta(s1, { assignments: { 1: 's2' } }), 'sin día asignado · 13:00')
  assert.equal(planActiveMeta(s1, null), 'sin día asignado · 13:00')
  assert.equal(planActiveMeta(null, week), 'sin día asignado')
})

test('planActiveMeta omite la duración si no hay cardio y suma el enfriamiento fijo', () => {
  const strength = { id: 'f1', cardio: null, strength: { legsWeek: 1 } }
  assert.equal(planActiveMeta(strength, { assignments: { 3: 'f1', 5: 'f1' } }), 'Mié · Vie')
  assert.equal(planActiveMeta(strength, { assignments: {} }), 'sin día asignado')
  const fixed = {
    id: 'c1',
    cardio: { warmupSec: 0, jogSec: 30, walkSec: 90, blocks: 1, cooldownSec: 60 },
  }
  assert.equal(planActiveMeta(fixed, { assignments: { 1: 'c1' } }), 'Lun · 3:00')
})

test('paintTrainingExtras no pinta plan ni editor de fuerza', () => {
  const body = fnBody('paintTrainingExtras')
  assert.doesNotMatch(body, /plan-active/)
  assert.doesNotMatch(body, /renderStrengthEditor/)
  assert.match(body, /pref-commute/)
  assert.match(body, /gaps-list/)
  assert.match(fnBody('renderEditor'), /ownedStrengthFromPlan\(store\.getPlan\(\) \|\| GENERIC_PLAN/)
})
