import { afterEach, beforeEach, expect, test } from 'bun:test'
import React from 'react'
import { render } from 'ink-testing-library'
import { DEFAULT_CONFIG } from '../src/config'
import type { Adapter } from '../src/core/adapter'
import { IndexDb } from '../src/core/db'
import { readFigures, scopeFigures } from '../src/core/figures'
import { DEFAULT_LAYOUT } from '../src/core/layout-state'
import { querySnapshot, readSessionSnapshot } from '../src/core/query'
import { readSessionDetail } from '../src/core/session-detail'
import { App, type AppProps } from '../src/tui/App'
import { Browse } from '../src/tui/Browse'
import { browseLayout } from '../src/tui/layout'
import { clearedFilters } from '../src/tui/state'
import type { SessionDoc, SessionRef } from '../src/types'

const NOW = new Date(2026, 11, 23, 15).getTime()
const REPLY = 'Done, it is **per tenant** now.\n\n## Changes\n- `tenant.ts` keeps a bucket\n\n| Case | After |\n|---|---|\n| noisy | ok |\n\n```\nif (a) {\n  b()\n}\n```'

let db: IndexDb
beforeEach(() => { db = IndexDb.open(':memory:') })
afterEach(() => { db.close() })

/** Adds a session that ended this many hours ago. */
function add(id: string, hours: number, over: Partial<SessionRef> = {}, doc: Partial<SessionDoc> = {}): void {
  const ref: SessionRef = {
    uid: `claude:${id}`, client: 'claude', nativeId: id, cwd: '/w/api', gitBranch: 'main', title: `session ${id}`,
    startedAt: 1, endedAt: NOW - hours * 3_600_000, turns: 2, parentNativeId: null, tier: 'resume', origin: 'manifest',
    sourcePaths: [], fingerprint: 'x', ...over,
  }
  db.upsertHydrated({ ref, prompts: ['p'], prose: [], files: [], truncated: false, ...doc })
}

/** A session with everything the preview can show. */
function full(id = 'full'): void {
  add(id, 0.3, { title: '海 retry budget is shared 😀' }, {
    fileDetail: 'ordered', files: ['src/a.ts', 'src/b.ts'],
    fileEvents: [{ kind: 'edit', path: 'src/a.ts', turn: 0 }, { kind: 'read', path: 'src/b.ts', turn: 0 }],
    dialogue: [{ role: 'user', text: 'why is it slow?' }, { role: 'user', text: 'fix it' }, { role: 'assistant', text: REPLY }],
  })
}

const settle = () => new Promise(resolve => setTimeout(resolve, 40))
const picker = (columns: number, rows: number, props: Partial<AppProps> = {}) => <App db={db} cfg={DEFAULT_CONFIG} adapters={[]} cwd="/" now={NOW}
  rows={rows} columns={columns} onExec={() => {}} indexedAt={NOW} {...props}/>

/** The drawn screen, one string per row. */
async function screen(columns: number, rows: number, props: Partial<AppProps> = {}): Promise<string[]> {
  const view = render(picker(columns, rows, props))
  Object.defineProperty(view.stdout, 'columns', { value: columns })
  view.rerender(picker(columns, rows, props))
  await settle()
  const lines = view.lastFrame()!.split('\n').map(line => Bun.stripANSI(line))
  view.unmount()
  return lines
}

for (const [columns, rows] of [[80, 24], [80, 14], [80, 9], [112, 40], [140, 40], [150, 40], [318, 96]] as const) {
  for (const count of [0, 1, 3, 600]) {
    test(`${count} sessions at ${columns} by ${rows} fill the screen exactly`, async () => {
      if (count) full()
      for (let i = 1; i < count; i++) add(String(i), i * 5, { title: i % 3 ? `海 title ${i} ${'x'.repeat(i % 200)}` : null, cwd: `/w/p${i % 4}` })
      const lines = await screen(columns, rows)
      expect(lines.length).toBe(rows)
      for (const line of lines) expect(Bun.stringWidth(line)).toBeLessThanOrEqual(columns)
      expect(lines[0]).toContain('憶 nekyia')
      expect(lines.at(-1)).toContain('ctrl+k Actions')
      if (count) expect(lines.join('\n')).toContain('retry budget is shared')
    })
  }
}

