import { typedOnly, type RetainedTurn } from '../core/session-detail'
import { typedPrompt } from '../render'
import { layoutRows, wrapLine, type RichLine, type Segment } from './rich-text'
import type { ReaderAnchor } from './state'

/** One literal match identified in stored turn coordinates. */
export interface HistoryHit { ordinal: number; start: number; end: number }
/** A turn as the reader shows it. */
export interface ReaderTurn extends RetainedTurn {
  /** Place among the prompts that were typed; nothing for other turns. */
  number?: number
  /** Where the shown text starts in the stored turn. */
  from?: number
  /** Stands above a turn of a history that does not know its order. */
  label?: string
}
/**
 * A rendered row with an explicit mapping to original source offsets.
 *
 * The row above a prompt and the spacer above a turn belong to that turn but
 * sit before its text, at offsets -1 and -2. At offset 0 they would share a
 * position with the first row of the text, so scrolling onto them would
 * resolve straight back to that row and the reader could never move up.
 */
export interface HistoryLine {
  line: RichLine
  ordinal: number | null
  offset: number
  endOffset: number
  /** The turn a row came from when the history does not know its order. */
  legacyOrdinal?: number
  kind: 'text' | 'code' | 'prompt' | 'client' | 'heading' | 'spacer'
  /** The number of a prompt, on the row that shows it. */
  number?: number
}

/** The offset of the row above a prompt, before any of its text. */
export const HEADING_OFFSET = -1
const SPACER_OFFSET = -2

/**
 * The turns worth showing: what was typed gets a number and loses what the
 * client wrote around it, and a turn that was stored twice in a row is shown
 * once. `aliases` says which shown turn stands in for one that was left out.
 */
export function readerTurns(turns: readonly RetainedTurn[]): { turns: ReaderTurn[]; aliases: ReadonlyMap<number, number> } {
  const typed = new Map(typedOnly(turns.map(turn => ({ ...turn, size: turn.text.length }))).map((turn, index) => [turn.ordinal, { text: turn.text, number: index + 1 }]))
  const shown: ReaderTurn[] = []
  const aliases = new Map<number, number>()
  turns.forEach((turn, index) => {
    const prompt = typed.get(turn.ordinal)
    const previous = shown.at(-1)
    const next = turns[index + 1]
    // Of a prompt that was stored twice the last one counts, and of a reply the first.
    if (!prompt && next && turn.role === 'user' && typed.has(next.ordinal) && typedPrompt(turn.text) === typed.get(next.ordinal)!.text) {
      aliases.set(turn.ordinal, next.ordinal)
      return
    }
    const copy = !prompt && index > 0 && turns[index - 1]!.role === turn.role && turns[index - 1]!.text === turn.text
    if (copy || !turn.text.trim()) { if (previous) aliases.set(turn.ordinal, previous.ordinal); return }
    if (!prompt) { shown.push(turn); return }
    const text = prompt.text.startsWith('! ') && !turn.text.includes(prompt.text) ? prompt.text.slice(2) : prompt.text
    const from = turn.text.indexOf(text)
    shown.push(from < 0 ? { ...turn, number: prompt.number } : { ...turn, text, from, number: prompt.number })
  })
  return { turns: shown, aliases }
}

/** Literal Unicode matching retains the database text's UTF-16 offsets. */
export function findHistory(turns: readonly ReaderTurn[], text: string): HistoryHit[] {
  if (!text) return []
  const escaped = text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  const expression = new RegExp(escaped, 'giu')
  return turns.flatMap(turn => [...turn.text.matchAll(expression)].map(match => ({
    ordinal: turn.ordinal, start: (turn.from ?? 0) + match.index, end: (turn.from ?? 0) + match.index + match[0].length,
  })))
}

/** Move through hits with wraparound; an empty result has no selected hit. */
export function nextHit(index: number, count: number, direction: 1 | -1): number {
  if (count <= 0) return -1
  if (index < 0) return direction === 1 ? 0 : count - 1
  return (index + direction + count) % count
}

const bidi = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u206f\ufeff]/u
const control = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u
/** Text that shows as it is stored. */
const CLEAN = /^[^\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029\u061c\u200e\u200f\u202a-\u202e\u2066-\u206f\ufeff]*$/u

