import { expect, test } from 'bun:test'
import type { MatchEvidence } from '../src/core/search-match'
import type { Row } from '../src/core/query'
import type { SessionDetail } from '../src/core/session-detail'
import { lineWidth, type RichLine } from '../src/tui/rich-text'
import { sessionCards, type CardSize } from '../src/tui/summary'

const NOW = 1_800_000_000_000
const row: Row = {
  uid: 'claude:a', client: 'claude', nativeId: 'a', cwd: '/work/api', gitBranch: 'main', title: 'Selected title',
  startedAt: 1, endedAt: NOW - 22 * 60_000, turns: 2, parentNativeId: null, tier: 'resume', origin: 'manifest',
  missing: false, score: 0, collapsed: 0,
}
const none: SessionDetail = {
  uid: row.uid, turns: [], recent: [], latestUser: null, latestReply: null, ordered: true, fileCount: 0, fileCountCapped: false, reasons: [],
  files: { recorded: true, atLeast: false, edited: 0, read: 0, unknown: 0, entries: [] }, prompts: { atLeast: false, total: 0, lines: [] },
}
const entries = (...states: Array<['edited' | 'read' | 'unknown', string]>) => states.map(([state, path]) => ({ state, path }))
const prompts = (total: number) => ({ atLeast: false, total, lines: Array.from({ length: total }, (_, i) => ({ number: i + 1, text: `prompt ${i + 1}` })) })
const text = (lines: RichLine[]) => lines.map(line => line.map(part => part.text).join('').trimEnd())
const off: CardSize = { columns: 0, rows: 0 }
/** The cards of the row, by default only the first one. */
const cards = (detail: Partial<SessionDetail>, size: Partial<Parameters<typeof sessionCards>[4]> = {}, over: { row?: Partial<Row>; evidence?: MatchEvidence } = {}) =>
  sessionCards({ ...row, ...over.row }, { ...none, ...detail }, over.evidence ?? null, NOW, { talk: { columns: 60, rows: 60 }, prompts: off, files: off, ...size })
const lines = (n: number, word: string) => Array.from({ length: n }, (_, i) => `${word} ${i + 1}`).join('\n')
const said = (...texts: string[]) => texts.map((words, ordinal) => ({ ordinal, role: ordinal % 2 ? 'assistant' : 'user', text: words }))
const files = (count: number) => ({ ...none.files, edited: count, entries: entries(...Array.from({ length: count }, (_, i) => ['edited', `f${i}`] as ['edited', string])) })

test('the conversation names who said what', () => {
  expect(text(cards({ recent: said('update the docs', 'Done.\n- **one**') }).talk)).toEqual([
    'Selected title', 'claude · api · main · 22m', '', '▎ you', '▎ update the docs', '', '▎ claude', '▎ Done.', '▎ • one', '', 'FILES  none',
  ])
})

test('a long conversation keeps its end and says there is more', () => {
  const shown = text(cards({ recent: said(...Array.from({ length: 40 }, (_, i) => `message ${i}`)) }, { talk: { columns: 60, rows: 20 }, files: { columns: 20, rows: 20 } }).talk)
  expect(shown.length).toBeGreaterThanOrEqual(18)
  expect(shown.at(-1)).toBe('▎ message 39')
  expect(shown[3]).toBe('… earlier, ctrl+o opens the history')
})

test('a long last reply leaves the question in view', () => {
  const shown = text(cards({ recent: said('older', 'old', lines(30, 'ask'), lines(90, 'answer')) }, { files: { columns: 20, rows: 60 } }).talk)
  expect(shown).toHaveLength(60)
  for (const part of ['▎ ask 1', '▎ … 25 more lines, ctrl+o opens the history', '▎ answer 1']) expect(shown).toContain(part)
})

test('with little room the question is cut rather than left out', () => {
  const shown = text(cards({ recent: said(lines(9, 'ask'), lines(4, 'answer')) }, { talk: { columns: 60, rows: 12 }, files: { columns: 20, rows: 12 } }).talk)
  expect(shown.slice(3)).toEqual(['▎ you', '▎ ask 1', '▎ … 8 more lines, ctrl+o opens the history', '', '▎ claude', '▎ answer 1', '▎ answer 2', '▎ answer 3', '▎ answer 4'])
})