test('wide enough, the session has three cards side by side', async () => {
  full()
  const text = (await screen(318, 60)).join('\n')
  expect(text).toMatch(/shared 😀[ │]+YOUR PROMPTS {2}2[ │]+FILES {2}1 edited, 1 read/u)
  for (const part of ['▎ you', '▎ fix it', '▎ claude', '▎ it is per tenant now', '▎ Changes', '▎ • tenant.ts', '▎ Case · After', '▎ if (a) {',
    '1  why is it slow?', '● src/a.ts', '○ src/b.ts']) expect(text).toContain(part.replace('it is per', 'Done, it is per'))
})

test('files stand beside the conversation, or below it when there is no width', async () => {
  full()
  expect((await screen(80, 30)).join('\n')).toMatch(/shared 😀[ │]+FILES {2}1 edited, 1 read/u)
  expect((await screen(60, 50)).join('\n')).toMatch(/^ +FILES {2}1 edited, 1 read/mu)
})

test('the band counts the project, and the table each session', async () => {
  full()
  add('b', 30, { client: 'codex', uid: 'codex:b' })
  const text = (await screen(318, 60)).join('\n')
  for (const part of ['SESSIONS', 'LAST 28 DAYS', 'claude 50%  codex 50%', 'YOUR PROMPTS', 'FILES EDITED', 'most: a.ts', 'BUSIEST']) expect(text).toContain(part)
  expect(text).not.toContain('counting…')
  expect((await screen(80, 24))[2]).toMatch(/2 this week {2}[▁█]{14} {2}claude 50%/u)
})

test('folders with one session fold into one line when there are many', async () => {
  add('a', 1); add('b', 2)
  for (let i = 0; i < 6; i++) add(`one${i}`, 9 + i, { cwd: `/tmp/run${i}` })
  const text = (await screen(150, 40)).join('\n')
  expect(text).toContain('▸ 6 one-off folders')
  expect(text).toMatch(/^ {2}api +2/mu)
  expect((await screen(150, 40, { layoutStore: { load: () => ({ ...DEFAULT_LAYOUT, oneOffs: true }), save: async () => {} } })).join('\n')).not.toContain('one-off')
})

test('a small project is followed by sessions from elsewhere, a search is not', async () => {
  add('a', 1); add('b', 9, { cwd: '/w/web', title: 'session elsewhere' })
  const text = async (props: Partial<AppProps>) => (await screen(150, 40, { cwd: '/w/api', ...props })).join('\n')
  const browsing = await text({})
  expect(browsing).toMatch(/session a[^]*RECENT ELSEWHERE[^]*session elsewhere/u)
  expect(browsing).toContain('api · 1 session')
  const filters = { ...clearedFilters(), scope: '/w/api' }
  expect(await text({ initialState: { text: 'session', filters, selectedUid: null, selectedIndex: 0, reader: null } })).not.toContain('ELSEWHERE')
})

test('a launch problem is visible with a preview and without one', async () => {
  full()
  expect((await screen(120, 30)).at(-2)).toContain('No adapter available')
  expect((await screen(100, 11))[0]).toContain('No adapter available')
})

test('the reason a session cannot open runs below the cards', async () => {
  full()
  const reason = 'the directory /home/dev/work/a-long-project-name no longer exists'
  const adapter = { id: 'claude', manifest: { id: 'claude', name: 'Claude' }, plan: () => ({ kind: 'resume', cmd: 'x', args: [], cwd: '/' }) } as unknown as Adapter
  const lines = await screen(80, 30, { adapters: [adapter], checkResumePlan: () => ({ ok: false, reason }) })
  expect(lines.at(-2)).toBe(` ${reason}`)
})

