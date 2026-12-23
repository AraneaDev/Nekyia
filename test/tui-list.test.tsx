import { expect, test } from 'bun:test'
import React, { act, useEffect } from 'react'
import { homedir } from 'node:os'
import { renderToString, Text } from 'ink'
import { render } from 'ink-testing-library'
import { DEFAULT_CONFIG } from '../src/config'
import { IndexDb } from '../src/core/db'
import type { Row } from '../src/core/query'
import {
  clientColor,
  ageEmphasis,
  railThumb,
  DefaultListRow,
  List,
  matchSpans,
  projectColor,
  tableColumns,
  type ListRowProps,
} from '../src/tui/List'
import { accent, quiet } from '../src/tui/theme'
import { boundedDisplayText, type DisplayWork } from '../src/tui/text'
import { useSessions, type SessionsState } from '../src/tui/useSessions'
import type { SessionRef } from '../src/types'

const NOW = 1_800_000_000_000

function withAct(action: () => void): void {
  const environment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
  const previous = environment.IS_REACT_ACT_ENVIRONMENT
  environment.IS_REACT_ACT_ENVIRONMENT = true
  try {
    act(action)
  } finally {
    if (previous === undefined) delete environment.IS_REACT_ACT_ENVIRONMENT
    else environment.IS_REACT_ACT_ENVIRONMENT = previous
  }
}

function row(i: number): Row {
  return {
    uid: `claude:${i}`, client: 'claude', nativeId: String(i), cwd: '/home/dev/work/proj',
    gitBranch: 'main', title: `session ${i}`, startedAt: 0, endedAt: NOW,
    turns: 1, parentNativeId: null, tier: 'resume', origin: 'manifest',
    missing: false, score: 0, collapsed: 0,
  }
}

function seed(db: IndexDb, over: Partial<SessionRef>): void {
  const ref: SessionRef = {
    ...row(0),
    sourcePaths: [],
    fingerprint: 'f',
    ...over,
  }
  db.upsertRef(ref)
  db.upsertDoc({ ref, prompts: [], prose: [], files: [], truncated: false })
}

/** The drawn lines, without terminal styling. */
function drawn(rows: Row[], props: Partial<React.ComponentProps<typeof List>> = {}): string[] {
  const columns = props.columns ?? 92
  return renderToString(<List rows={rows} selected={0} height={20} now={NOW} {...props} columns={columns} />, { columns })
    .split('\n').map(line => Bun.stripANSI(line))
}

test('a session is one line: age, client, project, title', () => {
  const rows = [row(0), { ...row(1), cwd: '/w/other', client: 'codex', endedAt: NOW - 22 * 60_000, title: 'retry budget' }]
  expect(drawn(rows, { selected: 1 }).map(line => line.trimEnd())).toEqual([
    '  AGE  CLIENT    PROJECT        SESSION', '  now  claude    proj           session 0', '▌ 22m  codex     other          retry budget',
  ])
})

test('the project column goes only when the list is narrowed to one directory', () => {
  expect(drawn([row(0), row(1)], { narrowed: true })[1]!.trimEnd()).toBe('▌ now  claude    session 0')
  expect(drawn([row(0), row(1)])[1]).toContain('claude    proj ')
  expect(drawn([row(0), { ...row(1), cwd: '/elsewhere/proj' }], { narrowed: true })[1]).toContain('claude    proj ')
})

test('two columns stay empty at the end, whatever is in the row', () => {
  const rows = [
    { ...row(0), title: '海'.repeat(200) }, { ...row(1), title: 'y'.repeat(400), cwd: '/w/海海海海海海海海海', collapsed: 12 },
    { ...row(2), title: '👩‍👩‍👧'.repeat(90), client: '海海海海海海海' }, { ...row(3), title: null },
  ]
  for (const columns of [44, 60, 150]) for (let selected = 0; selected < rows.length; selected++) {
    for (const line of drawn(rows, { columns, selected, bookmarks: new Set(['claude:1']) })) {
      expect(Bun.stringWidth(line.trimEnd())).toBeLessThanOrEqual(columns - 2)
    }
  }
  const marked = drawn(rows, { columns: 60, bookmarks: new Set(['claude:1']) })[2]!
  expect(marked.trimEnd()).toEndWith('… ★  +12')
})

