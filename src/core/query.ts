import type { Config } from '../config'
import type { IndexDb, SearchRef } from './db'
import type { Presentation } from './launcher'
import { matchesTimeRange } from './time-range'
import { compileSearch, type MatchMode } from './search-text'
import { componentsFor, type Components } from './session-chains'

/** Everything a search can be narrowed or sorted by. Omitted fields mean no constraint. */
export interface QueryOpts {
  text?: string
  /** Literal terms by default; the picker may opt into an unfinished final token. */
  matchMode?: MatchMode
  /** Undefined leaves branch unconstrained; null selects sessions without branch metadata. */
  branch?: string | null
  /** When present, only these exact UIDs match, including an empty set matching nothing. */
  bookmarkedUids?: ReadonlySet<string>
  /** Set false to return every matching member before chain collapse. */
  collapse?: boolean
  cwd?: string
  client?: string
  file?: string
  /** Absolute lexical path matched exactly after resolving each facet against its session cwd. */
  exactFile?: string
  sort?: 'auto' | 'recent' | 'relevance'
  limit?: number
  includeMissing?: boolean
  since?: number
  until?: number
  /**
   * Tier and label overrides for clients whose store more than one client opens.
   *
   * Applied here, where every caller's rows come from, so the index keeps the
   * tier it was written with and a flip never needs a reindex.
   */
  presentation?: Map<string, Presentation>
  /** Injectable for deterministic tests. */
  now?: number
}

/**
 * A search result: the stored session, its blended score, and how much of its fork chain folded into it.
 *
 * Provenance is deliberately absent. Nothing downstream of a search resolves a
 * session back to its files, so `SearchRef` leaves those columns unread rather
 * than handing on values a caller would have to trust.
 */
export interface Row extends SearchRef {
  score: number
  /** How many older sessions in this fork chain were folded into this row. */
  collapsed: number
  /**
   * The session in this chain that earned the score, when it is not this row.
   *
   * A collapsed row is the chain's newest session, because that is the one
   * worth resuming, but it is ranked by the best score any member reached. The
   * two are usually the same session and sometimes are not, and a caller
   * reading `score` as this session's own relevance would be wrong about it
   * without being told. Absent when the row earned its own score.
   */
  matchedUid?: string
  /** The client a row opens in, when that differs from the client id that wrote it. */
  clientLabel?: string
  /**
   * The launcher actually resolved to open this row's store, when one was.
   *
   * Absent whenever the overlay is showing a default label while undecided
   * (an `ask` or `none` launcher state), so a caller cannot mistake a
   * not-yet-chosen launcher for one that was.
   */
  launcher?: string
}

const DAY = 86_400_000

/**
 * Weights a session by age on a half-life curve, so an old exact match can still lose to a recent near one.
 *
 * Returns 1 for anything it cannot date, leaving relevance to decide rather
 * than inventing a penalty from a missing timestamp.
 */
export function recencyDecay(endedAt: number, now: number, halfLifeDays: number): number {
  if (!Number.isFinite(endedAt) || endedAt === 0
    || !Number.isFinite(now) || !Number.isFinite(halfLifeDays) || halfLifeDays <= 0) {
    return 1
  }
  const ageDays = Math.max(0, (now - endedAt) / DAY)
  return Math.pow(0.5, ageDays / halfLifeDays)
}

