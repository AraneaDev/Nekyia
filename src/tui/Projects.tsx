import React from 'react'
import { Box, Text } from 'ink'
import type { Project } from '../core/projects'
import type { Segment } from './rich-text'
import { boundedPathTail, padColumns, sanitizeDisplaySample } from './text'
import { accent, panel, quiet, secondary, selectedText, selection } from './theme'

/** A project with the number of sessions choosing it lists. */
export type ProjectCount = Project & { count: number }

const STRIP_LABEL = 24

/**
 * A label that fits. A name keeps its end; a label with a parent also keeps the
 * parent, because that is there to tell projects of one name apart.
 */
function shownLabel(label: string, columns: number): string {
  const text = sanitizeDisplaySample(label)
  const room = Math.max(1, columns)
  const slash = text.indexOf('/', 1)
  if (Bun.stringWidth(text) <= room || slash < 0 || room < 8) return boundedPathTail(text, room)
  const rest = text.slice(slash + 1)
  const parent = boundedPathTail(text.slice(0, slash), Math.max(Math.floor(room / 2) - 1, room - 1 - Bun.stringWidth(rest)))
  return `${parent}/${boundedPathTail(rest, room - 1 - Bun.stringWidth(parent))}`
}

/** Lists the projects from top to bottom, scrolled so the chosen one is in view, and counts the folders folded away. */
export function ProjectSidebar({ projects, selected, rows, columns, folded = 0, roomy = false }: {
  projects: readonly ProjectCount[]; selected: number; rows: number; columns: number; folded?: number; roomy?: boolean
}) {
  const told = folded > 0 && rows > 3
  // Roomy adds padding above and below, and a blank row on either side of the entries.
  const visible = Math.max(1, rows - 1 - (told ? 1 : 0) - (roomy ? told ? 4 : 3 : 0))
  const start = Math.max(0, Math.min(selected - Math.floor(visible / 2), projects.length - visible))
  const digits = Math.max(1, ...projects.map(({ count }) => String(count).length))
  const [mark, blank, end] = roomy ? ['▌  ', '   ', '  '] : ['▌ ', '  ', ' ']
  const room = columns - blank.length - end.length - 1 - digits
  return <Box width={columns} height={rows} flexShrink={0} flexDirection="column" overflow="hidden" backgroundColor={panel} paddingY={roomy ? 1 : 0}>
    <Text color={secondary} bold wrap="truncate-end">{blank}PROJECTS</Text>
    {roomy && <Text> </Text>}
    {projects.slice(start, start + visible).map(({ cwd, label, count }, offset) => {
      const active = start + offset === selected
      // Repeated on the parts, which would otherwise take the background of the pane.
      const lit = active ? { backgroundColor: selection } : {}
      return <Text key={cwd ?? ''} wrap="truncate-end" bold={active} {...(!active && !count ? quiet : {})}
        {...(active ? { color: selectedText, backgroundColor: selection } : {})}>
        <Text color={accent} {...lit}>{active ? mark : blank}</Text>{padColumns(shownLabel(label, room), room)}{' '}
        <Text {...lit} {...(active ? { color: accent } : quiet)}>{String(count).padStart(digits)}</Text>{end}
      </Text>
    })}
    {told && roomy && <Text> </Text>}
    {told && <Text {...quiet} wrap="truncate-end">{blank}▸ {folded} one-off folders</Text>}
  </Box>
}

/** Fits the entries around the chosen one on one line, marking what lies beyond either edge. */
export function projectStrip(projects: readonly ProjectCount[], selected: number, columns: number, folded = 0): Array<Segment & { selected?: boolean }> {
  const items = projects.map(({ label, count }, index) => ({
    text: ` ${shownLabel(label, Math.min(STRIP_LABEL, columns - 8 - String(count).length))} ${count} `, selected: index === selected,
    tone: index === selected ? 'accent' as const : count ? 'plain' as const : 'dim' as const,
  }))
  const widths = items.map(({ text }) => Bun.stringWidth(text))
  let from = selected
  let to = selected + 1
  const more = folded ? `  ▸ ${folded} one-off` : ''
  let room = columns - 4 - widths[selected]!
  const told = more.length <= room / 2
  if (told) room -= more.length
  for (let grown = true; grown;) {
    grown = false
    if (to < items.length && widths[to]! <= room) { room -= widths[to++]!; grown = true }
    if (from > 0 && widths[from - 1]! <= room) { room -= widths[--from]!; grown = true }
  }
  return [{ text: from ? ' ‹' : '  ', tone: 'dim' }, ...items.slice(from, to), ...(to < items.length ? [{ text: ' ›', tone: 'dim' as const }] : []), ...(told && more ? [{ text: more, tone: 'dim' as const }] : [])]
}

/** Draws the one-line version. */
export function ProjectStrip({ projects, selected, columns, folded }: { projects: readonly ProjectCount[]; selected: number; columns: number; folded?: number }) {
  return <Text wrap="truncate-end">{projectStrip(projects, selected, columns, folded).map((part, index) =>
    <Text key={index} bold={part.selected} {...(part.tone === 'dim' ? quiet : {})} {...(part.selected ? { color: accent } : {})}
      backgroundColor={part.selected ? selection : undefined}>{part.text}</Text>)}</Text>
}
