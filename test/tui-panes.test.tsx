import { afterEach, beforeEach, expect, test } from 'bun:test'
import React from 'react'
import { render } from 'ink-testing-library'
import { DEFAULT_CONFIG } from '../src/config'
import { IndexDb } from '../src/core/db'
import { DEFAULT_LAYOUT, type LayoutState, type LayoutStore } from '../src/core/layout-state'
import { App, type AppProps } from '../src/tui/App'
import type { PickerRestore } from '../src/tui/state'

const NOW = 1_800_000_000_000
const [LEFT, RIGHT, CTRL_UP, CTRL_DOWN] = ['\u001b[D', '\u001b[C', '\u001b[1;5A', '\u001b[1;5B']
const [CTRL_F, CTRL_K, CTRL_R, CTRL_S, CTRL_G] = ['\u0006', '\u000b', '\u0012', '\u0013', '\u0007']

let db: IndexDb
beforeEach(() => {
  db = IndexDb.open(':memory:')
  ;[['1', 'claude', '/w/api', 'needle one'], ['2', 'claude', '/w/web', 'needle two'], ['3', 'codex', '/w/api', 'other']].forEach(([id, client, cwd, title], i) => {
    db.upsertHydrated({
      ref: { uid: `${client}:${id}`, client: client!, nativeId: id!, cwd: cwd!, gitBranch: 'main', title: title!, startedAt: 1, endedAt: NOW - i * 1000, turns: 1, parentNativeId: null, tier: 'resume', origin: 'manifest', sourcePaths: [], fingerprint: 'x' },
      prompts: [], prose: [], files: [], truncated: false,
    })
  })
})
afterEach(() => { db.close() })

/** A layout store in memory that records what was written. */
function memory(start: LayoutState = DEFAULT_LAYOUT): LayoutStore & { saved: LayoutState[] } {
  const saved: LayoutState[] = []
  return { saved, load: () => saved.at(-1) ?? start, save: async state => { saved.push(state) } }
}

/** Runs the picker, hands out its screen, and types into it. */
async function open(props: Partial<AppProps> = {}, columns = 150, rows = 40) {
  const app = () => <App db={db} cfg={DEFAULT_CONFIG} adapters={[]} cwd="/" now={NOW} rows={rows} columns={columns} onExec={() => {}} {...props} />
  const view = render(app())
  Object.defineProperty(view.stdout, 'columns', { value: columns })
  view.rerender(app())
  const wait = () => new Promise(resolve => setTimeout(resolve, 40))
  await wait()
  const screen = () => view.lastFrame()!.split('\n').map(line => Bun.stripANSI(line))
  return {
    screen, text: () => screen().join('\n'), close: () => view.unmount(),
    /** The entry the sidebar marks. */
    chosen: () => screen().find(line => line.startsWith('▌'))?.slice(2, 20).trim().split(/\s+/u)[0],
    /** The row of the line between list and cards. */
    rule: () => screen().findIndex(line => line.includes('claude · api · main')),
    type: async (...keys: string[]) => { for (const key of keys) { view.stdin.write(key); await wait() } },
  }
}
/** Chooses an action by name from the menu. */
const action = (name: string) => [CTRL_K, name, '\r']

test('left and right go round the projects and keep the search', async () => {
  const picker = await open()
  expect(picker.chosen()).toBe('all')
  await picker.type('needle', RIGHT)
  expect(picker.chosen()).toBe('api')
  expect(picker.screen()[0]).toContain('needle')
  expect(picker.screen()[0]).toContain('api · 1 session')
  await picker.type(RIGHT, RIGHT)
  expect(picker.chosen()).toBe('all')
  await picker.type(LEFT)
  expect(picker.chosen()).toBe('web')
  picker.close()
})

test('every way of changing project works from an empty list', async () => {
  const picker = await open()
  await picker.type(CTRL_F, CTRL_F, LEFT)
  expect(picker.chosen()).toBe('web')
  expect(picker.text()).toContain('No sessions match these filters')
  await picker.type(LEFT)
  expect(picker.chosen()).toBe('api')
  expect(picker.text()).toContain('other')
  await picker.type(RIGHT, '\t')
  expect(picker.chosen()).toBe('all')
  await picker.type(LEFT, CTRL_G)
  expect(picker.text()).toContain('Filters')
  picker.close()
})

