/** Extrae el literal CACHE de un sw.js remoto. */
export function parseCacheName(text) {
  if (typeof text !== 'string') return null
  const match = text.match(/const CACHE = ['"]([^'"]+)['"]/)
  return match ? match[1] : null
}

/** true si el CACHE de red difiere del que corre en esta página. */
export function remoteIsNewer(remote, local) {
  return Boolean(remote && local && remote !== local)
}

/**
 * Corre una promesa con tope de tiempo.
 * En iOS standalone, registration.update() a veces no resuelve nunca.
 */
export function withTimeout(promise, ms, label = 'timeout') {
  let id
  const timeout = new Promise((_, reject) => {
    id = setTimeout(() => reject(new Error(label)), ms)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(id))
}
