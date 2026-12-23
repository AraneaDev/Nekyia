import React, { useMemo } from 'react'
import { accent, secondary, selection, selectedText } from './theme'
import { Box, Text } from 'ink'
import type { Row } from '../core/query'
import { projectName, relTime } from '../render'
import { lineWindow, listLines, SPACED_ROWS, type Grouping } from './list-lines'
import { boundedDisplayText, ellipsizedDisplayText, padColumns, scanLimit, suffixByCodeUnits } from './text'

const CLIENT_COLOR: Record<string, string> = {
  claude: 'magenta',
  codex: 'cyan',
  opencode: 'green',
  kilo: 'yellow',
  codebuff: 'blue',
  agy: 'red',
  freebuff: 'blueBright',
  cursor: 'whiteBright',
}

/** The fixed hue for a known client, so the same client reads the same everywhere. */
export function clientColor(client: string): string {
  return CLIENT_COLOR[client] ?? 'white'
}

/**
 * Projects have no fixed set, so their hue is derived from the name. The same
 * project keeps the same colour across runs and machines, which is what makes
 * it scannable; the client hues are excluded so the two columns stay apart.
 */
const PROJECT_COLOR = ['cyan', 'green', 'yellow', 'blue', 'magenta', 'red'] as const

/** A stable hue derived from the project name, so the column is scannable without a fixed palette. */
export function projectColor(project: string): string | undefined {
  if (!project || project === '-') return undefined
  let hash = 0
  for (const char of project) hash = (hash * 31 + char.codePointAt(0)!) >>> 0
  return PROJECT_COLOR[hash % PROJECT_COLOR.length]
}

/** Recency is the ranking signal, so the age column reads as a gradient. */
export function ageEmphasis(endedAt: number, now: number): { dim: boolean; bold: boolean } {
  const age = now - endedAt
  if (!Number.isFinite(age)) return { dim: true, bold: false }
  if (age < 24 * 3_600_000) return { dim: false, bold: true }
  if (age < 7 * 24 * 3_600_000) return { dim: false, bold: false }
  return { dim: true, bold: false }
}

/** Regex metacharacters, escaped so a typed query is matched as literal text. */
const REGEX_META = /[.*+?^${}()|[\]\\]/gu

/**
 * Splits a title around the query so the matching span can be lit. Matching is
 * case-insensitive on the first occurrence only: the point is to show the list
 * reacting to what was typed, not to mark up every letter.
 *
 * The search runs against the original title rather than a lowercased copy,
 * because toLowerCase() does not preserve code-unit offsets: 'İ' is one unit
 * and lowercases to two, so every offset after it drifts and the slices can cut
 * a surrogate pair in half. A split pair lands in two Text nodes with different
 * colours and renders as two replacement glyphs, which is a corrupted frame
 * rather than a missed highlight. The `iu` flags fold case simply, so a few
 * exotic pairs stop matching; a correct title with no highlight is the better
 * of the two outcomes.
 */
export function matchSpans(title: string, queryText: string): [string, string, string] {
  const needle = queryText.trim()
  if (!needle) return [title, '', '']
  const hit = new RegExp(needle.replace(REGEX_META, '\\$&'), 'iu').exec(title)
  if (!hit) return [title, '', '']
  return [title.slice(0, hit.index), hit[0], title.slice(hit.index + hit[0].length)]
}

/**
 * Extracts and bounds a project's directory name for display in a narrow column.
 */
function boundedProjectName(cwd: string | null): string {
  if (!cwd) return '-'
  const columns = 14
  const { sample, truncated } = suffixByCodeUnits(cwd, scanLimit(columns))
  const hasBoundary = /[\\/]/u.test(sample)
  const name = projectName(sample)
  if (truncated && !hasBoundary) {
    return `…${boundedDisplayText(name, columns - 1)}`
  }
  return boundedDisplayText(name, columns)
}

/**
 * Normalizes a number to an integer >= 0.
 */
function naturalNumber(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0
}

/**
 * Ensures the selected index remains within the bounds of the provided total.
 */
function boundedSelection(selected: number, total: number): number {
  if (total === 0) return 0
  const normalized = Number.isFinite(selected) ? Math.floor(selected) : 0
  return Math.min(total - 1, Math.max(0, normalized))
}

/** One rendered session row, given the width it must fill and the query to light inside it. */
export interface ListRowProps {
  bookmarked?: boolean
  row: Row
  index: number
  active: boolean
  now: number
  /** Columns available to this row, so the title fills the pane it is drawn in. */
  columns: number
  /** Current search text, so the matching span can be lit inside the title. */
  query: string
  /** Whether the scroll thumb covers this row; never when the whole list fits. */
  onThumb: boolean
  /** False when every session in the list belongs to the same directory, so naming it says nothing. */
  showProject: boolean
}

/** Gutter, age, client and project columns, with the spaces between them. */
export const ROW_FIXED_COLUMNS = 32
const PROJECT_COLUMNS = 15
/** Kept empty at the end of every row, so a cut title never touches the rule beside it. */
const MARGIN = 2

/** Marks the selected row in the gutter, which also works in a terminal without true color. */
const RAIL = '▌'
/** The part of the gutter that shows how far down the list the screen is. */
const THUMB = '┃'

/**
 * Which rendered rows the visible slice occupies within the whole list, so the
 * gutter can show position the way a scrollbar does. Returns [from, to) over
 * the rows actually drawn. A list that fits gets the full height, which reads
 * as nothing to scroll rather than as a thumb that happens to fill the track.
 */
