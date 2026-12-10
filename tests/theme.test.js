import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  CACHE_NAME,
  DEFAULT_THEME,
  THEME_ACCENTS,
  THEME_BG,
  THEMES,
  applyDocumentTheme,
  metaKeyFor,
  normalizeTheme,
  readActiveTheme,
  writeSpace,
} from '../src/config.js'
import { createUser, setActiveUser, setAccountContext, updateProfile } from '../src/users.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const html = readFileSync(join(root, 'index.html'), 'utf8')
const css = readFileSync(join(root, 'styles.css'), 'utf8')
const sw = readFileSync(join(root, 'sw.js'), 'utf8')
const manifest = JSON.parse(readFileSync(join(root, 'manifest.webmanifest'), 'utf8'))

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

function fakeDoc() {
  const meta = {
    content: '#111111',
    setAttribute(name, value) {
      if (name === 'content') this.content = value
    },
  }
  return {
    documentElement: { dataset: {} },
    querySelector(sel) {
      return sel === 'meta[name="theme-color"]' ? meta : null
    },
    meta,
  }
}

test('THEMES son 4 acentos sobre negro; default Lima', () => {
  assert.deepEqual([...THEMES], ['lima', 'rosa', 'azul', 'rojo'])
  assert.equal(DEFAULT_THEME, 'lima')
  assert.equal(THEME_ACCENTS.lima, '#c4f542')
  assert.equal(THEME_ACCENTS.rosa, '#ff82ce')
  assert.equal(THEME_ACCENTS.azul, '#69bafa')
  assert.equal(THEME_ACCENTS.rojo, '#ff6c56')
  assert.equal(THEME_BG, '#0e1514')
  assert.equal(normalizeTheme('rosa'), 'rosa')
  assert.equal(normalizeTheme('oceano'), 'lima')
  assert.equal(normalizeTheme('claro'), 'lima')
  assert.equal(normalizeTheme(undefined), 'lima')
})

test('readActiveTheme usa el perfil activo y cae a Lima', () => {
  const storage = memory()
  assert.equal(readActiveTheme(storage), 'lima')
  const lima = createUser(storage, 'Ana')
  assert.equal(lima.user.theme, 'lima')
  assert.equal(readActiveTheme(storage), 'lima')
  const rosa = createUser(storage, 'Beto', { theme: 'rosa' })
  assert.equal(readActiveTheme(storage), 'lima')
  assert.equal(setActiveUser(storage, rosa.user.id).ok, true)
  assert.equal(readActiveTheme(storage), 'rosa')
  assert.equal(updateProfile(storage, rosa.user.id, { theme: 'rojo' }).user.theme, 'rojo')
  assert.equal(readActiveTheme(storage), 'rojo')
  assert.equal(updateProfile(storage, rosa.user.id, { theme: 'oceano' }).user.theme, 'lima')
  assert.equal(readActiveTheme(storage), 'lima')
})

test('readActiveTheme respeta el espacio de cuenta', () => {
  const storage = memory()
  createUser(storage, 'GuestRosa', { theme: 'rosa' })
  assert.equal(readActiveTheme(storage), 'rosa')
  setAccountContext(storage, 'uid-1')
  writeSpace(storage, 'acct.uid-1', 'uid-1')
  assert.equal(readActiveTheme(storage), 'lima')
  createUser(storage, 'CuentaAzul', { theme: 'azul' })
  assert.equal(readActiveTheme(storage), 'azul')
  assert.ok(storage.getItem(metaKeyFor('acct.uid-1')))
})

test('applyDocumentTheme setea data-theme y meta theme-color al fondo', () => {
  const doc = fakeDoc()
  assert.equal(applyDocumentTheme(doc, 'azul'), 'azul')
  assert.equal(doc.documentElement.dataset.theme, 'azul')
  assert.equal(doc.meta.content, THEME_BG)
  assert.equal(applyDocumentTheme(doc, 'claro'), 'lima')
  assert.equal(doc.documentElement.dataset.theme, 'lima')
  assert.equal(applyDocumentTheme(null, 'rosa'), 'rosa')
})

