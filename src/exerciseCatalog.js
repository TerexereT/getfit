/** Catálogo de ejercicios desde Supabase (`exercise_card_v`). */

/**
 * @param {object} client supabase-js
 * @param {{ query?: string, locale?: string, limit?: number }} [opts]
 * @returns {Promise<{ ok: boolean, rows: object[], error?: object }>}
 */
export async function searchExerciseCards(client, opts = {}) {
  if (!client || typeof client.from !== 'function') {
    return { ok: false, rows: [], error: { message: 'Sin cliente' } }
  }
  const locale = typeof opts.locale === 'string' && opts.locale.trim() ? opts.locale.trim() : 'es'
  const limit = Number.isInteger(opts.limit) && opts.limit > 0 ? Math.min(opts.limit, 50) : 20
  const query = typeof opts.query === 'string' ? opts.query.trim() : ''
  try {
    let request = client
      .from('exercise_card_v')
      .select('exercise_id,slug,title,description,source,has_video')
      .eq('locale', locale)
      .order('title', { ascending: true })
      .limit(limit)
    if (query) request = request.ilike('title', `%${query}%`)
    const { data, error } = await request
    if (error) return { ok: false, rows: [], error }
    return { ok: true, rows: Array.isArray(data) ? data : [] }
  } catch (error) {
    return { ok: false, rows: [], error }
  }
}
