import { typedPrompt } from '../render'
import type { FileState, IndexDb } from './db'

/**
 * Retained database text with its actual ordinal. Reader and match anchors use
 * UTF-16 offsets into this text; sanitization must carry an offset map rather
 * than changing the stored-coordinate contract.
 */
export interface RetainedTurn {
  ordinal: number
  role: string
  text: string
}
/** Underlying detail limitations; multiple reasons may apply simultaneously. */
export type QualityReason =
  | 'source-missing' | 'truncated' | 'degraded' | 'legacy-text'
  | 'file-order' | 'reader-cap' | 'details-unavailable'
/** Which files a session changed or only read; `atLeast` marks counts taken from an incomplete log. */
export interface FileFacts {
  /** False when the client recorded paths without saying what happened to them. */
  recorded: boolean
  atLeast: boolean
  edited: number
  read: number
  unknown: number
  entries: Array<{ path: string; state: FileState }>
}
/** The user's own prompts: the newest ones, with their place in the session. */
export interface PromptFacts {
  atLeast: boolean
  /** Null when the stored history cannot tell the prompts apart. */
  total: number | null
  lines: Array<{ number: number; text: string; cut?: boolean }>
}
/** Selected-session content and completeness facts, without launcher state. */
export interface SessionDetail {
  uid: string
  turns: RetainedTurn[]
  /** The newest part of the conversation, oldest first, without what clients wrote in the user's name. */
  recent: RetainedTurn[]
  latestUser: string | null
  latestReply: string | null
  ordered: boolean
  fileCount: number | null
  fileCountCapped: boolean
  files: FileFacts
  prompts: PromptFacts
  reasons: QualityReason[]
}

const DETAIL_CACHE_LIMIT = 32
const LISTED_PROMPTS = 200
/** Turns looked through for prompts. */
const READ_TURNS = 20_000
/** Shorter prompts, such as "yes", are honestly given again, also one after the other. */
const SENTENCE = 12
/** Different prompts in a row that must recur before the stretch is a replay; two will do when both are sentences. */
const REPLAY = 3
const cache = new WeakMap<IndexDb, Map<string, SessionDetail>>()

/** Reads the file facts. An incomplete log cannot prove that a file was only read, so that becomes unknown. */
function fileFacts(db: IndexDb, uid: string, recorded: boolean, atLeast: boolean): FileFacts {
  const found = db.fileSummaryForUid(uid)
  if (!recorded || !atLeast) return { recorded, atLeast, edited: found.edited, read: found.read, unknown: found.unknown, entries: found.files }
  return {
    recorded, atLeast, edited: found.edited, read: 0, unknown: found.read + found.unknown,
    entries: found.files.map(file => file.state === 'read' ? { ...file, state: 'unknown' } : file),
  }
}

/** Replies shorter than this say too little to recognize a copy by. */
const TELLING_REPLY = 40
/** What a client writes when it goes on from a summary, after which it may store older turns again. */
const CONTINUED = /^\s*This session is being continued from a previous conversation/u

/** A stored turn. The text may be cut, or left out for a reply, so its full size comes along. */
interface StoredTurn { role: string; size: number; text: string }

/** Whether the later of two stretches with the same questions is a copy rather than the same questions asked again. */
function isCopy(turns: readonly StoredTurn[], earlier: [number, number], later: [number, number]): boolean {
  if (turns.slice(earlier[1], later[1] + 1).some(turn => turn.role === 'user' && CONTINUED.test(turn.text))) return true
  /** Sizes of the replies in a stretch, which are as good as their text to tell a copy by. */
  const replies = ([from, to]: [number, number]) => turns.slice(from, to + 1).filter(turn => turn.role !== 'user').map(turn => turn.size)
  const again = replies(later)
  if (!again.length) return true
  const before = new Set(replies(earlier))
  return again.some(size => size >= TELLING_REPLY && before.has(size))
}

/**
 * Keeps the turns that were typed. Clients store some of them twice in a row,
 * and may store whole stretches again when they compact a conversation. A
 * question that was simply asked again stays.
 */
export function typedOnly<T extends StoredTurn>(turns: readonly T[]): T[] {
  const typed: Array<{ turn: T; at: number; key: string }> = []
  let answered = false
  turns.forEach((turn, at) => {
    if (turn.role !== 'user') { answered = true; return }
    const text = typedPrompt(turn.text)
    if (!text) return
    // Of a cut prompt the size tells apart what the text no longer shows.
    const one = { turn: { ...turn, text }, at, key: turn.size > turn.text.length ? `${turn.size} ${text}` : text }
    if (!answered && typed.at(-1)?.key === one.key) typed[typed.length - 1] = one
    else typed.push(one)
    answered = false
  })
  const seen = new Map<string, number>()
  const kept: T[] = []
  for (let at = 0; at < typed.length;) {
    const earlier = seen.get(typed[at]!.key)
    let length = 0
    if (earlier !== undefined) while (earlier + length < at && typed[at + length] && typed[at + length]!.key === typed[earlier + length]!.key) length++
    const different = [...new Set(typed.slice(at, at + length).map(({ key }) => key))]
    const replayed = earlier !== undefined && (different.length >= REPLAY || different.filter(key => key.length >= SENTENCE).length > 1)
      && isCopy(turns, [typed[earlier]!.at, typed[earlier + length - 1]!.at], [typed[at]!.at, typed[at + length - 1]!.at])
    if (!replayed) kept.push(typed[at]!.turn)
    for (const end = at + (replayed ? length : 1); at < end; at++) seen.set(typed[at]!.key, at)
  }
  return kept
}

