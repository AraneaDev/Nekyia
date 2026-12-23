import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runResume, type ResumeDependencies } from '../src/commands/resume'
import { DEFAULT_CONFIG } from '../src/config'
import { buildAdapter } from '../src/core/adapter'
import { IndexDb } from '../src/core/db'
import claudeManifest from '../src/manifests/builtin/claude.json'
import codebuffManifest from '../src/manifests/builtin/codebuff.json'
import { validateManifest } from '../src/manifests/load'
import type { ExecPlan, SessionRef } from '../src/types'

const NOW = Date.UTC(2026, 11, 23, 12)
const FIRST = '1f1cc60b-f1ca-4224-9dda-1a135af44ec6'
const SECOND = '1f1cd111-f1ca-4224-9dda-1a135af44ec6'
let dir: string
let path: string
beforeEach(() => {
  dir = mkdtempSync(join(realpathSync(tmpdir()), 'nekyia-resume-'))
  path = join(dir, 'index.db')
  store({ nativeId: FIRST, title: 'retry budget', endedAt: NOW - 2 * 3_600_000 })
})
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

/** Stores one session, by default a resumable one of claude. */
function store(over: Partial<SessionRef>, missing = false): void {
  const ref: SessionRef = {
    uid: '', client: 'claude', nativeId: 'x', cwd: '/work/api', gitBranch: 'main', title: 'untitled',
    startedAt: 1, endedAt: NOW, turns: 2, parentNativeId: null, tier: 'resume', origin: 'manifest',
    sourcePaths: ['/store/x.jsonl'], fingerprint: 'x', ...over,
  }
  ref.uid = `${ref.client}:${ref.nativeId}`
  const db = IndexDb.open(path)
  db.upsertHydrated({ ref, prompts: ['split the retry budget'], prose: [], files: [], truncated: false, dialogue: [] })
  if (missing) db.raw().query('UPDATE session SET missing = 1 WHERE uid = ?').run(ref.uid)
  db.close()
}

/** Runs the command on the stored sessions without starting anything. */
async function resume(uid: string, over: Partial<ResumeDependencies> = {}, dryRun = false) {
  const started: ExecPlan[] = []
  const errors: string[] = []
  const lines: string[] = []
  const code = await runResume({ uid, dryRun }, {
    indexPath: () => path,
    indexExists: () => true,
    needsConsent: () => false,
    loadConfig: () => DEFAULT_CONFIG,
    buildAdapters: () => ({
      adapters: [claudeManifest, codebuffManifest].map(manifest => buildAdapter(validateManifest({ ...manifest, roots: ['/nonexistent'] }))),
      diagnostics: [],
    }),
    onPath: () => true,
    checkPlan: () => ({ ok: true }),
    runPlan: async plan => { started.push(plan); return 0 },
    now: () => NOW,
    log: line => { lines.push(line) },
    error: line => { errors.push(line) },
    ...over,
  })
  return { code, started, lines, errors: errors.join('\n') }
}

test('resume starts the session in the directory it belongs to', async () => {
  const { code, started } = await resume(`claude:${FIRST}`)
  expect(code).toBe(0)
  expect(started).toEqual([{ kind: 'resume', cmd: 'claude', args: ['--resume', FIRST], cwd: '/work/api' }])
})

test('resume returns the exit code of the client', async () => {
  expect((await resume(FIRST, { runPlan: async () => 7 })).code).toBe(7)
})

test('the start of a uid is enough, with or without the client', async () => {
  for (const uid of ['claude:1f1c', '1f1c', '1F1C', 'Claude:1F1C', '1f1cc60b-f1ca', FIRST]) {
    const { code, started } = await resume(uid)
    expect([uid, code, started.length]).toEqual([uid, 0, 1])
  }
})

test('several matches start nothing and list the candidates, newest first', async () => {
  store({ nativeId: SECOND, title: 'other \u001b[31mthing', endedAt: NOW - 60_000 })
  const { code, started, errors } = await resume('1f1c')
  expect([code, started.length]).toEqual([1, 0])
  const lines = errors.split('\n')
  expect(lines[0]).toBe('1f1c matches 2 sessions; type more of the uid')
  expect(lines[1]).toContain(`claude:${SECOND}`)
  expect(lines[1]).toContain('1m')
  expect(lines[1]).toContain('thing')
  expect(lines[2]).toContain(`claude:${FIRST}`)
  expect(lines[2]).toContain('2h')
  expect(lines[2]).toContain('retry budget')
  expect(errors).not.toContain('\u001b')
})

test('a long list of candidates is cut off and says so', async () => {
  for (let i = 0; i < 14; i++) store({ nativeId: `aaaa-${i}` })
  const lines = (await resume('aaaa')).errors.split('\n')
  expect(lines).toHaveLength(12)
  expect(lines.at(-1)).toBe('and 4 more')
})

