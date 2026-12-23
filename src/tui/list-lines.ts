import type { PickerFilters } from './state'

/** One line of the session list. Only rows can be selected. */
export type ListLine = { kind: 'heading'; text: string } | { kind: 'gap' } | { kind: 'row'; index: number }
/** What the order of the list says about it. */
export type Grouping = 'day' | 'best' | 'recent'

/** Tells how the list is ordered. Without search text every order is by time. */
export function groupingFor(queryText: string, sort: PickerFilters['sort']): Grouping {
  if (!queryText.trim()) return 'day'
  return sort === 'recent' ? 'recent' : 'best'
}

/** A pane shorter than this shows more sessions rather than blank lines. */
export const SPACED_ROWS = 12

/** Lays out the sessions of the chosen project, and below a heading those from elsewhere. */
export function listLines(count: number, own = count, spaced = true): ListLine[] {
  /** The lines of the rows in this range. */
  const rows = (from: number, to: number): ListLine[] => Array.from({ length: Math.max(0, to - from) }, (_, at) => ({ kind: 'row', index: from + at }))
  if (own >= count) return rows(0, count)
  return [...rows(0, own), ...(spaced ? [{ kind: 'gap' } as const] : []), { kind: 'heading', text: 'RECENT ELSEWHERE' }, ...rows(own, count)]
}

/**
 * Returns [start, end) over the lines so only the visible ones are rendered.
 * The selected session is always among them.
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
