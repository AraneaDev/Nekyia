import { useCallback, useEffect, useMemo, useRef, useState, type SetStateAction } from 'react'
import { homedir } from 'node:os'
import { dirname } from 'node:path'
import type { Config } from '../config'
import type { IndexDb, SearchRef } from '../core/db'
import { emptySuggestions, type EmptySuggestion } from './empty-state'
import { BackgroundSearch, type SearchAnswer } from './search-background'
import type { MatchEvidence } from '../core/search-match'
import type { Presentation } from '../core/launcher'
import { chainIds } from '../core/session-chains'
import { projectEntries, withScope } from '../core/projects'
import type { ProjectCount } from './Projects'
import { countByDirectory, filterRows, normalizedPath, querySnapshot, readSessionSnapshot, underScope, resolveFacetPath, type Row, type SessionSnapshot } from '../core/query'
import { presetTimeRange, type TimePreset, type TimeRange } from '../core/time-range'
import {clearedFilters, restoreSelection, type PickerFilters, type PickerRestore} from './state'

/**
 * The directory the list is narrowed to, or null for the whole index. A path
 * rather than a flag, so the picker can narrow to whatever project the cursor
 * is on instead of only to the directory it was launched from.
 */
export type Scope = string | null

/**
 * Rows the picker will show at once. One more than this is asked for, so an
 * index that runs past the limit can be reported as such instead of being
 * silently counted as exactly this many.
 */
export const SESSION_DISPLAY_LIMIT = 500
/** A project with at most this many sessions is followed by what happened elsewhere. */
const FEW_SESSIONS = 20
/** Sessions from elsewhere below a small project. */
const ELSEWHERE = 30
/** Folders with one session stay in view up to this many; more would bury the projects. */
const FEW_ONE_OFFS = 5
/**
 * How long the search waits for typing to pause before it runs, in milliseconds.
 *
 * A one- or two-letter prefix expands to nearly every term in a large index, and
 * ranking that many hits costs a few hundred milliseconds. Run per keystroke,
 * that work sits between each key and the next frame, so the field itself
 * stutters. Waiting for a pause keeps the field echoing every key at once and
 * skips the short, expensive prefixes a typed word passes through on the way.
 */
export const SEARCH_SETTLE_MS = 120
const EMPTY_BOOKMARKS: ReadonlySet<string> = new Set()
const TIME_PRESETS: readonly TimePreset[] = ['all', 'today', 'yesterday', '7d', '30d']

/** The picker's search state and the actions that change it, kept out of the component so it can be tested directly. */
export interface SessionsState {
  filters: PickerFilters
  applyFilters: (filters: PickerFilters) => void
  snapshot: SessionSnapshot
  countMatches: (text: string, filters: PickerFilters) => number
  rows: Row[]
  backgroundSearch: boolean
  searchPending: boolean
  searchError: string | null
  matchEvidence: MatchEvidence | null
  matchExpression: string | null
  suggestions: EmptySuggestion[]
  requestEvidence: (uid: string, expression: string) => Promise<MatchEvidence | null>
  /** True when the search matched more sessions than `rows` can show. */
  overflowed: boolean
  text: string
  queryText: string
  pending: boolean
  settle: () => void
  setText: (text: string, immediate?: boolean) => void
  scope: Scope
  setScope: (scope: Scope) => void
  /** Narrows to the selected session's project, or widens back to everything. */
  toggleScope: () => void
  /** `all`, the current scope if it is no project itself, and every project, with exact counts. */
  projects: readonly ProjectCount[]
  projectIndex: number
  /** Folders with one session that were left out of the projects. */
  folded: number
  /** Every session the project and the filters leave, related ones included and the search text ignored. */
  scopeRefs: readonly SearchRef[]
  /** Tells which sessions are related: those that share a value. */
  chainOf: (uid: string) => unknown
  /** How many of the rows belong to the chosen project; the rest happened elsewhere. */
  own: number
  /** Moves the scope to the next or previous project, round and round. */
  stepProject: (delta: 1 | -1) => void
  client: string | undefined
  setClient: (client: string | undefined) => void
  /** The client filters ctrl+f steps through: undefined for all, then the clients the index holds. */
  clientCycle: readonly (string | undefined)[]
  /** Steps the client filter on to the next entry of `clientCycle`. */
  cycleClient: () => void
  timePreset: TimePreset
  /** Resolved bounds shared with related-session membership annotations. */
  activeTimeRange: TimeRange
  cycleTimePreset: () => void
  clearTimePreset: () => void
  selected: number
  /** Goes up when a refresh took away the session the cursor was on. */
  lost: number
  setSelected: (selected: SetStateAction<number>) => void
  move: (delta: number) => void
}