test('a project key during a pending search acts once, on the result', async () => {
  const picker = await open({ searchSettleMs: 5000 })
  await picker.type('needle')
  expect(picker.text()).toContain('Searching…')
  await picker.type(RIGHT)
  expect(picker.chosen()).toBe('api')
  expect(picker.screen()[0]).toContain('api · 1 session')
  picker.close()
})

test('tab and the sidebar show the same scope', async () => {
  const picker = await open()
  await picker.type('\u001b[B', '\t')
  expect(picker.chosen()).toBe('web')
  await picker.type('\t')
  expect(picker.chosen()).toBe('all')
  picker.close()
})

test('the line moves two rows a time, by key and by action, and is remembered', async () => {
  const store = memory()
  const picker = await open({ layoutStore: store })
  const start = picker.rule()
  await picker.type(CTRL_DOWN, CTRL_DOWN)
  expect(picker.rule()).toBe(start + 4)
  await picker.type(CTRL_UP)
  expect(picker.rule()).toBe(start + 2)
  await picker.type(...action('Taller list'))
  expect(picker.rule()).toBe(start + 4)
  await picker.type(...action('Shorter list'))
  expect(picker.rule()).toBe(start + 2)
  picker.close()
  const again = await open({ layoutStore: store })
  expect(again.rule()).toBe(start + 2)
  again.close()
})

test('keys pressed faster than the screen draws all count', async () => {
  const picker = await open()
  const start = picker.rule()
  await Promise.all([picker.type(CTRL_DOWN), picker.type(CTRL_DOWN), picker.type(CTRL_DOWN)])
  expect(picker.rule()).toBe(start + 6)
  picker.close()
})

test('without a preview there is no line to move', async () => {
  const store = memory()
  const picker = await open({ layoutStore: store }, 100, 12)
  await picker.type(CTRL_DOWN)
  expect(store.saved).toEqual([])
  await picker.type(CTRL_K, 'Taller list')
  expect(picker.text()).toContain('There is no preview below the list')
  picker.close()
})

test('the header names a project the way the sidebar does', async () => {
  db.upsertHydrated({
    ref: { uid: 'claude:9', client: 'claude', nativeId: '9', cwd: '/old/web', gitBranch: 'main', title: 'other web', startedAt: 1, endedAt: NOW - 9000, turns: 1, parentNativeId: null, tier: 'resume', origin: 'manifest', sourcePaths: [], fingerprint: 'x' },
    prompts: [], prose: [], files: [], truncated: false,
  })
  const picker = await open()
  await picker.type(LEFT)
  expect(picker.screen()[0]).toContain('old/web · 1 session')
  picker.close()
})

test('the project column leaves only when the list is narrowed to a project', async () => {
  const picker = await open()
  const row = () => picker.screen().find(line => /codex .*other/u.test(line))!
  await picker.type('other')
  expect(row()).toMatch(/codex +api +other/u)
  await picker.type(RIGHT)
  expect(row()).toMatch(/codex +other/u)
  picker.close()
})

test('hidden projects leave the header and the keys', async () => {
  const picker = await open()
  await picker.type(...action('Hide projects'))
  expect(picker.text()).not.toContain('PROJECTS')
  await picker.type(RIGHT)
  expect(picker.screen()[0]).toContain('api · 2 sessions')
  expect(picker.text()).not.toMatch(/all 3/u)
  await picker.type(...action('Show projects'))
  expect(picker.chosen()).toBe('api')
  picker.close()
})

test('a hidden preview gives its rows to the list and its warning to the header', async () => {
  const picker = await open()
  expect(picker.screen()[0]).not.toContain('No adapter available')
  await picker.type(...action('Hide preview'))
  expect(picker.text()).not.toContain('claude · api · main')
  expect(picker.screen()[0]).toContain('No adapter available')
  await picker.type(...action('Show preview'))
  expect(picker.text()).toContain('claude · api · main')
  picker.close()
})

test('the figures go and come back with ctrl+s', async () => {
  const picker = await open()
  expect(picker.text()).toContain('FILES EDITED')
  await picker.type(CTRL_S)
  expect(picker.text()).not.toContain('FILES EDITED')
  expect(picker.text()).toContain('PROJECTS')
  await picker.type(...action('Show figures'))
  expect(picker.text()).toContain('FILES EDITED')
  picker.close()
})