export function railThumb(start: number, visible: number, total: number): [number, number] {
  const height = naturalNumber(visible)
  const count = naturalNumber(total)
  if (height === 0) return [0, 0]
  if (count <= height) return [0, height]
  // A single row is arithmetically right on a very long list but reads as a
  // stray mark, so the thumb keeps enough body to be seen as a segment.
  const size = Math.max(Math.min(2, height), Math.min(height, Math.floor((height * height) / count)))
  const furthest = count - height
  const at = Math.min(Math.max(0, naturalNumber(start)), furthest)
  const from = Math.round((at / furthest) * (height - size))
  return [from, from + size]
}

/** Columns the title may use once the other columns are paid for. */
export function titleColumns(columns: number, showProject = true): number {
  return Math.max(8, naturalNumber(columns) - MARGIN - ROW_FIXED_COLUMNS + (showProject ? 0 : PROJECT_COLUMNS))
}

/** The mark in the first column of a line: the selection, else the scroll thumb, else nothing. */
function Gutter({ active, onThumb }: { active?: boolean; onThumb: boolean }) {
  return <Text color={active ? accent : undefined} dimColor={!active}>{active ? RAIL : onThumb ? THUMB : ' '}</Text>
}

/** Draws one session on one line: age, client, project and title. */
export function DefaultListRow({ row, active, now, columns, query, onThumb, bookmarked, showProject }: ListRowProps) {
  const client = boundedDisplayText(row.clientLabel ?? row.client, 9) || '?'
  const project = boundedProjectName(row.cwd)
  const suffix = `${bookmarked ? ' ★' : ''}${row.collapsed ? `  +${row.collapsed}` : ''}`
  const room = titleColumns(columns, showProject)
  const title = ellipsizedDisplayText(row.title || 'no prompt recorded', Math.max(1, room - Bun.stringWidth(suffix)))
  // Text the session does not contain must not look like a match.
  const [before, hit, after] = matchSpans(title, row.title ? query : '')
  const age = ageEmphasis(row.endedAt, now)
  return <Text wrap="truncate-end" color={active ? selectedText : undefined} backgroundColor={active ? selection : undefined}>
    <Gutter active={active} onThumb={onThumb}/>
    <Text dimColor={age.dim} bold={age.bold}>{relTime(row.endedAt, now).padStart(4)}</Text>{'  '}
    {/* A client that cannot resume is dimmed: it says how live the session is without another symbol to learn. */}
    <Text color={clientColor(client)} dimColor={row.tier !== 'resume'}>{padColumns(client, 9)}</Text>{' '}
    {showProject && <><Text color={projectColor(project)} dimColor={!projectColor(project)}>{padColumns(project, 14)}</Text>{' '}</>}
    <Text bold={active} dimColor={!row.title}>{before}</Text>
    {hit ? <Text color="black" backgroundColor={accent}>{hit}</Text> : null}
    <Text bold={active}>{after}</Text>
    <Text color={accent}>{suffix}</Text>
    {active ? ' '.repeat(Math.max(0, room - Bun.stringWidth(title + suffix))) : null}
  </Text>
}

/**
 * Draws the visible lines of the session list, virtualized so a large index costs no
 * more to render than a small one.
 *
 * Memoized because scrolling the history moves an offset the list knows nothing
 * about: every prop here is a primitive or a memoized identity, so a detail step
 * that leaves them alone should not rebuild a screen of rows.
 */
export const List = React.memo(function List({
  rows, selected, height, now, columns = 92, query = '', grouping = 'day',
  rowComponent: RowComponent = DefaultListRow, bookmarks, narrowed = false,
}: {
  bookmarks?: ReadonlySet<string>
  rows: Row[]
  selected: number
  /** Lines available, headings included. */
  height: number
  now: number
  /** Current search text, passed to rows so a match can be lit. */
  query?: string
  /** Width of the pane holding the list; the title claims whatever the fixed columns leave. */
  columns?: number
  grouping?: Grouping
  /** Whether a project was chosen, which makes a column repeating it superfluous. */
  narrowed?: boolean
  /** Injectable row component for structural virtualization tests. */
  rowComponent?: React.ComponentType<ListRowProps>
}) {
  const spaced = height >= SPACED_ROWS
  const lines = useMemo(() => listLines(rows, grouping, now, spaced), [rows, grouping, now, spaced])
  const showProject = useMemo(() => !narrowed || rows.some(row => row.cwd !== rows[0]!.cwd), [rows, narrowed])
  const active = boundedSelection(selected, rows.length)
  const [start, end] = lineWindow(lines, active, height)
  const [thumbFrom, thumbTo] = lines.length > end - start ? railThumb(start, end - start, lines.length) : [0, 0]

  return (
    <Box flexDirection="column" width="100%">
      {lines.slice(start, end).map((line, offset) => {
        const onThumb = offset >= thumbFrom && offset < thumbTo
        if (line.kind !== 'row') return <Text key={`line:${start + offset}`} wrap="truncate-end">
          <Gutter onThumb={onThumb}/><Text color={secondary}>{line.kind === 'heading' ? line.text : ''}</Text>
        </Text>
        const row = rows[line.index]!
        return <RowComponent
          key={row.uid} bookmarked={bookmarks?.has(row.uid)} row={row} index={line.index}
          active={line.index === active} now={now} columns={columns} query={query}
          onThumb={onThumb} showProject={showProject}
        />
      })}
    </Box>
  )
})
