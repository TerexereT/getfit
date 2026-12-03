/** Fija la zona del proceso antes de importar módulos que leen `Intl`. */
export const TEST_TIME_ZONE = 'America/Montevideo'
process.env.TZ = TEST_TIME_ZONE