test('CSS declara tokens semánticos y solo cambia --accent por data-theme', () => {
  assert.match(css, /--bg:\s*#0e1514/)
  assert.match(css, /--fg:\s*#eaf2ef/)
  assert.match(css, /--theme-lima:\s*#c4f542/)
  assert.match(css, /--theme-rosa:\s*#ff82ce/)
  assert.match(css, /--theme-azul:\s*#69bafa/)
  assert.match(css, /--theme-rojo:\s*#ff6c56/)
  assert.match(css, /--accent:\s*var\(--theme-lima\)/)
  assert.match(css, /--jog:\s*var\(--accent\)/)
  assert.match(css, /--ok:\s*var\(--theme-lima\)/)
  assert.match(css, /--tap:\s*56px/)
  assert.match(css, /:root\[data-theme="lima"\]\s*\{\s*--accent:\s*var\(--theme-lima\)/)
  assert.match(css, /:root\[data-theme="rosa"\]\s*\{\s*--accent:\s*var\(--theme-rosa\)/)
  assert.match(css, /:root\[data-theme="azul"\]\s*\{\s*--accent:\s*var\(--theme-azul\)/)
  assert.match(css, /:root\[data-theme="rojo"\]\s*\{\s*--accent:\s*var\(--theme-rojo\)/)
  assert.doesNotMatch(css, /data-theme="claro"/)
  assert.doesNotMatch(css, /data-theme="oceano"/)
  assert.doesNotMatch(css, /--theme-claro|--theme-oceano/)
  assert.match(css, /\.profile-card \.avatar\[data-theme="lima"\]/)
  assert.match(css, /\.profile-card \.avatar\[data-theme="rosa"\]/)
  assert.match(css, /\.profile-card \.avatar\[data-theme="azul"\]/)
  assert.match(css, /\.profile-card \.avatar\[data-theme="rojo"\]/)
})

test('script temprano aplica el acento antes del CSS; meta y manifiesto usan el fondo', () => {
  const head = html.match(/<head>[\s\S]*?<\/head>/)[0]
  assert.ok(head)
  const scriptAt = head.indexOf('<script>')
  const cssAt = head.indexOf('rel="stylesheet"')
  assert.ok(scriptAt >= 0 && cssAt >= 0 && scriptAt < cssAt)
  const early = head.slice(scriptAt, cssAt)
  assert.match(early, /getfit\.space\.v1/)
  assert.match(early, /getfit\.meta/)
  assert.match(early, /\['lima', 'rosa', 'azul', 'rojo'\]/)
  assert.match(early, /dataset\.theme/)
  assert.match(early, /Android/)
  assert.match(early, /dataset\.android/)
  assert.match(early, /theme-color/)
  assert.match(html, /<meta name="theme-color" content="#0e1514">/)
  assert.match(early, /#0e1514/)
  assert.match(sw, /['"]\.\/fonts\/sora-latin\.woff2['"]/)
  assert.match(sw, /['"]\.\/fonts\/sora-latin-ext\.woff2['"]/)
  assert.equal(manifest.theme_color, THEME_BG)
  assert.equal(manifest.background_color, THEME_BG)
  assert.doesNotMatch(html, /value="claro"|value="oceano"|Océano|>Claro</)
})

test('tabbar comparte hueco, pastilla y Play en iOS y Android', () => {
  assert.match(css, /--sab-tab:\s*calc\(max\(var\(--sab\)\s*\*\s*0\.45,\s*8px\)\s*\+\s*2px\)/)
  assert.match(css, /\.tabbar\s*\{[^}]*calc\(var\(--sab-tab\)\s*\+\s*var\(--tabbar-shift,\s*0px\)\)/)
  assert.match(css, /\.tabbar\s*\{[^}]*linear-gradient\(180deg,\s*var\(--tabbar-a\),\s*var\(--tabbar-b\)\)/)
  assert.match(css, /\.tabbar a\s*\{[^}]*min-height:\s*var\(--tap-sm\)/)
  assert.match(css, /\.tabbar a\[aria-current="page"\][^}]*color-mix\(in srgb,\s*var\(--accent\)\s*36%/)
  assert.match(css, /\.fab-play\s*\{[^}]*width:\s*var\(--tap\)/)
  assert.match(css, /\.fab-play\s*\{[^}]*box-shadow:\s*var\(--relief\)/)
  assert.doesNotMatch(css, /--tab-item:\s*64px/)
  assert.doesNotMatch(css, /data-android="1"\] \.tabbar/)
})

test('editor y semana no están en el menú; sticky sin tabs usa el piso del tabbar', () => {
  const app = readFileSync(join(root, 'src/app.js'), 'utf8')
  const also = app.match(/const TABBAR_ALSO = new Set\(\[([^\]]*)\]\)/)
  assert.ok(also, 'TABBAR_ALSO')
  assert.match(also[1], /'rutinas'/)
  assert.doesNotMatch(also[1], /'editor'/)
  assert.doesNotMatch(also[1], /'semana'/)
  const base = css.match(/\.sticky-actions\s*\{[^}]*\}/)
  assert.ok(base, 'sticky base')
  assert.match(base[0], /background:\s*var\(--bg\)/)
  assert.match(base[0], /border-top:\s*1px solid var\(--line-2\)/)
  assert.doesNotMatch(base[0], /transparent/)
  const off = css.match(/\.app\[data-tabs="0"\] \.screen\.has-tabs \.sticky-actions\s*\{[^}]*\}/)
  assert.ok(off, 'bottom sin menú')
  assert.match(off[0], /bottom:\s*calc\(-1 \* var\(--tabbar-shift,\s*0px\)\)/)
  assert.match(off[0], /calc\(var\(--sab-tab\)\s*\+\s*2px\s*\+\s*var\(--tabbar-shift,\s*0px\)\)/)
  const reserve = css.match(/\.app\[data-tabs="0"\] \.screen\.has-tabs:has\(\.sticky-actions\)\s*\{[^}]*\}/)
  assert.ok(reserve, 'padding sin menú')
  assert.match(reserve[0], /padding-bottom:\s*calc\(14px \+ 1px \+ var\(--tap\) \+ var\(--sab-tab\) \+ 2px \+ 8px\)/)
  const withMenu = css.match(/\.screen\.has-tabs:has\(\.sticky-actions\)\s*\{[^}]*\}/)
  assert.ok(withMenu, 'reserva con menú')
  assert.match(withMenu[0], /\+\s*8px \+ 1px \+ var\(--tap\) \+ 8px\)/)
  assert.doesNotMatch(css, /:root\[data-android="1"\][^{]*sticky-actions/)
})

test('CACHE_NAME coincide con el literal CACHE de sw.js', () => {
  assert.equal(CACHE_NAME, 'getfit-v91')
  const match = sw.match(/const CACHE = ['"]([^'"]+)['"]/)
  assert.ok(match, 'const CACHE')
  assert.equal(match[1], CACHE_NAME)
})
