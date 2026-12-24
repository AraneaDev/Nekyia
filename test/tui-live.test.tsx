import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import React from 'react'
import { render } from 'ink-testing-library'
import type { RefreshEvent } from '../src/commands/background-refresh'
import { DEFAULT_CONFIG } from '../src/config'
import { IndexDb } from '../src/core/db'
import { DEFAULT_LAYOUT } from '../src/core/layout-state'
import type { AppProps } from '../src/tui/App'
import { LivePicker, type IndexSource } from '../src/tui/LivePicker'
import { clearedFilters } from '../src/tui/state'
import type { SessionRef } from '../src/types'

const NOW = new Date(2026, 11, 23, 15).getTime()
const HOUR = 3_600_000
let dir: string
let path: string
let writer: IndexDb
let clock: number
beforeEach(() => {
  dir = mkdtempSync(join(realpathSync(tmpdir()), 'nekyia-live-'))
  path = join(dir, 'index.db')
  writer = IndexDb.open(path)
  clock = NOW
  for (const [id, hours] of [['a', 1], ['b', 2], ['c', 3]] as const) add(id, hours)
})
afterEach(() => { writer.close(); rmSync(dir, { recursive: true, force: true }) })

/** Stores a session that ended this many hours ago. */
function add(id: string, hours: number, over: Partial<SessionRef> = {}): void {
  const ref: SessionRef = {
    uid: `claude:${id}`, client: 'claude', nativeId: id, cwd: '/w/api', gitBranch: 'main', title: `session ${id}`,
    startedAt: 1, endedAt: NOW - hours * HOUR, turns: 2, parentNativeId: null, tier: 'resume', origin: 'manifest',
    sourcePaths: [], fingerprint: 'x', ...over,
  }
  writer.upsertHydrated({ ref, prompts: [`words of ${id}`], prose: [], files: [], truncated: false, dialogue: [{ role: 'user', text: `words of ${id}` }] })
}

const pause = (ms = 60) => new Promise(resolve => setTimeout(resolve, ms))
const DOWN = '\x1b[B', CTRL_R = '\x12', F1 = '\x1bOP', ESC = '\x1b'

/** Opens the picker with a refresh that this test plays itself. */
async function open(over: Partial<AppProps> & { refreshOnOpen?: boolean; size?: [number, number] } = {}) {
  const { size: [columns, rows] = [150, 40], refreshOnOpen = false, ...props } = over
  const runs: Array<{ tell: (event: RefreshEvent) => void; stopped: boolean }> = []
  const opened: IndexDb[] = []
  let closed = 0
  let settings: ReturnType<IndexSource['settings']> = null
  const source: IndexSource = {
    settings: () => settings,
    open: () => { const db = IndexDb.openReadonly(path); opened.push(db); return db },
    close: (db: IndexDb) => { closed++; db.close() },
    refresh: (tell: (event: RefreshEvent) => void) => { const run = { tell, stopped: false }; runs.push(run); return () => { run.stopped = true } },
  }
  const element = <LivePicker source={source} refreshOnOpen={refreshOnOpen} db={source.open()} cfg={DEFAULT_CONFIG} adapters={[]} cwd="/" now={NOW} clock={() => clock}
    rows={rows} columns={columns} onExec={() => {}} indexedAt={NOW - 3 * HOUR} {...props}/>
  const view = render(element)
  Object.defineProperty(view.stdout, 'columns', { value: columns })
  view.rerender(element)
  await pause()
  const lines = () => view.lastFrame()!.split('\n').map(line => Bun.stripANSI(line))
  return {
    runs, opened, lines, text: () => lines().join('\n'), closed: () => closed,
    /** The row the cursor is on. */
    chosen: () => lines().find(line => /▌[ ●]*\S+ +claude/u.test(line)) ?? '',
    type: async (...keys: string[]) => { for (const key of keys) { view.stdin.write(key); await pause(30) } },
    tell: async (event: RefreshEvent) => { runs.at(-1)!.tell(event); await pause(120) },
    /** Changes the settings the next refresh finds. */
    use: (changed: typeof settings) => { settings = changed },
    /** Sends a key without waiting for what it does. */
    press: (key: string) => { view.stdin.write(key) },
    /** Waits for text that a later paint brings, however slow the machine is. */
    see: async (text: string) => {
      const end = Date.now() + 3000
      while (!lines().join('\n').includes(text) && Date.now() < end) await pause(20)
      expect(lines().join('\n')).toContain(text)
    },
    close: () => view.unmount(),
  }
}
const done: RefreshEvent = { kind: 'done', errors: false }

