import React, { useMemo } from 'react'
import { Box, Text } from 'ink'
import type { MatchEvidence } from '../core/search-match'
import type { SessionDetail } from '../core/session-detail'
import type { Row } from '../core/query'
import { headerLines, type HeaderPart } from './header'
import { stackRows, type BrowseLayout } from './layout'
import { Line, Lines } from './Line'
import { List } from './List'
import { listLines, type Grouping } from './list-lines'
import { ProjectSidebar, ProjectStrip, type ProjectCount } from './Projects'
import type { ResultStats } from './result-stats'
import { StatsPanel } from './StatsPanel'
import { previewPane, type PreviewPane } from './summary'
import { ellipsizedDisplayText, MAX_DISPLAY_COLUMNS } from './text'

/** Everything the browse view draws. It holds no state of its own. */
export interface BrowseProps {
  layout: BrowseLayout
  columns: number
  rows: number
  now: number
  /** Search text as typed, and the status beside or above it. */
  search: string
  status: readonly HeaderPart[]
  sessions: Row[]
  selected: number
  /** The search the sessions answer, which lags behind the typed text. */
  query: string
  grouping: Grouping
  bookmarks: ReadonlySet<string>
  detail: SessionDetail | null
  evidence: MatchEvidence | null
  /** What enter would do, or why it cannot. */
  launch: { text: string; problem: boolean }
  projects: readonly ProjectCount[]
  projectIndex: number
  stats: ResultStats
  overflowed: boolean
  /** Shown instead of the list and the preview when there is nothing to list. */
  empty: React.ReactNode
  footer: React.ReactNode
}

/** Long lines are hard to read, so wider panes keep the rest empty. */
const TEXT_COLUMNS = 100
/** Below this width, files beside the text would leave neither enough room. */
const FILES_BESIDE = 72

/** A rule from top to bottom between two panes. */
function VerticalRule({ rows }: { rows: number }) {
  return <Box width={1} height={rows} flexShrink={0}><Text dimColor>{Array.from({ length: rows }, () => '│').join('\n')}</Text></Box>
}

/** A rule across the screen. */
function HorizontalRule({ columns }: { columns: number }) {
  return <Text dimColor>{'─'.repeat(Math.min(MAX_DISPLAY_COLUMNS, columns))}</Text>
}

/** The widths of the text and, when there are files to put beside it, of their column. */
function previewColumns({ preview, previewWidth, filesWidth }: BrowseLayout, detail: SessionDetail | null): { talk: number; files: number } {
  if (preview === 'side') return { talk: previewWidth, files: filesWidth }
  if (preview !== 'below' || previewWidth < FILES_BESIDE || !detail?.files.entries.length) return { talk: previewWidth, files: 0 }
  const files = Math.min(64, Math.floor(previewWidth * 0.42))
  return { talk: previewWidth - files - 1, files }
}

/** Draws the picker: header, sessions, preview and key hints. */
export function Browse(props: BrowseProps) {
  const { layout, columns, rows, now, sessions, detail, launch } = props
  const { bodyRows, rules } = layout
  const below = layout.preview === 'below' || layout.preview === 'line'
  const wanted = below && sessions.length ? listLines(sessions, props.grouping, now).length : 0
  const split = !below || !sessions.length ? { list: bodyRows, preview: layout.preview === 'side' ? bodyRows : 0 }
    : layout.preview === 'line' ? { list: Math.max(1, bodyRows - 1), preview: Math.min(1, bodyRows - 1) }
      : stackRows(bodyRows, wanted)
  const width = previewColumns(layout, detail)
  // The launch line keeps its place at the bottom, except where the preview is a single line.
  const launchRows = split.preview > 1 ? 1 : 0
  const textRows = split.preview - launchRows
  const row = sessions[props.selected]
  const { evidence } = props
  const textColumns = Math.min(TEXT_COLUMNS, width.talk - 2)
  const filesColumns = Math.max(0, width.files - 2)
  // Typing redraws the header on every key, and need not wrap the reply again.
  const pane: PreviewPane = useMemo(() => previewPane(row, detail, evidence, { columns: textColumns, rows: textRows, filesColumns, now }),
    [row, detail, evidence, textColumns, textRows, filesColumns, now])
  const paneColumns = width.talk + (width.files ? width.files + 1 : 0)
  const preview = split.preview > 0 && <Box width={paneColumns} height={split.preview} flexShrink={0} flexDirection="column" overflow="hidden">
    <Box height={textRows} flexShrink={0}>
      <Lines lines={pane.talk} columns={width.talk} rows={textRows}/>
      {width.files > 0 && <><VerticalRule rows={textRows}/><Lines lines={pane.files} columns={width.files} rows={textRows}/></>}
    </Box>
    {/* Below both columns, because a reason cut in half does not explain anything. */}
    {launchRows > 0 && <Box paddingLeft={1}><Text dimColor={!launch.problem} color={launch.problem ? 'yellow' : undefined} wrap="truncate-end">
      {ellipsizedDisplayText(launch.text, paneColumns - 2)}</Text></Box>}
  </Box>
  const besideList = layout.preview === 'side' ? layout.previewWidth + 1 + (layout.filesWidth ? layout.filesWidth + 1 : 0) : 0
  return <Box flexDirection="column" height={rows} width={columns} overflow="hidden">
    {headerLines({ search: props.search, parts: props.status, columns, lines: layout.header === 'one' ? 1 : 2 })
      .map((line, index) => <Line key={index} line={line}/>)}
    {layout.projects === 'strip' && <ProjectStrip projects={props.projects} selected={props.projectIndex} columns={columns}/>}
    {rules && <HorizontalRule columns={columns}/>}
    <Box height={split.list} flexShrink={0} overflow="hidden">
      {layout.projects === 'sidebar' && <>
        <ProjectSidebar projects={props.projects} selected={props.projectIndex} rows={split.list} columns={layout.sidebarWidth}/>
        <VerticalRule rows={split.list}/>
      </>}
      {sessions.length ? <>
        <Box width={layout.listWidth} flexShrink={0}>
          <List rows={sessions} selected={props.selected} height={split.list} now={now} columns={layout.listWidth}
            query={props.query} grouping={props.grouping} bookmarks={props.bookmarks}
            narrowed={Boolean(props.projects[props.projectIndex]?.cwd)}/>
        </Box>
        {layout.preview === 'side' && <><VerticalRule rows={split.list}/>{preview}</>}
      </> : <Box width={layout.listWidth + besideList} flexShrink={0} flexDirection="column" overflow="hidden" paddingLeft={1}>{props.empty}</Box>}
      {layout.statsWidth > 0 && <>
        <VerticalRule rows={split.list}/>
        <Box paddingLeft={1}><StatsPanel stats={props.stats} columns={layout.statsWidth - 1} rows={split.list} overflowed={props.overflowed}/></Box>
      </>}
    </Box>
    {below && sessions.length > 0 && <>
      {layout.preview === 'below' && split.preview > 0 && <HorizontalRule columns={columns}/>}
      <Box height={split.preview} flexShrink={0} overflow="hidden">{preview}</Box>
    </>}
    {rules && <HorizontalRule columns={columns}/>}
    {props.footer}
  </Box>
}
