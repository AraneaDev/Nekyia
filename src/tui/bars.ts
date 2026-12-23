const LEVELS = '▁▂▃▄▅▆▇█'

/**
 * One row of a bar chart `height` rows tall; row 0 is the top. Fewer than eight
 * eighths leave air above the tallest bar, for charts on neighboring rows.
 */
export function barRow(values: readonly number[], height: number, row: number, eighths = 8): string {
  const most = Math.max(...values, 0)
  const below = (height - 1 - row) * 8
  return values.map(value => {
    const level = most > 0 ? Math.min(8, Math.round(value / most * height * eighths) - below) : 0
    // The bottom row keeps a line, so a day without sessions still reads as a day.
    return level > 0 ? LEVELS[level - 1]! : row === height - 1 ? '▁' : ' '
  }).join('')
}

/** Rows of the band: a padding row above and below, the label, the figure and its remark, and a blank one when there is room. */
export const bandRows = (roomy: boolean): number => roomy ? 6 : 5
