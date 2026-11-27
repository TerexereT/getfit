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
