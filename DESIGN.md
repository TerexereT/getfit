# getFit · Sistema de diseño

> Sistema vigente (aprobado el 2026-12-09). Compañera visual: [`componentes.html`](../.claude/prototypes/getfit-mundo-deportivo/componentes.html) (todos los botones y controles, estados y mapa por pantalla). Prototipo: [`index.html`](../.claude/prototypes/getfit-mundo-deportivo/index.html).

Fuente única de las reglas de UI. Los valores base viven en `:root` de `styles.css`; si un valor cambia, se cambia allí y aquí en el mismo commit.

Perfil de viewports: `movil-primero` (piso 360×800; referencias 393×870 y 428×926). Identidad: oscuro, un acento por perfil, controles grandes para usar entrenando.

## 0. El mundo: «Escala de esfuerzo»

El esfuerzo percibido de 0 a 10 es el color de los **datos**. El acento del perfil queda solo para lo que se **toca**. Nunca se mezclan: un verde de esfuerzo no es un botón y un botón no es un dato.

**Firma: el perfil de esfuerzo.** Una tira donde el ancho es el tiempo (minutos) y el alto y el color son el esfuerzo. Aparece en Hoy (la salida que viene), en la sesión (dónde vas), en el Resumen y en la Jornada (cómo fue). Es el único gesto reconocible de la app; no se repite en otras formas.

**Tono.** Sin gamificación: no hay rachas, puntos ni felicitaciones. Texto corto, verbos, voseo.

## 1. Principios

1. Una pantalla, una acción principal. Un solo `primary` por vista o diálogo.
2. Se usa en movimiento: objetivos táctiles grandes, texto corto, estado legible de un vistazo.
3. Reutilizar antes de crear: si el componente está en §7 o en `../.claude/prototypes/getfit-mundo-deportivo/componentes.html`, se usa; una variante nueva se agrega acá primero.
4. Nada depende solo del color: el esfuerzo lleva número y palabra; el estado, texto o forma.
5. La app es genérica. Ningún texto, placeholder ni valor por defecto describe a una persona, lugar, distancia o fecha concretos.
6. Lo destructivo siempre pide un segundo paso y nunca es el botón más cómodo de alcanzar.

## 2. Color

### Superficies y texto

| Token | Valor | Uso |
|---|---|---|
| `--bg` | `#0e1514` | fondo de la app |
| `--surface` | `#141d1b` | filas, campos, hojas |
| `--surface-2` | `#1b2724` | botón secundario, tile, segmento |
| `--surface-3` | `#24322e` | presionado, seleccionado |
| `--line` / `--line-2` | `rgba(234,242,239,.09)` / `.16` | divisor / borde de control |
| `--fg` | `#eaf2ef` | texto |
| `--muted` | `#93a8a1` | texto secundario |
| `--faint` | `#7a8f89` | texto tenue; solo sobre `--bg` y `--surface` |
| `--danger` / `--on-danger` | `#ff6b6b` / `#1a0707` | destructivo y error / texto sobre él |
| `--warn` | `#ffcf5c` | aviso (banner) |

### Acento del perfil

| Perfil | `--accent` | Contraste de `--on-accent` `#0a1004` encima |
|---|---|---|
| Lima | `#c4f542` | 15,1:1 |
| Rosa | `#ff82ce` | 8,6:1 |
| Azul | `#69bafa` | 9,2:1 |
| Rojo | `#ff6c56` | 6,9:1 |

`src/config.js` (`THEME_ACCENTS`) repite estos valores: se editan juntos. El acento marca lo accionable y el ítem activo (botón primario, segmento activo, switch encendido, tab activo, Play). No representa datos.

**Riesgo conocido.** Rojo `#ff6c56` queda a un paso del coral de esfuerzo 9–10 (`#ff7a56`/`#ff6b6b`). Se separan por función (el acento solo en controles, con texto oscuro encima; el esfuerzo siempre en un cuadro con su número), pero se revisa en el prototipo antes de la Fase 2.

### Escala de esfuerzo (solo dato)

