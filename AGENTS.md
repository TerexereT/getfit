# getFit

PWA de trote suave y barras (MVP). Stack: HTML + CSS + JavaScript en ES modules, sin build y sin dependencias. Tests con `node --test`.

Pantallas: **Hoy · Historial · Play (diálogo) · Rutina · Perfil · Jornada** (`#jornada/<id>`: detalle de una salida guardada). Play abre el diálogo de jornada sin cambiar el hash. La pestaña **Rutina** abre la **biblioteca** (`#rutinas`: cardio / fuerza / mixtas) y **Semanas** (`#rutina`: solo lista + ✓; `+` crea/edita en `#semana/<id>`). Notificaciones de horario se configuran en el editor de semana. Desplazamiento, Partner y Entre etapas viven en **Configuración**; plan/fuerza del perfil ya no tienen UI propia (la semilla del editor usa el plan del blob o `GENERIC_PLAN`). Hoy/Empezar: la sugerencia es la rutina de hoy si toca y no está hecha (`hoy`), si no la pendiente, si no la de la próxima salida (`proxima`), si no el ✓ y si no la primera de la biblioteca (`libre`). El diálogo `#dlg-jornada` deja elegir cualquier rutina solo para esa sesión (no cambia la semana ni el ✓). Una salida programada la cumple solo la rutina que la semana activa asigna a ese día; otra guarda `plannedFor` `'libre'` (no cubre el día ni borra la pendiente; `latestSessionMs` ignora esas sesiones). En día libre sin pendiente, `plannedFor` queda ausente. «Retomar ahora» preselecciona la rutina de la pendiente y con esa la sesión cuenta para la pendiente aunque hoy también toque. La lista de Hoy se titula «Hoy toca» si toca y «Próxima rutina» si no. No hay semillas por persona: una cuenta nueva entra vacía y arma sus rutinas. **Configuración** = engranaje (`#ajustes`). El flujo principal sigue siendo plan de niveles + fuerza (`strength-only` sin cardio). El detalle de jornada (`src/outing.js` + `renderJornada`) muestra resumen, chips, línea de tiempo y series; la portada se cambia con «Portada» (ciclo `COVER_CYCLE_UI`: foto/lima/aurora/dusk/pista, sin `custom`; no abre el selector) y con «Foto», que abre `#outing-cover-file`. Cancelar el selector deja el estilo; desde `custom`, «Portada» sigue el ciclo en `foto`. El historial oculta Lado/Bajada si no hay dato; la variante solo se etiqueta si está en `VARIANT_LABEL`. En cardio de una jornada con fuerza, «Pasar a fuerza» (tile si no hay traslado, y el diálogo Parar en `curso`/`traslado`) conserva el cardio y abre traslado o fuerza; al restaurar la sesión, la lista sale de `ownedExercisesOf` (`strength.exercises` de la rutina), no del plan de Perfil.

Perfiles locales por espacio guest/cuenta (`getfit.meta.v1` + claves `getfit.u.<id>.*.v1`). El `activeUserId` de meta se respeta en cada arranque/update: el gate «Quién entrena» no repregunta si ya hay activo válido (sí se puede abrir a mano desde el chip de Historial). Perfiles: uno local `isDefault`, opcionales con `email` (externos). Crear perfil abre `#dlg-profile-create` (Interno / Con correo). La cuenta sincroniza por fila `account_profiles` `(user_id, profile_id)` + revisión; `pushLocalBlob` sube de a una por carril `uid:perfil` (si llega otra en vuelo, encola una sola repetición con el estado más reciente); `user_blobs` solo lectura legado. Sin URL/anon key el boot no falla. Acento (`--accent`) por perfil (Lima/Rosa/Azul/Rojo sobre negro) y viaja en sync. Install limpio: meta vacía + tutorial (`getfit.onboarding.v1` / por espacio); perfiles nuevos usan `GENERIC_PLAN`. Auth: re-signup de usuario ya confirmado muestra «Revisá el correo» sin mail → Entrar o borrar Auth; Chrome y PWA home screen no comparten sesión.