test('a session without a title says so and is never a match', () => {
  const styles = new Map<string, Record<string, unknown>>()
  /** Walks what the row returns, because a rendered test frame carries no colour. */
  const walk = (node: React.ReactNode): void => React.Children.forEach(node, child => {
    if (!React.isValidElement(child)) return
    const props = child.props as Record<string, unknown> & { children?: React.ReactNode }
    if (typeof props.children === 'string') styles.set(props.children, props)
    walk(props.children)
  })
  for (const title of [null, '']) {
    styles.clear()
    walk(DefaultListRow({ row: { ...row(0), title }, index: 0, active: false, now: NOW, columns: 92, query: 'prompt', onThumb: false, layout: tableColumns(92, true) }))
    expect(styles.get('no prompt recorded')).toMatchObject(quiet)
    expect([...styles.values()].some(style => style.backgroundColor === accent)).toBe(false)
  }
})

test('the thumb shows only when there is more than fits, headings included', () => {
  const rows = Array.from({ length: 30 }, (_, i) => row(i))
  expect(drawn(rows.slice(0, 5)).join('')).not.toContain('┃')
  const top = drawn(rows, { height: 10 })
  expect(top).toHaveLength(10)
  expect(top[0]).toStartWith('  AGE')
  expect(top[1]).toStartWith('▌ now')
  expect(top[2]).toStartWith('┃')
  const end = drawn(rows, { height: 10, selected: 29 })
  expect(end.at(-1)).toStartWith('▌')
  expect(end.at(-2)).toStartWith('┃')
})

test('the list mounts only O(height) row components for a large corpus', () => {
  const rows = Array.from({ length: 10_000 }, (_, i) => row(i))
  let renderedRows = 0
  function CountingRow(props: ListRowProps) {
    renderedRows++
    return <Text>{props.row.title}</Text>
  }
  const view = render(
    <List rows={rows} selected={5_000} height={7} now={NOW} rowComponent={CountingRow} />,
  )
  expect(renderedRows).toBe(6)
  expect(view.lastFrame()).toContain('session 5000')
  view.unmount()
})

test('the selected row, collapsed count and client color render', () => {
  const rows = [
    row(0),
    { ...row(1), client: 'codex', tier: 'search' as const, collapsed: 4 },
  ]
  const { lastFrame, unmount } = render(<List rows={rows} selected={1} height={2} now={NOW} />)
  const frame = lastFrame()!
  // Selection is marked in the gutter; a search-tier client is dimmed rather than given a glyph of its own.
  expect(frame).toContain('▌ now  codex')
  expect(frame.split('\n')[0]).toMatch(/^ {2}now {2}claude/)
  expect(frame).toContain('+4')
  expect(clientColor('codex')).not.toBe(clientColor('claude'))
  expect(clientColor('unknown')).toBe('white')
  expect(frame.split('\n')).toHaveLength(2)
  unmount()

  const active: number[] = []
  function InspectingRow(props: ListRowProps) {
    if (props.active) active.push(props.index)
    return <Text>{props.row.title}</Text>
  }
  const inspected = render(
    <List rows={rows} selected={1} height={5} now={NOW} rowComponent={InspectingRow} />,
  )
  expect(active).toEqual([1])
  inspected.unmount()
})

test('empty lists render nothing and an out-of-range selection is clamped', () => {
  const empty = render(<List rows={[]} selected={10} height={5} now={NOW} />)
  expect(empty.lastFrame()).toBe('')
  empty.unmount()

  const bounded = render(<List rows={[row(0), row(1)]} selected={99} height={2} now={NOW} />)
  expect(bounded.lastFrame()?.split('\n')).toHaveLength(2)
  expect(bounded.lastFrame()?.split('\n')[1]).toStartWith('▌')
  bounded.unmount()
})

test('long Unicode titles stay on one terminal row and respect terminal width', () => {
  const rows = [{ ...row(0), title: '🧪界'.repeat(200) }]
  const frame = renderToString(<List rows={rows} selected={0} height={1} now={NOW} />, { columns: 40 })
  expect(frame.split('\n')).toHaveLength(1)
  expect(Bun.stringWidth(frame)).toBeLessThanOrEqual(40)
})

