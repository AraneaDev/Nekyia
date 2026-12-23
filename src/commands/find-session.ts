import type { IndexDb } from '../core/db'
import { relTime } from '../render'
import { boundedDisplayText } from '../tui/text'
import { parseUid, UNSAFE_UID_TEXT } from '../types'

/** Shorter starts match by accident rather than by intent. */
const MIN_ID_LENGTH = 4
/** Characters of an id that a list shows when they are enough to tell it. */
const SHOWN_ID_LENGTH = 8
/** Candidates listed when a uid fits more than one session. */
const MAX_CANDIDATES = 10

/** The one session a uid means, or why it does not settle on one, with the exit code that goes with it. */
export type FoundSession = { target: NonNullable<ReturnType<IndexDb['getRef']>> } | { failure: string; reason: 'too-short' | 'not-found' | 'ambiguous'; code: number }

/** Finds the one session this uid, or the start of one, means. */
export function findSession(db: IndexDb, uid: string, now: number): FoundSession {
  const exact = db.getRef(uid)
  if (exact) return { target: exact }

  const id = uid.includes(':') ? parseUid(uid).nativeId : uid
  if (id.length < MIN_ID_LENGTH) {
    return { failure: `error: type at least ${MIN_ID_LENGTH} characters of the session id`, reason: 'too-short', code: 2 }
  }

  const found = db.uidsStartingWith(uid)
  const wanted = [uid, id].map((text) => text.toLowerCase())
  const whole = found.filter((candidate) => wanted.includes(parseUid(candidate).nativeId.toLowerCase()))
  const matches = whole.length ? whole : found
  if (matches.length === 0) {
    return { failure: `no session matches ${boundedDisplayText(uid, 128)}; run "nekyia index" to pick up new ones`, reason: 'not-found', code: 1 }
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
    reason: 'ambiguous', code: 1,
  }
}

/** Whether this can be a uid or the start of one. */
export function isUidText(uid: string): boolean {
  if (!uid || UNSAFE_UID_TEXT.test(uid)) return false
  if (!uid.includes(':')) return true
  try {
    parseUid(uid)
    return true
  } catch {
    return false
  }
}

/** The start of a session's id that says which one it is. */
export function shortId(db: IndexDb, nativeId: string): string {
  const others = db.uidsStartingWith(nativeId.slice(0, SHOWN_ID_LENGTH)).map((uid) => parseUid(uid).nativeId.toLowerCase())
  const own = nativeId.toLowerCase()
  let length = SHOWN_ID_LENGTH
  while (length < nativeId.length && others.some((id) => id !== own && id.startsWith(own.slice(0, length)))) length++
  return nativeId.slice(0, length)
}