/** Text that shows as it is stored has every character in its own place. */
const same = (at: number): number => at

/** Text that is safe to draw, and where each of its characters stands in the original. */
function safeText(text: string): { safe: string; locate: (at: number) => number } {
  if (CLEAN.test(text)) return { safe: text, locate: same }
  let safe = ''
  const offsets: number[] = []
  for (let index = 0; index < text.length;) {
    const char = String.fromCodePoint(text.codePointAt(index)!)
    if (!bidi.test(char) && !(char === '\r' && text[index + 1] === '\n')) {
      const replacement = char === '\n' ? '\n' : char === '\t' ? '  ' : control.test(char) ? ' ' : char
      safe += replacement
      for (let unit = 0; unit < replacement.length; unit++) offsets.push(index + Math.min(unit, char.length - 1))
    }
    index += char.length
  }
  /** Where a shown character stands in the original. */
  const locate = (at: number): number => offsets[at] ?? text.length
  return { safe, locate }
}

/** Splits a stretch where its characters do not follow each other in the original. */
function located(part: Segment, locate: (at: number) => number, from: number): Segment[] {
  if (part.at === undefined) return [part]
  const out: Segment[] = []
  let start = 0
  for (let index = 1; index <= part.text.length; index++) {
    if (index < part.text.length && locate(part.at + index) === locate(part.at + index - 1) + 1) continue
    out.push({ ...part, text: part.text.slice(start, index), at: from + locate(part.at + start) })
    start = index
  }
  return out
}

/** Columns a prompt gives up for the bar beside it and its number. */
export const PROMPT_COLUMNS = 7

/**
 * Lays out the conversation while carrying offsets into the original turns.
 * `airy` gives prompts a row of their own above and below the text.
 */
export function buildHistoryLines(turns: readonly ReaderTurn[], columns: number, airy = false): HistoryLine[] {
  const width = Math.max(1, Math.min(512, Math.floor(columns) || 1))
  const lines: HistoryLine[] = []
  for (const turn of turns) {
    const { ordinal, number, from = 0 } = turn
    const prompt = number !== undefined
    const kind = prompt ? 'prompt' : turn.role === 'user' && !turn.label ? 'client' : 'text'
    /** Adds a row without text of its own. */
    const blank = (offset: number, as: HistoryLine['kind']): void => { lines.push({ line: [], ordinal, offset, endOffset: offset, kind: as }) }
    if (lines.length) blank(SPACER_OFFSET, 'spacer')
    if (turn.label) lines.push({ line: [{ text: turn.label, tone: 'title' }], ordinal, offset: HEADING_OFFSET, endOffset: HEADING_OFFSET, kind: 'heading' })
    if (prompt && airy) blank(HEADING_OFFSET, 'prompt')
    const { safe, locate } = safeText(turn.text)
    const rows = layoutRows(safe, prompt ? Math.max(1, width - PROMPT_COLUMNS) : width, true)
    rows.forEach((row, index) => {
      const line = row.line.flatMap(part => located(part, locate, from))
      const last = line.findLast(part => part.at !== undefined)
      const offset = from + locate(row.at)
      lines.push({
        line, ordinal, offset, endOffset: last ? last.at! + last.text.length : offset,
        kind: row.code && !prompt ? 'code' : kind, ...(prompt && !index ? { number } : {}),
      })
    })
    if (prompt && airy) blank(from + turn.text.length, 'prompt')
  }
  return lines
}

/** Rows without a place in the conversation, such as the files below it. */
export function looseLines(texts: readonly string[], columns: number, kind: HistoryLine['kind'] = 'client'): HistoryLine[] {
  return texts.flatMap(text => wrapLine([{ text: safeText(text).safe.replaceAll('\n', ' '), tone: kind === 'heading' ? 'title' : 'plain' }], Math.max(1, columns)))
    .map(line => ({ line, ordinal: null, offset: 0, endOffset: 0, kind }))
}