## Cuenta, estados y datos

La app no se usa sin cuenta. Orden de arranque: instalar (si corresponde) → tutorial una vez por dispositivo → acceso. `src/appState.js` decide la pantalla antes que el hash: `acceso | cargando | sin-conexion | importar | crear-perfil | elegir-perfil | app`. Con perfiles locales de la cuenta se entra sin esperar la red; sin perfiles locales no se muestra crear-perfil hasta un pull correcto. Sesión nula por error de red no cierra la cuenta. Salir deja el espacio sin cuenta.

Dentro de la app, `trainingState`: `sin-rutinas` → `sin-semana` → `listo` ⇄ `en-salida`. Hoy y el botón central siguen esa tabla (crear rutina, armar semana, empezar, continuar).

Lecturas puras: `list`, `getSettings`, `getPlan`, `getCalendar`, `listHistory` no escriben ni suben revisión. Normalizar formato viejo ocurre en memoria y se persiste en la próxima edición. Sin días, semana ni distancia por defecto.

Conflictos: rutinas, semanas e historial se unen por `id` (mismo id → el `updatedAt` más reciente). El resto del blob queda del lado más reciente. Antes de aplicar se guarda el perdedor en `getfit.acct.<uid>.backup.<perfil>.v1` (3 últimas) y la revisión sube `max(local, remota) + 1`.

Zona horaria: la del dispositivo (`Intl`, fallback `UTC`). No hay zona fija en código ni en la interfaz.

## Comandos

- `npm test` — ejecuta `node --test "./tests/*.test.js"` (el glob cubre `leave-session.test.js`; `node --test tests/` en Windows lo omitía)
- `node --check src/<archivo>.js` — revisa la sintaxis de cada módulo

Viewports: movil-primero. Referencia: iPhone 13 Pro Max 428×926 (safe 47/34) y Redmi Note 15 393×870 (panel 1080×2392; gesture bar). Piso de stress: 360×800.

## Git

- Todo feature o fix de un plan debe tener su propia rama. Usa `feature/<nombre>` para funcionalidades y `fix/<nombre>` para correcciones.
- Si un plan incluye varios features o fixes, usa una rama por cada uno. Antes de cada commit del plan, verifica que estás en la rama correspondiente. Los commits directos a `main` quedan prohibidos para estos cambios.

## Supabase MCP

Único repo autorizado a usar el MCP Supabase de getFit. Config versionada (sin secretos): `.cursor/mcp.json`. Permisos y reglas para cualquier IA: skill `.cursor/skills/supabase-mcp/SKILL.md` (leelo antes de tocar schema, SQL, functions o branches). Auth OAuth local del cliente; nunca secretos en el repo.

`account_profiles.blob` es espejo legacy (SYNC_FIELDS) hasta el cutover. Las tablas canónicas (`routines`/`weeks`/`plan_*`/`sessions` + catálogo `exercises`) son la fuente; UI de catálogo/media queda backlog. Sync local↔remoto une por `id` y no deja un perfil sin subir. Si el remoto Armando trae ≥6 routines + `w-armando` y el local es solo legacy `s1`/`s2` (o seed-only tras `getSettings()`), adoptar con merge de biblioteca/semana — no LWW ni push del pobre. `mergeSeedLibrary` completa plantilla Armando solo si la biblioteca local es exactamente ese par legacy.

**Rutina dueña de ejercicios**: cada rutina de biblioteca con fuerza guarda `strength.usePlan: false` + `strength.exercises[]` (lista propia). La sesión lee esa lista; el plan de Perfil solo siembra al **crear** fuerza/mixta (plantilla), no es fuente en sesión. Catálogo picker: `exercise_card_v`. Espejo SQL: `routine_exercises` + `profile_blob_v`.

## Convenciones visuales

Reglas de UI, tokens y checklist en [`DESIGN.md`](DESIGN.md). Leerlo antes de prototipar o tocar interfaz; los valores base viven en `:root` de `styles.css`.