test('an old index opens at once and tells how the refresh goes', async () => {
  const picker = await open({ refreshOnOpen: true })
  expect(picker.runs).toHaveLength(1)
  expect(picker.lines()[0]).toContain('3 sessions · checking for changes')
  expect(picker.text()).toContain('session a')
  await picker.tell({ kind: 'progress', done: 4, total: 12 })
  expect(picker.lines()[0]).toMatch(/refreshing 4\/12 {2}━{4}─{8}$/u)
  expect(picker.lines()[1]).toMatch(/^ ?━{49,50}─+ ?$/u)
  clock = NOW + 60_000
  await picker.tell(done)
  expect(picker.lines()[0]).toMatch(/3 sessions · index just refreshed$/u)
  expect(picker.lines()[1]).not.toContain('━')
  picker.close()
})

test('a fresh index is left alone', async () => {
  const picker = await open({ indexedAt: NOW })
  expect(picker.runs).toHaveLength(0)
  expect(picker.lines()[0]).toContain('index just refreshed')
  picker.close()
})

test('a narrow or low terminal keeps the count', async () => {
  for (const size of [[80, 24], [60, 12]] as [number, number][]) {
    const picker = await open({ refreshOnOpen: true, size })
    await picker.tell({ kind: 'progress', done: 4, total: 12 })
    expect(picker.lines()[0]).toContain('refreshing 4/12')
    for (const line of picker.lines()) expect(Bun.stringWidth(line)).toBeLessThanOrEqual(size[0])
    expect(picker.lines()).toHaveLength(size[1])
    picker.close()
  }
})

test('new sessions come in together, with a dot, and the cursor stays where it was', async () => {
  const picker = await open({ refreshOnOpen: true })
  await picker.type(DOWN)
  expect(picker.chosen()).toContain('session b')
  add('new1', 0.1); add('new2', 0.2); add('b', 0.5, { title: 'session b went on' })
  await picker.tell({ kind: 'progress', done: 2, total: 3 })
  expect(picker.text()).not.toContain('session new1')
  await picker.tell(done)
  expect(picker.lines()[0]).toContain('5 sessions · 2 new · index just refreshed')
  expect(picker.lines().filter(line => line.includes('●') && /session new\d/u.test(line))).toHaveLength(2)
  expect(picker.lines().filter(line => line.includes('●') && !line.includes('session new'))).toHaveLength(0)
  expect(picker.chosen()).toContain('session b went on')
  // The first connection is closed, the second is in use.
  for (let i = 0; i < 200 && !picker.closed(); i++) await pause(10)
  expect([picker.opened.length, picker.closed()]).toEqual([2, 1])
  await picker.type(CTRL_R)
  await picker.tell(done)
  expect(picker.text()).not.toContain('●')
  picker.close()
})

test('the cursor follows a conversation into the session that continues it', async () => {
  const picker = await open()
  await picker.type(DOWN, CTRL_R)
  add('b2', 0.1, { parentNativeId: 'b', title: 'session b continued' })
  await picker.tell(done)
  expect(picker.chosen()).toContain('session b continued')
  picker.close()
})

test('when the chosen session is gone, the nearest one is next and a notice says so', async () => {
  const picker = await open()
  await picker.type(DOWN, CTRL_R)
  writer.deleteSession('claude:b')
  await picker.tell(done)
  expect(picker.chosen()).toContain('session c')
  expect(picker.lines()[0]).toContain('the selected session is gone')
  picker.close()
})

test('a search keeps its text and its rows until the new answer is there', async () => {
  const picker = await open()
  await picker.type('w', 'o', 'r', 'd', 's')
  await pause(300)
  expect(picker.text()).toContain('session a')
  await picker.type(DOWN, CTRL_R)
  const chosen = /session \w+/u.exec(picker.chosen())![0]
  add('new1', 0.1)
  const frames: string[] = []
  const watch = setInterval(() => frames.push(picker.text()), 1)
  await picker.tell(done)
  await pause(400)
  clearInterval(watch)
  expect(frames.every(frame => frame.includes(chosen) && frame.includes('words'))).toBe(true)
  expect(picker.text()).toContain('session new1')
  expect(picker.chosen()).toContain(chosen)
  picker.close()
})

test('a list for today takes in what happened after the picker opened', async () => {
  const picker = await open({ initialState: { text: '', filters: { ...clearedFilters(), time: { kind: 'preset', preset: 'today' } }, selectedUid: null, selectedIndex: 0, reader: null } })
  await picker.type(CTRL_R)
  add('later', -0.5)
  clock = NOW + HOUR
  await picker.tell(done)
  expect(picker.text()).toContain('session later')
  picker.close()
})

test('the new list waits for as long as something is open', async () => {
  const picker = await open()
  await picker.type(CTRL_R)
  picker.press(F1)
  await picker.see('Help — browse shortcuts')
  add('new1', 0.1)
  await picker.tell(done)
  expect(picker.closed()).toBe(0)
  await picker.type(ESC)
  await picker.see('session new1')
  picker.close()
})

