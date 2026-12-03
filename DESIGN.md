# getFit · Sistema de diseño

Fuente única de las reglas de UI. Aplica a cada prototipo (`.claude/prototypes/<slug>/`) y a cada feature o fix que toque interfaz. Los valores base viven en `:root` de `styles.css`; si un valor cambia, se cambia allí y aquí en el mismo commit.

Perfil de viewports: `movil-primero`. Identidad: oscuro, un acento por perfil, controles grandes para usar entrenando.

Las marcas **(nuevo)** son tokens o reglas que el código todavía no cumple por completo. Un cambio nuevo ya las cumple; lo existente se migra por plan.

## 1. Principios

1. Una pantalla, una acción principal. Solo un botón `primary` visible por vista o diálogo.
2. Se usa en movimiento: objetivos táctiles grandes, texto corto, estado legible de un vistazo.
3. Reutilizar antes de crear: si existe el componente en §6, se usa; una variante nueva se agrega aquí primero.
4. Nada depende solo del color: acompañar con texto, ícono o forma.
5. La app es genérica. Ningún texto, placeholder o valor por defecto describe a una persona, lugar, distancia o fecha concretos; eso es dato del usuario.

## 2. Color

| Token | Valor | Uso |
|---|---|---|
| `--bg` | `#080a09` | fondo de la app |
| `--surface` | `#0f1211` | card, input |
| `--surface-2` | `#171b19` | botón, diálogo, segmento |
| `--surface-3` | `#1f2421` | elemento seleccionado o elevado |
| `--line` / `--line-2` | blanco 7 % / 12 % | divisor / borde de control |
| `--fg` | `#f4f7f4` | texto |
| `--muted` | `#9aa39e` | texto secundario |
| `--faint` | `#5f6863` | solo decoración y deshabilitado |
| `--accent` | según perfil | CTA, marca, selección, trote |
| `--on-accent` | `#0a1004` | texto sobre acento |
| `--walk` / `--cool` | `#3fc5ae` / `#7aa2ff` | caminata / enfriamiento y foco |
| `--ok` / `--warn` / `--danger` | acento / `#ffcf5c` / `#ff6b6b` | estado |

Acentos: lima `#c4f542`, rosa `#ff82ce`, azul `#69bafa`, rojo `#ff6c56`. `src/config.js` (`THEME_ACCENTS`) repite estos valores: se editan juntos.

- Ningún color literal fuera de `:root`. Transparencias con `color-mix(in srgb, var(--token) N%, transparent)`.
- Contraste mínimo AA: 4,5:1 en texto, 3:1 en texto ≥ 24 px y en bordes de estado. `--faint` no llega (3,45:1 sobre `--bg`, 2,74:1 sobre `--surface-3`): no se usa para texto que haya que leer.

## 3. Tipografía

Familia `--font` (del sistema). Escala cerrada:

| Token | px | Uso |
|---|---|---|
| `--fs-2xs` | 11 | etiqueta de tabbar y badge en mayúsculas; nada más |
| `--fs-xs` | 12 | eyebrow, metadato |
| `--fs-sm` | 14 | ayuda, texto secundario |
| `--fs-md` | 16 | cuerpo, inputs |
| `--fs-lg` | 18 | título de card, botón `xl` 20 |
| `--fs-xl` | 22 | título de sección y de diálogo |
| `--fs-2xl` | 28 | título de editor |
| `--fs-3xl` | 32 | título de pantalla (`.h1`) |

- Cronómetros y cifras grandes son la única excepción (`clamp()` propio) y usan `tabular-nums`.
- Mínimo 11 px. Inputs ≥ 16 px (evita el zoom de iOS).
- Pesos: 400, 600, 700.
- Jerarquía: un `h1` por pantalla; secciones `h2`; subsecciones `h3`, sin saltos.

## 4. Espacio, forma y elevación

- Espaciado en la grilla de 4: 4, 8, 12, 16, 20, 24, 32. Tokens `--sp-1`…`--sp-8` (4, 8, 12, 16, 20, 24, 28, 32).
- Margen lateral de pantalla 20 px + safe area (`--sal`, `--sar`). Entre secciones 24; dentro de una card 16.
- Radios: `--r-sm` 8 (badge, check), `--r-md` 12 (segmento, control compacto), `--r-lg` 16 (botón, input, banner), `--radius` 22 (card, diálogo, hoja), `999px` (píldora, switch), `50%` (círculo). Trazos de 2–4 px (línea, timeline) quedan fuera de la escala.
- Elevación: plano (fondo) → `.card` / `.glass` (contenido) → `.modal` (bloquea). `.glow` como máximo una vez por vista.
- Sin atributos `style="…"` en `index.html` ni estilos estáticos desde JS: van a una clase. JS solo escribe valores calculados (progreso, flex, imagen de portada).

## 5. Táctil, foco y accesibilidad

- Acciones: alto ≥ `--tap` (56 px). Controles compactos de cabecera, chips y filas: ≥ `--tap-sm` 44 px y 8 px de separación.
- Foco visible siempre: `:focus-visible` 3 px `--cool`. No se quita `outline` sin reemplazo.
- Botón solo con ícono: `aria-label`. Íconos decorativos: `aria-hidden="true"`.
- Cada input tiene `<label>`; el placeholder no la sustituye.
- Mensajes de estado en un nodo `aria-live="polite"`.
- No bloquear el zoom en pantallas nuevas ni ampliar el bloqueo actual del viewport.

