import React, { useCallback, useEffect, useRef, useState } from 'react'
import type { RefreshEvent } from '../commands/background-refresh'
import type { IndexDb } from '../core/db'
import { knownFigures, readFigures } from '../core/figures'
import { App, INDEX_ERRORS, NO_REFRESH, REFRESH_FAILED, type AppProps, type RefreshView } from './App'

/** Where the picker gets its index from, and how it is brought up to date. */
export interface IndexSource {
  /** Opens the index as it is now. */
  open(): IndexDb
  close(db: IndexDb): void
  /** The settings as they are now; null when they cannot be used. */
  settings(): Pick<AppProps, 'cfg' | 'adapters'> | null
  /** Starts a refresh that reports to `onEvent`; returns what stops it. */
  refresh(onEvent: (event: RefreshEvent) => void): () => void
}

/** What the picker needs, with the source that keeps its index up to date. */
export interface LivePickerProps extends Omit<AppProps, 'refresh' | 'onReindex' | 'onBusy'> {
  source: IndexSource
  /** Whether the index is old enough to refresh right away. */
  refreshOnOpen: boolean
}

/** Sessions counted in one read, and how long to go on reading before keys get their turn. */
const COUNTED_AT_ONCE = 5
const COUNTING_MS = 8

/**
 * The picker together with the refresh that runs beside it. The list keeps
 * showing one reading of the index; a finished refresh replaces it as a whole,
 * once nothing is open that this would disturb.
 */
export function LivePicker({ source, refreshOnOpen, ...props }: LivePickerProps) {
  const [index, setIndex] = useState({ db: props.db, now: props.now, indexedAt: props.indexedAt, cfg: props.cfg, adapters: props.adapters })
  const [refresh, setRefresh] = useState<RefreshView>(() => refreshOnOpen ? { ...NO_REFRESH, started: true, phase: 'checking' } : NO_REFRESH)
  const current = useRef(index.db)
  /** What the picker lists. The open index cannot tell: it shows what a refresh writes at once. */
  const listed = useRef<ReadonlySet<string> | null>(null)
  const clock = useRef(props.clock ?? Date.now)
  const busy = useRef(false)
  /** Shows the new index; set while it waits for something to close. */
  const waiting = useRef<(() => void) | null>(null)
  /** Ends the refresh that is running, whatever stage it is in; null when there is none. */
  const stop = useRef<(() => void) | null>(null)

  /** Reads the new index next to the old one and shows it when it is complete. */
  const bringIn = useCallback((event: RefreshEvent & { kind: 'done' }) => {
    const problem = event.errors ? INDEX_ERRORS : ''
    let db: IndexDb
    try { db = source.open() } catch {
      stop.current = null
      setRefresh(old => ({ ...old, phase: 'idle', problem: REFRESH_FAILED, note: 'could not open the index again' }))
      return
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    /** Gives up on the new index, which nothing shows yet. */
    stop.current = () => { clearTimeout(timer); waiting.current = null; source.close(db) }
    try {
      const settings = source.settings()
      const hidden = new Set((settings ?? index).cfg.hiddenClients)
      const finished = db.refreshedAt() ?? clock.current()
      const counted = knownFigures(current.current)
      const refs = db.searchRefs()
      const fresh = new Set(refs.filter(ref => !listed.current?.has(ref.uid) && !hidden.has(ref.client)).map(({ uid }) => uid))
      // Counted before it shows, so the figures never go blank.
      const uids = refs.map(({ uid }) => uid).filter(uid => counted.has(uid) || fresh.has(uid))
      let at = 0
      /** Counts for a moment, and hands over when all is counted. */
      const step = (): void => {
        for (const until = performance.now() + COUNTING_MS; at < uids.length && performance.now() < until; at += COUNTED_AT_ONCE) readFigures(db, uids.slice(at, at + COUNTED_AT_ONCE))
        if (at < uids.length) { timer = setTimeout(step, 0); return }
        /** Replaces the index the picker shows. */
        const show = (): void => {
          waiting.current = null
          stop.current = null
          current.current = db
          listed.current = new Set(refs.map(({ uid }) => uid))
          setIndex(old => ({ ...old, ...settings, db, now: clock.current(), indexedAt: finished }))
          setRefresh(before => ({ ...before, phase: 'idle', problem, note: event.notice ?? '', fresh }))
        }
        if (busy.current) waiting.current = show
        else show()
      }
      step()
    } catch (error) {
      stop.current()
      stop.current = null
      setRefresh(old => ({ ...old, phase: 'idle', problem: REFRESH_FAILED, note: error instanceof Error ? error.message : String(error) }))
    }
  }, [source, index])

  /** Starts a refresh unless one is running. */
  const start = useCallback(() => {
    if (stop.current) return
    setRefresh({ ...NO_REFRESH, started: true, phase: 'checking' })
    stop.current = source.refresh(event => {
      if (event.kind === 'progress') {
        if (event.total) setRefresh(old => ({ ...old, phase: 'running', done: event.done, total: event.total }))
      } else if (event.kind === 'done') bringIn(event)
      else {
        stop.current = null
        setRefresh(old => ({ ...old, phase: 'idle', problem: REFRESH_FAILED, note: event.reason }))
      }
    })
  }, [source, bringIn])

  /** Notes whether something is open, and shows what waited for it to close. */
  const onBusy = useCallback((open: boolean) => {
    busy.current = open
    if (!open) waiting.current?.()
  }, [])

  useEffect(() => {
    listed.current = new Set(current.current.searchRefs().map(({ uid }) => uid))
    if (refreshOnOpen) start()
    return () => { stop.current?.(); stop.current = null }
  }, [])
  // Runs after the new index has been drawn, so nothing reads from a closed one.
  useEffect(() => () => source.close(index.db), [source, index.db])

  return <App {...props} {...index} refresh={refresh} onReindex={start} onBusy={onBusy}/>
}
