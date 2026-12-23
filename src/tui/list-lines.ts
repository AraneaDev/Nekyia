import type { Row } from '../core/query'
import type { PickerFilters } from './state'

/** One line of the session list. Only rows can be selected. */
export type ListLine = { kind: 'heading'; text: string } | { kind: 'gap' } | { kind: 'row'; index: number }
/** Whether the list is divided into days, or is one block in the order of a search. */
export type Grouping = 'day' | 'best' | 'recent'

/** Chooses the headings. Without search text every order is by time, so days always apply there. */
export function groupingFor(queryText: string, sort: PickerFilters['sort']): Grouping {
  if (!queryText.trim()) return 'day'
  return sort === 'recent' ? 'recent' : 'best'
}

/** A pane shorter than this shows more sessions rather than blank lines between the groups. */
export const SPACED_ROWS = 12

/** Lays the sessions out below their headings, in the order they came. */
export function listLines(rows: readonly Row[], grouping: Grouping, now: number, spaced = true): ListLine[] {
  if (!rows.length) return []
  if (grouping !== 'day') {
    return [
      { kind: 'heading', text: grouping === 'best' ? 'BEST MATCHES' : 'MOST RECENT' },
      ...rows.map((_, index): ListLine => ({ kind: 'row', index })),
    ]
  }
  const today = new Date(now)
  /** Local midnight, counted in calendar days because a day is not always 24 hours. */
  const midnight = (daysAgo: number) => new Date(today.getFullYear(), today.getMonth(), today.getDate() - daysAgo).getTime()
  const starts: Array<[number, string]> = [[midnight(0), 'TODAY'], [midnight(1), 'YESTERDAY'], [midnight(6), 'THIS WEEK']]
  const lines: ListLine[] = []
  let current = ''
  rows.forEach((row, index) => {
    const group = starts.find(([start]) => row.endedAt >= start)?.[1] ?? 'OLDER'
    if (group !== current) {
      if (current && spaced) lines.push({ kind: 'gap' })
      lines.push({ kind: 'heading', text: group })
      current = group
    }
    lines.push({ kind: 'row', index })
  })
  return lines
}

/**
 * Returns [start, end) over the lines so only the visible ones are rendered.
 * The selected session is always among them, and so is the heading right above
 * it whenever there is room for both.
 */
export function lineWindow(lines: readonly ListLine[], selected: number, height: number): [number, number] {
  const rows = Number.isFinite(height) ? Math.max(0, Math.floor(height)) : 0
  if (!lines.length || !rows) return [0, 0]
  if (lines.length <= rows) return [0, lines.length]
  const wanted = Number.isFinite(selected) ? Math.max(0, Math.floor(selected)) : 0
  const found = lines.findIndex(line => line.kind === 'row' && line.index === wanted)
  const at = found < 0 ? lines.length - 1 : found
  const start = Math.min(Math.max(0, at - rows + 1), lines.length - rows)
  return [start, start + rows]
}
