/** Ocupa un botón o el envío de un form mientras corre fn, y restaura el estado. */

function controlOf(target) {
  if (typeof target?.querySelector !== 'function') return target
  return target.querySelector('button[type="submit"], input[type="submit"]') || target
}

function readAttr(node, name) {
  return typeof node.getAttribute === 'function' ? node.getAttribute(name) : null
}

function writeAttr(node, name, value) {
  if (typeof node.setAttribute !== 'function') return
  if (value == null) node.removeAttribute(name)
  else node.setAttribute(name, value)
}

function capture(node, { label, busyClass, lock }) {
  return {
    node,
    lock,
    label,
    busyClass,
    disabled: Boolean(node.disabled),
    busy: node.dataset ? node.dataset.busy : undefined,
    ariaBusy: readAttr(node, 'aria-busy'),
    ariaLabel: label != null ? readAttr(node, 'aria-label') : null,
    text: label != null ? node.textContent : null,
    hadClass: Boolean(busyClass && node.classList?.contains(busyClass)),
  }
}

function engage(snap) {
  const node = snap.node
  if (node.dataset) node.dataset.busy = 'true'
  writeAttr(node, 'aria-busy', 'true')
  if (snap.lock) node.disabled = true
  if (snap.label != null) {
    node.textContent = snap.label
    writeAttr(node, 'aria-label', snap.label)
  }
  if (snap.busyClass && node.classList) node.classList.add(snap.busyClass)
}

function disengage(snap) {
  const node = snap.node
  if (snap.lock) node.disabled = snap.disabled
  if (node.dataset) {
    if (snap.busy == null || snap.busy === '') delete node.dataset.busy
    else node.dataset.busy = snap.busy
  }
  writeAttr(node, 'aria-busy', snap.ariaBusy)
  if (snap.label != null) {
    node.textContent = snap.text
    writeAttr(node, 'aria-label', snap.ariaLabel)
  }
  if (snap.busyClass && node.classList && !snap.hadClass) node.classList.remove(snap.busyClass)
}

export function withBusy(target, fn, { label, busyClass } = {}) {
  if (target == null) return fn()
  if (target.dataset?.busy === 'true') return undefined

  const button = controlOf(target)
  const snaps = [capture(target, {
    label: button === target ? label : undefined,
    busyClass: button === target ? busyClass : undefined,
    lock: button === target,
  })]
  if (button !== target) snaps.push(capture(button, { label, busyClass, lock: true }))
  for (const snap of snaps) engage(snap)

  const finish = () => {
    for (const snap of snaps) disengage(snap)
  }
  try {
    const result = fn()
    if (result && typeof result.then === 'function') {
      return Promise.resolve(result).then((value) => {
        finish()
        return value
      }, (err) => {
        finish()
        throw err
      })
    }
    finish()
    return result
  } catch (err) {
    finish()
    throw err
  }
}