/**
 * Keeps a selection index within the bounds of a list, falling back to 0 if out of range.
 */
function clampSelection(selected: number, length: number): number {
  if (length <= 0) return 0
  const safe = Number.isFinite(selected) ? Math.floor(selected) : 0
  return Math.max(0, Math.min(length - 1, safe))
}

/** Drops the trailing separators a shell or a config file may leave on a directory path. */
function withoutTrailingSeparator(path: string): string {
  const trimmed = path.replace(/[\\/]+$/u, '')
  return trimmed || path
}

/**
 * True when the path is the top of a filesystem tree.
 *
 * A root is its own parent, which is what `dirname` reports for POSIX `/` and,
 * on Windows, for a drive or UNC root. A Windows-shaped path handed to a POSIX
 * build is recognised separately rather than mistaken for an ordinary
 * directory, which costs one regular expression and never throws.
 */
function isFilesystemRoot(path: string): boolean {
  return dirname(path) === path || /^[A-Za-z]:[\\/]?$/u.test(path)
}

/** True when the picker was launched from the user's home directory itself, not from a project inside it. */
function isHomeDirectory(path: string): boolean {
  let home: string
  try {
    home = homedir()
  } catch {
    // An environment without a resolvable home is not a home directory.
    return false
  }
  if (!home) return false
  return withoutTrailingSeparator(path) === withoutTrailingSeparator(home)
}

/**
 * The scope the picker opens on.
 *
 * Narrowing to the launch directory is right from inside a project and wrong
 * everywhere else. The home directory and a filesystem root are where sessions
 * are worked on least and where a scoped picker is emptiest, so both open on
 * the whole index. A directory with nothing indexed under it is the same
 * disappointment reached differently, a fresh clone or a project that has never
 * been indexed, and opens global too. Tab still narrows from any of them.
 *
 * "Nothing indexed" is asked through the query the list itself runs, over the
 * snapshot that is already in hand, so it answers with exactly the rows the
 * first frame would have shown: hidden clients dropped, missing sessions kept.
 */
function initialScope(db: IndexDb, cfg: Config, snapshot: SessionSnapshot, cwd: string): Scope {
  if (typeof cwd !== 'string' || !cwd.trim()) return null
  if (isFilesystemRoot(cwd) || isHomeDirectory(cwd)) return null
  const under = querySnapshot(db, cfg, snapshot, { cwd, includeMissing: true, limit: 1 })
  return under.length > 0 ? cwd : null
}

