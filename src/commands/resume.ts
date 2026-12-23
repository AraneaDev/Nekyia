import { shellQuote } from '../core/resume'
import { boundedDisplayText } from '../tui/text'
import type { ExecPlan } from '../types'
import { findSession, isUidText } from './find-session'
import { launchDefaults, runLaunch, type LaunchDependencies } from './launch'

/** Options of `nekyia resume`. */
export interface ResumeOptions {
  /** A uid, or the start of one, with or without the client in front. */
  uid: string
  dryRun: boolean
}

/** Injection points for resuming one session, so the command can be tested without spawning anything. */
export interface ResumeDependencies extends LaunchDependencies {
  now(): number
  log(line: string): void
}

const defaults: ResumeDependencies = {
  ...launchDefaults,
  now: Date.now,
  /** Outputs a line to stdout. */
  log: (line) => { console.log(line) },
}

/** Resumes one named session, in the directory it belongs to. */
export async function runResume(
  { uid, dryRun }: ResumeOptions,
  overrides: Partial<ResumeDependencies> = {},
): Promise<number> {
  const deps: ResumeDependencies = { ...defaults, ...overrides }
  if (!isUidText(uid)) {
    deps.error(`error: malformed uid: ${boundedDisplayText(uid, 128)}`)
    return 2
  }
  /** Prints the command in place of running it. */
  const show = (plan: ExecPlan) => { deps.log(shellQuote(plan)) }
  return runLaunch(deps, {
    what: 'this session',
    /** Looks the uid up in the index as it is. */
    choose: (db) => findSession(db, uid, deps.now()),
    ...(dryRun ? { show } : {}),
  })
}
