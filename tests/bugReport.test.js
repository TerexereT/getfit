import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  BUG_REPO,
  bugTitleFromText,
  buildBugIssueBody,
  buildBugIssueUrl,
} from '../src/bugReport.js'

test('bugTitleFromText recorta y tiene default', () => {
  assert.equal(bugTitleFromText(''), 'Bug getFit')
  assert.equal(bugTitleFromText('  hola  '), 'hola')
  const long = 'x'.repeat(100)
  assert.equal(bugTitleFromText(long).endsWith('…'), true)
  assert.ok(bugTitleFromText(long).length <= 72)
})

test('buildBugIssueBody incluye historia e informe', () => {
  const body = buildBugIssueBody({
    text: 'Falló Llegué',
    report: 'cache getfit-v17',
    app: 'getFit PWA',
    whenIso: '2026-11-28T03:00:00.000Z',
  })
  assert.match(body, /Falló Llegué/)
  assert.match(body, /cache getfit-v17/)
  assert.match(body, /getFit PWA/)
  assert.match(body, /2026-11-28T03:00:00\.000Z/)
})

test('buildBugIssueUrl apunta al repo con label bug', () => {
  const url = buildBugIssueUrl({
    title: 'Falló Llegué',
    body: '## Qué pasó\n\nhola\n',
  })
  assert.ok(url.startsWith(`https://github.com/${BUG_REPO}/issues/new?`))
  const u = new URL(url)
  assert.equal(u.searchParams.get('title'), 'Falló Llegué')
  assert.equal(u.searchParams.get('labels'), 'bug')
  assert.match(u.searchParams.get('body') || '', /hola/)
})