Botones de al menos `--tap` (56 px); compactos de cabecera ≥ 44 px. Toda pantalla secundaria lleva `.back` con destino y pegado arriba. Los tiempos usan `font-variant-numeric: tabular-nums`.

## Rutas

Rutas relativas `./` porque Pages sirve en `/getfit/`.

## Offline y versiones

Al cambiar cualquier archivo del app shell, sube `CACHE` en `sw.js` (`getfit-v<N+1>`) y añade los archivos nuevos a `APP_SHELL`. Los iconos se regeneran con `npm run icons`.

El banner «Nueva versión» y el reload automático solo corren si el `CACHE` de `./sw.js` en la red **difiere** del `CACHE_NAME` de la página. Un SW `waiting` con el mismo literal no debe mostrar el banner (iOS a veces reinstala por bytes distintos).

## Viewport PWA iOS

`apple-mobile-web-app-status-bar-style` lo fija iOS **al instalar** el ícono. Cambiar el meta en el HTML no alcanza: hay que borrar el ícono y volver a Añadir a pantalla de inicio. Preferir `default` (no `black-translucent`: abre un hueco negro bajo el tabbar). En standalone, anclar altura al máximo de probes `vh`/`lvh`/`screen` y no bajarla cuando `visualViewport` se encoja. Con `default`, `--tabbar-shift` solo si `envTopPx > 0` alinea al gap (si no, el hueco screen−inner es la barra superior y no hay que empujar el menú). `--tabbar-clear` es la fuente del espacio bajo el menú; no sumar números a mano. Volver a Hoy/tabs **no pausa** la sesión; Pausar es solo el control de la ronda. Con sesión abierta, Hoy muestra solo la card de progreso (sin Empezar/Solo caminata); el botón central del tabbar deja de ser Play y muestra un ícono de sesión en curso (runner/barras) para volver a la salida — no hay FAB flotante de «Volver».

## Viewport Android

El script temprano de `index.html` pone `data-android="1"` si el UA es Android. En standalone Android el marco (`--app-h` / `appFrameHeight`) es la **vista visible** (`innerHeight`): no usar `vh`/`lvh`/`screen` ni pin para agrandarlo; el teclado no debe encoger el marco. iOS y Android comparten `--sab-tab: max(sab×0.45, 8px) + 2` (mismo hueco bajo las etiquetas). `--tabbar-clear` es la fuente del espacio bajo el menú; no sumar números a mano.

## Audio en iOS

Dos motores en Ajustes › Sonido:

- **Estándar** (`webaudio`): `AudioContext` + `audioSession` (`ambient` = Mezclar, `transient` = Bajar música). `ambient` mezcla con Spotify y obedece el interruptor de silencio (límite de iOS: no hay modo que ignore el silencio y a la vez mezcle). `playback` corta la música: no es opción de Ajustes. En iOS, `transient` a veces deja el audio sin sonido; preferir Mezclar si falla. Ajustes viejos con `playback` se sanean a `ambient`.
- **Alternativo** (`media`): `<audio>` con WAV generados en código (`src/wav.js`). Útil si el contexto Web Audio no arranca; puede pelear con la música al rearmar.

Reanudación suave (`unlockAudio({ soft: true })`): al desbloquear la UI o tocar para reactivar, con Mezclar solo se hace `resume` (sin WAV silencioso ni re-play del `<audio>`) para no pausar Spotify. El `audioSession` se fija a `ambient` antes del resume. No hay pista de fondo para pantalla apagada: prioriza la música. Con el teléfono bloqueado a mano, iOS suspende el JS de la PWA y los pitidos no se prometen.

**Pantalla encendida** (cardio y fuerza): `requestWakeLock` pide `navigator.wakeLock` y, en iOS `standalone` o si el lock falta/rechaza, un `<video playsinline muted loop>` oculto (técnica NoSleep.js, atribución en `src/device.js`). Es el camino para oír pitidos encima de la música. No se suelta al pasar a barras; se libera al abrir el resumen y al abortar. Arranca en el gesto de «Empezar».

