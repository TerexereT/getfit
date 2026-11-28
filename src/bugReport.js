/** Arma el ticket de GitHub para «Reportar bug» (sin secretos en el cliente). */

export const BUG_REPO = 'TerexereT/getfit'
export const BUG_LABEL = 'bug'
/** Límite práctico de query string en navigators. */
export const BUG_URL_MAX = 7000

/**
 * @param {string} text
 * @returns {string}
 */
export function bugTitleFromText(text) {
  const one = String(text || '').replace(/\s+/g, ' ').trim()
  if (!one) return 'Bug getFit'
  return one.length > 72 ? `${one.slice(0, 69)}…` : one
}

/**
 * @param {{ text: string, report?: string, app?: string, whenIso?: string }} input
 * @returns {string}
 */
export function buildBugIssueBody({ text, report = '', app = 'getFit', whenIso } = {}) {
  const when = whenIso || new Date().toISOString()
  const story = String(text || '').trim() || '(sin descripción)'
  const tech = String(report || '').trim()
  const techBlock = tech
    ? `\n\n## Informe técnico\n\n\`\`\`\n${tech}\n\`\`\`\n`
    : '\n'
  return `## Qué pasó\n\n${story}\n\n## Contexto\n\n- App: ${app}\n- Cuándo: ${when}${techBlock}`
}

/**
 * @param {{ title: string, body: string, repo?: string, label?: string }} input
 * @returns {string}
 */
export function buildBugIssueUrl({ title, body, repo = BUG_REPO, label = BUG_LABEL } = {}) {
  let safeBody = String(body || '')
  let url = composeBugUrl(repo, title, safeBody, label)
  if (url.length <= BUG_URL_MAX) return url
  const marker = '\n\n## Informe técnico\n'
  const cut = safeBody.indexOf(marker)
  if (cut > 0) {
    safeBody = `${safeBody.slice(0, cut)}\n\n## Informe técnico\n\n_(recortado: demasiado largo para la URL; usá Diagnóstico local si hace falta)_\n`
    url = composeBugUrl(repo, title, safeBody, label)
  }
  while (url.length > BUG_URL_MAX && safeBody.length > 200) {
    safeBody = `${safeBody.slice(0, Math.floor(safeBody.length * 0.8))}…\n`
    url = composeBugUrl(repo, title, safeBody, label)
  }
  return url
}

function composeBugUrl(repo, title, body, label) {
  const q = new URLSearchParams()
  q.set('title', String(title || 'Bug getFit'))
  q.set('body', String(body || ''))
  if (label) q.set('labels', label)
  return `https://github.com/${repo}/issues/new?${q.toString()}`
}
