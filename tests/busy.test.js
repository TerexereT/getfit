import { test } from 'node:test'
import assert from 'node:assert/strict'
import { withBusy } from '../src/busy.js'

function fakeButton(text = 'Entrar') {
  const attrs = new Map()
  const classNames = new Set()
  return {
    disabled: false,
    textContent: text,
    dataset: {},
    classList: {
      contains: (name) => classNames.has(name),
      add: (name) => { classNames.add(name) },
      remove: (name) => { classNames.delete(name) },
    },
    setAttribute(name, value) { attrs.set(name, String(value)) },
    getAttribute(name) { return attrs.has(name) ? attrs.get(name) : null },
    removeAttribute(name) { attrs.delete(name) },
    querySelector() { return null },
  }
}

test('éxito restaura disabled, aria-busy y data-busy', async () => {
  const btn = fakeButton()
  let seen = null
  const value = await withBusy(btn, async () => {
    seen = {
      disabled: btn.disabled,
      busy: btn.dataset.busy,
      aria: btn.getAttribute('aria-busy'),
      text: btn.textContent,
    }
    return 'ok'
  })
  assert.equal(value, 'ok')
  assert.deepEqual(seen, { disabled: true, busy: 'true', aria: 'true', text: 'Entrar' })
  assert.equal(btn.disabled, false)
  assert.equal(btn.dataset.busy, undefined)
  assert.equal(btn.getAttribute('aria-busy'), null)
  assert.equal(btn.textContent, 'Entrar')
})

test('error restaura y propaga', async () => {
  const btn = fakeButton()
  btn.disabled = true
  await assert.rejects(
    () => withBusy(btn, async () => { throw new Error('boom') }),
    /boom/,
  )
  assert.equal(btn.disabled, true)
  assert.equal(btn.dataset.busy, undefined)
  assert.equal(btn.getAttribute('aria-busy'), null)
})

test('la reentrada devuelve undefined y fn corre una sola vez', async () => {
  const btn = fakeButton()
  let calls = 0
  let second
  const first = withBusy(btn, async () => {
    calls += 1
    second = withBusy(btn, async () => {
      calls += 1
      return 'no'
    })
    await new Promise((resolve) => setTimeout(resolve, 10))
    return 'si'
  })
  assert.equal(second, undefined)
  assert.equal(await first, 'si')
  assert.equal(calls, 1)
  assert.equal(btn.disabled, false)
})

test('label y aria-label se restauran exactos', async () => {
  const btn = fakeButton('Entrar')
  btn.setAttribute('aria-label', 'Entrar ya')
  let during = null
  await withBusy(btn, async () => {
    during = { text: btn.textContent, label: btn.getAttribute('aria-label') }
  }, { label: 'Entrando…' })
  assert.deepEqual(during, { text: 'Entrando…', label: 'Entrando…' })
  assert.equal(btn.textContent, 'Entrar')
  assert.equal(btn.getAttribute('aria-label'), 'Entrar ya')

  const plain = fakeButton('Crear')
  await withBusy(plain, async () => {}, { label: 'Creando…' })
  assert.equal(plain.textContent, 'Crear')
  assert.equal(plain.getAttribute('aria-label'), null)
})

test('target null ejecuta fn', async () => {
  assert.equal(await withBusy(null, async () => 7), 7)
  assert.equal(withBusy(undefined, () => 'directo'), 'directo')
})

test('el segundo uso tras terminar funciona', async () => {
  const btn = fakeButton()
  assert.equal(await withBusy(btn, async () => 'a'), 'a')
  assert.equal(btn.dataset.busy, undefined)
  assert.equal(await withBusy(btn, () => 'b'), 'b')
  assert.equal(btn.disabled, false)
})

test('un form deshabilita el envío y no vacía los campos', async () => {
  const field = { value: 'ada@example.com', disabled: false }
  const submit = fakeButton('Entrar')
  const form = fakeButton('no-tocar')
  form.querySelector = (sel) => (String(sel).includes('submit') ? submit : null)
  let during = null
  const value = await withBusy(form, async () => {
    during = { submit: submit.disabled, field: field.value, formText: form.textContent }
    return 1
  })
  assert.equal(value, 1)
  assert.deepEqual(during, { submit: true, field: 'ada@example.com', formText: 'no-tocar' })
  assert.equal(field.value, 'ada@example.com')
  assert.equal(field.disabled, false)
  assert.equal(submit.disabled, false)
  assert.equal(submit.dataset.busy, undefined)
  assert.equal(form.dataset.busy, undefined)
  assert.equal(form.textContent, 'no-tocar')
  assert.equal(form.disabled, false)
})

test('fn síncrona que lanza restaura y la que devuelve valor lo devuelve', () => {
  const btn = fakeButton()
  btn.disabled = true
  const fn = () => { throw new Error('x') }
  assert.throws(() => withBusy(btn, fn), /x/)
  assert.equal(btn.disabled, true)
  assert.equal(btn.dataset.busy, undefined)
  assert.equal(btn.getAttribute('aria-busy'), null)

  const value = withBusy(btn, () => 'valor')
  assert.equal(value, 'valor')
  assert.equal(btn.disabled, true)
  assert.equal(btn.dataset.busy, undefined)
  assert.equal(btn.getAttribute('aria-busy'), null)
})

test('busyClass se quita y no borra una clase que ya estaba', async () => {
  const btn = fakeButton()
  btn.classList.add('ya')
  await withBusy(btn, async () => {
    assert.equal(btn.classList.contains('ocupado'), true)
  }, { busyClass: 'ocupado' })
  assert.equal(btn.classList.contains('ocupado'), false)
  assert.equal(btn.classList.contains('ya'), true)
  await withBusy(btn, async () => {}, { busyClass: 'ya' })
  assert.equal(btn.classList.contains('ya'), true)
})