Paleta de pitidos (`src/cues.js`): `count` (3, 2 y 1), `start` (el «0» hacia trote/caminata, misma duración que `finish`), `finish` (el «0» al cerrar un trote o al cerrar hacia enfriamiento/fin, grave). En cardio, el «0» de un segmento `jog` es siempre `finish`; en el resto mira el siguiente (`jog`/`walk` → `start`, si no → `finish`). La secuencia arranca a −3 s y el cierre cae en el límite del segmento. Ajustes › **Testeo** reproduce tipos unitarios, Demo 3-2-1-0 y los ciclos de inicio/fin (`test-cycle-start`, `test-cycle-finish`) sin crear sesión.

«Activar sonido y pantalla» y «Probar sonido» deben ejecutarse tras un gesto del usuario (`await` del `resume()`). Ajustes › **Reportar bug** abre un diálogo; al enviar se arma un issue en `TerexereT/getfit` (label `bug`) con la descripción del usuario y el informe técnico (`ctxState`, `engine`, `sessionType`, `lastError`, `cache` = `CACHE_NAME`, hoy `getfit-v92`). Sin secretos en el cliente: se abre `issues/new` prellenado y hay que confirmar en GitHub si pide login. **Buscar y aplicar actualización** sigue en esa sección. El SW hace `skipWaiting` al instalar y avisa a las ventanas.

## Ajustes permanentes (no borrar)

Sonido, Permisos, Instalación, **Testeo** (`test-count`, `test-start`, `test-finish`, `test-demo`, `test-cycle-start`, `test-cycle-finish`), Este dispositivo, **Reportar bug** (`report-bug`, `dlg-bug`, `bug-text`, `bug-submit`, `diag` oculto para el informe, `check-update`), acento de perfil, **Desplazamiento**, **Partner** y **Entre etapas** son secciones permanentes de **Configuración** (`#ajustes`). **Perfil** = cuenta, perfiles, historial reciente y datos (sin rutinas ni bloque Entrenamiento). Biblioteca (`#rutinas`) vs Semanas (`#rutina` / `#semana`): la biblioteca define partes `cardio`/`strength` (`strength.exercises[]` propia; `legsWeek` solo legado `usePlan`); la semana activa asigna esas rutinas a días 0–6 (`getUTCDay`: Dom=0, Lun=1 … Sáb=6; default lun/jue = `[1, 4]`). Señales en el editor de semana. Conservar los `id` de controles: `mode-seg`, `engine-seg`, `vol`, `test-sound`, `grant`, `reopen-install`. Keepalive GitHub Actions: **1×/semana** (`15 12 * * 1`) + `workflow_dispatch`.

Rutina mixta: `order` solo se persiste como literal `'strength-first'`; ausente u otro valor → `orderOf` = `'cardio-first'`. La sesión e historial respetan ese orden (fuerza→cardio o cardio→fuerza).

## Partner

Rutina › Partner (`#spoter-on`, `#spoter-bro`, `#spoter-save`): cada persona lleva sus series (reps, variante, segundos de bajada) sobre el mismo plan. El turno y el `n/N` son por persona y por ejercicio. Con «Guardar sus series en su perfil» (`broCanSave`), al guardar se escribe una fila `strength-only` en el historial del partner (`spaceKeys(broId)`); no altera su progresión de nivel. Sin esa casilla, las series se ven en el resumen y no se guardan.

Con la jornada de fuerza ya abierta, `#fuerza-spoter-btn` suma un partner (`#dlg-spoter-pick`). Si no hay otro perfil, abre `#dlg-spoter-empty` (enlace Perfil → crear sin salir de la sesión). El partner arranca en el ejercicio actual del dueño. Con partner activo, el mismo botón abre `#dlg-spoter-manage` para cambiar partner/casilla de guardado o quitarlo; también se puede apagar en Rutina.

## Avisos