test('terminal controls in display fields cannot escape the virtualized row', () => {
  const rows = [{ ...row(0), cwd: '/root/bad\nproject', title: 'hello\n\u001b[31mred' }]
  const frame = renderToString(<List rows={rows} selected={0} height={1} now={NOW} />, { columns: 80 })
  expect(frame.split('\n')).toHaveLength(1)
  expect(frame).not.toContain('\u001b')
})

test('huge titles are bounded before grapheme and terminal-width processing', () => {
  const huge = `title start ${'x'.repeat(25 * 1024 * 1024)} unreachable end`
  const work: DisplayWork = { sampledCodeUnits: 0, graphemes: 0 }
  const title = boundedDisplayText(huge, 60, work)

  expect(work.sampledCodeUnits).toBeLessThanOrEqual(60 * 8 + 8)
  expect(work.graphemes).toBeLessThanOrEqual(60)
  expect(title).toStartWith('title start ')
  expect(title).not.toContain('unreachable end')
  expect(Bun.stringWidth(title)).toBeLessThanOrEqual(60)

  const frame = renderToString(
    <List rows={[{ ...row(0), title: huge }]} selected={0} height={1} now={NOW} />,
    { columns: 80 },
  )
  expect(frame).toContain('title start ')
  expect(frame).not.toContain('unreachable end')
  expect(Bun.stringWidth(frame)).toBeLessThanOrEqual(80)
})

test('oversized client and cwd fields are bounded before Ink sees them', () => {
  const hugeClient = `codexxxxx${'c'.repeat(1024 * 1024)} client tail`
  const hugeCwd = `project-start-${'p'.repeat(1024 * 1024)}-project-tail`
  const frame = renderToString(
    <List
      rows={[{ ...row(0), client: hugeClient, cwd: hugeCwd, title: 'safe title' }, row(1)]}
      selected={0}
      height={1}
      now={NOW}
      columns={80}
    />,
    { columns: 80 },
  )

  expect(frame).toContain('codexxxxx')
  expect(frame).toContain('…')
  expect(frame).toContain('safe title')
  expect(Bun.stringWidth(frame)).toBeLessThanOrEqual(80)
})

test('bidi formatting controls are stripped from every untrusted display field', () => {
  const bidi = '\u061c\u200e\u200f\u202a\u202b\u202c\u202d\u202e\u2066\u2067\u2068\u2069\u206a\u206f'
  const unsafe = {
    ...row(0),
    client: `co\u202edex`,
    cwd: `/root/pro\u2066ject\u2069`,
    title: `alpha${bidi}omega`,
  }
  const frame = renderToString(<List rows={[unsafe, row(1)]} selected={0} height={1} now={NOW} />, { columns: 80 })

  for (const control of bidi) expect(frame).not.toContain(control)
  expect(frame).toContain('codex')
  expect(frame).toContain('project')
  expect(frame).toContain('alphaomega')
  expect(frame.indexOf('codex')).toBeLessThan(frame.indexOf('project'))
  expect(frame.indexOf('project')).toBeLessThan(frame.indexOf('alphaomega'))
})

test('useSessions composes text, scope and client filters and resets selection', () => {
  const db = IndexDb.open(':memory:')
  seed(db, { uid: 'claude:one', nativeId: 'one', title: 'needle', cwd: '/home/dev/work/proj' })
  seed(db, { uid: 'codex:two', client: 'codex', nativeId: 'two', title: 'needle', cwd: '/else' })
  seed(db, { uid: 'claude:three', nativeId: 'three', title: 'other', cwd: '/home/dev/work/proj' })

  let state: SessionsState | undefined
  function Harness() {
    const current = useSessions(db, DEFAULT_CONFIG, '/home/dev/work/proj')
    useEffect(() => { state = current })
    return null
  }
  const view = render(<Harness />)
  expect(state?.rows.slice(0, state.own).map((item) => item.uid).sort()).toEqual(['claude:one', 'claude:three'])
  // The rest follows it, and can be selected.
  expect(state?.rows.slice(state.own).map((item) => item.uid)).toEqual(['codex:two'])

  withAct(() => state?.setSelected(1))
  withAct(() => state?.setText('needle'))
  expect(state?.selected).toBe(0)
  expect(state?.rows.map((item) => item.uid)).toEqual(['claude:one'])

  withAct(() => state?.setScope(null))
  withAct(() => state?.setClient('codex'))
  expect(state?.selected).toBe(0)
  expect(state?.rows.map((item) => item.uid)).toEqual(['codex:two'])

  // Tab narrows to the project of the row under the cursor, not to a fixed
  // directory, so it follows what is on screen.
  withAct(() => state?.toggleScope())
  expect(state?.scope).toBe('/else')
  expect(state?.rows.map((item) => item.uid)).toEqual(['codex:two'])

  // Pressing it again widens back to the whole index.
  withAct(() => state?.toggleScope())
  expect(state?.scope).toBeNull()
  view.unmount()
  db.close()
})

