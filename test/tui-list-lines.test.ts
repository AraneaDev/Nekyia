import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { Row } from '../src/core/query'
import { groupingFor, lineWindow, listLines } from '../src/tui/list-lines'

const zone = process.env.TZ
beforeAll(() => { process.env.TZ = 'Europe/Amsterdam' })
afterAll(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone })

/** A session that ended at this local time. */
const ended = (at: string | number): Row => ({ uid: String(at), endedAt: typeof at === 'number' ? at : new Date(at).getTime() } as Row)
/** The lines as short text: headings by name, sessions by index. */
const drawn = (times: Array<string | number>, now: string) => listLines(times.map(ended), 'day', new Date(now).getTime())
  .map(line => line.kind === 'heading' ? line.text : line.kind === 'gap' ? '' : line.index)

test('days are local calendar days, whatever the number of hours between them', () => {
  expect(drawn(['2026-12-23T00:00', '2026-12-22T23:59', '2026-12-22T00:00', '2026-12-21T23:59', '2026-12-17T00:00', '2026-12-16T23:59'], '2026-12-23T00:05'))
    .toEqual(['TODAY', 0, '', 'YESTERDAY', 1, 2, '', 'THIS WEEK', 3, 4, '', 'OLDER', 5])
  // 25 October 2026 has 25 hours in Amsterdam, 29 March has 23.
  expect(drawn(['2026-10-25T00:30', '2026-10-24T23:30'], '2026-10-26T00:10')).toEqual(['YESTERDAY', 0, '', 'THIS WEEK', 1])
  expect(drawn(['2026-03-29T00:30', '2026-03-28T23:30'], '2026-03-30T00:10')).toEqual(['YESTERDAY', 0, '', 'THIS WEEK', 1])
})

test('a time ahead of the clock is today, and an unusable one is old', () => {
  expect(drawn(['2026-12-24T09:00', Number.NaN, 0], '2026-12-23T12:00')).toEqual(['TODAY', 0, '', 'OLDER', 1, 2])
  expect(drawn([], '2026-12-23T12:00')).toEqual([])
  // A short pane spends no line on a gap.
  expect(listLines([ended('2026-12-23T09:00'), ended(0)], 'day', new Date('2026-12-23T12:00').getTime(), false).map(line => line.kind)).toEqual(['heading', 'row', 'heading', 'row'])
})

test('a search has one heading, named after its order', () => {
  const rows = [ended('2026-12-23T10:00'), ended('2020-01-01T10:00')]
  const now = new Date('2026-12-23T12:00').getTime()
  expect(listLines(rows, 'best', now)).toEqual([{ kind: 'heading', text: 'BEST MATCHES' }, { kind: 'row', index: 0 }, { kind: 'row', index: 1 }])
  expect(listLines(rows, 'recent', now)[0]).toEqual({ kind: 'heading', text: 'MOST RECENT' })
  expect(groupingFor('  ', 'auto')).toBe('day')
  // Without search text every order is by time, so days stay meaningful.
  expect(groupingFor('', 'relevance')).toBe('day')
  expect(groupingFor('retry', 'auto')).toBe('best')
  expect(groupingFor('retry', 'relevance')).toBe('best')
  expect(groupingFor('retry', 'recent')).toBe('recent')
})

test('the selected session is on screen at every height, below its own heading when it opens a group', () => {
  const now = new Date('2026-12-23T12:00').getTime()
  const lines = listLines(Array.from({ length: 1000 }, (_, i) => ended(now - i * 3_600_000)), 'day', now)
  const at = new Map(lines.flatMap((line, i) => line.kind === 'row' ? [[line.index, i] as const] : []))
  for (let height = 1; height <= 40; height++) for (let selected = 0; selected < 1000; selected++) {
    const [from, to] = lineWindow(lines, selected, height)
    const line = at.get(selected)!
    if (from > line || to <= line || to - from !== height) throw new Error(`${height} ${selected} ${from} ${to}`)
    if (height > 1 && lines[line - 1]?.kind === 'heading' && from === line) throw new Error(`heading ${height} ${selected}`)
  }
  expect(lineWindow(lines, 0, 0)).toEqual([0, 0])
  expect(lineWindow([], 3, 10)).toEqual([0, 0])
  expect(lineWindow(lines, 5000, 10)[1]).toBe(lines.length)
  expect(lineWindow(lines, Number.NaN, 10)[0]).toBe(0)
})
