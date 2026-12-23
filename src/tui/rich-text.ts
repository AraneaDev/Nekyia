import { boundedDisplayText, prefixByCodeUnits, sanitizeDisplaySample } from './text'

/** What a stretch of text is, which decides how it is drawn. */
export type Tone = 'plain' | 'bold' | 'code' | 'dim' | 'title' | 'accent' | 'warn' | 'hit'
/** A stretch of display-safe text in one tone; `color` overrides the tone's own. */
export interface Segment { text: string; tone: Tone; color?: string }
/** One row of a pane. */
export type RichLine = Segment[]

/** One visible character with its width, so wrapping never cuts through a tone or a wide glyph. */
interface Cell { text: string; width: number; tone: Tone }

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
function codeSpans(text: string, tone: Tone): RichLine {
  const out: RichLine = []
  let from = 0
  for (;;) {
    const open = text.indexOf('`', from)
    const close = open < 0 ? -1 : text.indexOf('`', open + 1)
    if (close < 0) break
    if (close === open + 1) {
      out.push({ text: text.slice(from, close + 1), tone })
    } else {
      out.push({ text: text.slice(from, open), tone }, { text: text.slice(open + 1, close), tone: 'code' })
    }
    from = close + 1
  }
  out.push({ text: text.slice(from), tone })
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
function inline(text: string): RichLine {
  const out: RichLine = []
  let from = 0
  for (;;) {
    const open = boldMark(text, from, false)
    const close = open < 0 ? -1 : boldMark(text, open + 2, true)
    if (close < 0) break
    out.push(...codeSpans(text.slice(from, open), 'plain'), ...codeSpans(text.slice(open + 2, close), 'bold'))
    from = close + 2
  }
  out.push(...codeSpans(text.slice(from), 'plain'))
  return out.filter(part => part.text)
}

/** The cells of a table row, or null when the line is not one. */
function tableCells(line: string): string[] | null {
  const trimmed = line.trim()
  if (trimmed.length < 3 || !trimmed.startsWith('|') || !trimmed.endsWith('|')) return null
  const cells = trimmed.slice(1, -1).split('|').map(cell => cell.trim())
  return cells.some(Boolean) ? cells : null
}

/** Breaks one styled line at spaces, repeating `hang` columns of indent on each following row. */
export function wrapLine(parts: RichLine, columns: number, hang = 0): RichLine[] {
  const rows: Cell[][] = []
  /** The blank cells a continued row starts with. */
  const indent = (): Cell[] => Array.from({ length: hang }, () => ({ text: ' ', width: 1, tone: 'plain' }))
  let row: Cell[] = []
  let width = 0
  // The marker or indent a row starts with is not a place to break it.
  const fixed = hang
  for (const { text, tone } of parts) for (const { segment } of GRAPHEMES.segment(text)) {
    const measured = Bun.stringWidth(segment)
    const cell: Cell = measured > columns ? { text: '?', width: 1, tone } : { text: segment, width: measured, tone }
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
  return rows.map(cells => {
    const line: RichLine = []
    for (const cell of cells) {
      const last = line.at(-1)
      if (last?.tone === cell.tone) last.text += cell.text
      else line.push({ text: cell.text, tone: cell.tone })
    }
    return line
  })
}

/** Turns one line of prose into rows. */
function proseRows(line: string, columns: number): RichLine[] {
  const heading = HEADING.exec(line)
  if (heading) {
    return wrapLine(inline(line.slice(heading[0].length)).map(part => part.tone === 'plain' ? { ...part, tone: 'bold' } : part), columns, 0)
  }
  const item = ITEM.exec(line)
  if (item) {
    const marker = `${' '.repeat(Math.min(DEEPEST_INDENT, item[1]!.length))}${item[3] ?? '•'} `
    // An indent that eats most of a narrow pane costs more than it shows.
    const hang = marker.length * 2 <= columns ? marker.length : 0
    return wrapLine([{ text: marker, tone: 'plain' }, ...inline(line.slice(item[0].length))], columns, hang)
  }
  return wrapLine(inline(line.trimEnd()), columns, 0)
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
  const source = sample.split(/\r?\n/u)
  const rows: RichLine[] = []
  /** The marks that opened a block, which only as many of the same close. */
  let fence = ''
  let inTable = false
  source.forEach((raw) => {
    const marks = FENCE.test(raw) ? /`+|~+/u.exec(raw)![0] : ''
    if (marks && !fence) { fence = marks; inTable = false; return }
    if (fence && marks.startsWith(fence) && raw.trim() === marks) { fence = ''; return }
    if (fence) { rows.push(...wrapLine([{ text: sanitizeDisplaySample(raw.replaceAll('\t', '  ')), tone: 'plain' }], width, 0)); return }
    const line = sanitizeDisplaySample(raw)
    const code = FENCED_LINE.exec(line)
    if (code) { inTable = false; rows.push(...wrapLine([{ text: code[2]!.trim(), tone: 'code' }], width, 0)); return }
    if (!line.trim()) {
      inTable = false
      if (rows.at(-1)?.length) rows.push([])
      return
    }
    const cells = tableCells(line)
    // The separator is dropped only between a heading and its rows, where it says nothing.
    if (cells && inTable && cells.every(cell => /^:?-+:?$/u.test(cell))) return
    inTable = cells !== null
    if (cells) {
      const joined = cells.flatMap((cell, at): RichLine => [...(at ? [{ text: ' · ', tone: 'dim' } as Segment] : []), ...inline(cell)])
      rows.push(...wrapLine(joined, width, 0))
    } else rows.push(...proseRows(line, width))
  })
  while (rows.length && !rows.at(-1)!.length) rows.pop()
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
