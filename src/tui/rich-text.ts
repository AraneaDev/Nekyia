import { boundedDisplayText, prefixByCodeUnits, sanitizeDisplaySample } from './text'

/** What a stretch of text is, which decides how it is drawn. */
export type Tone = 'plain' | 'bold' | 'code' | 'dim' | 'title' | 'accent' | 'warn' | 'hit' | 'found'
/**
 * A stretch of display-safe text in one tone; `color` overrides the tone's own.
 * `at` is where its first character stands in the text it was read from, and
 * the rest follows it there one for one.
 */
export interface Segment { text: string; tone: Tone; color?: string; at?: number }
/** One row of a pane. */
export type RichLine = Segment[]

/** One visible character with its width, so wrapping never cuts through a tone or a wide glyph. */
interface Cell { text: string; width: number; tone: Tone; at?: number }

/** Text read per call: moving the cursor must never reflow a whole transcript. */
const READ_CODE_UNITS = 8192
const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
/** A fence has nothing after it but a language; with a backtick following, it is text. */
const FENCE = /^\s*(?:`{3,}[^`]*|~{3,}.*)$/u
/** Code between fences on a single line. */
const FENCED_LINE = /^\s*(`{3,})([^`]+)\1\s*$/u
const HEADING = /^#{1,6}\s+(?=\S)/u
const ITEM = /^(\s*)(?:([-*+])|(\d{1,4}[.)]))\s+(?=\S)/u
const DEEPEST_INDENT = 8
/** A line drawn between two parts of a text. */
const DIVIDER = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/u
/** Text of which every character takes one column. */
const PLAIN_ASCII = /^[\u0020-\u007e]*$/u

/** Terminal columns a line takes. */
export function lineWidth(line: RichLine): number {
  return line.reduce((sum, part) => sum + Bun.stringWidth(part.text), 0)
}

/** Cuts a line to a width, ending it in an ellipsis when it was cut or `more` says there is more. */
export function cutLine(line: RichLine, columns: number, more = false): RichLine {
  if (!more && lineWidth(line) <= columns) return line
  const out: RichLine = []
  let left = columns - 1
  for (const part of line) {
    const width = Bun.stringWidth(part.text)
    const text = width <= left ? part.text : boundedDisplayText(part.text, left)
    if (text) out.push({ ...part, text })
    left -= Bun.stringWidth(text)
    if (text.length < part.text.length) break
  }
  const last = out.at(-1)
  if (columns < 1) return []
  return last ? [...out.slice(0, -1), { ...last, text: `${last.text}…` }] : [{ text: '…', tone: 'dim' }]
}

/** Splits on inline code, leaving a backtick without a partner as it is. */
function codeSpans(text: string, tone: Tone, at: number): RichLine {
  const out: RichLine = []
  let from = 0
  for (;;) {
    const open = text.indexOf('`', from)
    const close = open < 0 ? -1 : text.indexOf('`', open + 1)
    if (close < 0) break
    if (close === open + 1) {
      out.push({ text: text.slice(from, close + 1), tone, at: at + from })
    } else {
      out.push({ text: text.slice(from, open), tone, at: at + from }, { text: text.slice(open + 1, close), tone: 'code', at: at + open + 1 })
    }
    from = close + 1
  }
  out.push({ text: text.slice(from), tone, at: at + from })
  return out
}

/** Finds a run of two asterisks outside inline code that can open or close bold text. */
function boldMark(text: string, from: number, closing: boolean): number {
  let inCode = false
  for (let index = from; index < text.length; index++) {
    if (text[index] === '`') { inCode = !inCode && text.indexOf('`', index + 1) >= 0; continue }
    if (inCode || text[index] !== '*') continue
    let end = index
    while (text[end] === '*') end++
    const inner = closing ? text[index - 1] : text[end]
    if (end - index === 2 && inner !== undefined && !/\s/u.test(inner)) return index
    index = end - 1
  }
  return -1
}

/** Reads bold and inline code. A mark without a partner is text, so nothing is ever lost. */
function inline(text: string, at: number): RichLine {
  const out: RichLine = []
  let from = 0
  for (;;) {
    const open = boldMark(text, from, false)
    const close = open < 0 ? -1 : boldMark(text, open + 2, true)
    if (close < 0) break
    out.push(...codeSpans(text.slice(from, open), 'plain', at + from), ...codeSpans(text.slice(open + 2, close), 'bold', at + open + 2))
    from = close + 2
  }
  out.push(...codeSpans(text.slice(from), 'plain', at + from))
  return out.filter(part => part.text)
}

/** One cell of a table row and where its text stands. */
interface TableCell { text: string; at: number }

/** The cells of a table row, or null when the line is not one. */
function tableCells(line: string, at: number): TableCell[] | null {
  const trimmed = line.trim()
  if (trimmed.length < 3 || !trimmed.startsWith('|') || !trimmed.endsWith('|')) return null
  let from = at + line.indexOf('|') + 1
  const cells = trimmed.slice(1, -1).split('|').map(raw => {
    const cell = { text: raw.trim(), at: from + raw.length - raw.trimStart().length }
    from += raw.length + 1
    return cell
  })
  return cells.some(cell => cell.text) ? cells : null
}

