import React, { useMemo } from 'react'
import { Box, Text } from 'ink'
import type { MatchEvidence } from '../core/search-match'
import type { SessionDetail } from '../core/session-detail'
import type { Row } from '../core/query'
import type { ScopeFigures, SessionFigures } from '../core/figures'
import { FigureBand, FigureLine } from './FigureBand'
import { headerLines, type HeaderPart } from './header'
import type { BrowseLayout } from './layout'
import { Line, Lines } from './Line'
import { List } from './List'
import type { Grouping } from './list-lines'
import { ProjectSidebar, ProjectStrip, type ProjectCount } from './Projects'
import type { RichLine } from './rich-text'
import { sessionCards, type Cards } from './summary'
import { ellipsizedDisplayText, MAX_DISPLAY_COLUMNS } from './text'
import { accent, panel, quiet, ruled, warning } from './theme'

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
  /** How many of the sessions belong to the chosen project. */
  own: number
  selected: number
  /** The search the sessions answer, which lags behind the typed text. */
  query: string
  grouping: Grouping
  bookmarks: ReadonlySet<string>
  detail: SessionDetail | null
  evidence: MatchEvidence | null
  /** Sessions the last refresh brought. */
  fresh?: ReadonlySet<string>
  /** How far a running refresh is, from 0 to 1; null when there is none. */
  progress?: number | null
  /** What enter would do, or why it cannot. */
  launch: { text: string; problem: boolean }
  projects: readonly ProjectCount[]
  projectIndex: number
  /** Folders with one session that have no entry of their own. */
  folded: number
  figures: ScopeFigures
  figuresFor: (uids: readonly string[]) => ReadonlyMap<string, SessionFigures>
  /** Shown instead of the list and the preview when there is nothing to list. */
  empty: React.ReactNode
  footer: React.ReactNode
}

/** Long lines are hard to read, so wider panes keep the rest empty. */
const TEXT_COLUMNS = 100

/** What stands between two panes: nothing where their backgrounds differ, else a line. */
function Gap({ rows, columns }: { rows: number; columns: number }) {
  return <Box width={columns} height={rows} flexShrink={0}>{!panel && <Text {...ruled}>{Array.from({ length: rows }, () => '│').join('\n')}</Text>}</Box>
}

/** A row between two parts of the screen, drawn as a line where there are no backgrounds. */
function Between({ columns }: { columns: number }) {
  return <Text {...ruled}>{panel ? ' ' : '─'.repeat(Math.min(MAX_DISPLAY_COLUMNS, columns))}</Text>
}

/** The row below the header while the index is refreshed: a thin line that fills up. */
function ProgressLine({ part, columns, margin }: { part: number; columns: number; margin: number }) {
  const width = Math.max(0, Math.min(MAX_DISPLAY_COLUMNS, columns) - 2 * margin)
  // A line without a beginning would look like a border.
  const done = Math.min(width, Math.max(Math.ceil(width / 40), Math.floor(width * part)))
  return <Text>{' '.repeat(margin)}<Text color={accent}>{'━'.repeat(done)}</Text><Text {...ruled}>{'─'.repeat(width - done)}</Text></Text>
}

/** Columns between the edge of a card and its text, on both sides together. */
function cardPadding(roomy: boolean): number {
  return roomy ? 5 : 3
}

/** One card below the list. */
function Card({ lines, columns, rows, roomy }: { lines: RichLine[]; columns: number; rows: number; roomy: boolean }) {
  const [x, y] = roomy ? [2, 1] : [panel ? 1 : 0, 0]
  return <Box width={columns} height={rows} flexShrink={0} backgroundColor={panel} paddingLeft={x} paddingY={y} overflow="hidden">
    <Lines lines={lines} columns={columns - x} rows={rows - 2 * y}/>
  </Box>
}