test('a refresh keeps the layout', async () => {
  let state: PickerRestore | undefined
  const picker = await open({ onReindex: () => {}, onStateChange: value => { state = value } })
  await picker.type(CTRL_S, CTRL_DOWN, CTRL_R)
  picker.close()
  expect(state?.layout?.stats).toBe(false)
  expect(state?.layout?.listShare).toBeGreaterThan(0)
  const again = await open({ initialState: state })
  expect(again.text()).not.toContain('SESSIONS')
  again.close()
})

test('a layout that cannot be saved still applies, and says so each time', async () => {
  const picker = await open({ layoutStore: { load: () => DEFAULT_LAYOUT, save: async () => { throw new Error('read-only') } } })
  await picker.type(CTRL_S)
  expect(picker.text()).not.toContain('FILES EDITED')
  expect(picker.text()).toContain('Could not save the layout')
  await picker.type(CTRL_S)
  expect(picker.text()).toContain('Could not save the layout')
  expect(picker.text()).toContain('FILES EDITED')
  picker.close()
})

test('shift moves the line too, for terminals that keep ctrl with the arrows', async () => {
  const picker = await open()
  const before = picker.rule()
  await picker.type('\u001b[1;2B')
  expect(picker.rule()).toBeGreaterThan(before)
  picker.close()
})

test('every step to another project counts while a search is still waiting', async () => {
  const picker = await open({ searchSettleMs: 10_000 })
  await picker.type('needle')
  const start = picker.chosen()
  await picker.type(RIGHT + RIGHT, LEFT)
  const back = await open({ searchSettleMs: 10_000 })
  await back.type(RIGHT)
  expect(picker.chosen()).not.toBe(start)
  expect(picker.chosen()).toBe(back.chosen())
  picker.close(); back.close()
})

test('dialogs keep the arrow keys to themselves', async () => {
  const store = memory()
  const picker = await open({ layoutStore: store })
  await picker.type(CTRL_K, RIGHT, CTRL_DOWN, '\u001b')
  await new Promise(resolve => setTimeout(resolve, 60))
  expect(picker.chosen()).toBe('all')
  expect(store.saved).toEqual([])
  picker.close()
})

for (const [columns, rows] of [[224, 58], [80, 34]] as const) {
  test(`at ${columns} by ${rows} the launch line stands clear of the cards and starts at their edge`, async () => {
    // Enough files to fill the card down to its last row.
    db.upsertHydrated({
      ref: { uid: 'claude:1', client: 'claude', nativeId: '1', cwd: '/w/api', gitBranch: 'main', title: 'needle one', startedAt: 1, endedAt: NOW, turns: 1, parentNativeId: null, tier: 'resume', origin: 'manifest', sourcePaths: [], fingerprint: 'y' },
      prompts: [], prose: [], files: Array.from({ length: 80 }, (_, i) => `/w/api/src/part-${i}.ts`), truncated: false,
    })
    const picker = await open({}, columns, rows)
    // With sixteen colors the parts are set apart by lines instead of backgrounds.
    const screen = picker.screen().map(line => line.replace(/[│─]/gu, ' '))
    const at = screen.findLastIndex(line => /Choose launcher|Resume session|No adapter|available/u.test(line))
    expect(at).toBeGreaterThan(0)
    const above = screen.slice(0, at).findLastIndex(line => line.trim())
    // A spacious card has an empty row of its own at the bottom.
    expect(at - above - 1).toBe(columns === 224 ? 2 : 1)
    expect(screen[at + 1]!.trim()).toBe('')
    const line = screen[at]!
    const start = line.length - line.trimStart().length
    const keys = screen.at(-1)!
    // Beside the sidebar the cards begin where the list's edge is; otherwise the keys show the edge.
    const edge = columns === 224 ? screen.find(row => row.includes('AGE'))!.indexOf('AGE') - 2 : keys.length - keys.trimStart().length
    expect(start).toBe(edge)
    picker.close()
  })

  test(`at ${columns} by ${rows} an empty list says so where the list's own text starts`, async () => {
    const picker = await open({}, columns, rows)
    const heads = picker.screen()
    const row = heads.findIndex(line => line.includes('AGE'))
    const column = heads[row]!.indexOf('AGE')
    await picker.type('zzqqx')
    const at = picker.screen().findIndex(line => line.includes('Nothing came up'))
    expect(at).toBe(row)
    expect(picker.screen()[at]!.indexOf('Nothing came up')).toBe(column)
    picker.close()
  })
}
