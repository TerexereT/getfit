import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const appSrc = readFileSync(join(root, 'src/app.js'), 'utf8')
const html = readFileSync(join(root, 'index.html'), 'utf8')
const css = readFileSync(join(root, 'styles.css'), 'utf8')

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

function cursoSection() {
  const match = html.match(/<section[^>]*\bid="curso"[\s\S]*?<\/section>/)
  assert.ok(match, 'sección #curso')
  return match[0]
}

test('el título de la salida es el bloque, o En pausa, y headTitle sigue', () => {
  const render = fnBody('renderRun')
  assert.match(render, /const titleText = sessionState\.pausedAt != null \? 'En pausa' : ringLabel\(pos\)/)
  assert.match(render, /setText\(title, titleText\)/)
  assert.doesNotMatch(render, /headTitle\(/)
  assert.match(appSrc, /function headTitle\(pos\)/)
  assert.match(appSrc, /headTitle\(pos\)/)
  assert.match(fnBody('ringLabel'), /return 'Trote'/)
  assert.match(fnBody('ringLabel'), /return 'Caminata'/)
  assert.match(fnBody('ringLabel'), /return 'Calentamiento'/)
  assert.match(fnBody('ringLabel'), /return 'Enfriamiento'/)
})

test('la salida no tiene #run-label ni .ring-label', () => {
  assert.doesNotMatch(html, /id="run-label"/)
  assert.doesNotMatch(css, /\.ring-label\b/)
  assert.doesNotMatch(appSrc, /run-label/)
  assert.doesNotMatch(fnBody('renderRun'), /setText\(el\('run-label'\)/)
})

test('el eyebrow se oculta cuando repite el título', () => {
  const render = fnBody('renderRun')
  assert.match(render, /setText\(eyebrow, eyebrowText\)/)
  assert.match(render, /eyebrow\.hidden = eyebrowText === titleText/)
})

test('#run-bar está en .run-top, a la derecha de Volver', () => {
  const curso = cursoSection()
  const top = curso.match(/<div class="run-top">[\s\S]*?<\/div>/)
  assert.ok(top, '.run-top')
  assert.match(top[0], /id="curso-back"/)
  assert.match(top[0], /id="run-bar"/)
  assert.ok(top[0].indexOf('id="curso-back"') < top[0].indexOf('id="run-bar"'))
  const meta = curso.match(/<div class="run-meta">[\s\S]*?<\/div>/)
  assert.ok(meta, '.run-meta')
  assert.doesNotMatch(meta[0], /id="run-bar"/)
  assert.match(css, /\.run-top \{[^}]*align-items:\s*flex-end/)
  assert.match(css, /\.run-top #run-bar \{[^}]*flex:\s*1\b/)
})

test('Sigue arma la frase y, con tiempo, un segundo nodo .num', () => {
  const next = fnBody('renderNext')
  assert.match(next, /word = 'trotar'/)
  assert.match(next, /word = 'caminar'/)
  assert.match(next, /word = 'enfriamiento'/)
  assert.match(next, /Sigue: \$\{word\}/)
  assert.match(next, /node\.append\(line\)/)
  assert.match(next, /if \(next\.durationMs != null\) \{[\s\S]*className = 'num'[\s\S]*node\.append\(time\)/)
  assert.doesNotMatch(next, /enfriamiento libre/)
  assert.match(css, /\.ring-next \{[^}]*flex-direction:\s*column/)
})

test('el anillo cede alto y el título no pasa de 46 px', () => {
  assert.match(css, /\.run-stage \{[^}]*flex:\s*1 1 0;[^}]*min-height:\s*0/)
  assert.match(css, /\.run-main \{[^}]*flex:\s*1 1 0;[^}]*min-height:\s*0;[^}]*container-type:\s*size/)
  assert.match(css, /\.ring \{[^}]*min\(290px, 100cqw, 100cqh\)/)
  assert.match(css, /\.controls \{[^}]*flex:\s*none/)
  assert.match(css, /\.run-head \.title \{[^}]*font-size:\s*clamp\(28px, min\(6\.5svh, 11\.5vw\), 46px\)[^}]*white-space:\s*nowrap/)
  const compact = css.match(/\.run-head \.title\.compact \{[^}]*\}/)
  assert.ok(compact, '.title.compact')
  assert.match(compact[0], /min\(38px, clamp\(28px, min\(6\.5svh, 11\.5vw\), 46px\)\)/)
  assert.match(css, /\.run-meta \.total \{[^}]*font-size:\s*var\(--fs-xs\)[^}]*color:\s*var\(--faint\)/)
  assert.match(css, /\.run\.walk \.run-meta \.eyebrow[\s\S]*?color:\s*var\(--faint\)/)
  assert.match(css, /\.run \.run-meta #run-name \{[^}]*font-size:\s*var\(--fs-xs\)[^}]*color:\s*var\(--faint\)/)
})
