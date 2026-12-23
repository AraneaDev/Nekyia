import { expect, test } from 'bun:test'
import { headerLines, type HeaderPart } from '../src/tui/header'
import { lineWidth, type RichLine } from '../src/tui/rich-text'

const text = (lines: RichLine[]) => lines.map(line => line.map(part => part.text).join(''))
const parts: HeaderPart[] = [
  { text: 'Index errors', rank: 0 }, { text: 'Bookmark saved', rank: 1 }, { text: 'branch:main', rank: 3 },
  { text: 'everywhere', rank: 2 }, { text: '16 sessions', rank: 2 }, { text: 'index 3h old', rank: 4 },
]

test('one line holds the name, the search and the status at the right edge', () => {
  const [line, ...rest] = text(headerLines({ search: '', parts: parts.slice(3), columns: 112, lines: 1 }))
  expect(rest).toEqual([])
  expect(line).toStartWith(' 憶 nekyia   ▸ type to search ')
  expect(line).toEndWith(' everywhere · 16 sessions · index 3h old ')
  expect(Bun.stringWidth(line!)).toBe(112)
})

test('status gives way by importance until the search has its 24 columns', () => {
  const at = (columns: number) => text(headerLines({ search: 'x'.repeat(300), parts, columns, lines: 1 }))[0]!
  expect(at(140)).toContain('index 3h old')
  expect(at(112)).toEndWith(' Index errors · Bookmark saved · branch:main · everywhere · 16 sessions ')
  expect(at(100)).toEndWith(' Index errors · Bookmark saved · everywhere · 16 sessions ')
  expect(at(75)).toEndWith(' Index errors · Bookmark saved ')
  for (let columns = 56; columns < 200; columns++) {
    expect(Bun.stringWidth(at(columns))).toBe(columns)
    expect(at(columns).match(/x+/u)![0].length).toBeGreaterThanOrEqual(22)
    expect(at(columns)).toContain('Index errors')
  }
})

test('two lines keep the search whole and cut one overlong part rather than drop it', () => {
  const lines = headerLines({ search: 'start ' + '海'.repeat(60) + ' end', parts: [{ text: 'failed '.repeat(30), rank: 0 }], columns: 60, lines: 2 })
  expect(text(lines)[0]).toStartWith(' 憶 nekyia · failed failed')
  expect(text(lines)[0]!.trimEnd()).toEndWith('…')
  expect(text(lines)[1]).toStartWith(' ▸ …')
  expect(text(lines)[1]).toContain(' end█')
  for (const line of lines) expect(lineWidth(line)).toBeLessThanOrEqual(60)
})

test('any width is survivable', () => {
  for (let columns = 1; columns < 60; columns++) for (const lines of [1, 2] as const) for (const search of ['', 'query']) {
    for (const line of headerLines({ search, parts, columns, lines })) expect(lineWidth(line)).toBeLessThanOrEqual(columns)
  }
})

test('a long name is shortened before another fact is dropped', () => {
  const [line] = text(headerLines({ search: '', parts: [{ text: 'Today', rank: 3 }, { text: 'long-project-name-'.repeat(9), rank: 2 }, { text: '7 sessions', rank: 2 }], columns: 80, lines: 2 }))
  expect(line).toBe(' 憶 nekyia · Today · long-project-name-long-proj… · 7 sessions')
})
