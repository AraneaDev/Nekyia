const LEVELS = '▁▂▃▄▅▆▇█'

/** One row of a bar chart `height` rows tall; row 0 is the top. */
export function barRow(values: readonly number[], height: number, row: number): string {
  const most = Math.max(...values, 0)
  const below = (height - 1 - row) * 8
  return values.map(value => {
    const level = most > 0 ? Math.min(8, Math.round(value / most * height * 8) - below) : 0
    // The bottom row keeps a line, so a day without sessions still reads as a day.
    return level > 0 ? LEVELS[level - 1]! : row === height - 1 ? '▁' : ' '
  }).join('')
}