| Esfuerzo | Color | Palabra |
|---|---|---|
| 0 | `#56c7e8` | muy suave |
| 1 | `#3fc5ae` | muy suave |
| 2 | `#4fcb94` | suave |
| 3 | `#62d07c` | suave |
| 4 | `#f2d35e` | moderado |
| 5 | `#ffc857` | moderado |
| 6 | `#ffb04d` | fuerte |
| 7 | `#ff9a4d` | fuerte |
| 8 | `#ff8450` | muy fuerte |
| 9 | `#ff7a56` | muy fuerte |
| 10 | `#ff6b6b` | muy fuerte |

Once pasos discretos, sin degradado continuo. El número, siempre `#0e1514` encima, mide entre 6,7 y 12,6:1. Mapeo fijo de fases: calentamiento 2, trote 4, caminata 1, fuerza 7.

Tokens: `--e0` … `--e10`.

### Reglas

- Ningún color literal fuera de `:root`. Transparencias con `color-mix(in srgb, var(--token) N%, transparent)`.
- Contraste AA: 4,5:1 en texto, 3:1 en texto ≥ 24 px y en bordes de estado. Medido: `--fg` 16,2:1, `--muted` 7,4:1, `--faint` 5,4:1 sobre `--bg`. `--faint` baja a 3,9:1 sobre `--surface-3`: no se usa ahí.
- Sin brillo (`box-shadow` sin desplazamiento) ni degradados decorativos alrededor de controles.

## 3. Tipografía

Familia **Sora** (400, 600, 800), autoalojada y listada en `APP_SHELL` (no se pide a un CDN en una app offline). Fallback `system-ui`. Cifras con `font-variant-numeric: tabular-nums`.

| Token | px | Peso | Uso |
|---|---|---|---|
| `--fs-display` | `min(96, 24,5 vw)` | 800, −0,04 em | cronómetro de fase |
| `--fs-h1` | 44 | 800, −0,025 em | título de pantalla |
| `--fs-phase` | 38 | 800 | nombre de la fase en curso |
| `--fs-figure` | 26 | 800 | cifra de fila (tiempo de fase) |
| `--fs-xl` | 22 | 800 | título de hoja y de diálogo |
| `--fs-btn-xl` | 20 | 800 | botón XL |
| `--fs-btn` | 17 | 700 | botón estándar, nombre de fila |
| `--fs-md` | 15–16 | 400–600 | cuerpo; inputs 16 |
| `--fs-sm` | 13–14 | 400–600 | ayuda, meta |
| `--fs-2xs` | 11 | 600 | etiqueta de tabbar y ejes; nada más |

- Sin rótulo pequeño en mayúsculas sobre los títulos: la meta va **debajo**.
- Tracking: nunca por debajo de −0,04 em. `display` no pasa de 96 px.
- Inputs ≥ 16 px (evita el zoom de iOS). Mínimo absoluto 11 px.
- Un `h1` por pantalla; secciones `h2`; sin saltos.

## 4. Espacio, forma y elevación

- Grilla de 4: `--sp-1…8` = 4, 8, 12, 16, 20, 24, 28, 32.
- Margen lateral de pantalla 20 px + safe area (`--sal`, `--sar`). Entre secciones 24; dentro de un grupo 12–16.
- **Radios anidados (regla irrevocable, también en `~/.claude/CLAUDE.md`): radio exterior = radio interior + separación.** El contenedor se deriva del elemento redondeado que envuelve y de la distancia entre ambos bordes; no se eligen radios sueltos. Los botones usan radio moderado de esquina continua (20 px en 56 px de alto), estilo Apple; no cápsula. Totalmente redondos solo el Play y el switch.

  | Token | Valor | Se deriva de |
  |---|---|---|
  | `--r-btn-xl` | 24 | botón XL de 64 px |
  | `--r-btn` | 20 | botón de 56 px; también buscador, fila «agregar», tile, banner, ícono grande |
  | `--r-btn-sm` | 14 | botón de 44 px; ícono, opción de segmentado, chip de filtro y «quién» |
  | `--r-chip` | 10 | chip de filtro y «quién» (32 px visibles) |