/** The end of the conversation as people see it: what was typed, and the reply each run of steps ended with. */
function recentTalk(db: IndexDb, uid: string, asked: string | null): RetainedTurn[] {
  const turns = db.recentTurns(uid)
  const typed = new Map(typedOnly(turns).map(turn => [turn.ordinal, turn]))
  const said = turns.flatMap(turn => turn.role === 'user' ? typed.get(turn.ordinal) ?? [] : [turn])
  // A long run of steps can push the question it answers out of what was read.
  if (!typed.size && asked && said.length) said.unshift({ ordinal: -1, role: 'user', size: asked.length, text: asked })
  return said.filter((turn, at) => turn.role === 'user' || said[at + 1]?.role !== 'assistant')
    .map(turn => ({ ...turn, text: summary(turn.text) ?? '' })).filter(turn => turn.text.trim())
}

/** Trim any partial UTF-8 boundary without exceeding the database's byte budget. */
function byteBound(text: string, maxBytes: number): string {
  const bytes = Buffer.from(text)
  if (bytes.length <= maxBytes) return text
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(0, maxBytes)).replace(/\ufffd$/u, '')
}

/** Summaries preserve line breaks while removing terminal controls and bidi formatting. */
function summary(text: string | null | undefined): string | null {
  if (!text) return null
  return byteBound(text, 65_536)
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]/gu, ' ')
    .replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u206f\ufeff]/gu, '')
}

/**
 * Reads bounded retained history and separate latest-role summaries for one UID.
 * Results are shared through a 32-entry LRU per database connection and must be
 * treated as read-only. Refresh reopens the index to invalidate cached details;
 * legacy grouped facets explicitly report unavailable conversation ordering.
 */
export function readSessionDetail(db: IndexDb, uid: string): SessionDetail {
  let entries = cache.get(db)
  if (!entries) { entries = new Map(); cache.set(db, entries) }
  const cached = entries.get(uid)
  if (cached) {
    entries.delete(uid)
    entries.set(uid, cached)
    return cached
  }
  const detail: SessionDetail = {
    uid, turns: [], recent: [], latestUser: null, latestReply: null, ordered: false, fileCount: null, fileCountCapped: false,
    files: { recorded: false, atLeast: false, edited: 0, read: 0, unknown: 0, entries: [] },
    prompts: { atLeast: false, total: null, lines: [] }, reasons: [],
  }
  try {
    const ref = db.getRef(uid)
    if (!ref) { detail.reasons.push('details-unavailable'); return detail }
    if (ref.missing) detail.reasons.push('source-missing')
    if (ref.truncated) detail.reasons.push('truncated')
    if (ref.degraded) detail.reasons.push('degraded')
    const history = db.retainedTurns(uid)
    let left = 1_048_576
    detail.turns = history.turns.map(turn => {
      const text = byteBound(turn.text, left)
      left -= Buffer.byteLength(text)
      return { ...turn, text }
    })
    detail.ordered = detail.turns.length > 0
    if (detail.ordered) {
      const asked = db.askedTurns(uid, READ_TURNS)
      const typed = typedOnly(asked)
      detail.prompts = {
        atLeast: Boolean(ref.truncated || ref.degraded) || asked.length >= READ_TURNS, total: typed.length,
        lines: typed.map(({ text }, at) => ({ number: at + 1, text: text.slice(0, 512), ...(text.length > 512 ? { cut: true } : {}) })).slice(-LISTED_PROMPTS),
      }
      // A session run by another agent has no typed prompt, and still was asked something.
      const user = db.latestTurn(uid, 'user', undefined, typed.at(-1)?.ordinal)
      const reply = db.latestTurn(uid, 'assistant')
      detail.latestUser = summary(user && (typedPrompt(user.text) || user.text))
      detail.latestReply = summary(reply?.text)
      detail.recent = recentTalk(db, uid, detail.latestUser)
      if (history.capped || user?.capped || reply?.capped) detail.reasons.push('reader-cap')
    } else {
      const facets = db.groupedText(uid)
      detail.latestUser = summary(facets?.prompts)
      detail.latestReply = summary(facets?.prose)
      detail.reasons.push('legacy-text')
    }
    const files = db.fileDetailsFor([uid]).get(uid)
    if (files?.detail === 'ordered' || files?.detail === 'paths') {
      const count = db.boundedFileCount(uid)
      detail.fileCount = count.count
      detail.fileCountCapped = count.capped || ref.truncated || ref.degraded || files.eventsTruncated
    }
    detail.files = fileFacts(db, uid, files?.detail === 'ordered', Boolean(ref.truncated || ref.degraded || files?.eventsTruncated))
    if (files?.detail !== 'ordered' || files?.eventsTruncated) detail.reasons.push('file-order')
  } catch { detail.reasons.push('details-unavailable') }
  entries.set(uid, detail)
  if (entries.size > DETAIL_CACHE_LIMIT) entries.delete(entries.keys().next().value!)
  return detail
}

/** One quality badge, with missing source ahead of incomplete history and unavailable details. */
export function qualityBadge(reasons: readonly QualityReason[]): string | null {
  if (reasons.includes('source-missing')) return 'Source missing'
  if (reasons.some(reason => ['truncated', 'degraded', 'reader-cap'].includes(reason))) return 'History incomplete'
  return reasons.length ? 'Details unavailable' : null
}