function mountSessions(db: IndexDb, cwd: string, cfg = DEFAULT_CONFIG) {
  let state: SessionsState | undefined
  function Harness() {
    const current = useSessions(db, cfg, cwd)
    useEffect(() => { state = current })
    return null
  }
  const view = render(<Harness />)
  return { view, read: () => state! }
}

test('the client cycle holds only clients the index has, and always offers all of them', () => {
  const db = IndexDb.open(':memory:')
  seed(db, { uid: 'opencode:one', client: 'opencode', nativeId: 'one', cwd: '/home/dev/work/proj' })
  seed(db, { uid: 'claude:one', nativeId: 'one', cwd: '/home/dev/work/proj' })

  const { view, read } = mountSessions(db, '/home/dev/work/proj')
  // No entry for the built-in clients this machine has never used: every step
  // lands on a filter that has something behind it.
  expect(read().clientCycle).toEqual([undefined, 'claude', 'opencode'])

  const seen: (string | undefined)[] = []
  for (let press = 0; press < 4; press++) {
    withAct(() => read().cycleClient())
    seen.push(read().client)
  }
  // Undefined leads, so the way back to an unfiltered list is always one more
  // press rather than a filter you cannot get out of.
  expect(seen).toEqual(['claude', 'opencode', undefined, 'claude'])
  expect(read().rows.map((item) => item.uid)).toEqual(['claude:one'])

  view.unmount()
  db.close()
})

test('a hidden client is left out of the cycle it could only ever show nothing for', () => {
  const db = IndexDb.open(':memory:')
  seed(db, { uid: 'claude:one', nativeId: 'one', cwd: '/home/dev/work/proj' })
  seed(db, { uid: 'codex:one', client: 'codex', nativeId: 'one', cwd: '/home/dev/work/proj' })

  const cfg = { ...DEFAULT_CONFIG, hiddenClients: ['codex'] }
  const { view, read } = mountSessions(db, '/home/dev/work/proj', cfg)
  expect(read().clientCycle).toEqual([undefined, 'claude'])
  view.unmount()
  db.close()
})

test('an index with nothing in it still cycles instead of getting stuck', () => {
  const db = IndexDb.open(':memory:')
  const { view, read } = mountSessions(db, '/home/dev/work/proj')
  expect(read().clientCycle).toEqual([undefined])
  withAct(() => read().cycleClient())
  expect(read().client).toBeUndefined()
  expect(read().rows).toEqual([])
  view.unmount()
  db.close()
})

test('a client filter the cycle no longer holds steps back to all clients', () => {
  const db = IndexDb.open(':memory:')
  seed(db, { uid: 'claude:one', nativeId: 'one', cwd: '/home/dev/work/proj' })
  const { view, read } = mountSessions(db, '/home/dev/work/proj')
  // The state a filter is left in when the sessions behind it are removed.
  withAct(() => read().setClient('codex'))
  expect(read().rows).toEqual([])
  withAct(() => read().cycleClient())
  expect(read().client).toBeUndefined()
  expect(read().rows.map((item) => item.uid)).toEqual(['claude:one'])
  view.unmount()
  db.close()
})