| `--r-field` | 12 | campo de texto; basura dentro de una card |
  | `--r-seg` | 18 | `--r-btn-sm` 14 + padding 4 |
  | `--r-card` | 24 | `--r-field` 12 + padding 12 |
  | `--r-sheet` | 36 | `--r-btn` 20 + padding lateral 16 |

  Otros pares: banner = botón de texto 14 + 6 = 20; track del switch = thumb 12 + 4 = 16; portada con perfil = barra 4 + 16 = 20. Chip de esfuerzo (no anida): 9 / 12 / 16 para 32 / 44 / 56 px. Si cambia el padding de un contenedor, cambia su radio en el mismo commit.
- Elevación: plano → superficie → hoja. Única sombra: la hoja, `0 -12px 32px rgba(0,0,0,.4)`.
- Filas separadas por filete, no por tarjetas. Sin tarjeta dentro de tarjeta. Sin tarjetas iguales de ícono + título en rejilla.
- Sin atributos `style="…"` en `index.html` ni estilos estáticos desde JS; JS solo escribe valores calculados (progreso, flex, alto de barra).

## 5. Movimiento

| Momento | Duración | Curva | Con `prefers-reduced-motion` |
|---|---|---|---|
| Presionado (botón, ícono) | 90 ms | `cubic-bezier(.16,1,.3,1)` | solo cambia el fondo |
| Cambio de estado (switch, segmento, chip) | 180 ms | expo out | instantáneo |
| Chip de esfuerzo al cambiar de fase | 500 ms | expo out | instantáneo |
| Perfil de esfuerzo al entrar | 700 ms + 28 ms por barra | expo out | sin animación |
| Spinner | 800 ms por vuelta | lineal | arco fijo |

Solo `transform` y `opacity`; nada de animar tamaño. Una entrada coreografiada por pantalla, como máximo.

## 6. Táctil, foco y accesibilidad

- Alturas de botón solo 44 o 56 px; los chips se ven de 32 px pero su área táctil (`::after`, `inset:-6px 0`) mide 44 px, con 12 px entre filas.
- Acciones de pantalla: alto ≥ `--tap` 56 px. Compactos (cabecera, chips, filas, ícono): ≥ `--tap-sm` 44 px y 8 px de separación.
- **Foco visible siempre**: `:focus-visible` con anillo de 2 px en color de texto (`--fg`) y 3 px de separación. Sustituye al anillo `--cool` actual: sobre el acento el celeste no contrasta.
- Botón solo con ícono: `aria-label`. Íconos decorativos: `aria-hidden="true"`.
- Cada campo tiene `<label>`; el placeholder no la sustituye.
- Mensajes de estado en un nodo `aria-live="polite"`. Error: borde rojo **y** texto que dice qué pasó y cómo seguir.
- El perfil de esfuerzo es un gráfico: `role="img"` con descripción («Calentamiento 5 min suave, 4 bloques de trote…»). El chip lleva `aria-label` «Esfuerzo 4 de 10, moderado».
- No bloquear el zoom en pantallas nuevas ni ampliar el bloqueo actual del viewport.

## 7. Componentes

La especificación visual completa, con todos los estados, está en [`componentes.html`](../.claude/prototypes/getfit-mundo-deportivo/componentes.html). Resumen:

### Botones

| Variante | Clase | Cuándo |
|---|---|---|
| Primario XL | `.btn.primary.xl.block` | La acción que avanza la tarea. Una por pantalla, anclada abajo |
| Primario | `.btn.primary` | Confirmar en hojas y formularios |
| Secundario | `.btn` | Alternativa válida; cancelar en barras |
| Fantasma | `.btn.ghost` | Salida o desvío sin peso |
| Texto **(nuevo)** | `.btn.text` | Acción dentro de una línea o fila |
| Peligro (contorno) | `.btn.danger` | Abre la confirmación de algo destructivo |
| Peligro (relleno) | `.btn.danger-fill` | Ejecuta lo destructivo, solo dentro de una hoja |
| Fantasma peligro | `.btn.ghost.danger` | Quitar algo reversible en un formulario |

