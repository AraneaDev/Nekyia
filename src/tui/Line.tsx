import React from 'react'
import { Box, Text } from 'ink'
import type { RichLine, Tone } from './rich-text'
import { accent, secondary } from './theme'

const STYLE: Record<Tone, React.ComponentProps<typeof Text>> = {
  plain: {}, bold: { bold: true }, code: { color: 'cyan' }, dim: { dimColor: true }, title: { color: secondary },
  accent: { color: accent }, warn: { color: 'yellow' }, hit: { color: 'black', backgroundColor: accent },
}

/** Draws one row of styled text. An empty row still takes its line. */
export function Line({ line }: { line: RichLine }) {
  return <Text wrap="truncate-end">
    {line.length ? line.map(({ text, tone, color }, index) =>
      <Text key={index} {...STYLE[tone]} {...(color ? { color } : {})}>{text}</Text>) : ' '}
  </Text>
}

/** A column of rows, one empty column in from the rule beside it. */
export function Lines({ lines, columns, rows }: { lines: readonly RichLine[]; columns: number; rows: number }) {
  return <Box width={columns} height={rows} flexShrink={0} flexDirection="column" overflow="hidden" paddingLeft={1}>
    {lines.slice(0, rows).map((line, index) => <Line key={index} line={line}/>)}
  </Box>
}