test('the picker opens scoped to a project it has sessions for', () => {
  const db = IndexDb.open(':memory:')
  seed(db, { uid: 'claude:one', nativeId: 'one', cwd: '/home/dev/work/proj' })
  seed(db, { uid: 'claude:two', nativeId: 'two', cwd: '/elsewhere' })
  const { view, read } = mountSessions(db, '/home/dev/work/proj')
  expect(read().scope).toBe('/home/dev/work/proj')
  expect(read().rows.slice(0, read().own).map((item) => item.uid)).toEqual(['claude:one'])
  view.unmount()
  db.close()
})

test('a subdirectory of a project it has sessions for opens scoped as well', () => {
  const db = IndexDb.open(':memory:')
  seed(db, { uid: 'claude:one', nativeId: 'one', cwd: '/home/dev/work/proj/src/deep' })
  const { view, read } = mountSessions(db, '/home/dev/work/proj')
  expect(read().scope).toBe('/home/dev/work/proj')
  expect(read().rows.map((item) => item.uid)).toEqual(['claude:one'])
  view.unmount()
  db.close()
})

test('the home directory opens on the whole index, sessions of its own or not', () => {
  const db = IndexDb.open(':memory:')
  const home = homedir()
  seed(db, { uid: 'claude:home', nativeId: 'home', cwd: home })
  seed(db, { uid: 'claude:proj', nativeId: 'proj', cwd: '/home/dev/work/proj' })
  // Scoping here would hide every project under it, and the home directory is
  // where the fewest sessions are actually worked on.
  const { view, read } = mountSessions(db, home)
  expect(read().scope).toBeNull()
  expect(read().rows.map((item) => item.uid).sort()).toEqual(['claude:home', 'claude:proj'])
  view.unmount()
  db.close()
})

test('a filesystem root opens on the whole index rather than on everything below it', () => {
  const db = IndexDb.open(':memory:')
  seed(db, { uid: 'claude:one', nativeId: 'one', cwd: '/home/dev/work/proj' })
  // Every session is under "/", so only the root rule can widen this one.
  const { view, read } = mountSessions(db, '/')
  expect(read().scope).toBeNull()
  view.unmount()

  // A Windows-shaped root reaches a POSIX build through a config or a test, and
  // is recognised rather than treated as an ordinary directory.
  const drive = mountSessions(db, 'C:\\')
  expect(drive.read().scope).toBeNull()
  drive.view.unmount()
  db.close()
})

test('a directory with nothing indexed under it opens on the whole index', () => {
  const db = IndexDb.open(':memory:')
  seed(db, { uid: 'claude:one', nativeId: 'one', cwd: '/home/dev/work/proj' })
  // A fresh clone, or a project that has never been indexed: an empty picker is
  // never the useful answer.
  const { view, read } = mountSessions(db, '/root/unindexed')
  expect(read().scope).toBeNull()
  expect(read().rows.map((item) => item.uid)).toEqual(['claude:one'])

  // Tab still narrows from there, to the project of the row under the cursor.
  withAct(() => read().toggleScope())
  expect(read().scope).toBe('/home/dev/work/proj')
  view.unmount()
  db.close()
})

test('a directory whose only sessions are hidden opens on the whole index', () => {
  const db = IndexDb.open(':memory:')
  seed(db, { uid: 'codex:one', client: 'codex', nativeId: 'one', cwd: '/home/dev/work/proj' })
  seed(db, { uid: 'claude:one', nativeId: 'one', cwd: '/elsewhere' })
  // The starting scope is decided by the query the list runs, so a directory
  // whose rows are all filtered out counts as having nothing indexed under it.
  const cfg = { ...DEFAULT_CONFIG, hiddenClients: ['codex'] }
  const { view, read } = mountSessions(db, '/home/dev/work/proj', cfg)
  expect(read().scope).toBeNull()
  view.unmount()
  db.close()
})