test('a notice goes at the next key, an index warning stays', async () => {
  full()
  const saved = { version: 1 as const, uids: ['claude:full'] }
  const view = render(picker(120, 30, {
    initialNotice: 'Refresh failed: disk full', onReindex: () => {},
    bookmarkStore: { load: () => ({ state: { version: 1, uids: [] } }), set: async () => saved, remove: async () => saved } as unknown as AppProps['bookmarkStore'],
  }))
  try {
    await settle()
    expect(view.lastFrame()).toContain('disk full')
    view.stdin.write('\u0002')
    await settle()
    expect(view.lastFrame()).not.toContain('disk full')
    expect(view.lastFrame()).toContain('Bookmark saved')
    view.stdin.write('\u001b[B')
    await settle()
    expect(view.lastFrame()).not.toContain('Bookmark saved')
    expect(view.lastFrame()).toContain('refresh failed')
  } finally { view.unmount() }
})

test('typing does not read the conversation again', () => {
  full()
  let reads = 0
  const detail = new Proxy(readSessionDetail(db, 'claude:full'), { get: (target, key) => { if (key === 'recent') reads++; return Reflect.get(target, key) } })
  const row = querySnapshot(db, DEFAULT_CONFIG, readSessionSnapshot(db), {})[0]!
  const layout = browseLayout(150, 40, DEFAULT_LAYOUT)
  const shared = {
    layout, columns: 150, rows: 40, now: NOW, status: [], sessions: [row], selected: 0, query: '', grouping: 'day' as const, bookmarks: new Set<string>(),
    detail, evidence: null, launch: { text: 'Resume', problem: false }, projects: [{ cwd: null, label: 'all', count: 1 }], projectIndex: 0,
    own: 1, folded: 0, figures: scopeFigures([row], uid => uid, new Map(), NOW), figuresFor: (uids: readonly string[]) => readFigures(db, uids), empty: null, footer: null,
  }
  const view = render(<Browse {...shared} search=""/>)
  const once = reads
  expect(once).toBeGreaterThan(0)
  view.rerender(<Browse {...shared} search="n"/>)
  expect(view.lastFrame()).toContain('▸ n')
  expect(reads).toBe(once)
  view.unmount()
})

test('a narrow window says how many folders are folded, and never folds everything', async () => {
  for (let i = 0; i < 7; i++) add(`one${i}`, 9 + i, { cwd: `/tmp/run${i}` })
  expect((await screen(80, 24)).join('\n')).not.toContain('one-off')
  add('a', 1); add('b', 2)
  expect((await screen(80, 24)).join('\n')).toMatch(/all 9 .*api 2 .*▸ 7 one-off/u)
})

test('the folder the picker was opened in keeps its place among the projects', async () => {
  add('a', 1); add('b', 2)
  for (let i = 0; i < 7; i++) add(`one${i}`, 9 + i, { cwd: `/tmp/run${i}` })
  const view = render(picker(150, 40, { cwd: '/tmp/run3' }))
  try {
    await settle()
    expect(view.lastFrame()).toContain('run3 · 1 session')
    expect(view.lastFrame()).toContain('▸ 6 one-off folders')
    view.stdin.write('\u001b[C'); await settle()
    view.stdin.write('\u001b[D'); await settle()
    expect(view.lastFrame()).toContain('run3 · 1 session')
  } finally { view.unmount() }
})

test('a conversation that went on elsewhere is not listed twice', async () => {
  add('root', 5, { title: 'the root' }); add('other', 6, { cwd: '/w/web', title: 'unrelated' })
  add('fork', 1, { cwd: '/w/web', title: 'the fork', parentNativeId: 'root' })
  const text = (await screen(150, 40, { cwd: '/w/api' })).join('\n')
  expect(text).toMatch(/ELSEWHERE[^]*unrelated/u)
  expect(text.slice(text.indexOf('ELSEWHERE'))).not.toContain('the fork')
})

test('a single result keeps the names of the columns, in a large window too', async () => {
  add('a', 1)
  for (const [columns, rows] of [[224, 58], [150, 40]] as const) expect((await screen(columns, rows)).join('\n')).toMatch(/AGE {2}CLIENT/u)
})

test('a folder opened with a slash behind it still counts as the one in view', async () => {
  add('a', 1); add('b', 2)
  for (let i = 0; i < 7; i++) add(`one${i}`, 9 + i, { cwd: `/tmp/run${i}` })
  expect((await screen(150, 40, { cwd: '/tmp/run3/' })).join('\n')).toContain('▸ 6 one-off folders')
})
