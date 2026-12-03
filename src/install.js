/** Detecta SO/navegador para la guía de instalación. */
export function detectEnv({
  ua = '',
  platform = '',
  maxTouchPoints = 0,
  standalone = false,
  displayModeStandalone = false,
} = {}) {
  const agent = String(ua)
  const isIPadOS = platform === 'MacIntel' && Number(maxTouchPoints) > 1
  const isIos = /iPhone|iPad|iPod/i.test(agent) || isIPadOS
  const isAndroid = /Android/i.test(agent)

  let os = 'other'
  if (isIos) os = 'ios'
  else if (isAndroid) os = 'android'

  let browser = 'other'
  if (/CriOS/i.test(agent)) browser = 'chrome'
  else if (/FxiOS/i.test(agent)) browser = 'firefox'
  else if (/EdgiOS/i.test(agent)) browser = 'edge'
  else if (isIos && /Safari/i.test(agent) && !/CriOS|FxiOS|EdgiOS|OPiOS|OPT\//i.test(agent)) browser = 'safari'
  else if (/Edg\//i.test(agent)) browser = 'edge'
  else if (/Firefox\//i.test(agent)) browser = 'firefox'
  else if (/Chrome\//i.test(agent) || /CriOS/i.test(agent)) browser = 'chrome'
  else if (/Safari/i.test(agent)) browser = 'safari'

  return {
    os,
    browser,
    standalone: Boolean(standalone || displayModeStandalone),
  }
}

/** Guía de pasos según el entorno detectado. */
export function installGuide(env) {
  const title = 'Instalá getFit para usarla como app'
  if (env?.os === 'ios' && env.browser === 'safari') {
    return {
      title,
      steps: [
        'Tocá Compartir en la barra de Safari',
        '«Añadir a pantalla de inicio»',
        'Activá «Abrir como app web»',
        'Tocá «Añadir»',
      ],
      nativePrompt: false,
    }
  }
  if (env?.os === 'ios') {
    return {
      title,
      steps: [
        'Tocá Compartir junto a la barra de direcciones',
        '«Añadir a pantalla de inicio»',
        'Tocá «Añadir»',
      ],
      nativePrompt: false,
    }
  }
  if (env?.os === 'android') {
    return {
      title,
      steps: [
        'Pulsá «Instalar» si aparece el botón',
        'Si no, menú ⋮ → «Instalar app»',
      ],
      nativePrompt: true,
    }
  }
  return {
    title,
    steps: ['Abrí getFit en Safari o Chrome del teléfono para ver los pasos.'],
    nativePrompt: false,
  }
}

/** Ofrece la pantalla Instalar solo en móvil no instalado y sin skip de pestaña. */
export function shouldOffer(env, skipped) {
  if (!env || env.os === 'other') return false
  if (env.standalone) return false
  if (skipped) return false
  return true
}