/** Whether a table row only separates the heading from the rows below it. */
const separates = (cells: readonly TableCell[]): boolean => cells.every(({ text }) => /^:?-+:?$/u.test(text))

/** Draws a table with its columns aligned, or nothing when it does not fit. */
function alignedTable(rows: readonly TableCell[][], separator: number, columns: number): LaidRow[] | null {
  const drawn = rows.map((cells, index) => cells.map(({ text, at }) => index ? inline(text, at) : emphasized(inline(text, at))))
  const widths: number[] = []
  for (const cells of drawn) cells.forEach((cell, index) => { widths[index] = Math.max(widths[index] ?? 0, lineWidth(cell)) })
  if (widths.reduce((sum, width) => sum + width, 0) + 3 * (widths.length - 1) > columns) return null
  const laid = drawn.map((cells, index): LaidRow => ({
    at: rows[index]![0]!.at,
    line: widths.flatMap((width, column): RichLine => {
      const cell = cells[column] ?? []
      const padding = ' '.repeat(width - lineWidth(cell))
      return [...(column ? [{ text: ' │ ', tone: 'dim' } as Segment] : []), ...cell, ...(padding && column < widths.length - 1 ? [{ text: padding, tone: 'plain' } as Segment] : [])]
    }),
  }))
  laid.splice(1, 0, { at: separator, line: [{ text: widths.map(width => '─'.repeat(width)).join('─┼─'), tone: 'dim' }] })
  return laid
}

/** Makes the plain parts of a line bold. */
function emphasized(line: RichLine): RichLine {
  return line.map(part => part.tone === 'plain' ? { ...part, tone: 'bold' } : part)
}

/** Joins what follows each other in the same tone, and in the source where that is known. */
function joined(parts: Iterable<Segment>, located = true): RichLine {
  const line: RichLine = []
  for (const { text, tone, at } of parts) {
    if (!text) continue
    const last = line.at(-1)
    if (last?.tone === tone && (!located || (last.at === undefined ? at === undefined : at === last.at + last.text.length))) last.text += text
    else line.push(located && at !== undefined ? { text, tone, at } : { text, tone })
  }
  return line
}

/** Breaks one styled line at spaces, repeating `hang` columns of indent on each following row. */
export function wrapLine(parts: RichLine, columns: number, hang = 0): RichLine[] {
  if (parts.every(part => PLAIN_ASCII.test(part.text)) && parts.reduce((sum, part) => sum + part.text.length, 0) <= columns) return [joined(parts)]
  const rows: Cell[][] = []
  /** The blank cells a continued row starts with. */
  const indent = (): Cell[] => Array.from({ length: hang }, () => ({ text: ' ', width: 1, tone: 'plain' }))
  let row: Cell[] = []
  let width = 0
  // The marker or indent a row starts with is not a place to break it.
  const fixed = hang
  for (const { text, tone, at } of parts) for (const { segment, index } of PLAIN_ASCII.test(text) ? asciiCells(text) : GRAPHEMES.segment(text)) {
    const measured = segment.length === 1 && PLAIN_ASCII.test(segment) ? 1 : Bun.stringWidth(segment)
    const cell: Cell = measured > columns ? { text: '?', width: 1, tone } : { text: segment, width: measured, tone, ...(at === undefined ? {} : { at: at + index }) }
    if (width + cell.width > columns && row.length > fixed) {
      const space = cell.text === ' ' ? row.length : row.findLastIndex((piece, at) => at >= fixed && piece.text === ' ')
      const cut = space > fixed ? space : row.length
      rows.push(row.slice(0, cut))
      const rest = row.slice(space > fixed ? cut + 1 : cut)
      row = [...indent(), ...rest]
      width = row.reduce((sum, piece) => sum + piece.width, 0)
      if (cell.text === ' ') continue
    }
    row.push(cell)
    width += cell.width
  }
  rows.push(row)
  return rows.map(cells => joined(cells))
}

/** The characters of text that needs no segmenting. */
function* asciiCells(text: string): Generator<{ segment: string; index: number }> {
  for (let index = 0; index < text.length; index++) yield { segment: text[index]!, index }
}

/** Turns one line of prose into rows. */
function proseRows(line: string, at: number, columns: number, full: boolean): RichLine[] {
  const heading = HEADING.exec(line)
  if (heading) return wrapLine(emphasized(inline(line.slice(heading[0].length), at + heading[0].length)), columns, 0)
  const item = ITEM.exec(line)
  if (item) {
    const marker = `${' '.repeat(Math.min(DEEPEST_INDENT, item[1]!.length))}${item[3] ?? '•'} `
    // An indent that eats most of a narrow pane costs more than it shows.
    const hang = marker.length * 2 <= columns ? marker.length : 0
    return wrapLine([{ text: marker, tone: full ? 'accent' : 'plain' }, ...inline(line.slice(item[0].length), at + item[0].length)], columns, hang)
  }
  return wrapLine(inline(line.trimEnd(), at), columns, 0)
}