Estados de toda variante: reposo, presionado (escala .98, fondo un paso más oscuro), foco, deshabilitado (pierde el color; `--surface-3` + `--muted`), cargando (`aria-busy`, spinner en lugar del ícono).

Tamaños: XL 64 (texto 20/800), estándar 56 (17/700), compacto 44 (14/600). Apilados con 10 px; barra fija con 14 px arriba y 18 abajo. Etiqueta en una línea: si no entra a 360 px se acorta el texto, no la fuente.

### Resto de controles

| Componente | Clase | Medida y regla |
|---|---|---|
| Botón de ícono | `.icon-btn` (`.lg`, `.danger`, `.ok`) | 44 px (`.lg` 56); degradado `--surface-3` → `--surface-2` con filete de luz de 1 px; peligro y confirmado teñidos de su color; siempre con `aria-label` |
| Volver | `.back` | 44 px, pastilla de superficie con chevrón en acento y destino escrito, pegado arriba |
| Semana anterior/siguiente | `.nav-btn` | 44 px redondo |
| Paso − / + | `.stepper` | 56 px; cifra de 32/800 al centro |
| Play del tabbar | `.fab-play` / `.is-session` | 56 px redondo, acento; con sesión abierta cambia a ícono de corredor |
| Bloqueo | `.lock-btn` | mantener 1 s; relleno de acento al 30 % que avanza |
| Tile de sesión | `.tile` / `.tile.stop` | 56 px; recuadro de ícono de 36 + etiqueta 15/700; `.stop` teñido de rojo |
| Acciones de sesión | `.tiles` > `.tile` (`.stop`) | bajo el primario (Pausar/Seguir o Llegué), 4 tiles de 56 px en fila con gap 8: Bloquear · Saltar · Fuerza (o Llegué) · Parar; ícono de 22 sobre etiqueta 12/700; `.tiles.two` (Bloquear · Parar, etiqueta 15/700, gap 10) en salida libre; Parar teñido de rojo y siempre al final |
| Fila-enlace | `.row-link` | 56 px; recuadro de ícono de 36, etiqueta y chevrón |
| Segmentado | `.seg` (`.multi`, `.rows`, `.difficulty`, `.view-seg`) | 44 px; pista hundida (sombra interior) y opción activa en acento con relieve de 1 px arriba y 2 px abajo; 2–4 opciones |
| Chips de filtro | `.chips` | 32 px visibles, padding lateral 12, 13/600; área táctil de 44 px (6 px extra arriba y abajo); seleccionado = fondo elevado y borde en `--fg`, sin acento |
| Switch | `.switch` | 52 × 32; pista hundida, activo en acento con relieve; aplica al instante; filas de 56 px con recuadro de ícono de 36 px dentro de una lista agrupada `.slist` (radio 20) |
| Campo | `.input` | 44 px (formulario) o 56 px (búsqueda, con recuadro de ícono); pista hundida; foco = borde `--fg` + halo; error = borde rojo, tinte rojo 8 % y mensaje con ícono de aviso |
| Campo que abre diálogo | `.add` | 56 px; borde punteado teñido del acento, recuadro «+» en acento, `role="button"`, `aria-haspopup="dialog"` |
| Buscador | `.search` | lupa + campo, 56 px |
| Chip de esfuerzo | `.chip.eN` (`.sm` 32, 44, `.lg` 56) | cuadrado con número 0–10 en 800 |
| Perfil de esfuerzo | `.strip` | ancho = minutos; alto = 18 % + 8,2 % por punto; hecho 100 %, actual con contorno, por venir 38 %; eje 0:00 → total y leyenda debajo |
| Fila de fase | `.ph` | chip de 44 (radio 12), nombre y nota, tiempo tabular 24/800; filas de 60 px con filetes dentro del pozo; cierra con el total |
| Cifras en 2 filas | `.stats` | rejilla 2 + 1 con filetes dentro del pozo; sin achicar la fuente |
| Marcas de series | `.marks` | 56 px, radio 16; elevada = hecha, contorno de 2 px = actual, plana y tenue = por hacer; con «Serie N de M» debajo |

