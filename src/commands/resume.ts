import type { IndexDb } from '../core/db'
import { shellQuote } from '../core/resume'
import { relTime } from '../render'
import { boundedDisplayText } from '../tui/text'
import { parseUid, UNSAFE_UID_TEXT, type ExecPlan } from '../types'
import { launchDefaults, runLaunch, type LaunchChoice, type LaunchDependencies } from './launch'

/** Shorter starts match by accident rather than by intent. */
const MIN_ID_LENGTH = 4
/** Candidates listed when a uid fits more than one session. */
const MAX_CANDIDATES = 10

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

/** Finds the one session this uid means, or says why it does not settle on one. */
function chooseSession(db: IndexDb, uid: string, now: number): LaunchChoice {
  const exact = db.getRef(uid)
  if (exact) return { target: exact }

  const id = uid.includes(':') ? parseUid(uid).nativeId : uid
  if (id.length < MIN_ID_LENGTH) {
    return { failure: `error: type at least ${MIN_ID_LENGTH} characters of the session id`, code: 2 }
  }

  const found = db.uidsStartingWith(uid)
  const wanted = [uid, id].map((text) => text.toLowerCase())
  const whole = found.filter((candidate) => wanted.includes(parseUid(candidate).nativeId.toLowerCase()))
  const matches = whole.length ? whole : found
  if (matches.length === 0) {
    return { failure: `no session matches ${boundedDisplayText(uid, 128)}; run "nekyia index" to pick up new ones` }
  }
  const refs = matches.slice(0, MAX_CANDIDATES).map((candidate) => db.getRef(candidate)!)
  if (matches.length === 1) return { target: refs[0]! }

  const width = Math.max(...refs.map((ref) => ref.uid.length))
  const lines = refs.map((ref) => [
    ` ${ref.uid.padEnd(width)}`,
    (ref.endedAt === null ? '?' : relTime(ref.endedAt, now)).padStart(4),
    boundedDisplayText(ref.title ?? '(untitled)', 80),
  ].join('  '))
  const rest = matches.length - refs.length
  return {
    failure: [
      `${boundedDisplayText(uid, 128)} matches ${matches.length} sessions; type more of the uid`,
      ...lines,
      ...(rest ? [`and ${rest} more`] : []),
    ].join('\n'),
  }
}

/** Whether this can be a uid or the start of one. */
function isUidText(uid: string): boolean {
  if (!uid || UNSAFE_UID_TEXT.test(uid)) return false
  if (!uid.includes(':')) return true
  try {
    parseUid(uid)
    return true
  } catch {
    return false
  }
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
    choose: (db) => chooseSession(db, uid, deps.now()),
    ...(dryRun ? { show } : {}),
  })
}