/** Collapses a path to a canonical, lowercase-drive/UNC-aware, slash-normalized form, or null if it names nothing. */
export function normalizedPath(value: string): string | null {
  const trimmed = value.trim()
  if (!trimmed) return null

  const slashed = trimmed.replace(/\\/g, '/')
  if (slashed.startsWith('//')) {
    const [server, share, ...tail] = slashed.slice(2).split('/').filter(Boolean)
    if (!server || !share || server === '.' || server === '..' || share === '.' || share === '..') {
      return null
    }
    const parts: string[] = []
    for (const part of tail) {
      if (part === '.') continue
      if (part === '..') {
        if (parts.length > 0) parts.pop()
      } else {
        parts.push(part)
      }
    }
    const suffix = parts.length > 0 ? `/${parts.join('/')}` : ''
    return `//${server}/${share}${suffix}`.toLowerCase()
  }

  const drive = slashed.match(/^([A-Za-z]:)\//)
  if (drive) {
    const parts: string[] = []
    for (const part of slashed.slice(drive[0].length).split('/')) {
      if (!part || part === '.') continue
      if (part === '..') {
        if (parts.length > 0) parts.pop()
      } else {
        parts.push(part)
      }
    }
    return `${drive[1]!.toLowerCase()}/${parts.join('/')}`.toLowerCase()
  }

  const absolute = slashed.startsWith('/')
  const parts: string[] = []
  for (const part of slashed.split('/')) {
    if (!part || part === '.') continue
    if (part === '..') {
      if (parts.length > 0 && parts.at(-1) !== '..') parts.pop()
      else if (!absolute) parts.push(part)
    } else {
      parts.push(part)
    }
  }

  let result = `${absolute ? '/' : ''}${parts.join('/')}`
  if (!result) result = absolute ? '/' : '.'
  return result
}

/** True when `cwd` is `scope` or lives beneath it. */
export function underScope(cwd: string | null, scope: string): boolean {
  if (!cwd) return false
  const child = normalizedPath(cwd)
  const parent = normalizedPath(scope)
  if (!child || !parent) return false
  if (child === parent) return true
  return parent.endsWith('/') ? child.startsWith(parent) : child.startsWith(`${parent}/`)
}

/** True for a normalized path that already names a root: POSIX, UNC, or a drive letter. */
export function isAbsolutePath(value: string): boolean {
  return value.startsWith('/') || /^[a-z]:\//u.test(value)
}

/**
 * Turns one stored file facet into the absolute path it stands for.
 *
 * Clients record tool input as they received it, so a facet may be relative, and
 * a relative facet only means something against the working directory of the
 * session that recorded it. Returns null when nothing can anchor it.
 */
export function resolveFacetPath(value: string, cwd: string | null): string | null {
  const facet = normalizedPath(value)
  if (!facet) return null
  if (isAbsolutePath(facet)) return facet
  if (!cwd) return null
  const base = normalizedPath(cwd)
  if (!base || !isAbsolutePath(base)) return null
  return normalizedPath(`${base}/${facet}`)
}

/**
 * The sessions whose facets resolve to exactly one absolute path.
 *
 * The basename prefilter keeps this off a full scan of `session_file`: only
 * facets whose text contains the target's last segment can ever resolve to it,
 * whatever directory they were written relative to.
 */
function uidsTouchingExactFile(
  db: IndexDb,
  exactFile: string,
  rows: readonly SearchRef[],
): Set<string> {
  const basename = exactFile.split('/').at(-1) ?? ''
  // A path that ends at its own root, `/`, has no segment to prefilter on, and
  // no file facet can equal it. Searching for it would scan the whole table to
  // match nothing.
  if (!basename) return new Set()
  const cwdByUid = new Map(rows.map((row) => [row.uid, row.cwd]))
  return new Set(db.fileFacetsContaining(basename)
    .filter((facet) => resolveFacetPath(facet.path, cwdByUid.get(facet.uid) ?? null) === exactFile)
    .map((facet) => facet.uid))
}

/**
 * Returns the numeric value if it is finite, otherwise returns a fallback value.
 */
function finite(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

/**
 * Lexicographically compares two UIDs for sorting purposes.
 */
function compareUid(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

/**
 * Groups sessions by their fork chain component and collapses each group to its most recent session.
 */
function collapseChains(
  rows: Row[],
  allRows: readonly SearchRef[],
  components: Components,
): Row[] {
  const indexByUid = new Map(allRows.map((row, index) => [row.uid, index]))
  const groups = new Map<number, Row[]>()
  for (const row of rows) {
    const index = indexByUid.get(row.uid)
    if (index === undefined) continue
    const root = components.find(index)
    const group = groups.get(root)
    if (group) group.push(row)
    else groups.set(root, [row])
  }

  return [...groups.values()].map((group) => {
    const winner = group.reduce((best, candidate) => {
      const time = finite(candidate.endedAt)
      const bestTime = finite(best.endedAt)
      return time > bestTime || (time === bestTime && compareUid(candidate.uid, best.uid) < 0)
        ? candidate
        : best
    })
    // The chain is ranked by its best member, and represented by its newest.
    // Naming the first when it is not the second is what keeps `score` from
    // reading as a number the row itself earned.
    const scorer = group.reduce((best, candidate) =>
      finite(candidate.score) > finite(best.score)
      || (finite(candidate.score) === finite(best.score) && compareUid(candidate.uid, best.uid) < 0)
        ? candidate
        : best)
    return {
      ...winner,
      score: finite(scorer.score),
      collapsed: group.length - 1,
      ...(scorer.uid === winner.uid ? {} : { matchedUid: scorer.uid }),
    }
  })
}

/**
 * Every indexed session as one search read them, held still for as long as the caller keeps it.
 *
 * A caller that searches repeatedly over an unchanging index, the picker once
 * per keystroke, reads the table once and hands the same array back, rather
 * than paying for a full table scan and a fresh fork-chain pass each time. The
 * cost is that the snapshot cannot see writes made after it was taken, so only
 * a caller that knows the index is not moving underneath it should hold one.
 */
export type SessionSnapshot = readonly SearchRef[]

/** Reads the session table once, in the narrow shape a search consumes. */
export function readSessionSnapshot(db: IndexDb): SessionSnapshot {
  return db.searchRefs()
}

/** Applies every filter except the search text, so a count and the list it announces cannot disagree. */
export function filterRows(db: IndexDb, cfg: Config, allRows: SessionSnapshot, opts: QueryOpts): SearchRef[] {
  const unsafeOpts = opts as Record<string, unknown>
  const file = typeof unsafeOpts.file === 'string' && unsafeOpts.file.length > 0
    ? unsafeOpts.file
    : null
  const exactFile = typeof unsafeOpts.exactFile === 'string'
    ? normalizedPath(unsafeOpts.exactFile)
    : null
  let fileUids: Set<string> | null = null
  if (unsafeOpts.exactFile !== undefined) {
    // An invalid internal exact-path request fails closed rather than silently
    // becoming an unfiltered search. The CLI always supplies an absolute path.
    fileUids = exactFile && isAbsolutePath(exactFile)
      ? uidsTouchingExactFile(db, exactFile, allRows)
      : new Set()
  } else if (file) {
    fileUids = new Set(db.uidsTouchingFile(file))
  }

  const config = cfg as unknown as Record<string, unknown>
  const hiddenClients = new Set(
    Array.isArray(config.hiddenClients)
      ? config.hiddenClients.filter((client): client is string => typeof client === 'string')
      : [],
  )
  const cwd = typeof unsafeOpts.cwd === 'string' && unsafeOpts.cwd.trim() ? unsafeOpts.cwd : null
  const client = typeof unsafeOpts.client === 'string' && unsafeOpts.client ? unsafeOpts.client : null
  const includeMissing = unsafeOpts.includeMissing === true

  return allRows.filter((row) => {
    if (!matchesTimeRange(row.startedAt, row.endedAt, opts)) return false
    if (!includeMissing && row.missing) return false
    if (hiddenClients.has(row.client)) return false
    if (client && row.client !== client) return false
    if (opts.branch !== undefined && row.gitBranch !== opts.branch) return false
    if (opts.bookmarkedUids !== undefined && !opts.bookmarkedUids.has(row.uid)) return false
    if (cwd && !underScope(row.cwd, cwd)) return false
    if (fileUids && !fileUids.has(row.uid)) return false
    return true
  })
}

/**
 * Counts the sessions a search without text lists for each directory, the
 * directories below it included, from one pass over the snapshot.
 *
 * Related sessions count once per directory, because the list collapses them
 * to one row within whatever scope is chosen.
 */
export function countByDirectory(
  db: IndexDb, cfg: Config, snapshot: SessionSnapshot, opts: QueryOpts,
): { all: number; under: (cwd: string) => number } {
  const components = componentsFor(snapshot)
  const positions = new Map(snapshot.map((row, index) => [row.uid, index]))
  const all = new Set<number>()
  const byDirectory = new Map<string, Set<number>>()
  /** Adds one group of related sessions to a directory. */
  const add = (directory: string, group: number) => {
    const groups = byDirectory.get(directory)
    if (groups) groups.add(group)
    else byDirectory.set(directory, new Set([group]))
  }
  for (const row of filterRows(db, cfg, snapshot, { ...opts, cwd: undefined })) {
    const group = components.find(positions.get(row.uid)!)
    all.add(group)
    const directory = row.cwd ? normalizedPath(row.cwd) : null
    if (!directory) continue
    add(directory, group)
    for (let at = directory.indexOf('/'); at >= 0; at = directory.indexOf('/', at + 1)) {
      // A parent is the path up to the slash; a root is named with its slash.
      add(directory.slice(0, at), group)
      add(directory.slice(0, at + 1), group)
    }
  }
  /** Compares normalized paths, as the scope filter does. */
  const under = (cwd: string) => byDirectory.get(normalizedPath(cwd) ?? '')?.size ?? 0
  return { all: all.size, under }
}

/**
 * The one search implementation, over a caller's snapshot or over a fresh read.
 *
 * A null snapshot means read the table, and it is read lazily so that input
 * which cannot become an FTS query still costs nothing.
 */
function search(
  db: IndexDb,
  cfg: Config,
  snapshot: SessionSnapshot | null,
  opts: QueryOpts,
): Row[] {
  const unsafeOpts = opts as Record<string, unknown>
  const text = typeof unsafeOpts.text === 'string' ? unsafeOpts.text : ''
  const hasText = text.trim().length > 0
  const sort = unsafeOpts.sort === 'recent' || unsafeOpts.sort === 'relevance'
    ? unsafeOpts.sort
    : 'auto'
  const now = typeof unsafeOpts.now === 'number' && Number.isFinite(unsafeOpts.now)
    ? unsafeOpts.now
    : Date.now()

  let scores: Map<string, number> | null = null
  if (hasText) {
    const ftsQuery = compileSearch(text, unsafeOpts.matchMode === 'prefix-last' ? 'prefix-last' : 'literal')
    if (!ftsQuery) return []
    scores = new Map(db.ftsSearch(ftsQuery).map((hit) => [hit.uid, finite(hit.score)]))
    if (scores.size === 0) return []
  }

  const allRows = snapshot ?? db.searchRefs()
  const components = componentsFor(allRows)

  const kept = filterRows(db, cfg, allRows, opts).filter(row => !scores || scores.has(row.uid))
  const halfLifeDays = finite((cfg as unknown as Record<string, unknown>).halfLifeDays)
  const presentation = unsafeOpts.presentation instanceof Map ? unsafeOpts.presentation : null

  const scored: Row[] = kept.map((row) => {
    const endedAt = finite(row.endedAt)
    const relevance = scores?.get(row.uid) ?? 0
    const score = !scores || sort === 'recent'
      ? endedAt
      : sort === 'relevance'
        ? relevance
        : relevance * (0.85 + 0.15 * recencyDecay(endedAt, now, halfLifeDays))
    const shown = presentation?.get(row.client)
    return {
      ...row,
      score: finite(score),
      collapsed: 0,
      ...(shown ? { tier: row.isArchived ? 'search' as const : shown.tier, clientLabel: shown.label } : {}),
      ...(shown?.launcher === undefined ? {} : { launcher: shown.launcher }),
    }
  })

  const collapsed = opts.collapse === false ? scored : collapseChains(scored, allRows, components)
  collapsed.sort((left, right) => {
    const score = finite(right.score) - finite(left.score)
    if (score) return score
    const ended = finite(right.endedAt) - finite(left.endedAt)
    return ended || compareUid(left.uid, right.uid)
  })

  if (unsafeOpts.limit === undefined) return collapsed
  if (typeof unsafeOpts.limit !== 'number' || !Number.isFinite(unsafeOpts.limit)) return collapsed
  const limit = Math.max(0, Math.floor(unsafeOpts.limit))
  return collapsed.slice(0, limit)
}

/**
 * Runs a search against the index as it is right now.
 *
 * Every non-interactive caller comes through here and reads the session table
 * afresh, so a session marked missing between two commands is missing in the
 * second one.
 */
export function query(db: IndexDb, cfg: Config, opts: QueryOpts = {}): Row[] {
  return search(db, cfg, null, opts)
}

/**
 * Runs a search over a caller-held snapshot, blending weighted text relevance
 * with recency and collapsing each fork chain to its newest session.
 *
 * Text and file matching still go to the live index; only the session table and
 * the fork chains over it are the caller's frozen copy.
 */
export function querySnapshot(
  db: IndexDb,
  cfg: Config,
  snapshot: SessionSnapshot,
  opts: QueryOpts = {},
): Row[] {
  return search(db, cfg, snapshot, opts)
}
