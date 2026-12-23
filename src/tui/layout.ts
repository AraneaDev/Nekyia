import type { LayoutState } from '../core/layout-state'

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

/** Where every part of the browse view goes. Pane widths leave out the one-column separators between them. */
export interface BrowseLayout {
  /** Title, search and status share one line, or search has a line of its own. */
  header: 'one' | 'two'
  projects: 'sidebar' | 'strip' | 'hidden'
  preview: 'side' | 'below' | 'line' | 'hidden'
  /** Whether there is height to spare for horizontal rules. */
  rules: boolean
  sidebarWidth: number
  statsWidth: number
  listWidth: number
  previewWidth: number
  /** Zero unless the files have a column of their own. */
  filesWidth: number
  bodyRows: number
}

const MIN_LIST = 44
const MIN_PREVIEW = 30
/** 100 columns of text and one of padding on either side: longer lines are hard to read. */
const WIDEST_AUTO_PREVIEW = 102
const FILES_WIDTH = 64

/** Decides the browse view from the terminal size and the user's own arrangement. */
export function browseLayout(columns: number, rows: number, state: LayoutState): BrowseLayout {
  const wide = columns >= 140 && rows >= 18
  const rules = rows >= 18
  const header = columns >= 112 ? 'one' : 'two'
  const statsWidth = state.stats && wide ? 26 : 0
  const projects = !state.projects || rows < 12 ? 'hidden' : wide && !statsWidth ? 'sidebar' : 'strip'
  const sidebarWidth = projects === 'sidebar' ? Math.min(22, Math.max(19, Math.floor(columns / 7))) : 0
  const chrome = (header === 'one' ? 1 : 2) + (projects === 'strip' ? 1 : 0) + (rules ? 2 : 0) + 1
  const base = { header, projects, rules, sidebarWidth, statsWidth, filesWidth: 0, bodyRows: Math.max(1, rows - chrome) } as const
  const room = Math.max(1, columns - (sidebarWidth ? sidebarWidth + 1 : 0) - (statsWidth ? statsWidth + 1 : 0))
  if (!state.preview) return { ...base, preview: 'hidden', listWidth: room, previewWidth: 0 }
  if (state.stacked || columns < 112 || !rules) {
    return { ...base, preview: rows < 12 ? 'line' : 'below', listWidth: room, previewWidth: columns }
  }
  const filesWidth = room >= 230 ? FILES_WIDTH : 0
  const shared = room - 1 - (filesWidth ? filesWidth + 1 : 0)
  const automatic = shared - Math.min(WIDEST_AUTO_PREVIEW, Math.max(MIN_PREVIEW, Math.floor((room - filesWidth) * 0.45)))
  const wanted = state.listShare === null ? automatic : Math.round(shared * state.listShare)
  const listWidth = Math.max(MIN_LIST, Math.min(shared - MIN_PREVIEW, wanted))
  return { ...base, preview: 'side', listWidth, previewWidth: shared - listWidth, filesWidth }
}

/** The list share after moving the rule by `delta` columns, kept inside both minimum widths. */
export function moveRule(layout: BrowseLayout, delta: number): number {
  const shared = layout.listWidth + layout.previewWidth
  return Math.max(MIN_LIST, Math.min(shared - MIN_PREVIEW, layout.listWidth + delta)) / shared
}

/**
 * Divides the body between a list and the preview below it. The list takes what
 * its content needs, within limits, so a short list leaves the preview room.
 */
export function stackRows(bodyRows: number, listLines: number, rules: boolean): { list: number; preview: number } {
  const list = Math.max(1, Math.min(Math.floor(bodyRows / 2), 12, Math.max(5, listLines)))
  const preview = bodyRows - list - (rules ? 1 : 0)
  return preview > 0 ? { list, preview } : { list: bodyRows, preview: 0 }
}
