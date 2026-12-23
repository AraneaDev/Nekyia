import { join } from 'node:path'
import { readUserJson, updateUserJson } from './user-storage.js'

/** How the picker's panes are arranged, remembered between runs. */
export interface LayoutState {
  /**
   * Height of the list as a share of list and preview together, from 0 to 1.
   * A share survives a resize where a row would not; null is automatic.
   */
  listShare: number | null
  projects: boolean
  preview: boolean
  /** The band with figures above the list. */
  stats: boolean
  /** Whether folders with a single session have an entry of their own. */
  oneOffs: boolean
}

export const DEFAULT_LAYOUT: LayoutState = { listShare: null, projects: true, preview: true, stats: true, oneOffs: false }

/** Storage contract usable by the picker with an isolated store in tests. */
export interface LayoutStore {
  /** Never throws: anything unreadable is the default layout. */
  load(): LayoutState
  /** Rejects when the layout could not be stored. */
  save(state: LayoutState): Promise<void>
}

/** Version 1 divided the width and was never released. */
const VERSION = 2
const MAX_BYTES = 64 * 1024

/** The keys of a stored object, or null for anything else. */
function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null
}

/** Reads a stored layout as a whole: one wrong value makes the file untrustworthy. */
function parseLayout(value: unknown): LayoutState {
  const stored = record(value)
  if (stored?.version !== VERSION) return DEFAULT_LAYOUT
  const { version: _version, ...rest } = stored
  const state = { ...DEFAULT_LAYOUT, ...rest } as Record<keyof LayoutState, unknown>
  const { listShare, projects, preview, stats, oneOffs } = state
  const shareOk = listShare === null || (typeof listShare === 'number' && listShare >= 0 && listShare <= 1)
  if (!shareOk || typeof projects !== 'boolean' || typeof preview !== 'boolean'
    || typeof stats !== 'boolean' || typeof oneOffs !== 'boolean') return DEFAULT_LAYOUT
  return { listShare, projects, preview, stats, oneOffs }
}

/**
 * Binds layout storage to a directory.
 *
 * The layout has a file of its own because the bookmarks reader rejects keys it
 * does not know, which would make bookmarks read-only in an older version.
 */
export function layoutStore(dir: string): LayoutStore {
  const path = join(dir, 'picker-layout.json')
  return {
    /** Reads the stored layout. */
    load() {
      try { return parseLayout(readUserJson(path, MAX_BYTES)) } catch { return DEFAULT_LAYOUT }
    },
    /** Replaces the stored layout, unless a newer version wrote it. */
    async save(state) {
      await updateUserJson(path, current => {
        const version = record(current)?.version
        if (typeof version === 'number' && version > VERSION) throw new Error('the saved layout is from a newer version of Nekyia')
        return { version: VERSION, ...state }
      }, { replaceInvalid: true })
    },
  }
}

/** A store that can be waited for, so that quitting does not cut off a save. */
export function settling(store: LayoutStore): { store: LayoutStore; settled(): Promise<void> } {
  let saving: Promise<unknown> | null = null
  return {
    store: {
      /** Reads what was saved. */
      load: () => store.load(),
      /** Saves, and remembers that it is busy. */
      save: layout => {
        const save = store.save(layout)
        saving = save.catch(() => {})
        return save
      },
    },
    /** Waits for the last save, and for one that starts as soon as it is done. */
    async settled() {
      for (let last: Promise<unknown> | null = null; last !== saving;) {
        last = saving
        await last
        await new Promise<void>(resolve => { setImmediate(resolve) })
      }
    },
  }
}
