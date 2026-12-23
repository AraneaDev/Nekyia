import { existsSync } from 'node:fs'
import { indexPath, loadConfigChecked, type Config } from '../config'
import { buildAdapters, type Adapter, type PlanTarget } from '../core/adapter'
import { buildBrief } from '../core/brief'
import { IndexDb } from '../core/db'
import { defaultOnPath, resolveForLaunch, type OnPath } from '../core/launcher'
import { checkPlan, quote, runPlan, type RunResult } from '../core/resume'
import { boundedDisplayText, boundedErrorMessage as message } from '../tui/text'
import type { Diagnostic, ExecPlan, SessionRef } from '../types'
import { needsConsent } from './firstrun'

/** What launching a stored session touches, so a command can be tested without spawning anything. */
export interface LaunchDependencies {
  indexPath(): string
  indexExists(path: string): boolean
  needsConsent(): boolean
  loadConfig(): Config
  buildAdapters(): { adapters: Adapter[]; diagnostics: Diagnostic[] }
  openDb(path: string): IndexDb
  buildBrief(db: IndexDb, uid: string): string | null
  onPath: OnPath
  checkPlan(plan: ExecPlan): RunResult
  runPlan(plan: ExecPlan): Promise<number>
  error(message: string): void
}

/** The real index, configuration and process. */
export const launchDefaults: LaunchDependencies = {
  indexPath,
  indexExists: existsSync,
  needsConsent,
  /**
   * Loads the config, saying so when the one on disk could not be honoured.
   *
   * The command still runs: a config typo was never meant to stop it. What it
   * must not do is apply the permissive defaults in silence.
   */
  loadConfig: () => {
    const { config, problem } = loadConfigChecked()
    if (problem !== null) console.error(`warning: ${problem}`)
    return config
  },
  buildAdapters,
  /** Opens the index database in readonly mode. */
  openDb: (path) => IndexDb.openReadonly(path),
  buildBrief,
  onPath: defaultOnPath(),
  checkPlan,
  runPlan,
  /** Outputs an error message to stderr. */
  error: (text) => { console.error(text) },
}

/** The part of a stored session a launch is decided on. */
export type LaunchTarget = PlanTarget & Pick<SessionRef, 'uid' | 'client' | 'tier'> & { missing: boolean }

/** The session a command picked, or why there is none and the exit code that goes with it. */
export type LaunchChoice = { target: LaunchTarget } | { failure: string; code?: number }

/** How one command picks its session, and what it calls it. */
export interface LaunchRequest {
  /** Names the session in messages, such as "the latest session". */
  what: string
  choose(db: IndexDb, config: Config): LaunchChoice
  /** Prints the plan in place of running it. */
  show?(plan: ExecPlan): void
}

/** Selects the appropriate execution plan to resume or re-brief a session. */
function planFor(
  deps: LaunchDependencies,
  db: IndexDb,
  target: LaunchTarget,
  adapters: Adapter[],
  cfg: Config,
  what: string,
): { plan: ExecPlan | null; reason?: string } {
  const adapter = adapters.find((candidate) => candidate.id === target.client)
  if (!adapter) return { plan: null, reason: `no adapter for ${boundedDisplayText(target.client, 64)}` }

  // A shared store has no launcher of its own to plan from: which command
  // actually opens it depends on the same saved-choice/installed resolution
  // the picker uses, so a command must run it too rather than guessing the
  // manifest's nominal tier. `resolveForLaunch` is the one place that
  // resolution and its refusal wording live.
  const resolved = resolveForLaunch(adapter.manifest, target.tier, cfg, deps.onPath, undefined, target)
  if (resolved.kind === 'unavailable') return { plan: null, reason: resolved.message }
  if (resolved.kind === 'ask') {
    return {
      plan: null,
      reason: `both ${resolved.options.join(' and ')} are installed; choose one with ctrl+l in the picker`,
    }
  }
  const { launcher, tier } = resolved

  if (tier === 'resume') {
    if (target.missing) {
      return {
        plan: null,
        reason: `the source of this session is gone; start a new one with its context: nekyia handoff ${quote(target.uid)} --to <client>`,
      }
    }
    const plan = adapter.plan(target, undefined, launcher)
    if (!plan) return { plan: null, reason: `${what} cannot be launched` }
    if (plan.kind !== 'resume') {
      return { plan: null, reason: 'adapter plan does not match the resume session' }
    }
    return { plan }
  }

  if (tier === 'search') {
    const brief = deps.buildBrief(db, target.uid)
    if (!brief) return { plan: null, reason: `nothing is indexed for ${what} yet` }
    const plan = adapter.plan(target, brief, launcher)
    if (!plan) return { plan: null, reason: `${what} cannot start a briefed session` }
    if (plan.kind !== 'brief') {
      return { plan: null, reason: 'adapter plan does not match the search session' }
    }
    return { plan }
  }

  return { plan: null, reason: `${what} is detected but cannot be launched` }
}

/** Launches the session a command picks from the index, and returns the exit code of its client. */
export async function runLaunch(deps: LaunchDependencies, { what, choose, show }: LaunchRequest): Promise<number> {
  const path = deps.indexPath()

  try {
    if (!deps.indexExists(path)) {
      deps.error('index not found; run "nekyia index" first')
      return 1
    }
    if (deps.needsConsent()) {
      deps.error('indexing consent is missing or invalid; run "nekyia index" first')
      return 1
    }
  } catch (error) {
    deps.error(`could not inspect index state: ${message(error)}`)
    return 1
  }

  let adapters: Adapter[]
  try {
    const built = deps.buildAdapters()
    if (built.diagnostics.some((diagnostic) => diagnostic.level === 'error')) {
      deps.error('client manifests are invalid; run "nekyia doctor" for details')
      return 1
    }
    adapters = built.adapters
  } catch (error) {
    deps.error(`could not load client manifests: ${message(error)}`)
    return 1
  }

  let db: IndexDb
  try {
    db = deps.openDb(path)
  } catch (error) {
    deps.error(`could not open the session index: ${message(error)}`)
    return 1
  }

  let plan: ExecPlan | null = null
  let failure: string | undefined
  let code = 1
  try {
    const cfg = deps.loadConfig()
    const choice = choose(db, cfg)
    if ('failure' in choice) {
      failure = choice.failure
      code = choice.code ?? 1
    } else ({ plan, reason: failure } = planFor(deps, db, choice.target, adapters, cfg, what))
  } catch (error) {
    failure = `could not select ${what}: ${message(error)}`
  } finally {
    try {
      db.close()
    } catch (error) {
      failure ??= `could not close the session index: ${message(error)}`
      plan = null
    }
  }

  if (!plan) {
    deps.error(failure ?? `${what} cannot be launched`)
    return code
  }

  let checked: RunResult
  try {
    checked = deps.checkPlan(plan)
  } catch (error) {
    deps.error(`could not validate the launch: ${message(error)}`)
    return 1
  }
  if (!checked.ok) {
    deps.error(boundedDisplayText(checked.reason ?? `${what} cannot be launched`, 512))
    return 1
  }

  if (show) {
    show(plan)
    return 0
  }

  try {
    return await deps.runPlan(plan)
  } catch (error) {
    deps.error(`could not launch the client: ${message(error)}`)
    return 1
  }
}