## 6. Componentes

| Componente | Clase | Reglas |
|---|---|---|
| Botón | `.btn` + `primary` \| `ghost` \| `danger` \| `danger-fill`; `xl`, `block` | Texto con verbo. `danger-fill` solo para confirmar algo irreversible |
| Botón de ícono | `.icon-btn` | 56 px; 44 en cabecera |
| Volver | `.back` | arriba a la izquierda, con el nombre del destino |
| Cabecera | `.page-top` / `.page-head` | volver, título, acciones a la derecha |
| Card | `.card` o `.glass`; ajustes `.set-card` | título `.set-title`, ayuda `.set-help` |
| Formulario | `.form-stack`, `.field`, `.input`, `.stepper` | label arriba, ayuda y error debajo; error con `aria-invalid` + texto |
| Contraseña | `.field-pw` > `.input[type=password]` + `.pw-toggle` | `autocomplete` correcto, mínimo 8, botón mostrar/ocultar y confirmación al cambiarla |
| Selección | `.seg` (2–4 opciones), `.chips` (filtro), `.switch` (on/off), `select.input` (listas largas) | un solo patrón por tipo de decisión |
| Diálogo | `.modal` > `.modal-card`, acciones `.dlg-actions` | `role="dialog"`, `aria-modal`, título enlazado, botón para cancelar, `Escape`, foco atrapado y devuelto. Sin `confirm()`/`alert()` nativos |
| Hoja | `.modal.sheet-modal` > `.sheet` | contenido largo; mismas reglas que diálogo |
| Estado vacío | `.empty` | título, una frase y la acción que lo resuelve |
| Aviso | `.update-banner`, `.audio-banner`, `.account-feedback` | qué pasó y qué hacer; error con `data-error="true"` |
| Navegación | `.tabbar` | cuatro destinos + acción central; `aria-current="page"` |
| Íconos | sprite `<symbol id="i-…">` | trazo 1,8; 22 px en botones |

### Estados obligatorios

| Estado | Regla |
|---|---|
| Presionado | escala 0,97 + brillo 0,9 |
| Deshabilitado | opacidad .45 y `cursor: not-allowed` en botón, input y segmento |
| Ocupado | `aria-busy="true"`; no se puede reenviar |
| Error | texto junto al origen, nunca solo color |
| Vacío | `.empty` |
| Sin conexión / sin sesión | decir qué sigue funcionando |

## 7. Movimiento

Transiciones de 80–250 ms sobre `transform`, `opacity` y `filter`. Toda animación en bucle se apaga con `prefers-reduced-motion: reduce`.

## 8. Layout

- Móvil primero desde 360×800; sin scroll horizontal en ningún viewport del perfil.
- Tablet y escritorio (≥ 768 px): contenido, tabbar y hojas centrados, ancho máximo 480 px.
- Respetar `--sat` / `--sab`; reglas de iOS y Android en `AGENTS.md`.

## 8b. Dispositivos objetivo

Cada pantalla se diseña y se valida para estos tres, en la app instalada y en el navegador.

| Dispositivo | CSS px | Particularidades |
|---|---|---|
| iPhone 13 Pro Max | 428×926 | safe area arriba 47 y abajo 34; barra de estado `default`; no usar `dvh` (ver `AGENTS.md` §Viewport PWA iOS) |
| Redmi Note 15 | 393×870 | Android de referencia. Panel 1080×2392, DPR ~2.75. Notch/status por `env(safe-area-inset-top)`; gesture bar con `--sab-tab` ≥ 20 (`data-android="1"`). Botón atrás del sistema |
| Android chico | 360×800 | piso de ancho: nada se corta ni hace scroll horizontal |

- La acción principal queda en el tercio inferior, al alcance del pulgar.
- Con el teclado abierto, el campo enfocado y el botón que envía quedan visibles o alcanzables con scroll. La altura anclada de la PWA no baja con `visualViewport`.
- Atrás de Android y deslizar atrás cierran el diálogo u hoja abierta antes de cambiar de pantalla.
- Inputs de texto con `autocomplete`, `inputmode`, `autocapitalize` y `enterkeyhint` según el dato.
- `:hover` solo dentro de `@media (hover: hover)`.

## 9. Texto

- Español con voseo rioplatense en toda la interfaz («Entrá», «Tocá», «Creá»).
- Frases cortas, sin jerga técnica en pantalla (nada de nombres de archivos, claves o zonas horarias crudas).
- Etiquetas en minúscula normal; mayúsculas solo en eyebrow y badge por CSS.

## 10. Checklist por feature

- [ ] Prototipo en `.claude/prototypes/<slug>/` con los tokens de `styles.css`, aprobado antes de implementar
- [ ] Componentes de §6; sin colores literales, tamaños fuera de escala ni `style="…"`
- [ ] Un solo `primary` por vista
- [ ] Táctil, foco, labels y contraste de §2 y §5
- [ ] Estados de §6: deshabilitado, ocupado, error, vacío
- [ ] Texto en voseo y sin datos de una persona o lugar concretos
- [ ] Revisado en los dispositivos de §8b y en el resto de `movil-primero`
- [ ] Cambió el app shell: subir `CACHE` (`sw.js`) y `CACHE_NAME` (`src/config.js`)
