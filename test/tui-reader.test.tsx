import { expect, test } from 'bun:test'
import React from 'react'
import { render } from 'ink-testing-library'
import { History, type HistoryProps } from '../src/tui/History'
import { readerLayout } from '../src/tui/layout'
import { anchorLine, hitRowsOf, buildHistoryLines, findHistory, litLine, promptRows, rail, readerTurns, rowText } from '../src/tui/reader-lines'
import type { RetainedTurn, SessionDetail } from '../src/core/session-detail'
import type { PickerRestore } from '../src/tui/state'

const tick = () => new Promise(resolve => setTimeout(resolve, 30))
const REPLY = `Three places change in **the gateway**:

- \`retry-budget.ts\` looks it up by tenant
- one test\tfixture needs a new key

\`\`\`ts
const budget = budgets.get(tenant)
\`\`\`

| place | why |
|---|---|
| router | passes the tenant along |
| test | builds a budget |

---

Done, and every tenant has a budget now.`
const talk = (count: number): RetainedTurn[] => Array.from({ length: count }, (_, at) => [
  { ordinal: at * 2, role: 'user', text: `question ${at + 1} about the budget` },
  { ordinal: at * 2 + 1, role: 'assistant', text: `${REPLY} Answer ${at + 1}.` },
]).flat()
const detailOf = (turns: RetainedTurn[]): SessionDetail => ({
  uid: 'claude:x', turns, recent: [], latestUser: null, latestReply: null, ordered: true, fileCount: 1, fileCountCapped: false,
  files: { recorded: true, atLeast: false, edited: 1, read: 0, unknown: 0, entries: [{ path: '/work/api/src/router.ts', state: 'edited' }] },
  prompts: { atLeast: false, total: turns.filter(turn => turn.role === 'user').length, lines: [] }, reasons: [],
})
const session = { uid: 'claude:x', client: 'claude', clientLabel: 'claude', cwd: '/work/api', gitBranch: 'main', endedAt: 1_000, title: 'per tenant budgets' }
const open = (props: Partial<HistoryProps> = {}) => {
  let position: PickerRestore['reader'] = null
  const view = render(<History detail={detailOf(talk(6))} session={session} now={61_000} rows={58} columns={227} onClose={() => {}}
    onPosition={value => { position = value }} {...props} />)
  return { view, position: () => position!, frame: () => view.lastFrame()! }
}

