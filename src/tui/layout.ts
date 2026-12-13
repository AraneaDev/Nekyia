/** Space assigned to the virtual list and selected preview, excluding chrome. */
export interface PaneLayout {
  mode: 'stack' | 'compact' | 'split'
  listWidth: number
  previewWidth: number
  bodyRows: number
  statsWidth: number
}

/** Reserve stats first so opening them never displaces a side preview. */
export function paneLayout(columns: number, rows: number, chromeRows: number, showStats = true, stacked = false): PaneLayout {
  const bodyRows = Math.max(1, rows - chromeRows)
  const statsWidth = showStats && columns >= 140 && rows >= 18 ? 26 : 0
  const available = columns - (statsWidth ? statsWidth + 2 : 0)
  if (!stacked && available >= 112 && rows >= 18) {
    const listWidth = Math.floor(available * 0.53)
    return { mode: 'split', listWidth, previewWidth: available - listWidth - 2, bodyRows, statsWidth }
  }
  return { mode: rows < 12 ? 'compact' : 'stack', listWidth: available, previewWidth: columns, bodyRows, statsWidth }
}