/** One row of a laid out text and where it starts in the source. */
export interface LaidRow { line: RichLine; at: number; code?: boolean }

/**
 * Lays out markdown in rows that know where they came from. `full` is for a
 * screen of its own, where tables keep their columns and dividers are drawn.
 */
export function layoutRows(text: string, width: number, full = false): LaidRow[] {
  const rows: LaidRow[] = []
  /** Adds the rows of one source line. */
  const add = (lines: readonly RichLine[], at: number, code = false): void => {
    for (const line of lines) rows.push({ line, at: line.find(part => part.at !== undefined)?.at ?? at, ...(code ? { code } : {}) })
  }
  const source: { raw: string; at: number }[] = []
  let position = 0
  for (const line of text.split('\n')) {
    source.push({ raw: line.endsWith('\r') ? line.slice(0, -1) : line, at: position })
    position += line.length + 1
  }
  /** The marks that opened a block, which only as many of the same close. */
  let fence = ''
  let inTable = false
  for (let index = 0; index < source.length; index++) {
    const { raw, at } = source[index]!
    const marks = FENCE.test(raw) ? /`+|~+/u.exec(raw)![0] : ''
    if (marks && !fence) { fence = marks; inTable = false; continue }
    if (fence && marks.startsWith(fence) && raw.trim() === marks) { fence = ''; continue }
    if (fence) { add(wrapLine([{ text: sanitizeDisplaySample(raw.replaceAll('\t', '  ')), tone: 'plain', at }], width, 0), at, true); continue }
    const line = sanitizeDisplaySample(raw)
    const code = FENCED_LINE.exec(line)
    if (code) {
      inTable = false
      add(wrapLine([{ text: code[2]!.trim(), tone: 'code', at: at + line.indexOf(code[2]!.trim()) }], width, 0), at)
      continue
    }
    if (!line.trim()) {
      inTable = false
      if (rows.at(-1)?.line.length) rows.push({ line: [], at })
      continue
    }
    const cells = tableCells(line, at)
    const below = full && cells && !inTable ? source[index + 1] : undefined
    const divider = below && tableCells(below.raw, below.at)
    if (cells && below && divider && separates(divider)) {
      const table = [cells]
      let last = index + 1
      for (let next = last + 1; next < source.length; next++) {
        const more = tableCells(sanitizeDisplaySample(source[next]!.raw), source[next]!.at)
        if (!more) break
        table.push(more)
        last = next
      }
      const aligned = alignedTable(table, below.at, width)
      if (aligned) { rows.push(...aligned); index = last; continue }
    }
    // The separator is dropped only between a heading and its rows, where it says nothing.
    if (cells && inTable && separates(cells)) continue
    inTable = cells !== null
    if (cells) {
      const row = cells.flatMap((cell, column): RichLine => [...(column ? [{ text: ' · ', tone: 'dim' } as Segment] : []), ...inline(cell.text, cell.at)])
      add(wrapLine(row, width, 0), at)
    } else if (full && DIVIDER.test(line)) rows.push({ line: [{ text: '─'.repeat(width), tone: 'dim' }], at })
    else add(proseRows(line, at, width, full), at)
  }
  while (rows.length && !rows.at(-1)!.line.length) rows.pop()
  return rows
}

/**
 * Makes transcript markdown readable in a pane: bold, inline code, headings,
 * lists and tables lose their punctuation, and everything else is kept as typed.
 *
 * Wraps the text once and returns a function that gives at most `maxLines` rows
 * of it, so asking for several heights costs no more than asking for one. A cut
 * text ends with how much is left, or without a number when not all was read.
 */
export function richText(text: string, columns: number, partlyRead = false): (maxLines: number) => RichLine[] {
  const width = Number.isFinite(columns) ? Math.floor(columns) : 0
  if (width < 1) return () => []
  const { sample, truncated } = prefixByCodeUnits(text, READ_CODE_UNITS)
  const rows = layoutRows(sample, width).map(({ line }) => joined(line, false))
  const incomplete = truncated || partlyRead
  return maxLines => {
    if (maxLines < 1) return []
    if (rows.length <= maxLines && !incomplete) return rows
    const kept = rows.slice(0, Math.min(rows.length, maxLines - 1))
    const left = rows.length - kept.length
    const count = incomplete ? '' : `${left} `
    const notice = `… ${count}more line${!incomplete && left === 1 ? '' : 's'}, ctrl+o opens the history`
    return [...kept, [{ text: boundedDisplayText(notice, width), tone: 'dim' }]]
  }
}

/** At most `maxLines` rows of a text that is needed at one height only. */
export function richLines(text: string, columns: number, maxLines: number, partlyRead = false): RichLine[] {
  return richText(text, columns, partlyRead)(maxLines)
}