test('a reply is laid out: marks go, lists, code and tables stay readable', () => {
  const lines = buildHistoryLines(readerTurns(talk(1)).turns, 80, true)
  const rows = lines.map(rowText)
  expect(rows).toContain('Three places change in the gateway:')
  expect(rows).toContain('• retry-budget.ts looks it up by tenant')
  expect(rows).toContain('place  │ why')
  expect(rows).toContain('router │ passes the tenant along')
  expect(rows).toContain('─'.repeat(80))
  expect(lines.find(line => rowText(line).startsWith('const budget'))?.kind).toBe('code')
  expect(rows.join('\n')).not.toMatch(/\*\*|```|\|---/u)
})

test('every row can be scrolled onto, at every width, also where text was changed to show it', () => {
  const turns = readerTurns([...talk(2), { ordinal: 9, role: 'assistant', text: 'ab\u202ecd\u001b\r\n\r\n東京 **x** ``` a\tb\n\n\n```\n\n\tcode\n```\n' }]).turns
  for (const columns of [1, 3, 8, 21, 80]) for (const airy of [false, true]) {
    const lines = buildHistoryLines(turns, columns, airy)
    lines.forEach((line, index) => {
      expect(anchorLine(lines, { uid: 'x', ordinal: line.ordinal, offset: line.offset, fallbackLine: index })).toBe(index)
    })
  }
})

test('hits light up at their place in the source, across marks, tabs and line breaks', () => {
  const turns = readerTurns([{ ordinal: 3, role: 'assistant', text: 'see **the\tlong tenant** and `tenant` in a tenant' }]).turns
  const hits = findHistory(turns, 'tenant')
  expect(hits).toHaveLength(3)
  for (const columns of [12, 60]) {
    const lit = buildHistoryLines(turns, columns).flatMap(line => litLine(line, hits, hits[1]))
    expect(lit.filter(part => part.tone === 'found').map(part => part.text)).toEqual(['tenant', 'tenant'])
    expect(lit.filter(part => part.tone === 'hit').map(part => part.text)).toEqual(['tenant'])
  }
  // A hit over a line break lights both ends.
  const wrapped = findHistory(turns, 'long tenant')
  expect(buildHistoryLines(turns, 8).flatMap(line => litLine(line, wrapped, wrapped[0])).filter(part => part.tone === 'hit').map(part => part.text)).toEqual(['long', 'tenant'])
})

test('typed prompts are numbered, copies are shown once, and client text gets no number', () => {
  const { turns, aliases } = readerTurns([
    { ordinal: 1, role: 'user', text: 'start with the plan please' },
    { ordinal: 2, role: 'user', text: 'start with the plan please' },
    { ordinal: 3, role: 'assistant', text: 'fine' },
    { ordinal: 4, role: 'assistant', text: 'fine' },
    { ordinal: 5, role: 'user', text: '<task-notification>done</task-notification>' },
    { ordinal: 6, role: 'user', text: 'go on' },
  ])
  expect(turns.map(turn => [turn.ordinal, turn.number])).toEqual([[2, 1], [3, undefined], [5, undefined], [6, 2]])
  expect([...aliases]).toEqual([[1, 2], [4, 3]])
})

test('a prompt loses what the client wrote around it, and hits keep their place in the stored text', () => {
  const text = '<system-reminder>be brief</system-reminder>\nfix the tenant budget'
  const { turns } = readerTurns([{ ordinal: 1, role: 'user', text }])
  expect(turns[0]).toMatchObject({ text: 'fix the tenant budget', number: 1 })
  expect(findHistory(turns, 'tenant')[0]!.start).toBe(text.indexOf('tenant'))
  expect(findHistory(turns, 'brief')).toEqual([])
  expect(buildHistoryLines(turns, 40)[0]!.offset).toBe(text.indexOf('fix'))
})

test('the scrollbar shows the view and the hits, and always has a view', () => {
  expect(rail(4, 40, 0, [])).toEqual(['view', 'track', 'track', 'track'])
  expect(rail(8, 32, 24, [0, 29])).toEqual(['hit', 'track', 'track', 'track', 'track', 'track', 'view', 'hit'])
  // A view of one row would disappear behind a hit.
  expect(rail(4, 40, 0, [0, 39])).toEqual(['view', 'track', 'track', 'hit'])
  expect(rail(3, 2, 0, [])).toEqual(['view', 'view', 'view'])
  expect(rail(0, 5, 0, [1])).toEqual([])
})

test('panels go before the conversation gets too narrow to read', () => {
  expect(readerLayout(227, 58)).toMatchObject({ promptsWidth: 48, factsWidth: 46, textColumns: 120, roomy: true })
  expect(readerLayout(140, 40)).toMatchObject({ factsWidth: 0, titled: true })
  expect(readerLayout(140, 40).promptsWidth).toBeGreaterThan(20)
  expect(readerLayout(100, 40)).toMatchObject({ promptsWidth: 0, factsWidth: 0, bodyWidth: 100 })
  for (let columns = 1; columns < 260; columns += 7) for (let rows = 1; rows < 80; rows += 5) {
    const { promptsWidth, factsWidth, bodyWidth, margin, gap, textColumns } = readerLayout(columns, rows)
    expect(promptsWidth + factsWidth + bodyWidth + 2 * margin + (promptsWidth ? gap : 0) + (factsWidth ? gap : 0)).toBe(columns)
    expect(textColumns).toBeLessThanOrEqual(bodyWidth)
  }
})

test('the wide reader shows the prompts, the conversation, the session and its files', async () => {
  const { view, frame } = open({ launch: { text: 'enter resumes this session', problem: false, label: 'Resume' }, onResume: () => {} })
  await tick()
  for (const text of ['YOUR PROMPTS', 'per tenant budgets', 'question 6 about', 'SESSION', 'claude:x', 'FILES', 'src/router.ts', 'prompt 1 of 6', 'enter resumes this session', 'enter Resume']) expect(frame()).toContain(text)
  view.unmount()
})

test('no size makes a row wider or the screen taller than the terminal', async () => {
  for (const [columns, rows] of [[227, 58], [170, 24], [120, 18], [119, 40], [60, 14], [40, 8], [12, 5], [3, 2], [1, 1]] as const) {
    const { view, frame } = open({ columns, rows })
    await tick()
    const lines = frame().split('\n')
    expect(lines.length).toBeLessThanOrEqual(rows)
    expect(Math.max(...lines.map(line => Bun.stringWidth(line)))).toBeLessThanOrEqual(columns)
    view.unmount()
  }
})

test('left and right go from prompt to prompt, also where the end cannot scroll further', async () => {
  const { view, position, frame } = open()
  await tick()
  view.stdin.write('\u001b[C'); view.stdin.write('\u001b[C'); await tick()
  expect(position().anchor.ordinal).toBe(4)
  expect(frame()).toContain('prompt 3 of 6')
  view.stdin.write('\u001b[B'); view.stdin.write('\u001b[B'); view.stdin.write('\u001b[B'); view.stdin.write('\u001b[B'); view.stdin.write('\u001b[D'); await tick()
  expect(position().anchor).toMatchObject({ ordinal: 4, offset: -1 })
  for (let step = 0; step < 9; step++) view.stdin.write('\u001b[C')
  await tick()
  expect(frame()).toContain('prompt 6 of 6')
  view.stdin.write('\u001b[D'); await tick()
  expect(frame()).toContain('prompt 5 of 6')
  view.unmount()
})

test('enter resumes and ctrl+k opens the actions, but not while typing what to find', async () => {
  const done: string[] = []
  const { view } = open({ onResume: () => done.push('resume'), onActions: () => done.push('actions') })
  await tick()
  view.stdin.write('\u0006'); await tick()
  view.stdin.write('budget'); await tick()
  view.stdin.write('\r'); await tick()
  expect(done).toEqual([])
  view.stdin.write('\r'); view.stdin.write('\u000b'); await tick()
  expect(done).toEqual(['resume', 'actions'])
  view.unmount()
})

test('finding counts the hits per prompt', async () => {
  const turns = talk(3)
  turns[3]!.text = 'zebra and zebra'
  turns[4]!.text = 'a zebra'
  const { view, frame } = open({ detail: detailOf(turns) })
  await tick()
  view.stdin.write('\u0006'); await tick()
  view.stdin.write('zebra'); await tick()
  expect(frame()).toContain('hit 1 of 3')
  const listed = frame().split('\n').map(line => line.slice(0, 49))
  expect(listed.find(line => line.includes('question 2'))).toMatch(/ 2\s*$/u)
  expect(listed.find(line => line.includes('a zebra'))).toMatch(/ 1\s*$/u)
  expect(listed.find(line => line.includes('question 1'))).toMatch(/budget\s*$/u)
  view.unmount()
})

test('finding starts from where you are reading, and shows the whole prompt it is in', async () => {
  const { view, position, frame } = open()
  await tick()
  for (let step = 0; step < 3; step++) view.stdin.write('\u001b[C')
  await tick()
  view.stdin.write('\u0006'); await tick()
  view.stdin.write('question'); await tick()
  expect(frame()).toContain('hit 4 of 6')
  expect(position().anchor).toMatchObject({ ordinal: 6, offset: -1 })
  view.unmount()
})

test('a match in the title, which shows above the conversation, is not called missing', async () => {
  const { view, frame } = open({ evidence: { uid: 'claude:x', field: 'title', text: 'per tenant budgets', spans: [], anchor: null } as HistoryProps['evidence'] })
  await tick()
  expect(frame()).toContain('per tenant budgets')
  expect(frame()).not.toContain('unavailable')
  view.unmount()
})

test('what shows can be found, and what does not show cannot', () => {
  const { turns } = readerTurns([{ ordinal: 1, role: 'assistant', text: 'Change **the gateway** now, do **not** wait\n\n- first item\n- second item\n\n```typescript\nconst a = 1\n```\n\n| a | b |\n|--|--|\n| one | two |' }])
  for (const text of ['the gateway now', 'do not wait', 'second item', 'const a', 'one']) {
    const hits = findHistory(turns, text)
    expect([text, hits.length]).toEqual([text, 1])
    for (const columns of [14, 60]) {
      const lines = buildHistoryLines(turns, columns)
      const row = hitRowsOf(lines, hits)[0]!
      expect(litLine(lines[row]!, hits, hits[0]).some(part => part.tone === 'hit')).toBe(true)
      expect(lines.flatMap(line => litLine(line, hits, hits[0])).filter(part => part.tone === 'hit').map(part => part.text).join('').replaceAll(' ', '')).toBe(text.replaceAll(' ', ''))
    }
  }
  for (const text of ['typescript', '--', '**', '- second', 'one two']) expect([text, findHistory(turns, text)]).toEqual([text, []])
})

test('a long line is searched as one, also where it wraps', () => {
  const { turns } = readerTurns([{ ordinal: 1, role: 'assistant', text: `${'word '.repeat(300)}end ${'x'.repeat(1200)}y` }])
  expect(findHistory(turns, 'word word')).toHaveLength(150)
  expect(findHistory(turns, 'word end')).toHaveLength(1)
  expect(findHistory(turns, 'xy')).toHaveLength(1)
  // A mark that is left out where a row ends is no space either.
  const marked = readerTurns([{ ordinal: 1, role: 'assistant', text: `${'a'.repeat(512)}**b**` }]).turns
  expect(findHistory(marked, 'ab')).toHaveLength(1)
})

test('a history without separate turns lights its hits too', async () => {
  const { view, frame } = open({ detail: { ...detailOf([]), ordered: false, latestUser: 'find the tenant budget', latestReply: 'tenant is done' } })
  await tick()
  const lines = buildHistoryLines([{ ordinal: -1, role: 'user', text: 'the tenant', label: 'PROMPT TEXT' }], 40).map(line => ({ ...line, ordinal: null, legacyOrdinal: -1 }))
  expect(lines.flatMap(line => litLine(line, [{ ordinal: -1, start: 4, end: 10 }], undefined)).filter(part => part.tone === 'found')).toHaveLength(1)
  view.stdin.write('\u0006'); await tick(); view.stdin.write('tenant'); await tick()
  expect(frame()).toContain('hit 1 of 2')
  view.unmount()
})

test('a prompt stored three times shows once, and one that is only marks keeps its number', () => {
  const same = [0, 1, 2].map(ordinal => ({ ordinal, role: 'user', text: 'the same question again' }))
  expect(readerTurns(same).turns.map(turn => [turn.ordinal, turn.number])).toEqual([[2, 1]])
  const { turns } = readerTurns([{ ordinal: 1, role: 'user', text: '```\n```' }, { ordinal: 2, role: 'assistant', text: 'ok' }, { ordinal: 3, role: 'user', text: 'next' }])
  expect(promptRows(buildHistoryLines(turns, 40, true)).map(({ number }) => number)).toEqual([1, 2])
})

test('right stays where it is inside the last answer', async () => {
  const { view, position } = open({ rows: 14, columns: 80 })
  await tick()
  for (let step = 0; step < 5; step++) view.stdin.write('\u001b[C')
  view.stdin.write('\u001b[6~'); await tick()
  const before = position().anchor
  view.stdin.write('\u001b[C'); await tick()
  expect(position().anchor).toEqual(before)
  view.unmount()
})

test('vowels that are measured differently keep the panels in line', async () => {
  const text = 'ทำงาน น้ำ คำถาม'
  const { view, frame } = open({ detail: detailOf([{ ordinal: 1, role: 'user', text }, { ordinal: 2, role: 'assistant', text }]), columns: 170, rows: 24, session: { ...session, title: text } })
  await tick()
  expect(Math.max(...frame().split('\n').map(line => Bun.stringWidth(line)))).toBeLessThanOrEqual(170)
  expect(findHistory(readerTurns([{ ordinal: 1, role: 'assistant', text }]).turns, 'คำถาม')).toEqual([{ ordinal: 1, start: 10, end: 15 }])
  view.unmount()
})

test('every hit is found on the row that shows it, also with very many of them', () => {
  const turns = readerTurns([...talk(3), { ordinal: 20, role: 'assistant', text: 'eee eee eee eee\n'.repeat(12_000) }]).turns
  const lines = buildHistoryLines(turns, 30, true)
  const hits = findHistory(turns, 'e')
  const from = performance.now()
  const rows = hitRowsOf(lines, hits)
  expect(performance.now() - from).toBeLessThan(1000)
  hits.forEach((hit, index) => {
    if (index > 400 && index < hits.length - 50) return
    const line = lines[rows[index]!]!
    expect(line.ordinal).toBe(hit.ordinal)
    expect(line.offset).toBeLessThanOrEqual(hit.start)
  })
})

test('a large history lays out quickly', () => {
  const turns = readerTurns(Array.from({ length: 1000 }, (_, at) => ({ ordinal: at, role: at % 2 ? 'assistant' : 'user', text: `${at} ${'plain words that go on for a while '.repeat(28)}` }))).turns
  const from = performance.now()
  expect(promptRows(buildHistoryLines(turns, 110, true))).toHaveLength(500)
  expect(performance.now() - from).toBeLessThan(3000)
})

test('finding starts from where you are reading, also without separate turns', async () => {
  const latestUser = Array.from({ length: 60 }, (_, index) => `line ${index} tenant`).join('\n')
  const { view, frame } = open({ detail: { ...detailOf([]), ordered: false, latestUser, latestReply: 'done' }, rows: 20, columns: 80 })
  await tick()
  view.stdin.write('\u001b[6~'); await tick()
  view.stdin.write('\u001b[6~'); await tick()
  view.stdin.write('\u0006'); await tick(); view.stdin.write('tenant'); await tick()
  const at = Number(/hit (\d+) of 60/u.exec(frame())![1])
  expect(at).toBeGreaterThan(15)
  view.unmount()
})