test('an opening prompt equal to the title is not repeated', () => {
  expect(text(cards({ recent: said(' SELECTED  TITLE ', 'ok') }, { files: { columns: 20, rows: 9 } }).talk)).toEqual(['Selected title', 'claude · api · main · 22m', '', '▎ claude', '▎ ok'])
})

test('text without its order does not claim to be a conversation', () => {
  const shown = text(cards({ latestUser: 'a', latestReply: 'b', ordered: false, reasons: ['legacy-text'] }).talk)
  expect(shown).toContain('▎ prompt text')
  expect(shown).toContain('▎ reply text')
  expect(text(cards({ reasons: ['reader-cap'] }).talk)[2]).toBe('History incomplete · Actions → Session details')
})

test('the files heading claims only what the index knows', () => {
  const heading = (facts: Partial<SessionDetail['files']>, fileCount: number | null = 5) =>
    text(cards({ fileCount, files: { ...none.files, entries: entries(['unknown', 'x']), ...facts } }, { files: { columns: 60, rows: 9 } }).files)[0]
  expect(heading({ edited: 4, read: 1 })).toBe('FILES  4 edited, 1 read')
  expect(heading({ edited: 4, read: 1, unknown: 2 })).toBe('FILES  4 edited, 1 read, 2 unknown')
  expect(heading({ edited: 2, unknown: 3, atLeast: true })).toBe('FILES  at least 2 edited, 3 unknown')
  expect(heading({ recorded: false, unknown: 5 })).toBe('FILES  5')
  expect(heading({ recorded: false, unknown: 5, atLeast: true })).toBe('FILES  at least 5')
  expect(heading({ entries: [] })).toBe('FILES  none')
  expect(heading({ recorded: false, entries: [] }, null)).toBe('FILES  not recorded')
})

test('files show their fate, and a long path keeps its end', () => {
  const found = entries(['edited', '/work/api/src/a.ts'], ['read', 'test/b.ts'], ['unknown', '/work/api-old/' + 'deep/'.repeat(20) + 'end.ts'])
  const shown = text(cards({ files: { ...none.files, edited: 1, read: 1, unknown: 1, entries: found } }, { files: { columns: 30, rows: 9 } }).files)
  expect(shown.slice(1, 3)).toEqual(['● src/a.ts', '○ test/b.ts'])
  expect(shown[3]).toMatch(/^ {2}….*deep\/end\.ts$/u)
  expect(text(cards({ files: files(90) }, { files: { columns: 30, rows: 20 } }).files).at(-1)).toBe('  +72 more')
})

test('files without a card stand below the conversation', () => {
  expect(text(cards({ recent: said('hi there'), files: files(9) }).talk).slice(-5)).toEqual(['FILES  9 edited', '● f0', '● f1', '● f2', '  +6 more'])
  expect(text(cards({ recent: said('hi there'), files: files(9) }, { talk: { columns: 60, rows: 9 } }).talk).join()).not.toContain('FILES')
})

test('prompts use spare rows for their text and keep the newest when there are too many', () => {
  const size = { columns: 30, rows: 12 }
  const long = { atLeast: false, total: 2, lines: [{ number: 1, text: 'word '.repeat(12).trim() }, { number: 2, text: 'short' }] }
  expect(text(cards({ prompts: long }, { prompts: size }).prompts)).toEqual(['YOUR PROMPTS  2', '1  word word word word word', '   word word word word word', '   word word', '2  short'])
  expect(text(cards({ prompts: prompts(17) }, { prompts: size }).prompts)).toEqual([
    'YOUR PROMPTS  17', '    … 7 earlier', ...Array.from({ length: 10 }, (_, i) => `${String(i + 8).padStart(2)}  prompt ${i + 8}`),
  ])
  expect(text(cards({ prompts: { ...prompts(3), atLeast: true } }, { prompts: size }).prompts)[0]).toBe('YOUR PROMPTS  at least 3')
  expect(text(cards({}, { prompts: size }).prompts)).toEqual(['YOUR PROMPTS  none'])
})

