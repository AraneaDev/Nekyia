import React, { useMemo } from 'react'
import type { SessionFigures } from '../core/figures'
import { HEADED_ROWS } from './layout'
import { accent, clientPalette, onAccent, quiet, quietSelected, secondary, selection, selectedText, zebra } from './theme'
import { Box, Text } from 'ink'
import type { Row } from '../core/query'
import { projectName, relTime } from '../render'
import { barRow } from './bars'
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
  return clientPalette[client] ?? CLIENT_COLOR[client] ?? 'white'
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
function boundedProjectName(cwd: string | null, columns: number): string {
  if (!cwd) return '-'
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
  /** Whether the last refresh brought this session. */
  fresh?: boolean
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
  layout: TableColumns
  /** What the session amounts to, once it has been counted. */
  figures?: SessionFigures
}

/** Widths of the columns that are not the title; zero for one that is left out. */
export interface TableColumns { project: number; branch: number; activity: number; prompts: number; files: number; title: number; gap: number }

/** Gutter, age and client, with the spaces after them. */
const FIXED = 17
/** Kept empty at the end of every row, so nothing touches what stands beside the list. */
const MARGIN = 2
const PROMPT_BAR = 8

/**
 * Divides a row over its columns. The figures and the branch appear when the
 * title keeps a readable width without them; `longest` is the longest project name.
 */
export function tableColumns(columns: number, showProject: boolean, longest = 14): TableColumns {
  const width = naturalNumber(columns)
  const wide = width >= 150
  const project = showProject ? wide ? Math.min(28, Math.max(12, longest)) : 14 : 0
  const branch = wide ? 18 : 0
  const activity = wide ? 10 : 0
  const prompts = wide ? PROMPT_BAR + 6 : width >= 96 ? 7 : 0
  const files = width >= 96 ? 5 : 0
  // Words are followed by the gap, figures preceded by one column more.
  const gap = width >= 220 ? 2 : 1
  const words = [project, branch].reduce((sum, one) => sum + (one ? one + gap : 0), 0)
  const numbers = [activity, prompts, files].reduce((sum, one) => sum + (one ? one + gap + 1 : 0), 0)
  return { gap, project, branch, activity, prompts, files, title: Math.max(8, width - FIXED - MARGIN - words - numbers) }
}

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

/** The mark in the first column of a line: the selection, else the scroll thumb, else nothing. */
function Gutter({ active, onThumb }: { active?: boolean; onThumb: boolean }) {
  return <Text {...(active ? { color: accent } : quiet)}>{active ? RAIL : onThumb ? THUMB : ' '}</Text>
}

/** A bar and a number, the bar measured against a session of forty prompts. */
function promptCell(prompts: number | null, columns: number): [string, string] {
  const text = prompts === null ? '-' : String(prompts)
  if (columns <= 7) return ['', text.padStart(columns)]
  const bar = prompts ? '━'.repeat(Math.max(1, Math.min(PROMPT_BAR, Math.ceil(prompts / 40 * PROMPT_BAR)))) : ''
  return [bar.padEnd(PROMPT_BAR), text.padStart(columns - PROMPT_BAR)]
}

/** Draws one session as a row of the table. */
export function DefaultListRow({ row, index, active, now, columns, query, onThumb, bookmarked, fresh, layout, figures }: ListRowProps) {
  const client = boundedDisplayText(row.clientLabel ?? row.client, 9) || '?'
  const project = boundedProjectName(row.cwd, Math.max(1, layout.project))
  const suffix = `${bookmarked ? ' ★' : ''}${row.collapsed ? `  +${row.collapsed}` : ''}`
  const title = ellipsizedDisplayText(row.title || 'no prompt recorded', Math.max(1, layout.title - Bun.stringWidth(suffix)))
  // Text the session does not contain must not look like a match.
  const [before, hit, after] = matchSpans(title, row.title ? query : '')
  const age = ageEmphasis(row.endedAt, now)
  const span = relTime(row.endedAt, now)
  const dot = fresh && Bun.stringWidth(span) < 4
  const faint = active ? quietSelected : quiet
  const word = ' '.repeat(layout.gap)
  const [bar, prompts] = figures ? promptCell(figures.prompts, layout.prompts) : ['', '']
  return <Text wrap="truncate-end" {...(active ? { color: selectedText, backgroundColor: selection } : index % 2 ? { backgroundColor: zebra } : {})}>
    <Gutter active={active} onThumb={onThumb}/>
    {dot && <Text color={accent}>●</Text>}
    <Text {...(age.dim ? faint : {})} bold={age.bold}>{span.padStart(dot ? 3 : 4)}</Text>{'  '}
    {/* A client that cannot resume is dimmed: it says how live the session is without another symbol to learn. */}
    <Text {...(row.tier === 'resume' ? { color: clientColor(client) } : clientPalette[client] ? faint : { color: clientColor(client), dimColor: true })}>{padColumns(client, 9)}</Text>{' '}
    {layout.project > 0 && <><Text color={projectColor(project) && secondary} {...(projectColor(project) ? {} : faint)}>{padColumns(project, layout.project)}</Text>{word}</>}
    {layout.branch > 0 && <><Text {...faint}>{padColumns(ellipsizedDisplayText(row.gitBranch ?? '-', layout.branch), layout.branch)}</Text>{word}</>}
    <Text bold={active} {...(row.title ? {} : faint)}>{before}</Text>
    {hit ? <Text color={onAccent} backgroundColor={accent}>{hit}</Text> : null}
    <Text bold={active}>{after}</Text>
    <Text color={accent}>{suffix}</Text>
    {' '.repeat(Math.max(0, layout.title - Bun.stringWidth(title + suffix)))}
    {layout.activity > 0 && <Text color={clientColor(client)}>{word}{' '}{(figures ? barRow(figures.activity, 1, 0, 6) : '').padEnd(layout.activity)}</Text>}
    {layout.prompts > 0 && <>{word}{' '}<Text color={accent}>{bar}</Text><Text {...faint}>{prompts.padStart(layout.prompts - Bun.stringWidth(bar))}</Text></>}
    {layout.files > 0 && <Text {...faint}>{word}{' '}{(figures?.edited ? String(figures.edited.length) : figures ? '-' : '').padStart(layout.files)}</Text>}
    {' '.repeat(Math.max(0, Math.min(MARGIN, columns)))}
  </Text>
}