### Navegación y barras fijas

- **Tabbar**: 4 ítems + Play central (columnas `1fr 1fr 76px 1fr 1fr`). **Mismo nivel en iOS y Android**: padding inferior `max(safe-area, 8px) + 2px` en ambas plataformas, sin diferencia por sistema. Ítem 44 px de alto, etiqueta 11/600, activo en acento (ícono y etiqueta en 800). Activo con pastilla en degradado del acento (~36 % → 20 %, borde ~48 %, radio `--r-btn-sm`). El Play (`.fab-play`) sobresale hacia arriba (`margin: -18px auto 6px`, 56 px). Fondo opaco con degradado mínimo y filete de luz. Si en un iPhone real el indicador de inicio toca las etiquetas, se sube el hueco en ambas plataformas por igual (`--tabbar-clear` sigue siendo la única fuente).
- **Barra de acciones fija** (`.sticky-actions`): fondo opaco `--bg` con filete; el contenido que se desplaza no se ve por debajo. Cancelar a la izquierda, primario a la derecha; con un solo primario ocupa el ancho.
- **Cabecera de pantalla**: 44 px; `.back` (pastilla con chevrón en acento) a la izquierda con destino; `.icon-btn` a la derecha.

### Superficies

- **Hoja inferior** en lugar de `alert`/`confirm`/`prompt` (prohibidos). Asa de arrastre arriba; título con recuadro de ícono de 36 px (neutro para opciones, rojo si algo se pierde); degradado de un paso con filete de luz; cierra también con toque al velo; botones en columna: primario arriba, secundarios debajo.
- **Destructivo en dos pasos**: botón `danger` abre una hoja que dice qué se pierde, con `danger-fill` y «Cancelar». Primero la opción que no destruye.
- **Banner**: aviso en línea de 56 px con recuadro de ícono de 36 px a la izquierda y acción de texto de 44 px a la derecha (radios 10 + 10 y 14 + 6 = 20); el de advertencia se tiñe de `--warn`. No se cierra solo si lleva información necesaria.
- Sin hojas dentro de hojas.

## 8. Mapa de pantallas → componentes

| Pantalla | Primario | Secundarios | Datos |
|---|---|---|---|
| Hoy | Empezar (XL) | Solo caminata, pendiente (Retomar ahora / Omitir), Empezar otra | perfil de la próxima salida, stats en 2 filas |
| Diálogo Empezar | Empezar (XL) | Solo caminata | stats en 2 filas, perfil |
| Cardio en curso | Pausar / Seguir (56) | Bloquear, Saltar tramo, Pasar a fuerza (o Llegué), Parar (tiles) | chip lg, cronómetro, perfil con «ahora» |
| Cardio libre | Llegué (56) | Bloquear, Parar (tiles.two) | cronómetro que sube |
| Traslado | Continuar (XL) | Parar | fase de traslado |
| Fuerza | Terminé la serie (XL) | Saltar descanso, Parar, Partner | marcas de series, stepper de reps |
| Resumen | Guardar salida (XL) | Volver a Hoy, Descartar | perfil, fases, series |
| Historial | — | Semana/Mes (segmentado), anterior/siguiente | chips de perfil, lista |
| Jornada | — | Volver | perfil, chips, línea de tiempo |
| Rutina / biblioteca | Nueva rutina | Filtros, Agregar plantillas, Nueva semana | filas de rutina |
| Editor de rutina | Guardar (barra opaca) | Cancelar, Agregar ejercicio, Eliminar | cards de ejercicio (asa, basura roja) |
| Perfil / Ajustes | — | Cerrar sesión, Probar sonido, Reportar, Buscar actualización | switches, segmentados |
| Acceso | Entrar / Crear cuenta / Enviar enlace | Segmentado de vista | — |

El mapa de `id` real → variante, con los cambios propuestos, está en `../.claude/prototypes/getfit-mundo-deportivo/componentes.html` §8. Ningún `id` ni comportamiento cambia.

