---
name: supabase-mcp
description: >-
  Permisos y reglas del MCP Supabase de getFit (trote-pwa). Usar ante cualquier
  consulta, migración, Edge Function, logs, branching o auth que toque el
  proyecto Supabase de esta app. No aplicar fuera de este repo.
---

# Supabase MCP — getFit

Fuente de permisos para cualquier IA (Cursor, Claude Code, Codex, etc.) en este repositorio.

## Alcance

- **Único proyecto autorizado:** este repo (`trote-pwa` / getFit).
- **MCP:** servidor `supabase` definido en `.cursor/mcp.json` (solo `project_ref` público; sin secretos).
- **Auth:** OAuth local del cliente MCP (`agent mcp login supabase` o el flujo del IDE). Nunca pegar tokens, service role ni contraseñas de DB en el chat, en el repo ni en el skill.
- **Fuera de este repo:** no usar este MCP aunque el cliente lo tenga cargado.

## Qué puede hacer la IA (permitido)

Con el MCP `supabase`, y solo para trabajo de getFit:

| Acción | Tools típicas | Condición |
|---|---|---|
| Leer schema / tablas | `list_tables`, `list_extensions`, `list_migrations` | Libre |
| Consultas de lectura | `execute_sql` (SELECT / EXPLAIN) | Libre; limitar filas |
| Docs oficiales | `search_docs` | Libre |
| URL y publishable keys | `get_project_url`, `get_publishable_keys` | OK; son públicas |
| Advisors / logs | `get_advisors`, `query_logs` | Libre |
| Edge Functions lectura | `list_edge_functions`, `get_edge_function` | Libre |
| Migraciones / DDL | `apply_migration`, `execute_sql` mutante | Solo si el plan o el usuario lo piden |
| Deploy de functions | `deploy_edge_function` | Solo si el plan o el usuario lo piden |
| Branches | `list_branches`, `create_branch`, `merge_branch`, … | Solo con pedido explícito (pueden costar) |
| Notebooks | `list_notebooks`, `run_notebook`, … | Solo si aportan a la tarea |

## Qué no puede hacer (prohibido)

- Exponer o pedir `service_role`, connection string, passwords, PAT o tokens OAuth.
- Commitear `.env`, secretos de GitHub Actions, ni claves en código cliente.
- Usar este MCP para otro producto, cliente o repo.
- `DROP` / `TRUNCATE` / borrar datos de producción sin confirmación explícita del usuario en el hilo.
- Deshabilitar RLS, crear policies permisivas “para probar” o `SECURITY DEFINER` como atajo.
- Meter secretos en Edge Functions versionadas; usar secrets del proyecto vía flujo seguro, no hardcode.
- Inventar el schema: primero `list_tables` / migraciones; después SQL.

## Flujo obligatorio

1. Confirmar que el cwd / repo activo es **trote-pwa** (getFit).
2. Si el MCP no está `ready`: indicar `agent mcp enable supabase` y `agent mcp login supabase` (desde este directorio). No improvisar credenciales.
3. Antes de mutar: leer estado (`list_tables` / `list_migrations` / advisors).
4. Cambios de schema → `apply_migration` con nombre claro; no SQL suelto irreversible sin migración.
5. Tras mutar: verificar con una lectura o test del repo (`npm test` / checks locales).
6. Anotar evidencia en el plan del workspace si la tarea viene de un plan; no crear reportes de más.

## Secretos y archivos

| Qué | Dónde | ¿Versionado? |
|---|---|---|
| `project_ref` en la URL del MCP | `.cursor/mcp.json` | Sí (no es secreto) |
| OAuth del MCP | almacén local del cliente | No |
| `SUPABASE_DB_*` / service role / `.env` | secrets locales o CI | No (gitignore `*.env`) |
| Publishable / anon key | OK en cliente si el diseño lo requiere | Sí solo si ya es pública por diseño |

## Relación con el código

- La PWA sigue sin backend propio en el shell estático; el MCP es para **infra/datos del proyecto Supabase de getFit**, no para meter secretos en `src/`.
- CI que use DB (p. ej. keepalive) va por secrets de GitHub, no por el MCP.

## Checklist rápido

- [ ] Estoy en trote-pwa / getFit
- [ ] No voy a pegar ni commitear secretos
- [ ] Lectura antes de escritura
- [ ] Mutaciones pedidas por el usuario o el plan
- [ ] Verificación después del cambio