/** Query state shared by the picker and its keyboard bindings. */
export function useSessions(
  db: IndexDb, cfg: Config, cwd: string, presentation?: Map<string, Presentation>, now?: number, initial?: PickerRestore, bookmarks: ReadonlySet<string> = EMPTY_BOOKMARKS, clock: () => number = () => now ?? Date.now(),
  settleMs = 0,
  showOneOffs = false,
): SessionsState {
  // An index handle never changes under the picker, so the session table is
  // read once here and every keystroke reuses those rows and the fork chains
  // derived from them, instead of rescanning the table per character typed.
  //
  // The view of the session table is frozen for as long as the handle is the
  // same. A background refresh does write to the index meanwhile; what it
  // changed comes in all at once when `LivePicker` passes a new handle.
  const snapshot = useMemo(() => readSessionSnapshot(db), [db])

  // Config is commonly rebuilt by a parent render. Depend only on the values
  // which query() consumes, so equivalent identities do not hit SQLite again.
  const hiddenClientsKey = JSON.stringify(
    Array.isArray(cfg.hiddenClients)
      ? cfg.hiddenClients.filter((value): value is string => typeof value === 'string')
      : [],
  )
  const queryConfig = useMemo<Config>(() => ({
    ...cfg,
    hiddenClients: JSON.parse(hiddenClientsKey) as string[],
  }), [cfg.halfLifeDays, hiddenClientsKey])

  // Which clients exist is a property of the index, so it is read once for the
  // picker's lifetime under the same frozen-at-open invariant as the snapshot,
  // never per keystroke and never per render.
  const indexedClients = useMemo(() => db.indexedClients(), [db])
  // Hidden clients are dropped from the results by every query, so an entry for
  // one would be a step that can only ever show an empty list: exactly the thing
  // this cycle exists to remove. `undefined` stays first no matter what the
  // index holds, so the way back to an unfiltered list is always one more press,
  // and an index with nothing in it still cycles rather than dividing by zero.
  const clientCycle = useMemo<readonly (string | undefined)[]>(() => {
    const hidden = new Set(JSON.parse(hiddenClientsKey) as string[])
    return [undefined, ...indexedClients.filter((client) => !hidden.has(client))]
  }, [indexedClients, hiddenClientsKey])

  const [text, setTextState] = useState(initial?.text ?? '')
  // With no pause configured the query follows the field on every key, exactly
  // as it did before the pause existed, so the state below is only consulted
  // when one is.
  const deferring = Number.isFinite(settleMs) && settleMs > 0
  const [settledText, setSettledText] = useState(text)
  const queryText = deferring ? settledText : text
  const typingPending = queryText !== text
  const textRef = useRef(text)
  textRef.current = text
  useEffect(() => {
    if (!deferring || settledText === text) return
    const timer = setTimeout(() => { setSettledText(text); setSelectedState(0) }, settleMs)
    return () => clearTimeout(timer)
  }, [deferring, settleMs, text, settledText])
  const settle = useCallback(() => { setSettledText(textRef.current); setSelectedState(0) }, [])
  const [filters, setFilters] = useState<PickerFilters>(() => initial?.filters ?? {
    ...clearedFilters(), scope: initialScope(db, queryConfig, snapshot, cwd),
  })
  const [selectionNow, setSelectionNow] = useState(() => now ?? clock())
  // "Today" has to take in what a refresh brought, which is newer than the opening.
  const [seen, setSeen] = useState(snapshot)
  if (seen !== snapshot) { setSeen(snapshot); setSelectionNow(clock()) }
  const activeTimeRange = useMemo(() => filters.time.kind === 'preset'
    ? presetTimeRange(filters.time.preset, selectionNow) : filters.time.range, [filters.time, selectionNow])
  const scope = filters.scope
  const client = filters.client ?? undefined
  const timePreset = filters.time.kind === 'preset' ? filters.time.preset : 'all'
  const options = useCallback((value: string, f: PickerFilters) => ({
    text: value || undefined, cwd: f.scope ?? undefined, client: f.client ?? undefined,
    ...(f.time.kind === 'preset' ? presetTimeRange(f.time.preset, selectionNow) : f.time.range),
    sort: f.sort, branch: f.branch, file: f.file?.exact ? undefined : f.file?.path, exactFile: f.file?.exact ? resolveFacetPath(f.file.path,cwd) ?? f.file.path : undefined,
    bookmarkedUids: f.bookmarkedOnly ? bookmarks : undefined,
    matchMode: 'prefix-last' as const, includeMissing: true, presentation, now: selectionNow,
  }), [selectionNow, bookmarks, presentation, cwd])
  const path = db.raw().filename
  const backgroundSearch = Boolean(path && path !== ':memory:')
  const backgroundClient = useRef<BackgroundSearch | null>(null)
  const startupFailure = useRef<string | null>(null)
  useEffect(() => {
    if (!backgroundSearch) return
    let service: BackgroundSearch
    try { service = new BackgroundSearch(path, snapshot); startupFailure.current = null }
    catch (error) { startupFailure.current = error instanceof Error ? error.message : String(error); return }
    backgroundClient.current = service
    return () => { service.close(); if (backgroundClient.current === service) backgroundClient.current = null }
  }, [path, snapshot, backgroundSearch])
  /** Stands for the question itself: an answer from before a refresh still shows until the new one is there. */
  const question = useMemo(() => ({}), [queryConfig, queryText, filters])
  const request = useMemo(() => ({ question, snapshot, cfg: queryConfig, opts: {
    ...options(queryText, filters), limit: SESSION_DISPLAY_LIMIT + 1,
  }, suggestions: emptySuggestions({text:queryText, filters}, () => 1).map(item => ({item,
    opts: {...options(item.text,item.filters),limit:1},
  })) }), [question, snapshot, queryConfig, options, queryText, filters])
  const [answer, setAnswer] = useState<{request: typeof request; value: SearchAnswer | null; error: string | null} | null>(null)
  const restoredSelection = useRef(false)
  useEffect(() => {
    if (!backgroundSearch || !queryText) return
    let current = true
    if (!backgroundClient.current) {
      setAnswer({request,value:null,error:startupFailure.current??'Background search unavailable; restart the picker'})
      return
    }
    backgroundClient.current.request({ kind: 'search', cfg: request.cfg, opts: request.opts, suggestions: request.suggestions,
      preferredUid: !restoredSelection.current && queryText === initial?.text ? initial.selectedUid : null,
    }).then(value => {
      if (!current || !value) return
      if (!restoredSelection.current) {
        restoredSelection.current = true
        setSelectedState(restoreSelection(value.rows.map(row => row.uid), queryText === initial?.text ? initial.selectedUid : null, queryText === initial?.text ? initial.selectedIndex : 0))
      }
      setAnswer({ request, value, error: null })
    }).catch(error => {
      if (current) setAnswer({ request, value: null, error: error instanceof Error ? error.message : String(error) })
    })
    return () => { current = false }
  }, [backgroundSearch, queryText, request])
  const searchPending = backgroundSearch && Boolean(queryText) && answer?.request !== request
  const answered = answer?.request.question === question ? answer : null
  // Rows that answer the same question can be used while a refresh is worked in.
  const pending = typingPending || (searchPending && !answered)
  const searchError = backgroundSearch ? answered?.error ?? null : null
  const found = useMemo(() => backgroundSearch && queryText
    ? answered?.value?.rows ?? []
    : querySnapshot(db, queryConfig, snapshot, { ...options(queryText, filters), limit: SESSION_DISPLAY_LIMIT + 1 }),
  [db, queryConfig, snapshot, options, queryText, filters, backgroundSearch, answered])
  const requestEvidence = useCallback(async (uid: string, expression: string) => {
    const value = await backgroundClient.current?.request({ kind: 'evidence', uid, expression })
    return value?.evidence ?? null
  }, [])
  const matchEvidence = answered?.value?.evidence ?? null
  const suggestions = answered?.value?.suggestions ?? []
  const matchExpression = answered?.value?.expression ?? null
  const overflowed = found.length > SESSION_DISPLAY_LIMIT
  const chainOf = useMemo(() => chainIds(snapshot), [snapshot])
  const own = Math.min(found.length, SESSION_DISPLAY_LIMIT)
  // A project with a handful of sessions leaves most of a list empty, so what
  // happened elsewhere follows it. A search stays within what was asked.
  const rows = useMemo(() => {
    const listed = found.slice(0, SESSION_DISPLAY_LIMIT)
    if (scope === null || queryText || !listed.length || listed.length > FEW_SESSIONS) return listed
    // The same conversation can have gone on in another folder.
    const seen = new Set(listed.map(row => chainOf(row.uid)))
    return [...listed, ...querySnapshot(db, queryConfig, snapshot, { ...options('', { ...filters, scope: null }), limit: ELSEWHERE + FEW_SESSIONS })
      .filter(row => !seen.has(chainOf(row.uid)) && !underScope(row.cwd, scope)).slice(0, ELSEWHERE)]
  }, [found, chainOf, scope, queryText, db, queryConfig, snapshot, options, filters])
  const [selectedState, setSelectedState] = useState(() => restoreSelection(
    rows.map(row => row.uid), initial?.selectedUid ?? null, initial?.selectedIndex ?? 0,
  ))
  // Rows from another reading of the index: the cursor stays on its session, or
  // else on the conversation it belongs to, or else at its height in the list.
  const from = backgroundSearch && queryText && answered ? answered.request.snapshot : snapshot
  const [drawn, setDrawn] = useState({ rows, from, question })
  const [lost, setLost] = useState(0)
  if (drawn.rows !== rows || drawn.question !== question) {
    setDrawn({ rows, from, question })
    const uid = drawn.rows[clampSelection(selectedState, drawn.rows.length)]?.uid
    if (drawn.question === question && drawn.from !== from && uid !== undefined && rows.length) {
      const same = rows.findIndex(row => row.uid === uid)
      const at = same >= 0 || !snapshot.some(ref => ref.uid === uid) ? same : rows.findIndex(row => chainOf(row.uid) === chainOf(uid))
      setSelectedState(at >= 0 ? at : clampSelection(selectedState, rows.length))
      if (at < 0) setLost(count => count + 1)
    }
  }
  const rowsRef = useRef(rows)
  rowsRef.current = rows
  const selected = clampSelection(selectedState, rows.length)
  const selectedRef = useRef(selected)
  selectedRef.current = selected
  useEffect(() => { if (selectedState !== selected) setSelectedState(selected) }, [selectedState, selected])
  const setSelected = useCallback((next: SetStateAction<number>) => {
    setSelectedState(previous => clampSelection(typeof next === 'function' ? next(previous) : next, rowsRef.current.length))
  }, [])
  const move = useCallback((delta: number) => {
    setSelectedState(previous => clampSelection(previous + (Number.isFinite(delta) ? Math.trunc(delta) : 0), rowsRef.current.length))
  }, [])
  const applyFilters = useCallback((next: PickerFilters) => {
    if (next.time.kind === 'preset') setSelectionNow(clock())
    setFilters(next); setSelectedState(0)
  }, [clock])
  const update = useCallback((fn: (f: PickerFilters) => PickerFilters) => {
    setFilters(fn); setSelectedState(0)
  }, [])
  const setText = useCallback((value: string, immediate = false) => {
    setTextState(value); setSelectedState(0)
    // An emptied field lists everything, which needs no text search and so has
    // nothing worth waiting to skip.
    if (immediate || !value) setSettledText(value)
  }, [])
  const setScope = useCallback((value: Scope) => update(f => ({...f,scope:value})), [update])
  const toggleScope = useCallback(() => update(f => ({...f,scope:f.scope !== null ? null :
    rowsRef.current[selectedRef.current]?.cwd || cwd || null})), [update,cwd])
  const allProjects = useMemo(() => projectEntries(snapshot, new Set(queryConfig.hiddenClients)), [snapshot, queryConfig])
  // Counts answer "what would choosing this list", so they take every filter but
  // the scope. The text is left out: numbers that jump on every key are noise.
  const { client: onlyClient, time, branch, file, bookmarkedOnly } = filters
  const counts = useMemo(() => countByDirectory(db, queryConfig, snapshot, options('', {
    scope: null, sort: 'auto', client: onlyClient, time, branch, file, bookmarkedOnly,
  })), [db, queryConfig, snapshot, options, onlyClient, time, branch, file, bookmarkedOnly])
  // Throwaway folders would bury the projects. The fold goes by the whole index,
  // so that a filter does not move entries in and out of it.
  const [opened] = useState(scope)
  const totals = useMemo(() => countByDirectory(db, queryConfig, snapshot, { includeMissing: true }), [db, queryConfig, snapshot])
  const listedProjects = useMemo(() => {
    const kept = allProjects.filter(({ cwd }) => cwd === null || (opened !== null && normalizedPath(cwd) === normalizedPath(opened)) || totals.under(cwd) > 1)
    // With nothing but such folders there is nothing to keep in view.
    return showOneOffs || kept.length <= (opened === null ? 1 : 2) || allProjects.length - kept.length <= FEW_ONE_OFFS ? allProjects : kept
  }, [allProjects, totals, showOneOffs, opened])
  const { projects, projectIndex } = useMemo(() => {
    const { entries, selected: at } = withScope(listedProjects, scope)
    return { projectIndex: at, projects: entries.map(entry => ({ ...entry, count: entry.cwd === null ? counts.all : counts.under(entry.cwd) })) }
  }, [listedProjects, counts, scope])
  /** Whether an entry is the chosen folder, which is in view also when it is one of those left out. */
  const isScope = ({ cwd: at }: { cwd: string | null }) => scope !== null && at !== null && normalizedPath(at) === normalizedPath(scope)
  const folded = allProjects.length - listedProjects.length - (allProjects.some(isScope) && !listedProjects.some(isScope) ? 1 : 0)
  const scopeRefs = useMemo(() => filterRows(db, queryConfig, snapshot, options('', {
    scope, sort: 'auto', client: onlyClient, time, branch, file, bookmarkedOnly,
  })), [db, queryConfig, snapshot, options, scope, onlyClient, time, branch, file, bookmarkedOnly])
  const stepProject = useCallback((delta: 1 | -1) => update(f => {
    const { entries, selected: at } = withScope(listedProjects, f.scope)
    return { ...f, scope: entries[(at + delta + entries.length) % entries.length]!.cwd }
  }), [update, listedProjects])
  const setClient = useCallback((value: string | undefined) => update(f => ({...f,client:value ?? null})), [update])
  const cycleClient = useCallback(() => update(f => {
    const at=clientCycle.indexOf(f.client ?? undefined)
    return {...f,client:clientCycle[(at+1)%clientCycle.length] ?? null}
  }), [update,clientCycle])
  const cycleTimePreset = useCallback(() => {
    setSelectionNow(clock())
    update(f => {
      const preset=f.time.kind==='preset'?f.time.preset:'all'
      return {...f,time:{kind:'preset',preset:TIME_PRESETS[(TIME_PRESETS.indexOf(preset)+1)%TIME_PRESETS.length]!}}
    })
  }, [update,clock])
  const clearTimePreset = useCallback(() => {
    setSelectionNow(clock())
    update(f => ({...f,time:{kind:'preset',preset:'all'}}))
  }, [update,clock])
  const countMatches = useCallback((value:string,f:PickerFilters) => querySnapshot(db,queryConfig,snapshot,{
    ...options(value,f),limit:1,
  }).length,[db,queryConfig,snapshot,options])
  return {rows,suggestions,backgroundSearch,searchPending,searchError,matchEvidence,matchExpression,requestEvidence,overflowed,text,queryText,pending,settle,setText,scope,setScope,toggleScope,projects,projectIndex,folded,chainOf,scopeRefs,own,stepProject,client,setClient,clientCycle,cycleClient,
    timePreset,activeTimeRange,cycleTimePreset,clearTimePreset,selected,lost,setSelected,move,filters,applyFilters,snapshot,countMatches}
}
