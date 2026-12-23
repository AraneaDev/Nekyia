import type { LayoutState } from '../core/layout-state'
import { bandRows } from './bars'

/** Where every part of the browse view goes. */
export interface BrowseLayout {
  /** Title, search and status share one line, or search has a line of its own. */
  header: 'one' | 'two'
  figures: 'band' | 'line' | 'hidden'
  projects: 'sidebar' | 'strip' | 'hidden'
  /** Whether there is height to spare for blank rows between the parts. */
  airy: boolean
  /** Whether there is space for padding inside the panes and a wider gap between them. */
  roomy: boolean
  /** Columns kept free at both edges of the screen. */
  margin: number
  /** Columns between two panes. */
  gap: number
  sidebarWidth: number
  /** Width of the list and of the cards below it. */
  mainWidth: number
  /** Rows of the list and the cards together, including the row between them. */
  bodyRows: number
  listRows: number
  previewRows: number
  /** Widths of the cards below the list; zero for a card that has no room. */
  cards: { talk: number; prompts: number; files: number }
}

const MIN_LIST = 4
/** Shorter lists leave out the names of the columns. */
export const HEADED_ROWS = 7
const MIN_PREVIEW = 6
/** Below this width, files beside the text would leave neither enough room. */
const FILES_BESIDE = 72

/**
 * Decides the browse view from the terminal size and the user's own arrangement.
 * `listLines` is what the whole list would take, `nameColumns` the longest project
 * name with its count: neither gets more room than it can use.
 */
export function browseLayout(columns: number, rows: number, state: LayoutState, listLines = Infinity, nameColumns = 0): BrowseLayout {
  const airy = rows >= 32
  const roomy = columns >= 200 && rows >= 56
  const margin = roomy ? 1 : 0
  const gap = roomy ? 2 : 1
  const header = columns >= 112 ? 'one' : 'two'
  const figures = !state.stats || rows < 18 ? 'hidden' : columns >= 112 && rows >= 32 ? 'band' : 'line'
  const projects = !state.projects || rows < 12 ? 'hidden' : columns >= 140 && rows >= 18 ? 'sidebar' : 'strip'
  const sidebarWidth = projects === 'sidebar' ? Math.min(44, Math.floor(columns / 5), Math.max(24, nameColumns + (roomy ? 8 : 5))) : 0
  const chrome = (header === 'one' ? 1 : 2) + (figures === 'band' ? bandRows(roomy) + 1 : figures === 'line' ? 1 : 0)
    + (projects === 'strip' ? 1 : 0) + (rows >= 18 ? 1 : 0) + (airy ? 1 : 0) + 1
  const bodyRows = Math.max(1, rows - chrome)
  const mainWidth = Math.max(1, columns - 2 * margin - (sidebarWidth ? sidebarWidth + gap : 0))
  const base = { header, figures, projects, airy, roomy, margin, gap, sidebarWidth, mainWidth, bodyRows } as const
  const shared = bodyRows - 1
  if (!state.preview || shared < MIN_LIST + MIN_PREVIEW) {
    return { ...base, listRows: bodyRows, previewRows: 0, cards: { talk: 0, prompts: 0, files: 0 } }
  }
  const automatic = Math.min(Math.max(airy && listLines <= 1 ? HEADED_ROWS : MIN_LIST, listLines + (roomy ? 2 : 0)), Math.floor(shared / 2))
  const listRows = Math.max(MIN_LIST, Math.min(shared - MIN_PREVIEW, state.listShare === null ? automatic : Math.round(shared * state.listShare)))
  return { ...base, listRows, previewRows: shared - listRows, cards: cardWidths(mainWidth, gap) }
}

/** Divides the width between the cards, which stand `gap` columns apart. */
function cardWidths(width: number, gap: number): BrowseLayout['cards'] {
  if (width < FILES_BESIDE) return { talk: width, prompts: 0, files: 0 }
  if (width < 180) {
    const files = Math.min(64, Math.floor(width * 0.4))
    return { talk: width - files - gap, prompts: 0, files }
  }
  const talk = Math.floor(width * 0.46)
  const prompts = Math.floor((width - talk - 2 * gap) / 2)
  return { talk, prompts, files: width - talk - prompts - 2 * gap }
}

/** The list share after moving the line between list and cards by `delta` rows, or null when it cannot move. */
export function moveRule({ listRows, previewRows }: BrowseLayout, delta: number): number | null {
  if (!previewRows) return null
  const shared = listRows + previewRows
  const next = Math.max(MIN_LIST, Math.min(shared - MIN_PREVIEW, listRows + delta))
  return next === listRows ? null : next / shared
}

/** Where the parts of the history go. Text rows and columns exclude padding. */
export interface ReaderLayout {
  /** Width of the panel with the prompts; 0 leaves it out. */
  promptsWidth: number
  /** Width of the panels about the session and its files; 0 leaves them out. */
  factsWidth: number
  bodyWidth: number
  bodyRows: number
  /** Columns the conversation is laid out in, narrow enough to read. */
  textColumns: number
  /** Whether the title and the facts stand above the conversation. */
  titled: boolean
  airy: boolean
  roomy: boolean
  margin: number
  gap: number
}

/** Long lines are hard to read, so a wider screen keeps the rest empty. */
const READING_COLUMNS = 120

/** Fits the history to the terminal. The conversation always stays; the prompts go before it does, and the facts before those. */
export function readerLayout(columns: number, rows: number, notices = 0, prompted = true): ReaderLayout {
  const airy = rows >= 32
  const roomy = columns >= 200 && rows >= 56
  const [margin, gap] = roomy ? [1, 2] : [0, 1]
  const promptsWidth = prompted && columns >= 120 && rows >= 18 ? Math.min(48, Math.floor(columns * 0.24)) : 0
  const factsWidth = columns >= 170 && rows >= 24 ? Math.min(46, Math.floor(columns * 0.22)) : 0
  const bodyWidth = Math.max(1, columns - 2 * margin - (promptsWidth ? promptsWidth + gap : 0) - (factsWidth ? factsWidth + gap : 0))
  const chrome = (rows >= 4 ? 1 : 0) + (rows >= 2 ? 1 : 0) + (rows >= 18 ? 1 : 0) + (airy ? 1 : 0) + notices
  const padding = roomy ? 6 : bodyWidth >= 60 ? 4 : 2
  return {
    promptsWidth, factsWidth, bodyWidth, bodyRows: Math.max(1, rows - chrome), airy, roomy, margin, gap,
    textColumns: Math.max(1, Math.min(READING_COLUMNS, bodyWidth - padding)), titled: rows >= 14,
  }
}
