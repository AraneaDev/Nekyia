import { expect, test } from 'bun:test'
import { lineWidth, richLines, type RichLine } from '../src/tui/rich-text'

const plain = (lines: RichLine[]) => lines.map(line => line.map(part => part.text).join(''))
const text = (value: string, columns = 60, max = 50) => plain(richLines(value, columns, max))
/** Text drawn in one tone, so a test can say what stands out. */
const toned = (value: string, tone: string) => richLines(value, 60, 50).flat().filter(part => part.tone === tone).map(part => part.text).join('')

test('bold and inline code lose their marks and keep their tone', () => {
  const value = 'use **strict mode** and `a ** b` now'
  expect(text(value)).toEqual(['use strict mode and a ** b now'])
  expect(toned(value, 'bold')).toBe('strict mode')
  expect(toned(value, 'code')).toBe('a ** b')
})

test('what is not markup stays literal', () => {
  for (const value of ['an open **bold', 'a lone ` tick', 'a * b * c', '2 ** 3 and 4 ** 5', 'snake_case_name', 'a **** b', '****']) {
    expect(text(value)).toEqual([value])
  }
})

test('lists hang and nest', () => {
  expect(text('- first item wraps\n  - nested\n* star\n12. numbered item wraps', 16)).toEqual([
    '• first item', '  wraps', '  • nested', '• star', '12. numbered', '    item wraps',
  ])
})

test('headings are bold, paragraphs stay one blank line apart', () => {
  expect(text('## Result\n\n\n\nbody\n\n')).toEqual(['Result', '', 'body'])
  expect(toned('## Result', 'bold')).toBe('Result')
  expect(text('#hashtag')).toEqual(['#hashtag'])
})

test('a table becomes its cells, and its separator row disappears', () => {
  expect(text('| Case | Time |\n|:---|---:|\n| `a` | **12** s |')).toEqual(['Case · Time', 'a · 12 s'])
  expect(text('| no | separator |\nnext')).toEqual(['no · separator', 'next'])
  expect(text('a | b')).toEqual(['a | b'])
  expect(text('---')).toEqual(['---'])
})

test('fenced code keeps its line breaks, indent and literal marks', () => {
  expect(text('before\n```ts\nif (a) {\n  b(**x**)\n\n}\n```\nafter')).toEqual(['before', 'if (a) {', '  b(**x**)', '', '}', 'after'])
  expect(text('```\nnever closed')).toEqual(['never closed'])
})

test('a cut text says how much is left', () => {
  const twenty = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`).join('\n')
  expect(text(twenty, 60, 6)).toEqual(['line 1', 'line 2', 'line 3', 'line 4', 'line 5', '… 15 more lines, ctrl+o opens the history'])
  expect(plain(richLines(twenty, 60, 6, true)).at(-1)).toBe('… more lines, ctrl+o opens the history')
  expect(text(twenty, 60, 1)).toEqual(['… 20 more lines, ctrl+o opens the history'])
  expect(text('one', 60, 1)).toEqual(['one'])
  expect(text('a\nb', 60, 0)).toEqual([])
  expect(plain(richLines('short', 60, 6, true))).toEqual(['short', '… more lines, ctrl+o opens the history'])
  expect(plain(richLines('word '.repeat(4000), 60, 4)).at(-1)).toBe('… more lines, ctrl+o opens the history')
})

test('every line fits its width and no control reaches it', () => {
  const nasty = 'wide 海海海海海 😀👩‍👩‍👧 **' + 'x'.repeat(90) + '** \x1b[31mred\x07 \u202eflip `' + '海'.repeat(40) + '`\n- ' + '😀'.repeat(50) + '\n| a | ' + 'y'.repeat(80) + ' |'
  for (const columns of [1, 2, 7, 30, 100]) for (const line of richLines(nasty, columns, 500)) {
    expect(lineWidth(line)).toBeLessThanOrEqual(columns)
    expect(line.map(part => part.text).join('')).not.toMatch(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e]/u)
  }
  expect(text('a\tb\r\nc')).toEqual(['a b', 'c'])
})

test('hostile input stays fast', () => {
  for (const value of ['x'.repeat(60_000), '**'.repeat(30_000), '`*'.repeat(30_000), '|'.repeat(60_000), '\n'.repeat(60_000), '**a'.repeat(20_000)]) {
    const start = performance.now()
    richLines(value, 100, 10)
    expect(performance.now() - start).toBeLessThan(100)
  }
})

test('a code block opened and closed on one line keeps its text and the formatting after it', () => {
  const lines = richLines('Run this:\n```npm install```\nthen **bold**\n- item\n~~~\n**raw**\n~~~', 60, 20)
  expect(lines).toEqual([
    [{ text: 'Run this:', tone: 'plain' }], [{ text: 'npm install', tone: 'code' }],
    [{ text: 'then ', tone: 'plain' }, { text: 'bold', tone: 'bold' }], [{ text: '• item', tone: 'plain' }], [{ text: '**raw**', tone: 'plain' }],
  ])
  const odd = richLines('```a`b\nafter **bold**', 60, 20).map(line => line.map(part => part.text).join(''))
  expect(odd[0]).toMatch(/a`?b/u)
  expect(odd[1]).toBe('after bold')
})

test('an inner fence stays inside a longer one', () => {
  const source = '````md\n```ts\n**literal**\n```\n````\n**bold**'
  expect(richLines(source, 60, 20).map(line => line.map(part => part.text).join(''))).toEqual(['```ts', '**literal**', '```', 'bold'])
  expect(richLines('```\n~~~\n**a**\n```\n**b**', 60, 20).map(line => line.map(part => part.text).join(''))).toEqual(['~~~', '**a**', 'b'])
})