test('useSessions clamps selection after filtering and move is stable and empty-safe', () => {
  const db = IndexDb.open(':memory:')
  seed(db, { uid: 'claude:one', nativeId: 'one', title: 'one', cwd: '/home/dev/work/proj' })
  seed(db, { uid: 'claude:two', nativeId: 'two', title: 'two', cwd: '/home/dev/work/proj' })
  let state: SessionsState | undefined
  function Harness() {
    const current = useSessions(db, DEFAULT_CONFIG, '/home/dev/work/proj')
    useEffect(() => { state = current })
    return null
  }
  const view = render(<Harness />)
  const firstMove = state!.move
  const firstSetText = state!.setText
  const firstSetScope = state!.setScope
  const firstToggleScope = state!.toggleScope
  const firstSetClient = state!.setClient
  const firstSetSelected = state!.setSelected
  withAct(() => state?.setSelected(99))
  expect(state?.selected).toBe(1)
  withAct(() => state?.move(-1))
  expect(state?.selected).toBe(0)
  withAct(() => state?.setText('absent'))
  expect(state?.rows).toEqual([])
  withAct(() => state?.move(1))
  expect(state?.selected).toBe(0)
  expect(state?.move).toBe(firstMove)
  expect(state?.setText).toBe(firstSetText)
  expect(state?.setScope).toBe(firstSetScope)
  expect(state?.toggleScope).toBe(firstToggleScope)
  expect(state?.setClient).toBe(firstSetClient)
  expect(state?.setSelected).toBe(firstSetSelected)
  view.unmount()
  db.close()
})

test('equivalent config identities do not rerun the query', () => {
  const db = IndexDb.open(':memory:')
  seed(db, { uid: 'claude:one', nativeId: 'one', cwd: '/home/dev/work/proj' })
  const originalSearchRefs = db.searchRefs.bind(db)
  let sessionSelects = 0
  db.searchRefs = (() => {
    sessionSelects++
    return originalSearchRefs()
  }) as typeof db.searchRefs

  let rerender: (() => void) | undefined
  let rows: ReturnType<typeof useSessions>['rows'] | undefined
  function Harness() {
    const [, setTick] = React.useState(0)
    rerender = () => setTick((tick) => tick + 1)
    rows = useSessions(db, { ...DEFAULT_CONFIG, hiddenClients: [] }, '/home/dev/work/proj').rows
    return null
  }
  const view = render(<Harness />)
  expect(sessionSelects).toBe(1)
  const before = rows
  withAct(() => rerender?.())
  // The picker holds one snapshot for its lifetime, so counting reads of the
  // session table no longer tells us whether the query itself reran. A rerun
  // builds a fresh array, so identity is what actually discriminates here.
  expect(rows).toBe(before)
  expect(sessionSelects).toBe(1)
  view.unmount()
  db.close()
})

test('the columns fill the row exactly and leave the title a readable width', () => {
  for (let columns = 80; columns <= 330; columns++) for (const longest of [3, 14, 40]) for (const project of [true, false]) {
    const { title, project: name, branch, activity, prompts, files, gap } = tableColumns(columns, project, longest)
    const words = [name, branch].reduce((sum, one) => sum + (one ? one + gap : 0), 0)
    const numbers = [activity, prompts, files].reduce((sum, one) => sum + (one ? one + gap + 1 : 0), 0)
    expect(17 + words + title + numbers + 2).toBe(columns)
    expect(title).toBeGreaterThanOrEqual(40)
  }
  expect(tableColumns(280, true, 40).project).toBe(28)
  // Narrow panes keep a readable floor rather than collapsing to nothing.
  for (const columns of [10, 0, Number.NaN]) expect(tableColumns(columns, true).title).toBe(8)
})

test('figures stand under their headings, and stay empty until they are counted', () => {
  const figures = new Map([['claude:0', { prompts: 40, asked: [], edited: ['a', 'b'], activity: [0.5, 1] }], ['claude:1', { prompts: 0, asked: [], edited: null, activity: [] }]])
  const [head, first, second, third] = drawn([row(0), row(1), row(2)], { columns: 160, figuresFor: () => figures, height: 9 }).map(line => line.trimEnd())
  expect(first!.indexOf('▃▆')).toBe(head!.indexOf('ACTIVITY'))
  expect(first!.indexOf('━━━━━━━━')).toBe(head!.indexOf('PROMPTS'))
  expect(first).toEndWith('40      2')
  expect(first).toHaveLength(head!.length)
  expect(second).toEndWith('0      -')
  expect(third).toEndWith('session 2')
})

