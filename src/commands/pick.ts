import { existsSync, statSync } from 'node:fs'
import React from 'react'
import { render } from 'ink'
import { buildAdapters, type Adapter } from '../core/adapter'
import { IndexDb } from '../core/db'
import { layoutStore, settling } from '../core/layout-state'
import { checkPlan, runPlan, type RunResult } from '../core/resume'
import { configDir, indexPath, loadConfigChecked, type Config } from '../config'
import { LivePicker, type LivePickerProps } from '../tui/LivePicker'
import { SEARCH_SETTLE_MS } from '../tui/useSessions'
import { openIndexScreen, type IndexScreen } from '../tui/index-screen'
import { releaseTerminal } from '../tui/clipboard'
import { boundedDisplayText, boundedErrorMessage as message } from '../tui/text'
import type { ExecPlan } from '../types'
import { startRefresh, type RefreshEvent } from './background-refresh'
import { adaptersForRun, runReindex } from './reindex'
import { consentRows, needsConsent } from './firstrun'

/**
 * How long the launch waits on a clipboard write that has not finished.
 *
 * A helper normally exits in a few milliseconds; half a second is long enough
 * to cover a cold one and short enough that a stuck one delays the client
 * rather than holding the terminal hostage.
 */
const CLIPBOARD_DRAIN_MS = 500

/**
 * Waits for a copy to finish, but never for longer than `ms`.
 *
 * The picker has already reported any failure to the user, so a rejection here
 * is nothing to say twice; the launch goes ahead either way.
 */
