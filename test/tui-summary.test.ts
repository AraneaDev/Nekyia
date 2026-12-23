import { expect, test } from 'bun:test'
import type { MatchEvidence } from '../src/core/search-match'
import type { Row } from '../src/core/query'
import type { SessionDetail } from '../src/core/session-detail'
import { lineWidth, type RichLine } from '../src/tui/rich-text'
import { previewPane, shareLines } from '../src/tui/summary'

const NOW = 1_800_000_000_000
const row: Row = {
  uid: 'claude:a', client: 'claude', nativeId: 'a', cwd: '/work/api', gitBranch: 'main', title: 'Selected title',
  startedAt: 1, endedAt: NOW - 22 * 60_000, turns: 2, parentNativeId: null, tier: 'resume', origin: 'manifest',
  missing: false, score: 0, collapsed: 0,
}
const none: SessionDetail = {
  uid: row.uid, turns: [], latestUser: null, latestReply: null, ordered: true, fileCount: 0, fileCountCapped: false, reasons: [],
  files: { recorded: true, atLeast: false, edited: 0, read: 0, unknown: 0, entries: [] }, prompts: { atLeast: false, total: 0, lines: [] },
}
const entries = (...states: Array<['edited' | 'read' | 'unknown', string]>) => states.map(([state, path]) => ({ state, path }))
const prompts = (total: number) => ({ atLeast: false, total, lines: Array.from({ length: total }, (_, i) => ({ number: i + 1, text: `prompt ${i + 1}` })) })
const text = (lines: RichLine[]) => lines.map(line => line.map(part => part.text).join('').trimEnd())
const pane = (detail: Partial<SessionDetail>, size: Partial<Parameters<typeof previewPane>[3]> = {}, over: { row?: Partial<Row>; evidence?: MatchEvidence } = {}) =>
  previewPane({ ...row, ...over.row }, { ...none, ...detail }, over.evidence ?? null, { columns: 60, rows: 60, filesColumns: 0, now: NOW, ...size })
const lines = (n: number, word: string) => Array.from({ length: n }, (_, i) => `${word} ${i + 1}`).join('\n')

test('the sections come in a fixed order, a blank line apart', () => {
  expect(text(pane({
    latestUser: 'update the docs', latestReply: 'Done.\n- **one**\n- two',
    files: { recorded: true, atLeast: false, edited: 1, read: 1, unknown: 0, entries: entries(['edited', '/work/api/src/a.ts'], ['read', 'test/b.ts']) },
    prompts: prompts(2),
  }).talk)).toEqual([
    'Selected title', 'claude · api · main · 22m', '',
    'LAST REQUEST', 'update the docs', '',
    'LAST REPLY', 'Done.', '• one', '• two', '',
    'YOUR PROMPTS  2 in this session', '1  prompt 1', '2  prompt 2', '',
    'FILES  1 edited, 1 read', '● src/a.ts', '○ test/b.ts',
  ])
})

test('each part has its own limit and says what it left out', () => {
  const { talk } = pane({ latestUser: lines(20, 'ask'), latestReply: lines(30, 'answer') }, {}, { row: { title: 'long title '.repeat(40) } })
  const shown = text(talk)
  expect(shown[1]).toEndWith('…')
  expect(shown[2]).toStartWith('claude · ')
  expect(shown.slice(shown.indexOf('LAST REQUEST') + 1, shown.indexOf('LAST REPLY') - 1)).toEqual([...lines(5, 'ask').split('\n'), '… 15 more lines, ctrl+o opens the history'])
  expect(shown.slice(shown.indexOf('LAST REPLY') + 1)).toEqual([...lines(9, 'answer').split('\n'), '… 21 more lines, ctrl+o opens the history'])
})

test('the files heading claims only what the index knows', () => {
  const heading = (files: Partial<SessionDetail['files']>, fileCount: number | null = 5) =>
    text(pane({ fileCount, files: { ...none.files, entries: entries(['unknown', 'x']), ...files } }).talk).find(line => line.startsWith('FILES'))
  expect(heading({ edited: 4, read: 1 })).toBe('FILES  4 edited, 1 read')
  expect(heading({ edited: 4, read: 1, unknown: 2 })).toBe('FILES  4 edited, 1 read, 2 unknown')
  expect(heading({ edited: 2, unknown: 3, atLeast: true })).toBe('FILES  at least 2 edited, 3 unknown')
  expect(heading({ recorded: false, unknown: 5 })).toBe('FILES  5')
  expect(heading({ recorded: false, unknown: 5, atLeast: true })).toBe('FILES  at least 5')
  expect(heading({ entries: [] })).toBeUndefined()
  expect(heading({ recorded: false, entries: [] }, null)).toBe('FILES  not recorded')
})

test('files without a known fate have no marker, and long paths keep their end', () => {
  const found = entries(['unknown', '/work/api-old/' + 'deep/'.repeat(20) + 'end.ts'], ['unknown', '/work/api/plain.ts'])
  const shown = text(pane({ files: { ...none.files, recorded: false, unknown: 2, entries: found } }, { columns: 30 }).talk)
  expect(shown.at(-1)).toBe('  plain.ts')
  expect(shown.at(-2)).toMatch(/^ {2}….*deep\/end\.ts$/u)
})

test('files in their own column leave the conversation the whole height', () => {
  const files = { ...none.files, edited: 90, entries: entries(...Array.from({ length: 90 }, (_, i) => ['edited', `f${i}`] as ['edited', string])) }
  const both = pane({ latestReply: 'reply', files }, { filesColumns: 40, rows: 20 })
  expect(text(both.talk).join('\n')).not.toContain('FILES')
  expect(both.files).toHaveLength(20)
  expect(text(both.files).at(-1)).toBe('  +72 more')
  expect(pane({ files }, { rows: 20 }).files).toEqual([])
})