/** Draws the picker: header, figures, projects, sessions, cards and key hints. */
export function Browse(props: BrowseProps) {
  const { layout, columns, rows, now, sessions, detail, launch, evidence } = props
  const { cards: widths, listRows, previewRows, mainWidth, bodyRows, airy, roomy, margin, gap } = layout
  const row = sessions[props.selected]
  // The launch line keeps its place at the bottom, with a row between it and the cards where there is height to spare.
  const launchRows = airy ? 2 : 1
  const textRows = Math.max(0, previewRows - launchRows)
  const cards: Cards = useMemo(() => {
    const [talk, prompts, files] = [widths.talk, widths.prompts, widths.files].map(width =>
      ({ columns: width ? Math.min(TEXT_COLUMNS, width - cardPadding(roomy)) : 0, rows: Math.max(0, textRows - (roomy ? 2 : 0)), spaced: roomy }))
    return sessionCards(row, detail, evidence, now, { talk: talk!, prompts: prompts!, files: files! })
  }, [row, detail, evidence, now, widths.talk, widths.prompts, widths.files, textRows, roomy])
  const shown = ([[cards.talk, widths.talk], [cards.prompts, widths.prompts], [cards.files, widths.files]] as const).filter(([, width]) => width > 0)
  return <Box flexDirection="column" height={rows} width={columns} overflow="hidden">
    {headerLines({ search: props.search, parts: props.status, columns, lines: layout.header === 'one' ? 1 : 2 })
      .map((line, index) => <Line key={index} line={line}/>)}
    {layout.figures === 'line' && <FigureLine figures={props.figures} columns={columns}/>}
    {layout.projects === 'strip' && <ProjectStrip folded={props.folded} projects={props.projects} selected={props.projectIndex} columns={columns}/>}
    {rows >= 18 && (typeof props.progress === 'number' ? <ProgressLine part={props.progress} columns={columns} margin={margin}/> : <Between columns={columns}/>)}
    {layout.figures === 'band' && <><FigureBand figures={props.figures} columns={columns} roomy={roomy}/><Between columns={columns}/></>}
    <Box height={bodyRows} flexShrink={0} overflow="hidden" paddingX={margin}>
      {layout.projects === 'sidebar' && <>
        <ProjectSidebar projects={props.projects} selected={props.projectIndex} rows={bodyRows - (roomy && previewRows ? launchRows : 0)} columns={layout.sidebarWidth} folded={props.folded} roomy={roomy}/>
        <Gap rows={bodyRows} columns={gap}/>
      </>}
      {sessions.length ? <Box width={mainWidth} flexShrink={0} flexDirection="column">
        <Box height={listRows} flexShrink={0} overflow="hidden">
          <List rows={sessions} own={props.own} selected={props.selected} height={listRows} now={now} columns={mainWidth}
            query={props.query} grouping={props.grouping} bookmarks={props.bookmarks} fresh={props.fresh} figuresFor={props.figuresFor} roomy={roomy}
            narrowed={Boolean(props.projects[props.projectIndex]?.cwd)}/>
        </Box>
        {previewRows > 0 && <>
          <Between columns={mainWidth}/>
          <Box height={textRows} flexShrink={0}>
            {shown.map(([lines, width], at) => <React.Fragment key={at}>{at > 0 && <Gap rows={textRows} columns={gap}/>}<Card lines={lines} columns={width} rows={textRows} roomy={roomy}/></React.Fragment>)}
          </Box>
          {airy && <Text> </Text>}
          {/* Below the cards, because a reason cut in half does not explain anything. */}
          <Text {...(launch.problem ? { color: warning } : quiet)} wrap="truncate-end">{' '.repeat(roomy ? 0 : 1)}{ellipsizedDisplayText(launch.text, mainWidth - 3)}</Text>
        </>}
      </Box> : <Box width={mainWidth} flexShrink={0} flexDirection="column" overflow="hidden" paddingLeft={2} paddingTop={roomy ? 1 : 0}>{props.empty}</Box>}
    </Box>
    {airy && <Between columns={columns}/>}
    {props.footer}
  </Box>
}