test('sessions from elsewhere follow below a heading', () => {
  const lines = drawn([row(0), { ...row(1), cwd: '/w/other' }], { own: 1, narrowed: true, selected: 1 }).map(line => line.trimEnd())
  expect(lines.slice(1)).toEqual(['  now  claude    proj           session 0', '', '  RECENT ELSEWHERE', '▌ now  claude    other          session 1'])
})

test('a wide list renders titles past the old 92 column row', () => {
  const wide: Row = { ...row(0), title: 'y'.repeat(300) }
  const view = render(<List rows={[wide]} selected={0} height={2} now={NOW} columns={300} />)
  const rendered = view.lastFrame()!.split('\n').find((line) => line.includes('y'))!
  expect(rendered.length).toBeGreaterThan(92)
  view.unmount()
})

test('a match is split out of the title so it can be lit', () => {
  expect(matchSpans('fix the retry budget', 'retry')).toEqual(['fix the ', 'retry', ' budget'])
  // Case folds, because the query is typed and the title is not.
  expect(matchSpans('Fix the RETRY budget', 'retry')).toEqual(['Fix the ', 'RETRY', ' budget'])
  // Only the first occurrence: this shows the list reacting, not full markup.
  expect(matchSpans('retry the retry', 'retry')).toEqual(['', 'retry', ' the retry'])
  // No query, or no hit, leaves the title in one piece.
  expect(matchSpans('fix the retry budget', '')).toEqual(['fix the retry budget', '', ''])
  expect(matchSpans('fix the retry budget', '   ')).toEqual(['fix the retry budget', '', ''])
  expect(matchSpans('fix the retry budget', 'absent')).toEqual(['fix the retry budget', '', ''])
})

test('a title whose case does not fold one-to-one is still cut where the match is', () => {
  // 'İ' is one code unit and lowercases to two, so a search run over a
  // lowercased copy hands back offsets that no longer line up with the title.
  expect(matchSpans('İstanbul deploy retry', 'retry'))
    .toEqual(['İstanbul deploy ', 'retry', ''])
  // The same drift used to land mid-surrogate, splitting one emoji across two
  // Text nodes with different colours: two replacement glyphs, one column wide.
  expect(matchSpans('İ😀x', '😀')).toEqual(['İ', '😀', 'x'])
  // Whatever is cut out is exactly what was there: the three spans rebuild the
  // title, which is the property a drifting offset breaks.
  for (const [title, needle] of [
    ['İstanbul deploy retry', 'retry'], ['İ😀x', '😀'], ['ẞtraße retry', 'RETRY'],
  ] as [string, string][]) {
    expect(matchSpans(title, needle).join('')).toBe(title)
  }
  // A query full of regex metacharacters is matched as the text it is.
  expect(matchSpans('fix a.*b now', 'a.*b')).toEqual(['fix ', 'a.*b', ' now'])
  expect(matchSpans('fix aXXb now', 'a.*b')).toEqual(['fix aXXb now', '', ''])
})

test('age reads as a gradient from today to long ago', () => {
  const hour = 3_600_000
  expect(ageEmphasis(NOW - hour, NOW)).toEqual({ dim: false, bold: true })
  expect(ageEmphasis(NOW - 3 * 24 * hour, NOW)).toEqual({ dim: false, bold: false })
  expect(ageEmphasis(NOW - 30 * 24 * hour, NOW)).toEqual({ dim: true, bold: false })
  expect(ageEmphasis(Number.NaN, NOW)).toEqual({ dim: true, bold: false })
})

test('a project keeps one colour and never borrows the unknown-client white', () => {
  const first = projectColor('api-gateway')
  expect(first).toBeDefined()
  expect(projectColor('api-gateway')).toBe(first)
  expect(projectColor('billing-svc')).toBeDefined()
  // A missing project is left uncoloured rather than given a hue that means nothing.
  expect(projectColor('-')).toBeUndefined()
  expect(projectColor('')).toBeUndefined()
  for (const name of ['a', 'infra', 'web-console', 'search-svc', 'x'.repeat(40)]) {
    expect(projectColor(name)).not.toBe('white')
  }
})

