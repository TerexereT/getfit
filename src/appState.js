/**
 * Estados de acceso y de entrenamiento. Funciones puras: no leen storage ni red.
 */

function normalizeProfiles(profiles) {
  if (!Array.isArray(profiles)) return []
  return profiles.filter((row) => row && typeof row === 'object' && row.id)
}

function pullOf(input) {
  if (input.pull === 'ok' || input.pull === 'failed' || input.pull === 'pending') return input.pull
  return 'pending'
}

/**
 * @param {{
 *   signedIn?: boolean,
 *   accountSpace?: boolean,
 *   pull?: 'pending'|'ok'|'failed',
 *   profiles?: {id:string}[],
 *   activeId?: string|null,
 *   guestImportable?: boolean,
 *   importDismissed?: boolean,
 *   bootResolved?: boolean,
 *   authBusy?: boolean,
 * }} input
 * @returns {'acceso'|'cargando'|'sin-conexion'|'importar'|'crear-perfil'|'elegir-perfil'|'app'}
 */
export function accessState(input = {}) {
  if (input.authBusy) return 'cargando'
  const profiles = normalizeProfiles(input.profiles)
  const pull = pullOf(input)
  const bootResolved = input.bootResolved !== false
  const signedIn = Boolean(input.signedIn)
  const accountSpace = Boolean(input.accountSpace)
  const inAccount = signedIn || accountSpace

  if (!inAccount) {
    if (!bootResolved && pull === 'pending') return 'cargando'
    return 'acceso'
  }

  if (profiles.length >= 1) {
    const known = profiles.length === 1
      || (input.activeId && profiles.some((row) => row.id === input.activeId))
    return known ? 'app' : 'elegir-perfil'
  }

  if (!signedIn) {
    if (pull === 'failed') return 'sin-conexion'
    if (!bootResolved || pull === 'pending') return 'cargando'
    return 'acceso'
  }

  if (pull !== 'ok') return pull === 'failed' ? 'sin-conexion' : 'cargando'
  if (input.guestImportable && !input.importDismissed) return 'importar'
  return 'crear-perfil'
}

function routineIdsOf(routines) {
  if (!Array.isArray(routines)) return new Set()
  return new Set(routines.map((row) => (typeof row === 'string' ? row : row?.id)).filter(Boolean))
}

/** Semana con al menos un día apuntando a una rutina que existe. */
export function weekHasRoutineDay(week, routineIds) {
  const ids = routineIds instanceof Set ? routineIds : new Set(routineIds || [])
  const assignments = week?.assignments
  if (!assignments || typeof assignments !== 'object' || Array.isArray(assignments)) return false
  return Object.values(assignments).some((id) => typeof id === 'string' && id && ids.has(id))
}

/**
 * @param {{ routines?: ({id:string}|string)[], week?: object|null, sessionOpen?: boolean }} input
 * @returns {'sin-rutinas'|'sin-semana'|'listo'|'en-salida'}
 */
export function trainingState(input = {}) {
  if (input.sessionOpen) return 'en-salida'
  const ids = routineIdsOf(input.routines)
  if (ids.size === 0) return 'sin-rutinas'
  if (!weekHasRoutineDay(input.week, ids)) return 'sin-semana'
  return 'listo'
}

/**
 * La semana nueva queda activa si no hay semana actual o la actual no tiene días
 * asignados a una rutina existente.
 */
export function nextActiveWeekId(settings, newId, routineIds) {
  const weeks = Array.isArray(settings?.weeks) ? settings.weeks : []
  const current = weeks.find((week) => week && week.id === settings?.activeWeekId) || weeks[0] || null
  if (!weekHasRoutineDay(current, routineIds)) return newId
  return settings?.activeWeekId || newId
}