/** Names the columns, and says so when the order is not simply by time. */
function TableHead({ layout, grouping }: { layout: TableColumns; grouping: Grouping }) {
  const before = ' '.repeat(layout.gap + 1)
  /** One heading in its column. */
  const cell = (name: string, columns: number) => columns ? name.padEnd(columns + layout.gap) : ''
  /** One heading above numbers. */
  const right = (name: string, columns: number) => columns ? before + name.padStart(columns) : ''
  const title = grouping === 'best' ? 'BEST MATCHES' : grouping === 'recent' ? 'MOST RECENT MATCHES' : 'SESSION'
  return <Text color={secondary} bold wrap="truncate-end">
    {'  AGE  CLIENT    '}{cell('PROJECT', layout.project)}{cell('BRANCH', layout.branch)}{boundedDisplayText(title, layout.title).padEnd(layout.title)}
    {layout.activity ? before + 'ACTIVITY'.padEnd(layout.activity) : ''}{layout.prompts > 7 ? before + 'PROMPTS'.padEnd(layout.prompts) : right('PROMPTS', layout.prompts)}{right('FILES', layout.files)}
  </Text>
}

/**
 * Draws the visible lines of the session table, virtualized so a large index costs no
 * more to render than a small one.
 *
 * Memoized because scrolling the history moves an offset the list knows nothing
 * about: every prop here is a primitive or a memoized identity, so a detail step
 * that leaves them alone should not rebuild a screen of rows.
 */
export const List = React.memo(function List({
  rows, own = rows.length, selected, height, now, columns = 92, query = '', grouping = 'day',
  rowComponent: RowComponent = DefaultListRow, bookmarks, fresh, narrowed = false, figuresFor, roomy = false,
}: {
  /** Whether to keep a row clear above and below the names of the columns. */
  roomy?: boolean
  bookmarks?: ReadonlySet<string>
  /** Sessions the last refresh brought, which get a dot. */
  fresh?: ReadonlySet<string>
  rows: Row[]
  /** How many of the rows belong to the chosen project; the others follow below a heading. */
  own?: number
  selected: number
  /** Lines available, headings included. */
  height: number
  now: number
  /** Current search text, passed to rows so a match can be lit. */
  query?: string
  /** Width of the pane holding the list; the title claims whatever the other columns leave. */
  columns?: number
  grouping?: Grouping
  /** Whether a project was chosen, which makes a column repeating it superfluous. */
  narrowed?: boolean
  /** Counts what the sessions on screen amount to. */
  figuresFor?: (uids: readonly string[]) => ReadonlyMap<string, SessionFigures>
  /** Injectable row component for structural virtualization tests. */
  rowComponent?: React.ComponentType<ListRowProps>
}) {
  const lines = useMemo(() => listLines(rows.length, own, height >= SPACED_ROWS), [rows, own, height])
  // The names of the columns cost a row that a short list has to spare.
  const headed = height >= HEADED_ROWS || (lines.length > 0 && lines.length < height)
  const spare = roomy && headed && (height >= HEADED_ROWS || lines.length + 3 <= height)
  const room = height - (headed ? 1 : 0) - (spare ? 2 : 0)
  const layout = useMemo(() => tableColumns(columns, !narrowed || rows.some(row => row.cwd !== rows[0]!.cwd),
    rows.reduce((most, row) => Math.max(most, Bun.stringWidth(boundedProjectName(row.cwd, 28))), 0)), [rows, narrowed, columns])
  const active = boundedSelection(selected, rows.length)
  const [start, end] = lineWindow(lines, active, room)
  const [thumbFrom, thumbTo] = lines.length > end - start ? railThumb(start, end - start, lines.length) : [0, 0]
  const visible = lines.slice(start, end)
  const figures = layout.prompts ? figuresFor?.(visible.flatMap(line => line.kind === 'row' ? rows[line.index]!.uid : [])) : undefined

  return (
    <Box flexDirection="column" width="100%">
      {spare && <Text> </Text>}
      {headed && <TableHead layout={layout} grouping={grouping}/>}
      {spare && <Text> </Text>}
      {visible.map((line, offset) => {
        const onThumb = offset >= thumbFrom && offset < thumbTo
        if (line.kind !== 'row') return <Text key={`line:${start + offset}`} wrap="truncate-end">
          <Gutter onThumb={onThumb}/><Text color={secondary} bold>{line.kind === 'heading' ? ` ${line.text}` : ''}</Text>
        </Text>
        const row = rows[line.index]!
        return <RowComponent
          key={row.uid} bookmarked={bookmarks?.has(row.uid)} fresh={fresh?.has(row.uid)} row={row} index={line.index}
          active={line.index === active} now={now} columns={columns} query={query}
          onThumb={onThumb} layout={layout} figures={figures?.get(row.uid)}
        />
      })}
    </Box>
  )
})
