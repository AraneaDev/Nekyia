import React from 'react'
import { Box } from 'ink'
import type { ScopeFigures } from '../core/figures'
import { barRow } from './bars'
import { Line } from './Line'
import { clientColor } from './List'
import { cutLine, type RichLine, type Segment } from './rich-text'
import { accent, band, clientPalette, secondary, warning } from './theme'

/** A number with separators. */
const count = (value: number): string => value.toLocaleString('en-US')
/** A count with its noun. */
const plural = (value: number, word: string): string => `${count(value)} ${word}${value === 1 ? '' : 's'}`
const COUNTING = 'counting…'

/** Shares of a line in client colors, the smallest one taking what rounding left. */
function clientBar(clients: ScopeFigures['clients'], columns: number): RichLine {
  let left = columns
  return clients.map(({ client, share }, at) => {
    const width = at === clients.length - 1 ? left : Math.min(left, Math.round(share * columns))
    left -= width
    return { text: '━'.repeat(width), tone: 'bold', color: clientColor(client) } as Segment
  }).filter(part => part.text)
}

/** Client names with their share, as many as fit whole. */
function clientNames(clients: ScopeFigures['clients'], columns: number): RichLine {
  const line: RichLine = []
  let left = columns
  for (const { client, share } of clients) {
    const text = `${line.length ? '  ' : ''}${client} ${share > 0 && share < 0.005 ? '<1' : Math.round(share * 100)}%`
    if (text.length > left) break
    left -= text.length
    line.push({ text, tone: 'plain', color: clientColor(client) })
  }
  return line
}

/** What one tile says: its label, the figure, and a remark. */
function tiles(figures: ScopeFigures, columns: number): Array<{ color: string; lines: [string, RichLine, RichLine] }> {
  const { counting, sessions, thisWeek, days, clients, prompts, files, busiest } = figures
  /** The figure of a tile, or why there is none. */
  const big = (value: string | null): RichLine => [value === null ? { text: counting ? COUNTING : 'not recorded', tone: 'dim' } : { text: value, tone: 'bold' }]
  /** A remark. */
  const dim = (text: string): RichLine => [{ text, tone: 'dim' }]
  const shown = days.slice(-Math.max(7, columns))
  return [
    { color: secondary, lines: ['SESSIONS', big(count(sessions)), [{ text: `${count(thisWeek)} this week`, tone: thisWeek ? 'accent' : 'dim' }]] },
    { color: accent, lines: [`LAST ${shown.length} DAYS`, [{ text: barRow(shown, 2, 0), tone: 'accent' }], [{ text: barRow(shown, 2, 1), tone: 'accent' }]] },
    { color: clientPalette.claude ?? 'magenta', lines: ['CLIENTS', clientBar(clients, columns), clientNames(clients, columns)] },
    { color: clientPalette.codex ?? 'cyan', lines: ['YOUR PROMPTS', big(prompts === null ? null : count(prompts)), dim(prompts && sessions ? `${count(Math.max(1, Math.round(prompts / sessions)))} per session` : '')] },
    { color: warning, lines: ['FILES EDITED', big(files === null ? null : count(files.count)), dim(files?.most ? `most: ${files.most}` : '')] },
    { color: clientPalette.opencode ?? 'green', lines: ['BUSIEST', [{ text: busiest?.day ?? '-', tone: 'bold' }], dim(busiest ? `around ${String(busiest.hour).padStart(2, '0')}:00` : '')] },
  ]
}

/** The figures above the list: as many tiles as the width carries, each five rows tall. */
export function FigureBand({ figures, columns }: { figures: ScopeFigures; columns: number }) {
  const shown = columns >= 230 ? 6 : columns >= 140 ? 5 : 4
  const width = Math.floor((columns - 2 - (shown - 1)) / shown)
  const inner = width - 4
  return <Box paddingLeft={1} columnGap={1} height={5} flexShrink={0} overflow="hidden">
    {tiles(figures, inner).slice(0, shown).map(({ color, lines: [label, figure, remark] }, at) => {
      const wide = at === shown - 1 ? columns - 2 - at * (width + 1) : width
      const edge: Segment = { text: '▎ ', tone: 'plain', color }
      const rows: RichLine[] = [[edge], [edge, { text: label, tone: 'dim' }], [edge, ...figure], [edge, ...remark], [edge]]
      return <Box key={label} width={wide} flexShrink={0} flexDirection="column" backgroundColor={band}>
        {rows.map((line, row) => <Line key={row} line={cutLine(line, wide - 2)}/>)}
      </Box>
    })}
  </Box>
}

/** The same figures on one line, the least telling ones last because they are cut first. */
export function FigureLine({ figures, columns }: { figures: ScopeFigures; columns: number }) {
  const { thisWeek, days, clients, prompts } = figures
  const parts: RichLine[] = [
    [{ text: count(thisWeek), tone: thisWeek ? 'accent' : 'plain' }, { text: ' this week', tone: 'dim' }], [{ text: barRow(days.slice(-14), 1, 0), tone: 'accent' }],
    clientNames(clients, 34), ...(prompts === null ? [] : [[{ text: plural(prompts, 'prompt'), tone: 'dim' } as Segment]]),
  ]
  const line = parts.filter(part => part.length).flatMap((part, at): RichLine => [{ text: at ? '  ' : ' ', tone: 'plain' }, ...part])
  return <Line line={cutLine(line, columns - 1)}/>
}
