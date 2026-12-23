import { existsSync, statSync } from 'node:fs'
import React from 'react'
import { render } from 'ink'
import { buildAdapters } from '../core/adapter'
import { IndexDb } from '../core/db'
import { layoutStore, settling } from '../core/layout-state'
import { checkPlan, runPlan, type RunResult } from '../core/resume'
import { configDir, indexPath, loadConfigChecked, type Config } from '../config'
import { App, type AppProps } from '../tui/App'
import { SEARCH_SETTLE_MS } from '../tui/useSessions'
import { openIndexScreen, type IndexScreen } from '../tui/index-screen'
import { releaseTerminal } from '../tui/clipboard'
import { boundedDisplayText, boundedErrorMessage as message } from '../tui/text'
import type { ExecPlan } from '../types'
import type { PickerRestore } from '../tui/state'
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
  cwd(): string
  now(): number
  mount(props: AppProps): PickerInstance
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
export function mountPicker(props: AppProps, renderer: typeof render = render): PickerInstance {
  return renderer(React.createElement(App, props), {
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
  /** Reads the last modification time of the index file. */
  indexedAt: (path) => {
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
  let staleIndexAt: number | undefined
  try {
    requiresSetup = deps.needsConsent() || !deps.indexExists(path)
    // Config defaults to a one-hour refresh threshold. An unreadable age is
    // left alone rather than guessed at, matching the picker's status line.
    if (!requiresSetup) {
      const threshold = deps.loadConfig(terminal.error).autoReindexAfterHours
      const indexedAt = threshold === undefined ? undefined : deps.indexedAt(path)
      if (threshold !== undefined && indexedAt !== undefined
        && deps.now() - indexedAt >= threshold * 3_600_000) {
        staleIndexAt = indexedAt
        requiresSetup = true
      }
    }
  } catch (error) {
    terminal.error(`could not inspect first-run state: ${message(error)}`)
    return 1
  }
  // A run that leaves every session already up to date never rewrites the
  // index file, so its mtime can survive a reindex untouched. The moment a
  // requested refresh actually completes is what "how old is this" means from
  // here on, not whatever `indexedAt` still reads off a file that had nothing
  // new to write.
  const layout = settling(layoutStore(configDir()))
  let initialNotice: string | undefined
  let refreshedAt: number | undefined
  if (requiresSetup) {
    let code: number
    try {
      const screen = mayUseIndexScreen(deps)
      if (screen) terminal.enter()
      code = await deps.ensureIndex(notice => { initialNotice = notice }, terminal.error, screen)
      if (code === 0) refreshedAt = deps.now()
    } catch (error) {
      terminal.error(`could not build the session index: ${message(error)}`)
      if (staleIndexAt === undefined) return 1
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

  let db: IndexDb
  try {
    db = deps.openDb(path)
  } catch (error) {
    terminal.error(`could not open the session index: ${message(error)}`)
    return 1
  }

  let picker: PickerInstance | undefined
  let pending: ExecPlan | null = null
  let pendingCopy: Promise<void> | null = null
  let lifecycleError: unknown
  let lastState: PickerRestore | undefined
  let knownIndexedAt = refreshedAt
  let capturedAge = false
  /** Capture an immutable transient snapshot; no picker state is written to disk. */
  const captureState = (state: PickerRestore): void => { lastState = structuredClone(state) }
  // A manual reindex exits the picker rather than refreshing in place: Ink owns
  // its frame, and `ensureIndex`'s progress output positions its own cursor, so
  // the two cannot share one. Progress gets the indexing screen instead. Closing and reopening the
  // index around it is what lets the same `mount` be asked for again with a
  // fresh `indexedAt`, instead of duplicating the picker's own lifecycle here.
  for (;;) {
    let reindexRequested = false
    try {
      if (!capturedAge) {
        knownIndexedAt = refreshedAt ?? staleIndexAt ?? deps.indexedAt(path)
        capturedAge = true
      }
      const cfg = deps.loadConfig(terminal.error)
      const { adapters } = deps.buildAdapters()
      // Last thing before Ink takes over, so the shell never shows in between.
      terminal.leave()
      picker = deps.mount({
        db,
        cfg,
        adapters,
        cwd: deps.cwd(),
        now: deps.now(),
        clock: deps.now,
        indexedAt: knownIndexedAt,
        initialState: lastState,
        onStateChange: captureState,
        initialNotice,
        searchSettleMs: SEARCH_SETTLE_MS,
        layoutStore: layout.store,
        /** Captures the chosen execution plan and optional copy task when the user selects a session. */
        onExec: (plan, copy) => {
          if (pending) return
          pending = plan
          pendingCopy = copy ?? null
        },
        /** Marks a manual reindex requested, so the loop refreshes the index instead of exiting. */
        onReindex: () => { reindexRequested = true },
      })
      await picker.waitUntilExit()
      await layout.settled()
    } catch (error) {
      lifecycleError = error
    } finally {
      try {
        picker?.unmount()
      } catch (error) {
        lifecycleError ??= error
      }
      try {
        db.close()
      } catch (error) {
        lifecycleError ??= error
      }
    }

    if (lifecycleError || pending || !reindexRequested) break

    initialNotice = undefined
    let refreshFailure: string | undefined
    try {
      const screen = mayUseIndexScreen(deps)
      if (screen) terminal.enter()
      const code = await deps.ensureIndex(notice => { initialNotice = notice }, terminal.error, screen)
      if (code === 0) knownIndexedAt = deps.now()
      else refreshFailure = `Refresh failed (exit ${code})`
    } catch (error) {
      refreshFailure = `Refresh failed: ${message(error)}`
    }
    // Failed indexing can leave the previous readable index intact. Reopen it
    // before deciding the command has failed, preserving state and its old age.
    try {
      db = deps.openDb(path)
    } catch (error) {
      terminal.error(`${refreshFailure ? `${refreshFailure}; ` : ''}could not reopen a readable session index: ${message(error)}`)
      return 1
    }
    if (refreshFailure) initialNotice = `${refreshFailure}; continuing with the existing index`
    if (lastState?.reader && !db.getRef(lastState.reader.anchor.uid)) {
      lastState = { ...lastState, reader: null }
      initialNotice = [initialNotice, 'Reader session no longer available; returned to browse'].filter(Boolean).join(' · ')
    }
    if (lastState?.selectedUid && !db.getRef(lastState.selectedUid)) {
      initialNotice = [initialNotice, 'Selected session no longer matches; restored nearest result'].filter(Boolean).join(' · ')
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