## 9. Qué cambia respecto al sistema actual

| Tema | Hoy | Propuesto |
|---|---|---|
| Fondo / superficies | `#080a09` neutro | `#0e1514` con tinte verde-azulado; superficies 1 → 3 |
| Tipografía | sistema, pesos 400/600/700 | Sora 400/600/800 autoalojada |
| Foco | `--cool` `#7aa2ff` | anillo `--fg` 2 px |
| Radios | botón 16, card 22, sin regla | radios moderados (20 / 14 / 24) y anidados: exterior = interior + separación (§4) |
| Cifras de Hoy | rejilla en 3 columnas, se cortan a 360 px | 2 filas |
| Esfuerzo | sin escala | rampa 0–10 en datos, con número y palabra |
| Tabbar | iOS más bajo que Android | mismo nivel en ambos |
| Barra de acciones | translúcida | opaca |
| Botón de texto | no existe | `.btn.text` |
| Buscador de ejercicio | pantalla | diálogo con asa de arrastre |
| Eliminar ejercicio | icono gris | basura roja (`.icon-btn.danger`) |
| «Aceptar» de la oferta de nivel | secundario | primario |
| «Solo cardio» / «Solo fuerza» | fantasma | secundario |

## 10. Checklist antes de dar por buena una pantalla

- [ ] Un solo botón `primary`.
- [ ] Todo objetivo táctil ≥ 44 px (≥ 56 px en sesión).
- [ ] Probado a 360, 393 y 428 px y con los cuatro acentos; sin texto cortado ni scroll horizontal.
- [ ] Ningún color literal fuera de `:root`; nada que dependa solo del color.
- [ ] Todo contenedor redondeado cumple radio exterior = interior + separación; radios moderados en botones.
- [ ] Foco visible con teclado; botones de ícono con `aria-label`.
- [ ] Destructivo en dos pasos, sin `alert`/`confirm`/`prompt`.
- [ ] Con `prefers-reduced-motion` no hay animación.
- [ ] Tabbar y barra fija opacos; el contenido no queda tapado (`--tabbar-clear`).
- [ ] `sw.js`: `CACHE` subido y archivos nuevos (Sora) en `APP_SHELL`.
- [ ] Textos genéricos: ninguna persona, lugar, distancia o fecha concretos.

## 8b. Dispositivos objetivo

Regla conservada del sistema anterior. Cada pantalla se diseña y se valida para estos tres, en la app instalada y en el navegador.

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

## Layout

Regla conservada (antes §8). El mapa de pantallas es el §8 de arriba.

- Móvil primero desde 360×800; sin scroll horizontal en ningún viewport del perfil.
- Tablet y escritorio (≥ 768 px): contenido, tabbar y hojas centrados, ancho máximo 480 px.
- Respetar `--sat` / `--sab`; reglas de iOS y Android en `AGENTS.md`.

## 9b. Texto

Regla conservada (antes §9). El §9 de arriba describe el delta visual.

- Español con voseo rioplatense en toda la interfaz («Entrá», «Tocá», «Creá»).
- Frases cortas, sin jerga técnica en pantalla (nada de nombres de archivos, claves o zonas horarias crudas).
- Etiquetas en minúscula normal; mayúsculas solo en eyebrow y badge por CSS.

## 10b. Checklist de feature

Regla conservada (antes §10). El §10 de arriba es el checklist visual de una pantalla.

- [ ] Prototipo en `.claude/prototypes/<slug>/` con los tokens de `styles.css`, aprobado antes de implementar
- [ ] Componentes de §7; sin colores literales, tamaños fuera de escala ni `style="…"`
- [ ] Un solo `primary` por vista
- [ ] Táctil, foco, labels y contraste de §2 y §6
- [ ] Estados de §7: deshabilitado, ocupado, error, vacío
- [ ] Texto en voseo y sin datos de una persona o lugar concretos
- [ ] Revisado en los dispositivos de §8b y en el resto de `movil-primero`
- [ ] Cambió el app shell: subir `CACHE` (`sw.js`) y `CACHE_NAME` (`src/config.js`)

