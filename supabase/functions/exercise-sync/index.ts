import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import esCatalog from './i18n/es.json' with { type: 'json' }
import { createServiceDb, handleSyncRequest } from './catalog.js'

const es = esCatalog as Record<string, { name?: string; instructions?: string[] }>

const UPSTREAM_TIMEOUT_MS = 20_000

function env(name: string): string {
  return Deno.env.get(name)?.trim() ?? ''
}

// POST, x-sync-token, ?action=load-base, refresco por id de los fijados y
// exercise_sync_runs viven en handleSyncRequest (catalog.js) para probarlos
// sin Deno. Acá solo se cablean los secretos del runtime y la service role.
// RPCs: gf_catalog_apply, gf_catalog_load_base, gf_catalog_pins_refresh, gf_catalog_due.
Deno.serve((req: Request) => {
  const fetchImpl = globalThis.fetch.bind(globalThis)
  return handleSyncRequest(req, {
    es,
    syncToken: env('EXERCISE_SYNC_TOKEN'),
    apiKey: env('EXERCISEAPI_KEY'),
    fetch: fetchImpl,
    now: () => Date.now(),
    sleep: (ms: number) => new Promise((resolve) => setTimeout(resolve, ms)),
    timeoutMs: UPSTREAM_TIMEOUT_MS,
    db: createServiceDb(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), fetchImpl),
  })
})