/** Lights the hits inside one row, the current one brighter than the rest. */
export function litLine({ line, ordinal }: HistoryLine, hits: readonly HistoryHit[], current: HistoryHit | undefined): RichLine {
  const own = hits.filter(hit => hit.ordinal === ordinal)
  if (!own.length) return line
  return line.flatMap((part): Segment[] => {
    if (part.at === undefined) return [part]
    const out: Segment[] = []
    let from = part.at
    const end = part.at + part.text.length
    /** Adds the text up to a place in the source. */
    const until = (to: number, tone: Segment['tone']): void => {
      if (to > from) out.push({ ...part, text: part.text.slice(from - part.at!, to - part.at!), at: from, tone })
      from = Math.max(from, to)
    }
    for (const hit of own) {
      if (hit.end <= from || hit.start >= end) continue
      until(hit.start, part.tone)
      until(Math.min(end, hit.end), hit === current ? 'hit' : 'found')
    }
    until(end, part.tone)
    return out
  })
}

/** What a row says, without its tones. */
export const rowText = ({ line }: HistoryLine): string => line.map(part => part.text).join('')

/** Where each prompt starts: the row that comes to the top when jumping to it. */
export function promptRows(lines: readonly HistoryLine[]): { number: number; row: number }[] {
  return lines.flatMap(({ number, ordinal }, index) => {
    if (number === undefined) return []
    const above = lines[index - 1]
    return [{ number, row: above?.ordinal === ordinal && above.kind === 'prompt' ? index - 1 : index }]
  })
}

/** The last place in an ascending list that is not above `value`, or -1. */
export function lastUpTo(count: number, at: (index: number) => number, value: number): number {
  let [low, high] = [0, count]
  while (low < high) {
    const middle = (low + high) >> 1
    if (at(middle) <= value) low = middle + 1
    else high = middle
  }
  return low - 1
}

/** The row each hit is on. One letter can have a hundred thousand hits, so rows are searched by halves. */
export function hitRowsOf(lines: readonly HistoryLine[], hits: readonly HistoryHit[]): number[] {
  const spans = new Map<number | null, { from: number; count: number }>()
  lines.forEach((line, index) => {
    const ordinal = line.legacyOrdinal ?? line.ordinal
    const span = spans.get(ordinal)
    if (span) span.count++
    else spans.set(ordinal, { from: index, count: 1 })
  })
  return hits.map(hit => {
    const span = spans.get(hit.ordinal)
    return span ? span.from + Math.max(0, lastUpTo(span.count, index => lines[span.from + index]!.offset, hit.start)) : 0
  })
}

/**
 * The scrollbar beside the text: where the view is, and where the hits are.
 * One character per row of the view.
 */
export function rail(view: number, total: number, top: number, hitRows: readonly number[]): ('track' | 'view' | 'hit')[] {
  const cells = Array.from({ length: Math.max(0, view) }, (): 'track' | 'view' | 'hit' => 'track')
  if (!cells.length) return cells
  const size = Math.max(1, Math.min(view, Math.round(view * view / Math.max(1, total))))
  const start = total <= view ? 0 : Math.round((view - size) * top / (total - view))
  cells.fill('view', start, start + size)
  for (const row of hitRows) {
    const cell = Math.min(view - 1, Math.floor(row * view / Math.max(view, total)))
    if (size > 1 || cell !== start) cells[cell] = 'hit'
  }
  return cells
}

/** Locate a semantic anchor after reflow, falling back only for missing/legacy turns. */
export function anchorLine(lines: readonly HistoryLine[], anchor: ReaderAnchor): number {
  if (anchor.ordinal !== null) {
    // The remembered row, as long as it still is the same place.
    const same = lines[anchor.fallbackLine]
    if (same?.ordinal === anchor.ordinal && same.offset === anchor.offset) return anchor.fallbackLine
    const candidates = lines.map((line, index) => ({ line, index })).filter(item => item.line.ordinal === anchor.ordinal)
    const containing = candidates.find(item => item.line.endOffset > item.line.offset
      && anchor.offset >= item.line.offset && anchor.offset < item.line.endOffset)
    if (containing) return containing.index
    const preceding = candidates.filter(item => item.line.offset <= anchor.offset).at(-1)
    if (preceding) return preceding.index
    if (candidates.length) return candidates[0]!.index
  }
  return Math.max(0, Math.min(lines.length - 1, anchor.fallbackLine))
}