test('a short pane is shared, so nothing is pushed off by a long reply', () => {
  const files = { ...none.files, edited: 9, entries: entries(...Array.from({ length: 9 }, (_, i) => ['edited', `f${i}`] as ['edited', string])) }
  const detail = { latestUser: lines(9, 'ask'), latestReply: lines(40, 'answer'), files, prompts: prompts(9) }
  const shown = text(pane(detail, { rows: 12 }).talk)
  expect(shown.length).toBeLessThanOrEqual(12)
  for (const part of ['LAST REQUEST', 'ask 1', 'LAST REPLY', 'answer 1', 'FILES  9 edited', '● f0']) expect(shown.join('\n')).toContain(part)
  const tiny = text(pane(detail, { rows: 5 }).talk)
  expect(tiny).toHaveLength(5)
  expect(tiny.slice(2)).toEqual(['LAST REQUEST  ask 1…', 'LAST REPLY  answer 1…', 'FILES  9 edited'])
})

test('no size ever gives too many or too wide lines', () => {
  const detail = {
    latestUser: '海'.repeat(300), latestReply: '**' + 'x'.repeat(300) + '**\n| a | b |', prompts: prompts(40), reasons: ['truncated' as const],
    files: { ...none.files, edited: 30, entries: entries(...Array.from({ length: 30 }, (_, i) => ['edited', `海/${'y'.repeat(i * 5)}`] as ['edited', string])) },
  }
  const evidence: MatchEvidence = { uid: 'claude:child', field: 'reply', text: '海'.repeat(90) + 'hit', spans: [{ start: 90, end: 93 }], anchor: null }
  for (let rows = 0; rows <= 70; rows++) for (const columns of [1, 10, 28, 100]) for (const filesColumns of [0, 20]) {
    const both = pane(detail, { rows, columns, filesColumns }, { evidence, row: { title: '😀'.repeat(200) } })
    expect(both.talk.length).toBeLessThanOrEqual(rows)
    expect(both.files.length).toBeLessThanOrEqual(rows)
    for (const line of both.talk) expect(lineWidth(line)).toBeLessThanOrEqual(columns)
    for (const line of both.files) expect(lineWidth(line)).toBeLessThanOrEqual(filesColumns)
  }
})

test('your prompts show the newest, and only with room for more than one', () => {
  const shown = text(pane({ prompts: prompts(17) }, { rows: 12 }).talk)
  expect(shown.slice(3)).toEqual([
    'YOUR PROMPTS  17 in this session', '    … 10 earlier', ...Array.from({ length: 7 }, (_, i) => `${i + 11}  prompt ${i + 11}`),
  ])
  expect(text(pane({ prompts: { ...prompts(3), atLeast: true } }).talk)).toContain('YOUR PROMPTS  at least 3 in this session')
  expect(text(pane({ prompts: prompts(1) }).talk).join('\n')).not.toContain('YOUR PROMPTS')
  expect(text(pane({ prompts: prompts(9) }, { rows: 6 }).talk).join('\n')).not.toContain('YOUR PROMPTS')
})

test('incomplete and unordered sessions keep their honest labels', () => {
  const cut = text(pane({ latestUser: 'a', latestReply: 'b', reasons: ['reader-cap'] }).talk)
  expect(cut).toContain('LAST RETAINED REPLY')
  expect(cut[2]).toBe('History incomplete · Actions → Session details')
  const grouped = text(pane({ latestUser: 'a', latestReply: 'b', ordered: false, reasons: ['legacy-text'] }).talk)
  expect(grouped).toContain('PROMPT TEXT')
  expect(grouped).toContain('REPLY TEXT')
  expect(grouped.join('\n')).not.toContain('LAST')
})

test('a request equal to the title is not repeated, and a missing title says so', () => {
  expect(text(pane({ latestUser: ' SELECTED  TITLE ' }).talk)).toEqual(['Selected title', 'claude · api · main · 22m'])
  expect(text(pane({}, {}, { row: { title: null, gitBranch: null, cwd: null } }).talk)).toEqual(['no prompt recorded', 'claude · 22m'])
  expect(previewPane(undefined, none, null, { columns: 60, rows: 20, filesColumns: 0, now: NOW })).toEqual({ talk: [], files: [] })
  expect(previewPane(row, null, null, { columns: 60, rows: 20, filesColumns: 0, now: NOW })).toEqual({ talk: [], files: [] })
})

test('a match in the title is lit there, a match elsewhere gets its own line', () => {
  const title = pane({}, {}, { evidence: { uid: row.uid, field: 'title', text: 'Selected title', spans: [{ start: 9, end: 14 }], anchor: null } }).talk
  expect(text(title)).toEqual(['Selected title', 'claude · api · main · 22m'])
  expect(title[0]!.find(part => part.tone === 'hit')?.text).toBe('title')
  const before = '海'.repeat(35)
  const reply = pane({}, { columns: 51 }, { evidence: { uid: 'claude:child', field: 'reply', text: before + 'needle' + ' more'.repeat(30), spans: [{ start: 35, end: 41 }], anchor: null } }).talk
  expect(text(reply)[2]).toBe('Matched related session claude:child')
  expect(text(reply)[3]).toStartWith('MATCH IN REPLY  …')
  expect(reply[3]!.find(part => part.tone === 'hit')?.text).toBe('needle')
})

test('space goes round one line at a time', () => {
  expect(shareLines(3, [1, 40, 1])).toEqual([1, 1, 1])
  expect(shareLines(10, [1, 40, 1])).toEqual([1, 8, 1])
  expect(shareLines(-3, [5, 5])).toEqual([0, 0])
  expect(shareLines(100, [2, 3])).toEqual([2, 3])
})
