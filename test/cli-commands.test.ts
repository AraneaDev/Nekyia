import { afterAll, beforeAll, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { planCli, USAGE } from '../src/cli'
import { COMMANDS, commandHelp, OPTIONS, type CommandName, type OptionName } from '../src/cli-help'
import { completionScript, SHELLS } from '../src/completion'
import { shortIds } from '../src/commands/find-session'
import { scopeReport, statsText } from '../src/commands/stats'
import { IndexDb } from '../src/core/db'

const CLI = join(import.meta.dir, '..', 'src', 'cli.ts')
const NOW = Date.now()
const DAY = 86_400_000
let root: string
let env: Record<string, string>

/** Runs the real command line on the index made below. */
function run(args: string[], cwd = join(root, 'work/api')) {
  const { exitCode, stdout, stderr } = Bun.spawnSync(['bun', CLI, ...args], { cwd, env: { ...process.env, ...env }, stdout: 'pipe', stderr: 'pipe' })
  return { exitCode, stdout: stdout.toString(), stderr: stderr.toString() }
}

beforeAll(() => {
  // The temporary directory of macOS is a link, and a process only knows the directory behind it.
  root = realpathSync(mkdtempSync(join(tmpdir(), 'nekyia-commands-')))
  for (const dir of ['work/api', 'work/web', 'work/none', 'data/nekyia', 'config/nekyia']) mkdirSync(join(root, dir), { recursive: true })
  env = { XDG_DATA_HOME: join(root, 'data'), XDG_CONFIG_HOME: join(root, 'config'), NEKYIA_ROOT_OVERRIDE: join(root, 'none') }
  writeFileSync(join(root, 'data/nekyia/consent-v1'), 'nekyia-index-consent-v1\n', { mode: 0o600 })
  const db = IndexDb.open(join(root, 'data/nekyia/index.db'))
  /** Adds one session of three prompts and one edited file. */
  const add = (client: string, id: string, project: string, title: string, age: number): void => {
    db.upsertHydrated({
      ref: { uid: `${client}:${id}`, client, nativeId: id, cwd: join(root, 'work', project), gitBranch: null, title, startedAt: NOW - age - 1000, endedAt: NOW - age, turns: 2, parentNativeId: null, tier: 'resume', origin: 'manifest', sourcePaths: [], fingerprint: id },
      prompts: [title], prose: ['Done.'], files: ['app.ts'], truncated: false, fileDetail: 'ordered',
      fileEvents: [{ kind: 'edit', path: 'app.ts', turn: 0 }],
      dialogue: [{ role: 'user', text: title }, { role: 'assistant', text: 'Done.' }],
    })
  }
  add('claude', 'aaaaaaaa-1111', 'api', 'budget per tenant', DAY)
  add('codex', 'bbbbbbbb-1111', 'api', 'log the timeout', 2 * DAY)
  add('codex', 'bbbbbbbb-2222', 'web', 'convert the settings page', 3 * DAY)
  add('claude', 'cccccccc-1111', 'web', 'keep the chips in order', 90 * DAY)
  db.close()
})
afterAll(() => { rmSync(root, { recursive: true, force: true }) })

test('list shows the sessions here, newest first, with an id that resume accepts', () => {
  const { exitCode, stdout } = run(['list'])
  expect(exitCode).toBe(0)
  const lines = stdout.trimEnd().split('\n')
  expect(lines).toHaveLength(2)
  expect(lines[0]).toContain('budget per tenant')
  expect(lines[0]).toContain('  aaaaaaaa ')
  // Two sessions share these first eight characters, so the id goes on until it says which.
  expect(lines[1]).toContain('  bbbbbbbb-1  ')
})

test('a shown id is one that resume and show can find the session by', () => {
  /** Sessions with these uids. */
  const sessions = (...uids: string[]) => uids.map(uid => ({ uid, nativeId: uid.slice(uid.indexOf(':') + 1) }))
  /** What is shown for the first of these. */
  const first = (...uids: string[]) => shortIds(sessions(uids[0]!), sessions(...uids))[0]
  expect(first('claude:abcdefgh-1111', 'codex:zzzzzzzz-1111')).toBe('abcdefgh')
  expect(first('claude:abcdefgh-1111', 'codex:ABCDEFGH-1222')).toBe('abcdefgh-11')
  expect(first('claude:abcdefgh', 'codex:abcdefgh-1')).toBe('abcdefgh')
  expect(first('claude:abcdefgh-1111', 'codex:abcdefgh-1111')).toBe('claude:abcdefgh-1111')
  expect(first('codex:abcdefgh-1111', 'claude:abcdefgh-1111')).toBe('codex:abcdefgh-1111')
  expect(first('kilo:ab')).toBe('kilo:ab')
  expect(first('kilo:task:12345678')).toBe('kilo:task:12345678')
})

test('list takes a directory, everything, a client, a time and a number', () => {
  expect(run(['list', '--dir', '../web', '--ids']).stdout).toBe('codex:bbbbbbbb-2222\nclaude:cccccccc-1111\n')
  expect(run(['list', '--all', '--ids', '--client', 'codex', '--limit', '1']).stdout).toBe('codex:bbbbbbbb-1111\n')
  expect(run(['list', '--all', '--ids', '--since', '30d']).stdout.trimEnd().split('\n')).toHaveLength(3)
  const rows = JSON.parse(run(['list', '--all', '--json']).stdout) as Array<{ uid: string; contractVersion: number }>
  expect(rows.map(row => row.uid)).toEqual(['claude:aaaaaaaa-1111', 'codex:bbbbbbbb-1111', 'codex:bbbbbbbb-2222', 'claude:cccccccc-1111'])
  expect(rows[0]!.contractVersion).toBe(1)
})

test('handoff takes the start of an id too', () => {
  const planned = run(['handoff', 'aaaaaaaa', '--to', 'codex', '--dry-run', '--json'])
  expect(planned.stderr).toBe('')
  expect(JSON.parse(planned.stdout)).toMatchObject({ cmd: 'codex' })
  expect(run(['handoff', 'bbbbbbbb', '--to', 'codex', '--dry-run']).stderr).toContain('matches 2 sessions')
})

test('list says what it does not take', () => {
  expect(() => planCli(['list', 'budget'])).toThrow('nekyia search')
  expect(() => planCli(['list', '--all', '--dir', '.'])).toThrow('--all and --dir')
  expect(() => planCli(['list', '--ids', '--json'])).toThrow('cannot be combined')
  expect(() => planCli(['list', '--sort', 'recent'])).toThrow('can be used with list')
  expect(planCli(['list'], '/w')).toMatchObject({ kind: 'search', options: { cwd: '/w', limit: 20, sort: 'recent' } })
})

test('an empty answer here says how many sessions there are elsewhere', () => {
  const found = run(['search', 'settings'])
  expect(found).toMatchObject({ exitCode: 0, stdout: '' })
  expect(found.stderr).toContain('no sessions matched in this directory; --all finds 1 elsewhere')
  // Nor does it leave open how much was looked through.
  const oldest = new Date(NOW - 90 * DAY).toISOString().slice(0, 10)
  expect(run(['search', 'nothing-has-this']).stderr).toBe(`no sessions matched; searched 4 sessions, the oldest from ${oldest}\n`)
  expect(run(['search', 'nothing-has-this', '--all', '--client', 'codex']).stderr).toContain('searched 2 sessions')
  const db = IndexDb.open(join(root, 'data/nekyia/index.db'))
  db.upsertHydrated({
    ref: { uid: 'kilo:undated-1', client: 'kilo', nativeId: 'undated-1', cwd: root, gitBranch: null, title: 'x', startedAt: 0, endedAt: 0, turns: 1, parentNativeId: null, tier: 'search', origin: 'manifest', sourcePaths: [], fingerprint: 'x' },
    prompts: ['x'], prose: [], files: [], truncated: false,
  })
  try {
    expect(run(['search', 'nothing-has-this', '--all', '--client', 'kilo']).stderr).toBe('no sessions matched; searched 1 session\n')
  } finally {
    db.deleteSession('kilo:undated-1')
    db.close()
  }
  expect(run(['list', '--all', '--client', 'goose']).stderr).toBe('no sessions matched\n')
  expect(run(['list'], join(root, 'work/none')).stderr).toContain('--all finds 4 elsewhere')
  // Machine-readable output stays what it was.
  expect(run(['search', 'settings', '--json'])).toMatchObject({ stdout: '[]\n', stderr: '' })
})

test('show takes the start of an id, and says when it fits more sessions', () => {
  expect(run(['show', 'aaaaaaaa']).stdout).toContain('budget per tenant')
  expect(JSON.parse(run(['show', 'claude:aaaa', '--json']).stdout)).toMatchObject({ uid: 'claude:aaaaaaaa-1111' })
  const both = run(['show', 'bbbbbbbb'])
  expect(both).toMatchObject({ exitCode: 1, stdout: '' })
  expect(both.stderr).toContain('matches 2 sessions')
  expect(JSON.parse(run(['show', 'bbbbbbbb', '--json']).stdout)).toMatchObject({ error: { code: 'session-ambiguous' } })
  expect(JSON.parse(run(['show', 'zzzzzzzz', '--json']).stdout)).toMatchObject({ error: { code: 'session-not-found' } })
  expect(run(['show', 'aaa']).exitCode).toBe(2)
  const short = run(['show', 'claude:ab', '--json'])
  expect(short.exitCode).toBe(1)
  expect(JSON.parse(short.stdout)).toMatchObject({ error: { code: 'session-not-found' } })
})

test('stats adds up this directory, or everything', () => {
  const here = run(['stats'])
  expect(here.exitCode).toBe(0)
  expect(here.stdout).toMatch(/sessions +2 /)
  expect(here.stdout).toMatch(/clients +(claude 50% {2}codex 50%|codex 50% {2}claude 50%)/)
  const all = JSON.parse(run(['stats', '--all', '--json']).stdout) as Record<string, unknown> & { days: Array<{ date: string; sessions: number }> }
  expect(all).toMatchObject({ contractVersion: 1, directory: null, sessions: 4, prompts: { count: 4, complete: true }, filesEdited: { count: 1, complete: true, most: 'app.ts' } })
  expect(all.days).toHaveLength(28)
  expect(all.days.reduce((sum, day) => sum + day.sessions, 0)).toBe(3)
  expect(all.days.every(({ date }) => /^\d{4}-\d{2}-\d{2}$/.test(date))).toBe(true)
  expect(JSON.parse(run(['stats', '--all', '--client', 'codex', '--json']).stdout)).toMatchObject({ client: 'codex', sessions: 2, clients: [{ client: 'codex', share: 1 }] })
})

test('stats without an index or without sessions does not invent figures', () => {
  const missing = { ...env }
  env = { ...env, XDG_DATA_HOME: join(root, 'nowhere') }
  try {
    expect(JSON.parse(run(['stats', '--json']).stdout)).toMatchObject({ error: { code: 'index-not-found' } })
    expect(run(['stats']).exitCode).toBe(1)
  } finally { env = missing }
  const none = run(['stats'], join(root, 'work/none'))
  expect(none).toMatchObject({ exitCode: 0, stdout: '' })
  expect(none.stderr).toContain('--all')
})

test('stats says when clients left prompts or files out', () => {
  const figures = { counting: false, sessions: 3, thisWeek: 1, days: Array.from({ length: 28 }, () => 0), clients: [{ client: 'claude', share: 1 }], prompts: 1200, promptsAtLeast: true, files: null, filesAtLeast: true, busiest: { day: 'Tuesday', hour: 9 } }
  const text = statsText(scopeReport(figures, { directory: '/w/api', now: NOW }))
  expect(text).toContain('1,200+')
  expect(text).toMatch(/files edited +not recorded/)
  expect(text).toContain('Tuesday, around 09:00')
})

test('every command explains itself, wherever --help stands', () => {
  for (const name of Object.keys(COMMANDS) as CommandName[]) {
    for (const argv of [[name, '--help'], [name, '-h'], [name, 'x', '--help'], ['help', name]]) expect(planCli(argv)).toEqual({ kind: 'help', command: name })
    expect(commandHelp(name)).toStartWith(`nekyia ${name}`)
    expect(USAGE).toContain(`nekyia ${name}`)
  }
  expect(planCli(['help'])).toEqual({ kind: 'usage' })
  expect(planCli(['nope', '--help'])).toEqual({ kind: 'unknown', command: 'nope' })
  expect(planCli(['help', 'nope'])).toEqual({ kind: 'unknown', command: 'nope' })
  expect(planCli(['search', '--', '--help'])).toMatchObject({ kind: 'search', options: { text: '--help' } })
  expect(run(['timeline', '--help'])).toMatchObject({ exitCode: 0, stdout: `${commandHelp('timeline')}\n`, stderr: '' })
})

/** What each option needs beside it, and what each command needs, to be a valid call. */
const VALUES: Partial<Record<OptionName, string[]>> = {
  client: ['claude'], file: ['a'], sort: ['recent'], limit: ['3'], 'max-chars': ['9'], to: ['codex'], intent: ['review'],
  note: ['x'], 'emit-manifest': ['/tmp/x.json'], dir: ['.'], since: ['2d'], until: ['1h'],
}
const BASE: Partial<Record<CommandName, string[]>> = {
  search: ['x'], blame: ['a.ts'], resume: ['claude:aaaa'], repair: ['a.jsonl'], show: ['claude:aaaa'], handoff: ['claude:aaaa', '--to', 'codex'],
  forget: ['claude:aaaa'], exclude: ['x'], completion: ['bash'], prune: ['--missing'],
}
const NEEDS: Partial<Record<string, string[]>> = { 'handoff json': ['--dry-run'], 'doctor emit-manifest': ['--sniff'] }

test('the options a command lists are the ones it takes', () => {
  for (const name of Object.keys(COMMANDS) as CommandName[]) for (const option of Object.keys(OPTIONS) as OptionName[]) {
    const argv = [name, ...(BASE[name] ?? []), `--${option}`, ...(VALUES[option] ?? []), ...(NEEDS[`${name} ${option}`] ?? [])]
    let taken = true
    try { planCli(argv, '/w', NOW) } catch { taken = false }
    expect([argv.join(' '), taken]).toEqual([argv.join(' '), (COMMANDS[name].options as readonly string[]).includes(option)])
  }
})

/** Asks bash what it would complete. */
function bash(words: string[]): string[] {
  const script = `${completionScript('bash', ['claude', 'codex'])}
COMP_WORDS=(${words.map(word => `'${word}'`).join(' ')}); COMP_CWORD=${words.length - 1}; _nekyia; printf '%s\\n' "\${COMPREPLY[@]}"`
  return Bun.spawnSync(['bash', '--norc', '-c', script], { stdout: 'pipe', stderr: 'inherit', cwd: root }).stdout.toString().split('\n').filter(Boolean)
}

test('bash completes commands, options and values', () => {
  expect(bash(['nek', 'st'])).toEqual(['stats'])
  expect(bash(['nek', 'handoff', '--dr'])).toEqual(['--dry-run'])
  expect(bash(['nek', 'list', '--so'])).toEqual([])
  expect(bash(['nek', 'list', '--client', 'co'])).toEqual(['codex'])
  expect(bash(['nek', 'search', '--sort', 're'])).toEqual(['recent', 'relevance'])
  expect(bash(['nek', 'completion', ''])).toEqual([...SHELLS])
  expect(bash(['nek', 'help', 'ti'])).toEqual(['timeline'])
  // As in the bash of macOS: a space belongs to the name.
  writeFileSync(join(root, 'two words.jsonl'), '')
  mkdirSync(join(root, 'two dirs'))
  expect(bash(['nek', 'repair', 'two w'])).toEqual(['two\\ words.jsonl'])
  expect(bash(['nek', 'list', '--dir', 'two'])).toEqual(['two\\ dirs'])
})

test('every shell gets a script it can read, without ids that are not plain names', () => {
  for (const shell of SHELLS) {
    const script = completionScript(shell, ['claude', '$(boom)', "a'b"])
    expect(script).toContain('claude')
    expect(script).not.toContain('boom')
    expect(script).not.toContain("a'b")
    const path = Bun.which(shell)
    if (path) expect(Bun.spawnSync([path, '-n'], { stdin: Buffer.from(script), stderr: 'pipe' }).stderr.toString()).toBe('')
    expect(run(['completion', shell]).stdout).toContain('claude')
  }
  expect(() => planCli(['completion'])).toThrow('bash, zsh or fish')
  expect(() => planCli(['completion', 'tcsh'])).toThrow('bash, zsh or fish')
})

test('skill prints the skill that ships with this version', async () => {
  const { stdout, exitCode } = run(['skill'])
  expect(exitCode).toBe(0)
  expect(stdout).toBe(await Bun.file(join(import.meta.dir, '../skills/nekyia/SKILL.md')).text())
  const [, front] = stdout.split('---\n')
  expect(front).toContain('name: nekyia')
  expect(front!.match(/description: (.*)/)![1]!.length).toBeLessThan(1024)
  // Every command line it teaches is one this version takes.
  const taught = [...stdout.matchAll(/^nek (.+?)(?: +#.*)?$/gm)].map(match => match[1]!)
  expect(taught.length).toBeGreaterThan(4)
  for (const line of taught) expect(() => planCli(line.replaceAll('"', '').split(' '))).not.toThrow()
})
