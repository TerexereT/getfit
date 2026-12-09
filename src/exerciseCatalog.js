/** Catálogo de ejercicios desde Supabase (`gf_catalog_search`). */

import { normalizeSearchText } from './exerciseLibrary.js'

/**
 * @param {object} client supabase-js
 * @param {{ query?: string, locale?: string, limit?: number }} [opts]
 * @returns {Promise<{ ok: boolean, rows: object[], error?: object }>}
 */
export async function searchExerciseCards(client, opts = {}) {
  if (!client || typeof client.rpc !== 'function') {
    return { ok: false, rows: [], error: { message: 'Sin cliente' } }
  }
  const locale = typeof opts.locale === 'string' && opts.locale.trim() ? opts.locale.trim() : 'es'
  const limit = Number.isInteger(opts.limit) && opts.limit > 0 ? Math.min(opts.limit, 50) : 20
  const query = typeof opts.query === 'string' ? opts.query : ''
  try {
    // PostgREST exige todos los args sin default (p_category…); null = sin filtro.
    const { data, error } = await client.rpc('gf_catalog_search', {
      p_q: normalizeSearchText(query),
      p_category: null,
      p_level: null,
      p_muscle_group: null,
      p_equipment: null,
      p_limit: limit,
      p_offset: 0,
      p_locale: locale,
    })
    if (error) return { ok: false, rows: [], error }
    const body = data && typeof data === 'object' ? data : {}
    const rows = Array.isArray(body.data) ? body.data : []
    return {
      ok: true,
      rows: rows.map((row) => ({
        exercise_id: row?.exerciseId ?? null,
        slug: row?.id ?? null,
        title: row?.name ?? null,
        description: row?.description ?? null,
        source: row?.source ?? null,
        has_video: Boolean(row?.hasVideo),
      })),
    }
  } catch (error) {
    return { ok: false, rows: [], error }
  }
}
