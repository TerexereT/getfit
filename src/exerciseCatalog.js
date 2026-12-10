/** Catálogo de ejercicios desde Supabase (`gf_catalog_search`). */

import { normalizeSearchText } from './exerciseLibrary.js'

function catalogFilter(value) {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed || trimmed === 'all') return null
  return trimmed
}

/**
 * @param {object} client supabase-js
 * @param {{ query?: string, locale?: string, limit?: number, category?: string, level?: string, muscle?: string, equipment?: string }} [opts]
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
      p_category: catalogFilter(opts.category),
      p_level: catalogFilter(opts.level),
      p_muscle_group: catalogFilter(opts.muscle),
      p_equipment: catalogFilter(opts.equipment),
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
        nameEn: row?.nameEn ?? null,
        category: row?.category ?? null,
        level: row?.level ?? null,
        equipment: row?.equipment ?? null,
      })),
    }
  } catch (error) {
    return { ok: false, rows: [], error }
  }
}
