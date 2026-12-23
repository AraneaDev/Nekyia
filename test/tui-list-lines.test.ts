import { expect, test } from 'bun:test'
import { groupingFor, lineWindow, listLines } from '../src/tui/list-lines'

test('the order follows the search', () => {
  expect(groupingFor('  ', 'relevance')).toBe('day')
  expect(groupingFor('x', 'recent')).toBe('recent')
  expect(groupingFor('x', 'auto')).toBe('best')
})

test('sessions from elsewhere stand below their own heading', () => {
  const drawn = (...args: Parameters<typeof listLines>) => listLines(...args).map(line => line.kind === 'row' ? line.index : line.kind === 'gap' ? '' : line.text)
  expect(drawn(3)).toEqual([0, 1, 2])
  expect(drawn(4, 2)).toEqual([0, 1, '', 'RECENT ELSEWHERE', 2, 3])
  expect(drawn(3, 2, false)).toEqual([0, 1, 'RECENT ELSEWHERE', 2])
  expect(drawn(0)).toEqual([])
})

test('the selected session is on screen at every height', () => {
  const lines = listLines(40, 5)
  for (let height = 1; height <= 50; height++) for (let selected = 0; selected < 40; selected++) {
    const [from, to] = lineWindow(lines, selected, height)
    expect(to - from).toBe(Math.min(height, lines.length))
    expect(lines.slice(from, to).some(line => line.kind === 'row' && line.index === selected)).toBe(true)
  }
  expect(lineWindow(lines, 0, 0)).toEqual([0, 0])
  expect(lineWindow([], 3, 10)).toEqual([0, 0])
  expect(lineWindow(lines, 5000, 10)[1]).toBe(lines.length)
  expect(lineWindow(lines, Number.NaN, 10)[0]).toBe(0)
})