test('an exact uid wins over longer ones that start with it', async () => {
  store({ nativeId: 'ab' })
  store({ nativeId: 'abcd' })
  store({ nativeId: 'abcdef' })
  expect((await resume('claude:ab')).started[0]!.args).toEqual(['--resume', 'ab'])
  expect((await resume('claude:abcd')).started[0]!.args).toEqual(['--resume', 'abcd'])
  expect((await resume('abcd')).started[0]!.args).toEqual(['--resume', 'abcd'])
  expect((await resume('ABCD')).started[0]!.args).toEqual(['--resume', 'abcd'])
  expect((await resume('claude:ABCD')).started[0]!.args).toEqual(['--resume', 'abcd'])
})

test('wildcards and the name of a client match nothing by themselves', async () => {
  for (const uid of ['____', '%%%%', 'claude']) {
    const { code, started, errors } = await resume(uid)
    expect([code, started.length]).toEqual([1, 0])
    expect(errors).toBe(`no session matches ${uid}; run "nekyia index" to pick up new ones`)
  }
})

test('too little of a uid is refused', async () => {
  for (const uid of ['1f1', 'claude:1f1']) {
    const { code, started, errors } = await resume(uid)
    expect([code, started.length]).toEqual([2, 0])
    expect(errors).toBe('error: type at least 4 characters of the session id')
  }
})

test('a malformed uid is refused', async () => {
  for (const uid of ['', ':1f1cc60b', 'claude:', 'claude:1f1c\u001b']) {
    const { code, errors } = await resume(uid)
    expect([uid, code]).toEqual([uid, 2])
    expect(errors).toContain('malformed uid')
    expect(errors).not.toContain('\u001b')
  }
})

test('a session whose source is gone points to handoff', async () => {
  store({ nativeId: 'gone-1' }, true)
  const { code, started, errors } = await resume('gone-1')
  expect([code, started.length]).toEqual([1, 0])
  expect(errors).toBe('the source of this session is gone; start a new one with its context: nekyia handoff claude:gone-1 --to <client>')
})

test('an archived session starts a new one with its context', async () => {
  store({ nativeId: 'archived', sourcePaths: ['/store/archived.jsonl.zst'], isArchived: true } as Partial<SessionRef>)
  const { code, started } = await resume('archived')
  expect(code).toBe(0)
  expect(started[0]!.kind).toBe('brief')
  expect(started[0]!.args.join(' ')).toContain('split the retry budget')
})

test('an undecided launcher asks for a choice', async () => {
  store({ client: 'codebuff', nativeId: 'chat-1', tier: 'search' })
  const { code, errors } = await resume('chat-1')
  expect(code).toBe(1)
  expect(errors).toContain('are installed; choose one with ctrl+l in the picker')
})

test('a dry run prints the command with its directory and starts nothing', async () => {
  const { code, started, lines } = await resume('1f1c', {}, true)
  expect([code, started.length]).toEqual([0, 0])
  expect(lines).toEqual([`cd /work/api && claude --resume ${FIRST}`])
})

test('a dry run says so when the session cannot start', async () => {
  const { code, lines, errors } = await resume('1f1c', { checkPlan: () => ({ ok: false, reason: 'the directory /work/api no longer exists' }) }, true)
  expect([code, lines.length]).toEqual([1, 0])
  expect(errors).toBe('the directory /work/api no longer exists')
})

test('without an index or consent nothing is opened', async () => {
  const openDb = () => { throw new Error('opened') }
  expect((await resume('1f1c', { indexExists: () => false, openDb })).errors).toBe('index not found; run "nekyia index" first')
  expect((await resume('1f1c', { needsConsent: () => true, openDb })).errors).toContain('consent')
})

test('a session id that contains a colon is found without its client', async () => {
  store({ nativeId: 'ses:colon1' })
  for (const uid of ['ses:colon1', 'ses:colo', 'claude:ses:col']) expect((await resume(uid)).started).toHaveLength(1)
})

test('the suggested handoff can be pasted whatever the id contains', async () => {
  store({ nativeId: 'mi ss;$(x)' }, true)
  expect((await resume('mi ss')).errors).toContain("nekyia handoff 'claude:mi ss;$(x)' --to <client>")
})

test('a dry run prints no control characters, and its command still means the same', async () => {
  const cwd = join(dir, "w\u001b]0;it's\u0007\u202e\\d")
  mkdirSync(cwd)
  store({ nativeId: 'odd-1', cwd })
  const [line] = (await resume('odd-1', {}, true)).lines
  expect(line).not.toMatch(/[\u0000-\u001f\u007f-\u009f\u202e]/)
  const run = Bun.spawnSync(['bash', '-c', `${line!.split(' && ')[0]} && pwd`])
  expect(run.stdout.toString()).toBe(`${cwd}\n`)
})
