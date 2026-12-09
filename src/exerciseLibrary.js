/** Biblioteca local: el buscador y la ayuda leen el catálogo por RPC. */

import { createExerciseApi } from './exerciseApi.js'
import { getClient } from './supabaseClient.js'

export function normalizeSearchText(s) {
  return String(s ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function nonEmptyString(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : ''
}

function envelope(ok, data, error) {
  return {
    ok,
    data,
    error,
    fromNetwork: true,
    cacheHit: false,
    quotaCounts: false,
  }
}

function fail(code, message, status) {
  return envelope(false, undefined, { code, message, status: status || 0 })
}

function isNetworkError(error) {
  const msg = String(error?.message || error || '').toLowerCase()
  return (
    msg.includes('failed to fetch')
    || msg.includes('networkerror')
    || msg.includes('fetch failed')
    || msg.includes('network request failed')
    || error?.name === 'TypeError'
    || error?.status === 0
  )
}

function rpcFailure(error, fallback) {
  if (isNetworkError(error)) return fail('NETWORK_ERROR', 'Sin red. No se pudo leer el catálogo.', 0)
  const status = Number(error?.status)
  return fail('CATALOG_ERROR', nonEmptyString(error?.message) || fallback, Number.isFinite(status) && status > 0 ? status : 500)
}

function searchPayload(data) {
  const body = data && typeof data === 'object' ? data : {}
  return {
    data: Array.isArray(body.data) ? body.data : [],
    total: Number(body.total) || 0,
  }
}

export function createCatalogTransport(getClientFn) {
  const resolveClient = typeof getClientFn === 'function' ? getClientFn : async () => null

  return async function catalogTransport(path, query = {}) {
    let client
    try {
      client = await resolveClient()
    } catch {
      return fail('NETWORK_ERROR', 'Sin red. No se pudo leer el catálogo.', 0)
    }
    if (!client || typeof client.rpc !== 'function') {
      return fail('CATALOG_ERROR', 'No hay cliente del catálogo.', 0)
    }

    const rest = String(path || '').replace(/^\/+|\/+$/g, '')
    try {
      if (rest === 'exercises') {
        const { data, error } = await client.rpc('gf_catalog_search', {
          p_q: normalizeSearchText(query?.q ?? ''),
          p_category: nonEmptyString(query?.category) || null,
          p_level: nonEmptyString(query?.level) || null,
          p_muscle_group: nonEmptyString(query?.muscle) || null,
          p_equipment: nonEmptyString(query?.equipment) || null,
          p_limit: Number(query?.limit) || 20,
          p_offset: Number(query?.offset) || 0,
          p_locale: nonEmptyString(query?.locale) || 'es',
        })
        if (error) return rpcFailure(error, 'No se pudo buscar')
        return envelope(true, searchPayload(data), undefined)
      }

      const slash = rest.indexOf('/')
      if (slash > 0 && rest.slice(0, slash) === 'exercises') {
        const { data, error } = await client.rpc('gf_catalog_detail', {
          p_id: rest.slice(slash + 1),
          p_locale: nonEmptyString(query?.locale) || 'es',
        })
        if (error) return rpcFailure(error, 'No se pudo abrir el ejercicio')
        if (data == null || (typeof data === 'object' && !Array.isArray(data) && data.data == null)) {
          return fail('NOT_FOUND', 'Ejercicio no encontrado', 404)
        }
        return envelope(true, data, undefined)
      }

      return fail('CATALOG_ERROR', 'Path no soportado por el catálogo', 404)
    } catch {
      return fail('NETWORK_ERROR', 'Sin red. No se pudo leer el catálogo.', 0)
    }
  }
}

let library = null

export function getExerciseLibrary() {
  if (!library) {
    library = createExerciseApi({ transport: createCatalogTransport(getClient) })
  }
  return library
}