test('the rail shows where the visible rows fall in the whole list', () => {
  // A list that fits has nothing to scroll, so the track is whole.
  expect(railThumb(0, 10, 10)).toEqual([0, 10])
  expect(railThumb(0, 10, 3)).toEqual([0, 10])

  // At the top the thumb starts at the top; at the bottom it ends at the bottom.
  expect(railThumb(0, 10, 100)[0]).toBe(0)
  expect(railThumb(90, 10, 100)[1]).toBe(10)

  // It never leaves the track, whatever it is asked.
  for (const [start, visible, total] of [
    [0, 1, 1000], [500, 20, 1000], [999, 20, 1000], [-5, 10, 100], [10_000, 10, 100],
  ] as const) {
    const [from, to] = railThumb(start, visible, total)
    expect(from).toBeGreaterThanOrEqual(0)
    expect(to).toBeLessThanOrEqual(visible)
    expect(to).toBeGreaterThan(from)
  }

  // A very long list still leaves a thumb you can see rather than a stray mark.
  const [from, to] = railThumb(0, 20, 5000)
  expect(to - from).toBeGreaterThanOrEqual(2)
  // Unless there is barely any track to put it in.
  expect(railThumb(0, 1, 5000)).toEqual([0, 1])
  expect(railThumb(0, 0, 100)).toEqual([0, 0])
})

test('picker restore follows UID and atomic filters retain query', async () => {
  const db=IndexDb.open(':memory:')
  seed(db,{uid:'claude:a',nativeId:'a',endedAt:NOW-1000,gitBranch:'main'})
  seed(db,{uid:'claude:b',nativeId:'b',endedAt:NOW,gitBranch:'other'})
  let state:SessionsState
  function Probe(){
    state=useSessions(db,DEFAULT_CONFIG,'/',undefined,NOW,{
      text:'',filters:{scope:null,client:null,time:{kind:'preset',preset:'all'},sort:'auto',bookmarkedOnly:false},
      selectedUid:'claude:a',selectedIndex:0,reader:null,
    })
    return <Text>{state.rows[state.selected]?.uid}</Text>
  }
  const view=render(<Probe />)
  await new Promise(resolve=>setTimeout(resolve,30))
  expect(view.lastFrame()).toContain('claude:a')
  withAct(()=>state!.applyFilters({...state!.filters,branch:'other'}))
  expect(state!.rows.map(item=>item.uid)).toEqual(['claude:b'])
  expect(state!.text).toBe('')
  view.unmount();db.close()
})

test('with a settle delay the field echoes at once and the search runs when typing pauses', async () => {
  const db = IndexDb.open(':memory:')
  seed(db, { uid: 'claude:one', nativeId: 'one', title: 'needle', cwd: '/p' })
  seed(db, { uid: 'claude:two', nativeId: 'two', title: 'haystack', cwd: '/p' })

  let state: SessionsState | undefined
  function Harness() {
    const current = useSessions(db, DEFAULT_CONFIG, '/', undefined, undefined, undefined, undefined, undefined, 40)
    useEffect(() => { state = current })
    return null
  }
  const view = render(<Harness />)
  expect(state?.rows).toHaveLength(2)

  withAct(() => state?.setText('needle'))
  // The field has the text; the rows still answer the previous one.
  expect(state?.text).toBe('needle')
  expect(state?.queryText).toBe('')
  expect(state?.pending).toBe(true)
  expect(state?.rows).toHaveLength(2)

  await new Promise((resolve) => setTimeout(resolve, 80))
  expect(state?.pending).toBe(false)
  expect(state?.rows.map((row) => row.uid)).toEqual(['claude:one'])

  // settle() skips the wait.
  withAct(() => state?.setText('haystack'))
  expect(state?.pending).toBe(true)
  withAct(() => state?.settle())
  expect(state?.pending).toBe(false)
  expect(state?.rows.map((row) => row.uid)).toEqual(['claude:two'])

  // Emptying the field, or setting text as a whole, never waits.
  withAct(() => state?.setText(''))
  expect(state?.pending).toBe(false)
  expect(state?.rows).toHaveLength(2)
  withAct(() => state?.setText('needle', true))
  expect(state?.pending).toBe(false)
  expect(state?.rows.map((row) => row.uid)).toEqual(['claude:one'])
  view.unmount()
  db.close()
})