Cambios de fase en sesión: pitido + texto + color + wake lock / bloqueo táctil. La pantalla se mantiene encendida en cardio y en fuerza (wake lock + video) para poder mezclar pitidos con la música. Con la pantalla apagada a mano, iOS suspende la PWA y los pitidos no se prometen. Recordatorios de horario (Rutina › Señales) son opcionales, off por defecto, best-effort en PWA y no disparan fases de la sesión. Sin permiso de `Notification` → modo manual en Hoy.

## Instalación

En iOS/Android sin instalar, la pantalla `instalar` ofrece la guía. «Entrar de todos modos» guarda `sessionStorage['getfit.install.skip.v1']='1'` solo para esa pestaña. Ajustes › «Instalar en pantalla de inicio» limpia el skip y reabre la guía. Con `standalone` o sesión restaurada no se ofrece.

## Exercise API (asistencia fuerza)

- El catálogo vive en Supabase. Los términos de exerciseapi.dev obligan a refrescar cada copia cada 30 días o borrarla (y los videos solo desde su URL, nunca el binario). Tres capas por fila (`exercise_provider_matches.content_source`): `api` (copia del proveedor, `synced_at_ms`), `base` (free-exercise-db, dominio público, tabla `exercise_base`, no vence) y `none` (vencida sin base: vacía y oculta).
- `gf_catalog_expire()` (job `getfit-catalog-expire`) degrada a `base`, o vacía, toda copia `api` con más de 29 días. Es SQL puro: no depende de la API ni de la función. No alargar ese plazo sin permiso escrito del proveedor.
- Edge Function `exercise-sync` (job `getfit-exercise-sync`, diario), con la cuenta Free: refresca por id los fijados de `exercise_catalog_pins` (≤ 200: usados, muestras con video y relleno), máximo 60 peticiones por corrida; `?action=load-base` carga free-exercise-db fijado a un commit. `EXERCISEAPI_KEY` queda solo en esa función, nunca en el cliente ni en el proxy.
- La pasada completa por listas (plan Pro) se retiró; está en git (`4f49f0e`).
- El buscador y la ayuda leen por RPC (`gf_catalog_search`, `gf_catalog_detail`) con `src/exerciseLibrary.js` (`getExerciseLibrary`). Sin cupo (`quotaCounts: false`). Caché 24 h: `src/exerciseCache.js`. Match: `getfit.exerciseRef.v1` (`src/exerciseMatch.js`).
- El proxy `exercise-api` y `src/exerciseQuota.js` quedan sin uso en búsqueda y ayuda. El proxy lee `EXERCISEAPI_PROXY_KEY` (sin definir): responde `MISSING_SECRET`.
- El resumen de ayuda (`helpSummary`) guarda `videoUrl` opcional (`https:`, ≤ 500 caracteres). Un resumen con `providerId` y más de 29 días se descarta (`isExpiredHelpSummary`); su fecha es `syncedAt` de `gf_catalog_detail`. `compactHelpSummary` / `cloneHelpSummary` lo conservan; `helpSummaryFor` lo completa desde la caché 24 h si el resumen guardado no lo trae. La hoja breve muestra «Ver video» solo con ejercicio vinculado y URL válida. En la hoja rica, video sin `aspectRatio` → `16:9`; sin video https válido se pinta imagen (`#exercise-help-image`) si hay URL https ≤ 500; si no, solo instrucciones. El brief no lleva el subtítulo «Cómo se hace».
- Auth redirect: código usa `GETFIT_PROD_URL` (`https://terexeret.github.io/getfit/`). En Dashboard: Site URL y Redirect URLs = esa URL (+ localhost solo en dev).

## Cupos biblioteca (desarrollo)

El buscador y la ayuda no gastan cupo: leen el catálogo de Supabase por RPC. Al elegir un hit se carga el detalle (`getExercise`) con video y ficha antes de «Confirmar y guardar», y eso tampoco suma uso. `src/exerciseQuota.js` y el proxy `exercise-api` quedan en el repo sin uso (se retiran en otro plan). No hay barra de cupo ni aviso «Estamos en desarrollo» por agotar búsquedas.
