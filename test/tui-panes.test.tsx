import { afterEach, beforeEach, expect, test } from 'bun:test'
import React from 'react'
import { render } from 'ink-testing-library'
import { DEFAULT_CONFIG } from '../src/config'
import { IndexDb } from '../src/core/db'
import { DEFAULT_LAYOUT, type LayoutState, type LayoutStore } from '../src/core/layout-state'
import { App, type AppProps } from '../src/tui/App'
import type { PickerRestore } from '../src/tui/state'

const NOW = 1_800_000_000_000
const [LEFT, RIGHT, CTRL_LEFT, CTRL_RIGHT] = ['\u001b[D', '\u001b[C', '\u001b[1;5D', '\u001b[1;5C']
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
    /** Where the rule between list and preview stands. */
    rule: () => screen()[5]!.lastIndexOf('│'),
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

test('the rule moves four columns a time, by key and by action, and is remembered', async () => {
  const store = memory()
  const picker = await open({ layoutStore: store })
  const start = picker.rule()
  await picker.type(CTRL_RIGHT, CTRL_RIGHT)
  expect(picker.rule()).toBe(start + 8)
  await picker.type(CTRL_LEFT)
  expect(picker.rule()).toBe(start + 4)
  await picker.type(...action('Widen list'))
  expect(picker.rule()).toBe(start + 8)
  await picker.type(...action('Narrow list'))
  expect(picker.rule()).toBe(start + 4)
  picker.close()
  const again = await open({ layoutStore: store })
  expect(again.rule()).toBe(start + 4)
  again.close()
})

test('keys pressed faster than the screen draws all count', async () => {
  const picker = await open()
  const start = picker.rule()
  await Promise.all([picker.type(CTRL_RIGHT), picker.type(CTRL_RIGHT), picker.type(CTRL_RIGHT)])
  expect(picker.rule()).toBe(start + 12)
  picker.close()
})

test('without a preview beside the list there is no rule to move', async () => {
  const store = memory()
  const picker = await open({ layoutStore: store }, 100)
  await picker.type(CTRL_RIGHT)
  expect(store.saved).toEqual([])
  await picker.type(CTRL_K, 'Widen list')
  expect(picker.text()).toContain('The preview is not beside the list')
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
  const row = () => picker.screen().find(line => line.includes('codex'))!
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

test('a hidden preview gives its width to the list and its warning to the header', async () => {
  const picker = await open()
  expect(picker.screen()[0]).not.toContain('No adapter available')
  await picker.type(...action('Hide preview'))
  expect(picker.text()).not.toContain('claude · api · main')
  expect(picker.screen()[0]).toContain('No adapter available')
  await picker.type(...action('Show preview'))
  expect(picker.text()).toContain('claude · api · main')
  picker.close()
})

test('stats start closed and trade places with the sidebar', async () => {
  const picker = await open()
  expect(picker.text()).not.toContain('Current results')
  await picker.type(CTRL_S)
  expect(picker.text()).toContain('Current results')
  expect(picker.text()).not.toContain('PROJECTS')
  expect(picker.screen()[1]).toMatch(/^ {2} all 3 +api 2 +web 1/u)
  await picker.type(CTRL_S)
  expect(picker.text()).not.toContain('Current results')
  expect(picker.text()).toContain('PROJECTS')
  picker.close()
})

test('a refresh keeps the layout', async () => {
  let state: PickerRestore | undefined
  const picker = await open({ onReindex: () => {}, onStateChange: value => { state = value } })
  await picker.type(CTRL_S, CTRL_RIGHT, CTRL_R)
  picker.close()
  expect(state?.layout?.stats).toBe(true)
  expect(state?.layout?.listShare).toBeGreaterThan(0)
  const again = await open({ initialState: state })
  expect(again.text()).toContain('Current results')
  again.close()
})

test('a layout that cannot be saved still applies, and says so once', async () => {
  const picker = await open({ layoutStore: { load: () => DEFAULT_LAYOUT, save: async () => { throw new Error('read-only') } } })
  await picker.type(CTRL_S)
  expect(picker.text()).toContain('Current results')
  expect(picker.text()).toContain('Could not save the layout')
  await picker.type(CTRL_S)
  expect(picker.text()).not.toContain('Could not save the layout')
  expect(picker.text()).not.toContain('Current results')
  picker.close()
})

test('dialogs keep the arrow keys to themselves', async () => {
  const store = memory()
  const picker = await open({ layoutStore: store })
  await picker.type(CTRL_K, RIGHT, CTRL_RIGHT, '\u001b')
  await new Promise(resolve => setTimeout(resolve, 60))
  expect(picker.chosen()).toBe('all')
  expect(store.saved).toEqual([])
  picker.close()
})
