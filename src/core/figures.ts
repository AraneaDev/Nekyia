import { projectName } from '../render'
import type { IndexDb, SearchRef } from './db'
import { typedOnly } from './session-detail'

/** What one session amounts to, counted from its stored turns and file operations. */
export interface SessionFigures {
  /** Prompts that were typed; null when the index holds no separate turns. */
  prompts: number | null
  /** The prompts themselves, shortened to a number so that copies in related sessions can be told. */
  asked: readonly number[]
  /** Distinct files it changed; null when the client did not record what happened to files. */
  edited: readonly string[] | null
  /** Length of the messages from the first to the last, in at most ten steps from 0 to 1. */
  activity: readonly number[]
}

const STEPS = 10
const cache = new WeakMap<IndexDb, Map<string, SessionFigures>>()

/** The figures known for this database so far. */
export function knownFigures(db: IndexDb): ReadonlyMap<string, SessionFigures> {
  return cached(db)
}

/** The cache of one database; a refresh opens the index again and so starts a new one. */
function cached(db: IndexDb): Map<string, SessionFigures> {
  let known = cache.get(db)
  if (!known) { known = new Map(); cache.set(db, known) }
  return known
}

/** The larger of two numbers. */
const larger = (left: number, right: number): number => Math.max(left, right)

/** Spreads message lengths over at most ten steps, each the longest message that falls in it. */
function activityOf(lengths: readonly number[]): number[] {
  // A pasted log would flatten everything beside it, so lengths count by their root.
  const sizes = lengths.map(Math.sqrt)
  const most = sizes.reduce(larger, 1)
  // A session of two messages gets two bars rather than a slab.
  const steps = Math.min(STEPS, sizes.length)
  return Array.from({ length: steps }, (_, step) => {
    const from = Math.floor(step * sizes.length / steps)
    // Not spread as arguments: a session can hold more turns than a call can take.
    return sizes.slice(from, Math.floor((step + 1) * sizes.length / steps)).reduce(larger, 0) / most
  })
}

const UNKNOWN: SessionFigures = { prompts: null, asked: [], edited: null, activity: [] }

/** Counts these sessions into `known`. */
function count(db: IndexDb, uids: readonly string[], known: Map<string, SessionFigures>): void {
  const facts = db.figureFacts(uids)
  for (const uid of uids) {
    const turns = facts.turns.get(uid) ?? []
    const asked = typedOnly(turns).map(turn => Number(Bun.hash.crc32(turn.text)))
    known.set(uid, {
      prompts: turns.length ? asked.length : null, asked,
      edited: facts.recorded.has(uid) ? facts.edited.get(uid) ?? [] : null,
      activity: activityOf(turns.map(turn => turn.size)),
    })
  }
}

/** Reads the figures of these sessions, from the cache where it can. */
export function readFigures(db: IndexDb, uids: readonly string[]): ReadonlyMap<string, SessionFigures> {
  const known = cached(db)
  const wanted = uids.filter(uid => !known.has(uid))
  if (!wanted.length) return known
  try { count(db, wanted, known) } catch {
    // One unreadable page must not take the figures of the others along.
    for (const uid of wanted) try { count(db, [uid], known) } catch { known.set(uid, UNKNOWN) }
  }
  return known
}

/** The figures of the band above the list. Null stands for "nothing recorded". */
export interface ScopeFigures {
  /** Whether prompts and files are still being counted. */
  counting: boolean
  sessions: number
  thisWeek: number
  /** Sessions per local calendar day, today last. */
  days: number[]
  clients: Array<{ client: string; share: number }>
  prompts: number | null
  files: { count: number; most: string | null } | null
  busiest: { day: string; hour: number } | null
  /** Whether sessions without a record are missing from these totals. */
  promptsAtLeast: boolean
  filesAtLeast: boolean
}

const DAYS = 28
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

/** The key that occurs most; the first one seen wins a tie. */
function commonest<T>(values: Iterable<T>): T | null {
  const uses = new Map<T, number>()
  for (const value of values) uses.set(value, (uses.get(value) ?? 0) + 1)
  let best: T | null = null
  for (const [value, count] of uses) if (best === null || count > uses.get(best)!) best = value
  return best
}

/** Prompts of related sessions, where a fork starts with a copy of what it was forked from. */
function askedTogether(members: ReadonlyArray<SessionFigures | undefined>): number | null {
  if (members.every(figure => figure?.prompts == null)) return null
  if (members.length === 1) return members[0]!.prompts
  const most = new Map<number, number>()
  for (const figure of members) {
    const own = new Map<number, number>()
    for (const prompt of figure?.asked ?? []) own.set(prompt, (own.get(prompt) ?? 0) + 1)
    for (const [prompt, times] of own) most.set(prompt, Math.max(times, most.get(prompt) ?? 0))
  }
  return [...most.values()].reduce((sum, times) => sum + times, 0)
}

/** Adds up the sessions a project and the filters leave. Related sessions count as one, by the newest of them. */
export function scopeFigures(refs: readonly SearchRef[], chainOf: (uid: string) => unknown, known: ReadonlyMap<string, SessionFigures>, now: number): ScopeFigures {
  const today = new Date(now)
  const starts = Array.from({ length: DAYS + 1 }, (_, day) =>
    new Date(today.getFullYear(), today.getMonth(), today.getDate() - DAYS + 1 + day).getTime())
  const days = Array.from({ length: DAYS }, () => 0)
  const chains = new Map<unknown, SearchRef[]>()
  for (const ref of refs) {
    const chain = chainOf(ref.uid)
    const members = chains.get(chain)
    if (members) members.push(ref)
    else chains.set(chain, [ref])
  }
  const newest = [...chains.values()].map(members => members.reduce((best, ref) => ref.endedAt > best.endedAt ? ref : best))
  const dated = newest.filter(({ endedAt }) => Number.isFinite(endedAt) && endedAt > 0)
  for (const { endedAt } of dated) {
    if (endedAt < starts[0]! || endedAt >= starts[DAYS]!) continue
    days[starts.findLastIndex(start => endedAt >= start)]!++
  }
  const uses = new Map<string, number>()
  for (const { client } of newest) uses.set(client, (uses.get(client) ?? 0) + 1)
  const counted = refs.map(({ uid }) => known.get(uid))
  const complete = counted.every(Boolean)
  /** Adds up what is known, or null when nothing is. */
  const prompts = [...chains.values()].map(members => askedTogether(members.map(({ uid }) => known.get(uid))))
    .reduce<number | null>((sum, asked) => asked === null ? sum : (sum ?? 0) + asked, null)
  const edited = complete ? counted.flatMap(figure => figure!.edited ?? []) : []
  const most = commonest(edited)
  const day = commonest(dated.map(({ endedAt }) => new Date(endedAt).getDay()))
  return {
    counting: !complete, sessions: chains.size, thisWeek: days.slice(-7).reduce((sum, some) => sum + some, 0), days,
    clients: [...uses].sort((left, right) => right[1] - left[1]).map(([client, some]) => ({ client, share: some / newest.length })),
    prompts: complete ? prompts : null, promptsAtLeast: complete && counted.some(figure => figure!.prompts === null),
    filesAtLeast: complete && counted.some(figure => !figure!.edited),
    files: complete && counted.some(figure => figure!.edited) ? { count: new Set(edited).size, most: most === null ? null : projectName(most) || most } : null,
    busiest: day === null ? null : {
      day: WEEKDAYS[day]!, hour: commonest(dated.map(({ endedAt }) => new Date(endedAt)).filter(date => date.getDay() === day).map(date => date.getHours()))!,
    },
  }
}