test('no size ever gives too many or too wide lines', () => {
  const detail = {
    recent: said('海'.repeat(300), '**' + 'x'.repeat(300) + '**\n| a | b |', 'why', lines(50, 'y')), prompts: { ...prompts(40), lines: prompts(40).lines.map(line => ({ ...line, text: '海'.repeat(90) })) },
    reasons: ['truncated' as const], files: { ...none.files, edited: 30, entries: entries(...Array.from({ length: 30 }, (_, i) => ['edited', `海/${'y'.repeat(i * 5)}`] as ['edited', string])) },
  }
  const evidence: MatchEvidence = { uid: 'claude:child', field: 'reply', text: '海'.repeat(90) + 'hit', spans: [{ start: 90, end: 93 }], anchor: null }
  for (let rows = 0; rows <= 70; rows++) for (const columns of [1, 10, 28, 100]) for (const side of [0, 20]) {
    const size = { talk: { columns, rows }, prompts: { columns: side, rows }, files: { columns: side, rows } }
    const shown = cards(detail, size, { evidence, row: { title: '😀'.repeat(200) } })
    for (const name of ['talk', 'prompts', 'files'] as const) {
      expect(shown[name].length).toBeLessThanOrEqual(rows)
      for (const line of shown[name]) expect(lineWidth(line)).toBeLessThanOrEqual(size[name].columns)
    }
  }
})

test('a missing title says so, and no session gives no cards', () => {
  expect(text(cards({}, {}, { row: { title: null, gitBranch: null, cwd: null } }).talk).slice(0, 2)).toEqual(['no prompt recorded', 'claude · 22m'])
  const size = { columns: 60, rows: 20 }
  expect(sessionCards(undefined, none, null, NOW, { talk: size, prompts: size, files: size })).toEqual({ talk: [], prompts: [], files: [] })
  expect(sessionCards(row, null, null, NOW, { talk: size, prompts: size, files: size })).toEqual({ talk: [], prompts: [], files: [] })
})

test('a match in the title is lit there, a match elsewhere gets its own line', () => {
  const title = cards({}, {}, { evidence: { uid: row.uid, field: 'title', text: 'Selected title', spans: [{ start: 9, end: 14 }], anchor: null } }).talk
  expect(title[0]!.find(part => part.tone === 'hit')?.text).toBe('title')
  expect(text(title)[2]).toBe('')
  const before = '海'.repeat(35)
  const reply = cards({}, { talk: { columns: 51, rows: 60 } }, { evidence: { uid: 'claude:child', field: 'reply', text: before + 'needle' + ' more'.repeat(30), spans: [{ start: 35, end: 41 }], anchor: null } }).talk
  expect(text(reply)[2]).toBe('Matched related session claude:child')
  expect(text(reply)[3]).toStartWith('MATCH IN REPLY  …')
  expect(reply[3]!.find(part => part.tone === 'hit')?.text).toBe('needle')
})

test('prompts are not called none when the history cannot tell', () => {
  const size = { columns: 40, rows: 9 }
  expect(text(cards({ prompts: { atLeast: false, total: null, lines: [] } }, { prompts: size }).prompts)).toEqual(['YOUR PROMPTS  not recorded'])
})

test('a prompt that was read in part does not count what is left', () => {
  const shown = text(cards({ prompts: { atLeast: false, total: 1, lines: [{ number: 1, text: 'x'.repeat(512), cut: true }] } }, { prompts: { columns: 100, rows: 9 } }).prompts)
  expect(shown.at(-1)).toContain('… more lines, ctrl+o')
})

test('a match past the visible part of the title still shows its passage', () => {
  const title = `${'a'.repeat(100)} needle`
  const evidence = { uid: row.uid, field: 'title', text: title, spans: [{ start: 101, end: 107 }] } as unknown as MatchEvidence
  const at = (columns: number) => text(cards({}, { talk: { columns, rows: 20 } }, { row: { title }, evidence }).talk).join('\n')
  expect(at(44)).toContain('MATCH IN TITLE')
  expect(at(90)).not.toContain('MATCH IN TITLE')
})
