import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const workflow = readFileSync(join(root, '.github', 'workflows', 'keepalive.yml'), 'utf8')
const gitignore = readFileSync(join(root, '.gitignore'), 'utf8')

test('el keepalive consulta la base con secrets y sin credenciales en el archivo', () => {
  assert.match(workflow, /select 1 as keepalive/)
  assert.match(workflow, /secrets\.SUPABASE_DB_HOST/)
  assert.match(workflow, /secrets\.SUPABASE_DB_PORT/)
  assert.match(workflow, /secrets\.SUPABASE_DB_USER/)
  assert.match(workflow, /secrets\.SUPABASE_DB_PASSWORD/)
  assert.match(workflow, /15 11,18,23 \* \* \*/)
  assert.equal(workflow.includes('postgres://'), false)
  assert.equal(workflow.includes('supabase.co'), false)
  assert.equal(workflow.includes('DATABASE_PASSWORD'), false)
})

test('el repo ignora archivos .env', () => {
  assert.match(gitignore, /^\*\.env$/m)
})