async function settleWithin(promise: Promise<void>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      promise,
      new Promise<void>((resolve) => { timer = setTimeout(resolve, ms) }),
    ])
  } catch {
    // Already announced in the picker.
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/** The subset of Ink's render handle the picker lifecycle needs. */
export interface PickerInstance {
  waitUntilExit(): Promise<unknown>
  unmount(): void
}

/** Injection points for the picker command, covering the terminal, index, and launch. */
export interface PickDependencies {
  isTTY(): boolean
  indexExists(path: string): boolean
  needsConsent(): boolean
  indexPath(): string
  loadConfig: (onError: (message: string) => void) => Config
  buildAdapters: typeof buildAdapters
  openDb(path: string): IndexDb
  /** Whether the index has to be converted, which is not safe while the picker reads it. */
  indexOutdated(path: string): boolean
  /** Whether the last refresh was stopped before its end, or is still going. */
  refreshUnfinished(path: string): boolean
  /** Refreshes the index beside the picker. */
  startRefresh: typeof startRefresh
  cwd(): string
  now(): number
  mount(props: LivePickerProps): PickerInstance
  checkPlan(plan: ExecPlan): RunResult
  runPlan(plan: ExecPlan): Promise<number>
  ensureIndex(onNotice: (message: string) => void, onError: (message: string) => void, screen: boolean): Promise<number>
  /** Opens the screen indexing runs on; `print` receives its messages once it closes. */
  openScreen(print: (message: string) => void): IndexScreen
  /** Whether the whole consent text fits in the terminal that shows it. */
  consentFits(): boolean
  error(message: string): void
  /** Undefined when the index's age cannot be read, so the picker states nothing. */
  indexedAt(path: string): number | undefined
}

/** Mounts the picker on the alternate screen, so the session list never displaces the user's scrollback. */
export function mountPicker(props: LivePickerProps, renderer: typeof render = render): PickerInstance {
  return renderer(React.createElement(LivePicker, props), {
    alternateScreen: true,
    // History scrolling changes a viewport, not the surrounding chrome. Let
    // Ink patch only the changed terminal rows instead of erasing and
    // rewriting the whole screen for every held-arrow frame.
    incrementalRendering: true,
    // Only affordable because each repaint is now incremental: doubling Ink's
    // default 30 Hz throttle would otherwise double the cost of a held key.
    maxFps: 60,
  })
}

/**
 * Whether indexing may take over the screen.
 *
 * That screen has no scrollback, and the consent text lists every source about
 * to be read. When it does not fit, the top of the list would be out of reach,
 * so setup stays in the normal terminal.
 */
function mayUseIndexScreen(deps: PickDependencies): boolean {
  return !deps.needsConsent() || deps.consentFits()
}

const defaults: PickDependencies = {
  /** Checks if both stdin and stdout are interactive terminals. */
  isTTY: () => process.stdin.isTTY === true && process.stdout.isTTY === true,
  indexExists: existsSync,
  needsConsent,
  indexPath,
  /**
   * Loads the config, saying so when the one on disk could not be honoured.
   *
   * The command still runs: a config typo was never meant to stop it. What it
   * must not do is apply the permissive defaults in silence.
   */
  loadConfig: (onError) => {
    const { config, problem } = loadConfigChecked()
    if (problem !== null) onError(`warning: ${problem}`)
    return config
  },
  buildAdapters,
  /** Opens the index database for reading. */
  openDb: (path) => IndexDb.openReadonly(path),
  /** An index that cannot be read is reported when it is opened. */
  indexOutdated: (path) => { try { return IndexDb.isOutdated(path) } catch { return false } },
  /** An index that cannot be read is reported when it is opened. */
  refreshUnfinished: (path) => { try { return IndexDb.unfinished(path) } catch { return false } },
  startRefresh,
  /** Returns the current working directory. */
  cwd: () => process.cwd(),
  /** Returns the current timestamp in milliseconds. */
  now: () => Date.now(),
  mount: mountPicker,
  checkPlan,
  runPlan,
  /** Builds or refreshes the index if required before picking. */
  ensureIndex: (onNotice, error, screen) => runReindex({ yes: false, picker: true, screen, onNotice, error }),
  /** Switches the real terminal to the indexing screen. */
  openScreen: print => openIndexScreen(print),
  /** Consent is written to stderr, so its size is the one that counts. */
  consentFits: () => {
    const { columns = 0, rows = 0 } = process.stderr
    return consentRows(adaptersForRun().adapters, columns, rows) <= rows
  },
  /** Outputs an error message to stderr. */
  error: (message) => { console.error(message) },
  /** Reads when a refresh was last finished. Older versions recorded only the date of the file. */
  indexedAt: (path) => {
    try {
      return IndexDb.refreshedAt(path) ?? statSync(path).mtimeMs
    } catch { /* The date of the file may still be readable. */ }
    try {
      return statSync(path).mtimeMs
    } catch {
      return undefined
    }
  },
}

/** Tracks the indexing screen, so every message lands where it can still be read. */
class IndexTerminal {
  private screen: IndexScreen | undefined

  /** Starts on the normal screen, where messages print at once. */
  constructor(private deps: PickDependencies) {}

  /** Gives the next indexing run a screen of its own. */
  enter(): void {
    this.screen = this.deps.openScreen(message => this.deps.error(message))
  }

  /** Reports a message, held back for as long as the indexing screen is open. */
  error = (message: string): void => {
    if (this.screen) this.screen.error(message)
    else this.deps.error(message)
  }

  /** Returns to the normal screen; does nothing when already there. */
  leave(): void {
    this.screen?.leave()
    this.screen = undefined
  }
}

/** Own the picker lifecycle and launch only after Ink and SQLite are closed. */
export async function runPick(overrides: Partial<PickDependencies> = {}): Promise<number> {
  const deps: PickDependencies = { ...defaults, ...overrides }
  const terminal = new IndexTerminal(deps)
  try {
    return await runLifecycle(deps, terminal)
  } finally {
    terminal.leave()
  }
}

/** Runs setup, the picker and its refreshes; the caller restores the terminal. */
async function runLifecycle(deps: PickDependencies, terminal: IndexTerminal): Promise<number> {
  if (!deps.isTTY()) {
    terminal.error('the picker requires an interactive terminal; use nekyia search in scripts')
    return 1
  }

  const path = deps.indexPath()
  let requiresSetup: boolean
  let refreshOnOpen = false
  let indexedAt: number | undefined
  let outdated = false
  try {
    requiresSetup = deps.needsConsent() || !deps.indexExists(path)
    if (!requiresSetup) {
      indexedAt = deps.indexedAt(path)
      requiresSetup = outdated = deps.indexOutdated(path)
      // Config defaults to a one-hour refresh threshold. An unreadable age is
      // left alone rather than guessed at, matching the picker's status line.
      const threshold = deps.loadConfig(terminal.error).autoReindexAfterHours
      // One that was stopped goes on, however recent the last finished one is.
      refreshOnOpen = !outdated && threshold !== undefined && (deps.refreshUnfinished(path)
        || (indexedAt !== undefined && deps.now() - indexedAt >= threshold * 3_600_000))
    }
  } catch (error) {
    terminal.error(`could not inspect first-run state: ${message(error)}`)
    return 1
  }
  const layout = settling(layoutStore(configDir()))
  let initialNotice: string | undefined
  if (requiresSetup) {
    let code: number
    try {
      const screen = mayUseIndexScreen(deps)
      if (screen) terminal.enter()
      code = await deps.ensureIndex(notice => { initialNotice = notice }, terminal.error, screen)
      if (code === 0) indexedAt = deps.now()
    } catch (error) {
      terminal.error(`could not build the session index: ${message(error)}`)
      if (!outdated) return 1
      code = 1
      initialNotice = `Refresh failed: ${message(error)}`
    }
    if (code !== 0) {
      // A run that indexed some clients and failed on others still leaves a
      // usable index behind. Refusing to open the picker would lock the user
      // out of the sessions that were indexed, so only a missing marker or a
      // missing index is fatal here; the verification below still has to pass.
      let partialIndex = false
      try {
        partialIndex = !deps.needsConsent() && deps.indexExists(path)
      } catch {
        // The verification below reports a stable first-run error.
      }
      if (!partialIndex) {
        terminal.error('no session index found; first-run indexing did not complete')
        return code
      }
      initialNotice ??= 'Indexing completed with errors · Ctrl+R to retry'
      terminal.error('indexing completed with errors; continuing with the available sessions')
    }
    try {
      if (deps.needsConsent() || !deps.indexExists(path)) {
        terminal.error('first-run indexing did not produce a valid consent marker and index')
        return 1
      }
    } catch (error) {
      terminal.error(`could not verify first-run state: ${message(error)}`)
      return 1
    }
  }

  const open = new Set<IndexDb>()
  const source = {
    /** Opens the index as it is now. */
    open: (): IndexDb => { const db = deps.openDb(path); open.add(db); return db },
    /** Reads the settings again; null when they cannot be honoured, so the ones in use stay. */
    settings: (): { cfg: Config; adapters: Adapter[] } | null => {
      let honoured = true
      const cfg = deps.loadConfig(() => { honoured = false })
      return honoured ? { cfg, adapters: deps.buildAdapters().adapters } : null
    },
    /** Closes an index once, whoever asks first. */
    close: (db: IndexDb): void => { if (open.delete(db)) db.close() },
    /** Starts a refresh, except of an index that would be converted under the picker. */
    refresh: (onEvent: (event: RefreshEvent) => void): (() => void) => {
      if (!deps.indexOutdated(path)) return deps.startRefresh(onEvent)
      queueMicrotask(() => onEvent({ kind: 'failed', reason: 'restart Nekyia to convert the index' }))
      return () => {}
    },
  }
  let db: IndexDb
  try {
    db = source.open()
  } catch (error) {
    terminal.error(`could not open the session index: ${message(error)}`)
    return 1
  }

  let picker: PickerInstance | undefined
  let pending: ExecPlan | null = null
  let pendingCopy: Promise<void> | null = null
  let lifecycleError: unknown
  try {
    // A setup that ended with errors may still have written the index.
    indexedAt ??= deps.indexedAt(path)
    const cfg = deps.loadConfig(terminal.error)
    const { adapters } = deps.buildAdapters()
    // Last thing before Ink takes over, so the shell never shows in between.
    terminal.leave()
    picker = deps.mount({
      source,
      refreshOnOpen,
      db,
      cfg,
      adapters,
      cwd: deps.cwd(),
      now: deps.now(),
      clock: deps.now,
      indexedAt,
      initialNotice,
      searchSettleMs: SEARCH_SETTLE_MS,
      layoutStore: layout.store,
      /** Captures the chosen execution plan and optional copy task when the user selects a session. */
      onExec: (plan, copy) => {
        if (pending) return
        pending = plan
        pendingCopy = copy ?? null
      },
    })
    await picker.waitUntilExit()
    await layout.settled()
  } catch (error) {
    lifecycleError = error
  } finally {
    // Unmounting also stops a refresh that is still running.
    try {
      picker?.unmount()
    } catch (error) {
      lifecycleError ??= error
    }
    for (const one of [...open]) {
      try {
        source.close(one)
      } catch (error) {
        lifecycleError ??= error
      }
    }
  }

  if (lifecycleError) {
    terminal.error(`picker failed: ${message(lifecycleError)}`)
    return 1
  }
  if (!pending) return 0

  // Ink has let go of the terminal but the client has not taken it yet, which is
  // the only moment a copy can finish safely: the OSC 52 fallback writes an
  // escape sequence to stdout, which the launched client would otherwise receive,
  // and the helper process dies with this one when the launch replaces it.
  if (pendingCopy) await settleWithin(pendingCopy, CLIPBOARD_DRAIN_MS)
  // The wait above is bounded, so a copy can still be in flight here. Past this
  // line the terminal belongs to the client, and a helper that fails later must
  // not fall back to writing an escape sequence into it.
  releaseTerminal()

  let checked: RunResult
  try {
    checked = deps.checkPlan(pending)
  } catch (error) {
    terminal.error(`could not validate the launch: ${message(error)}`)
    return 1
  }
  if (!checked.ok) {
    terminal.error(boundedDisplayText(
      checked.reason ?? 'the selected session cannot be launched',
      512,
    ))
    return 1
  }
  try {
    return await deps.runPlan(pending)
  } catch (error) {
    terminal.error(`could not launch the client: ${message(error)}`)
    return 1
  }
}