test('a refresh that fails leaves the list as it was and can be repeated', async () => {
  const picker = await open({ refreshOnOpen: true })
  await picker.tell({ kind: 'failed', reason: 'disk full\x1b[2J' })
  // The reason comes one paint after the failure itself.
  await picker.see('disk full')
  expect(picker.lines()[0]).toContain('refresh failed, ctrl+r tries again')
  expect(picker.lines()[0]).toContain('disk full')
  expect(picker.text()).toContain('session a')
  await picker.type(CTRL_R)
  await picker.see('checking for changes')
  expect(picker.runs).toHaveLength(2)
  expect(picker.lines()[0]).toContain('checking for changes')
  await picker.type(CTRL_R)
  expect(picker.runs).toHaveLength(2)
  add('new1', 0.1)
  await picker.tell({ kind: 'done', errors: true, notice: 'Run nek index for details' })
  await picker.see('session new1')
  expect(picker.lines()[0]).toContain('index errors, ctrl+r tries again')
  expect(picker.text()).toContain('session new1')
  picker.close()
})

test('an index that cannot be opened again counts as a failure', async () => {
  const picker = await open({ refreshOnOpen: true })
  const file = path
  path = join(dir, 'gone.db')
  await picker.tell(done)
  path = file
  expect(picker.lines()[0]).toContain('refresh failed, ctrl+r tries again')
  expect(picker.text()).toContain('session a')
  picker.close()
})

test('leaving stops the refresh and closes what was opened', async () => {
  const picker = await open({ refreshOnOpen: true })
  picker.close()
  expect(picker.runs[0]!.stopped).toBe(true)
  expect(picker.closed()).toBe(picker.opened.length)
})

test('the figures never go blank while the new index comes in', async () => {
  const picker = await open({ refreshOnOpen: true, layoutStore: { load: () => DEFAULT_LAYOUT, save: async () => {} } })
  expect(picker.text()).not.toContain('counting…')
  for (let i = 0; i < 40; i++) add(`n${i}`, 0.1 + i / 100)
  const frames: string[] = []
  const watch = setInterval(() => frames.push(picker.text()), 1)
  await picker.tell(done)
  await pause(200)
  clearInterval(watch)
  expect(frames.some(frame => frame.includes('counting…'))).toBe(false)
  expect(picker.text()).toContain('43')
  picker.close()
})

test('keys pressed while the new answer to a search is on its way all count', async () => {
  for (let i = 0; i < 30; i++) add(`m${i}`, 10 + i)
  const picker = await open()
  await picker.type('w', 'o', 'r', 'd', 's')
  await pause(400)
  const place = () => picker.lines().findIndex(line => /▌[ ●]*\S+ +claude/u.test(line))
  const from = place()
  await picker.type(CTRL_R)
  picker.runs.at(-1)!.tell(done)
  for (let i = 0; i < 300 && picker.opened.length < 2; i++) await pause(1)
  for (let i = 0; i < 300 && !picker.closed(); i++) await pause(1)
  for (let i = 0; i < 6; i++) { picker.press(DOWN); await pause(2) }
  await pause(500)
  expect(place() - from).toBe(6)
  picker.close()
})

test('clearing the search right after a refresh starts at the top', async () => {
  for (let i = 0; i < 10; i++) add(`z${i}`, 0.01 + i / 1000)
  const picker = await open()
  await picker.type('c')
  await pause(300)
  await picker.type(CTRL_R)
  picker.runs.at(-1)!.tell(done)
  await pause(3)
  picker.press('\x7f')
  await pause(300)
  expect(picker.chosen()).toContain('session z0')
  picker.close()
})

test('sessions that something else indexed since the picker opened are new as well', async () => {
  const picker = await open()
  add('other', 0.1)
  await picker.type(CTRL_R)
  await picker.tell(done)
  expect(picker.lines()[0]).toContain('1 new')
  picker.close()
})

test('the bar has its full width from the first session on', async () => {
  const picker = await open({ refreshOnOpen: true })
  await picker.tell({ kind: 'progress', done: 1, total: 100 })
  expect(picker.lines()[0]).toMatch(/refreshing 1\/100 {2}─{12}$/u)
  picker.close()
})

test('a refresh takes the settings of that moment with it', async () => {
  add('codex', 0.5, { uid: 'codex:x', client: 'codex', nativeId: 'x', title: 'session of codex' })
  const picker = await open()
  expect(picker.text()).toContain('session of codex')
  picker.use({ cfg: { ...DEFAULT_CONFIG, hiddenClients: ['codex'] }, adapters: [] })
  await picker.type(CTRL_R)
  await picker.tell(done)
  expect(picker.text()).not.toContain('session of codex')
  picker.close()
})

test('an index that waited to be shown is as old as its refresh', async () => {
  const picker = await open()
  await picker.type(CTRL_R, F1)
  await picker.tell(done)
  clock += 2 * HOUR
  await picker.type(ESC)
  await pause(100)
  expect(picker.lines()[0]).toContain('index 2h old')
  picker.close()
})
