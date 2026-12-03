import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'src')
const banned = /armando|novia|michelle/i

test('ningún src/*.js nombra personas salvo el cupo por correo', () => {
  const files = readdirSync(root).filter((name) => name.endsWith('.js'))
  assert.ok(files.includes('exerciseQuota.js'))
  for (const name of files) {
    const text = readFileSync(join(root, name), 'utf8')
    const body = name === 'exerciseQuota.js'
      ? text.replace(/armando130694@gmail\.com/g, '')
      : text
    assert.equal(banned.test(body), false, name)
  }
})
