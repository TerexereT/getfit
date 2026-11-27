# getFit

PWA de intervalos de trote y caminata. Stack: HTML + CSS + JavaScript en ES modules, sin build y sin dependencias. Tests con `node --test`.

## Comandos

- `npm test` — ejecuta `node --test tests/`
- `node --check src/<archivo>.js` — revisa la sintaxis de cada módulo

Viewports: movil-primero

## Convenciones visuales

Tokens `:root` del prototipo aprobado:

```css
:root {
  --bg: #080a09;
  --fg: #f4f7f4;
  --accent: #a8f052;          /* lima: CTA, marca, trote */
  --jog: #a8f052;
  --walk: #3fc5ae;
  --cool: #7aa2ff;
  --on-accent: #0a1004;
  --surface: #0f1211;
  --surface-2: #171b19;
  --surface-3: #1f2421;
  --line: rgba(255,255,255,.07);
  --line-2: rgba(255,255,255,.12);
  --muted: #9aa39e;
  --faint: #5f6863;
  --danger: #ff6b6b;
  --warn: #ffcf5c;
  --ok: #a8f052;
  --radius: 22px;
  --tap: 56px;
  --sat: env(safe-area-inset-top, 0px);
  --sab: env(safe-area-inset-bottom, 0px);
  --sal: env(safe-area-inset-left, 0px);
  --sar: env(safe-area-inset-right, 0px);
  --font: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
}
```

Botones de al menos `--tap` (56 px). Los tiempos usan `font-variant-numeric: tabular-nums`.

## Rutas

Rutas relativas `./` porque Pages sirve en `/getfit/`.

## Offline y versiones

Al cambiar cualquier archivo del app shell, sube `CACHE` en `sw.js` (`getfit-v<N+1>`) y añade los archivos nuevos a `APP_SHELL`. Los iconos se regeneran con `npm run icons`.

## Audio en iOS

Dos motores en Ajustes › Sonido:

- **Estándar** (`webaudio`): `AudioContext` + `audioSession` (`ambient` = Mezclar, `transient` = Bajar música). `ambient` mezcla con Spotify y obedece el interruptor de silencio (límite de iOS: no hay modo que ignore el silencio y a la vez mezcle). `playback` se probó y corta la música; no se usa en la UI. En iOS, `transient` a veces deja el audio sin sonido; preferir Mezclar si falla. Ajustes viejos con `playback` se sanean a `ambient`.
- **Alternativo** (`media`): `<audio>` con WAV generados en código (`src/wav.js`). Útil si el contexto Web Audio no arranca.

Paleta de pitidos (`src/cues.js`): `count` (4, 3 y 2), `start` (el «1» hacia trote/caminata), `finish` (el «1» de cierre, más largo y grave). La secuencia arranca a −4 s. Sin cue extra en el límite del segmento. Ajustes › **Testeo** reproduce esos tipos (y una Demo 4-3-2-1) sin crear sesión.

«Activar sonido y pantalla» y «Probar sonido» deben ejecutarse tras un gesto del usuario (`await` del `resume()`). El informe de Diagnóstico (Ajustes) incluye `ctxState`, `engine`, `sessionType`, `lastError` y `cache` (`getfit-v6` / `CACHE_NAME`). El SW hace `skipWaiting` al instalar y avisa a las ventanas. Ajustes › Diagnóstico › **Buscar y aplicar actualización** compara el `CACHE` de la red y, si difiere, desregistra el SW, limpia caches y recarga.

## Instalación

En iOS/Android sin instalar, la pantalla `instalar` ofrece la guía. «Entrar de todos modos» guarda `sessionStorage['getfit.install.skip.v1']='1'` solo para esa pestaña. Ajustes › «Instalar en pantalla de inicio» limpia el skip y reabre la guía. Con `standalone` o sesión restaurada no se ofrece.
