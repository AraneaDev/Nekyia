import type { Row } from '../core/query'
import type { MatchEvidence } from '../core/search-match'
import { qualityBadge, type FileFacts, type SessionDetail } from '../core/session-detail'
import { projectName, relTime } from '../render'
import { clientColor } from './List'
import { cutLine, lineWidth, richText, wrapLine, type RichLine, type Segment } from './rich-text'
import { boundedDisplayText, boundedPathTail, sanitizeDisplaySample } from './text'

/** What a session is known by. */
export type SessionFacts = Pick<Row, 'uid' | 'client' | 'clientLabel' | 'cwd' | 'gitBranch' | 'endedAt' | 'title'>

/** Room of one card, in terminal cells of text. */
export interface CardSize {
  columns: number
  rows: number
  /** Keep a row clear below the heading, and between prompts when they fit. */
  spaced?: boolean
}

/** The cards about the selected session. A card without room is empty. */
export interface Cards { talk: RichLine[]; prompts: RichLine[]; files: RichLine[] }

const TITLE_LINES = 2
/** Lines of a message before the rest is counted, so one long message cannot push out the exchange around it. */
const MESSAGE_LINES = 6

/** Text with its matching stretches lit. Spans are UTF-16 offsets into display-safe text. */
function lit(text: string, spans: MatchEvidence['spans']): RichLine {
  const line: RichLine = []
  let from = 0
  for (const span of spans) {
    line.push({ text: text.slice(from, span.start), tone: 'plain' }, { text: text.slice(span.start, span.end), tone: 'hit' })
    from = span.end
  }
  line.push({ text: text.slice(from), tone: 'plain' })
  return line.filter(part => part.text)
}

/** One line of the passage that matched, moved along so the first match is on it. */
function passage({ text, field, spans }: MatchEvidence, columns: number): RichLine {
  const label: Segment = { text: `MATCH IN ${field.toUpperCase()}  `, tone: 'title' }
  const room = Math.max(1, columns - lineWidth([label]))
  if (Bun.stringWidth(text) <= room) return [label, ...lit(text, spans)]
  const before = text.slice(0, spans[0]?.start ?? 0)
  const shown = boundedPathTail(before, Math.floor(room / 3))
  const moved = spans.map(span => ({ start: span.start - before.length + shown.length, end: span.end - before.length + shown.length }))
  return cutLine([label, ...lit(shown + text.slice(before.length), moved)], columns)
}

/** The selected title on at most two lines, with a match lit in place. */
function titleLines(row: Row, evidence: MatchEvidence | null, columns: number): RichLine[] {
  if (!row.title) return [[{ text: 'no prompt recorded', tone: 'dim' }]]
  // Bounded before wrapping, a little past what fits so a cut is noticed.
  const text = boundedDisplayText(row.title, columns * (TITLE_LINES + 1))
  const spans = evidence && matchesTitle(row, evidence) ? evidence.spans.filter(span => span.end <= text.length) : []
  const parts = lit(text, spans).map((part): Segment => part.tone === 'plain' ? { ...part, tone: 'bold' } : part)
  const lines = wrapLine(parts, columns)
  if (lines.length <= TITLE_LINES) return lines
  return [...lines.slice(0, TITLE_LINES - 1), cutLine([...lines[TITLE_LINES - 1]!, { text: ' ', tone: 'bold' }, ...lines[TITLE_LINES]!], columns)]
}

/** Whether the evidence is the selected title itself, which is on screen already. */
function matchesTitle(row: Row, evidence: MatchEvidence): boolean {
  return evidence.uid === row.uid && evidence.field === 'title' && evidence.text === sanitizeDisplaySample(row.title ?? '')
}

/** Joins the known facts about a session with dots. */
export function metaLine(row: SessionFacts, now: number): RichLine {
  const client = boundedDisplayText(row.clientLabel ?? row.client, 24)
  const facts = [row.cwd ? projectName(row.cwd) : '', row.gitBranch ?? '', relTime(row.endedAt, now)].filter(Boolean)
  return [{ text: client, tone: 'plain', color: clientColor(client) }, { text: facts.map(fact => ` · ${boundedDisplayText(fact, 64)}`).join(''), tone: 'dim' }]
}

/** A heading with an optional quieter note beside it. */
export const heading = (title: string, note = ''): RichLine => [{ text: title, tone: 'title' }, ...(note ? [{ text: `  ${note}`, tone: 'dim' } as Segment] : [])]

/** A message with a bar beside it that says who wrote it. */
function message(turn: { role: string; text: string }, name: string, columns: number): (lines: number) => RichLine[] {
  const own = turn.role === 'user'
  const bar: Segment = { text: '▎ ', tone: own ? 'accent' : 'title' }
  const body = richText(turn.text, columns - 2)
  return lines => [[bar, { text: name, tone: own ? 'accent' : 'title' }], ...body(lines).map((line): RichLine => [bar, ...line])]
}

/**
 * The end of the conversation, from the newest message back for as long as there
 * is room. The newest one gets what the others leave, because it says where the
 * session stopped.
 */
function conversation(turns: ReadonlyArray<{ role: string; text: string; name: string }>, { columns, rows }: CardSize): RichLine[] {
  if (rows < 2 || !turns.length) return []
  const drawn = turns.map(turn => message(turn, turn.name, columns))
  /** Draws from the newest message back, giving the newest at most this many lines. */
  const draw = (newest: number): { lines: RichLine[]; first: number } => {
    let lines = drawn.at(-1)!(Math.min(newest, rows - 1))
    let first = turns.length - 1
    while (first > 0) {
      // One row stays free for the line that says there is more, one for the name, one between them.
      const room = rows - lines.length - (first > 1 ? 1 : 0) - 2
      if (room < 1) break
      const block = drawn[first - 1]!(Math.min(MESSAGE_LINES, room))
      lines = [...block, [], ...lines]
      first--
    }
    return { lines, first }
  }
  const share = Math.max(MESSAGE_LINES, Math.floor(rows * 0.6))
  const initial = draw(share)
  const { first } = initial
  let { lines } = initial
  const left = rows - lines.length - (first ? 1 : 0)
  if (left > 0) {
    const grown = draw(share + left)
    if (grown.first === first) lines = grown.lines
  }
  return first && lines.length < rows ? [[{ text: '… earlier, ctrl+o opens the history', tone: 'dim' }], ...lines] : lines
}

/** A stored path as the reader of this session would write it. */
function shownPath(path: string, cwd: string | null, columns: number): string {
  const slashed = path.replaceAll('\\', '/')
  const base = cwd?.replaceAll('\\', '/').replace(/\/+$/u, '')
  const relative = base && slashed.startsWith(`${base}/`) ? slashed.slice(base.length + 1) : path
  return boundedPathTail(sanitizeDisplaySample(relative), columns)
}

/** The files of a session, claiming no more about them than the index knows. */
export function filesCard(files: FileFacts, known: boolean, cwd: string | null, { columns, rows, spaced }: CardSize): RichLine[] {
  const total = files.edited + files.read + files.unknown
  if (rows < 1) return []
  if (!files.entries.length) return [heading('FILES', known ? 'none' : 'not recorded')]
  const counts = files.recorded
    ? (['edited', 'read', 'unknown'] as const).flatMap(state => files[state] ? [`${files[state]} ${state}`] : []).join(', ')
    : String(total)
  const clear: RichLine[] = spaced ? [[]] : []
  const room = rows - 1 - clear.length
  const cut = total > room
  const shown = files.entries.slice(0, cut ? Math.max(0, room - 1) : room).map(({ path, state }): RichLine => [
    state === 'edited' ? { text: '● ', tone: 'accent' } : { text: state === 'read' ? '○ ' : '  ', tone: 'dim' },
    { text: shownPath(path, cwd, Math.max(1, columns - 2)), tone: state === 'read' ? 'dim' : 'plain' },
  ])
  return [heading('FILES', `${files.atLeast ? 'at least ' : ''}${counts}`), ...clear, ...shown,
    ...(total > shown.length && room > 0 ? [[{ text: `  +${total - shown.length} more`, tone: 'dim' }] as RichLine] : [])]
}

/** The newest prompts that fit, numbered by their place in the session. */
function promptsCard({ total, atLeast, lines }: SessionDetail['prompts'], { columns, rows, spaced }: CardSize): RichLine[] {
  if (rows < 2) return []
  if (!total) return [heading('YOUR PROMPTS', total === null ? 'not recorded' : 'none')]
  const digits = String(total).length
  const room = Math.max(1, columns - digits - 2)
  const label = heading('YOUR PROMPTS', `${atLeast ? 'at least ' : ''}${total}`)
  /** One prompt over at most `most` lines, its number beside the first. */
  const draw = ({ number, text, cut }: SessionDetail['prompts']['lines'][number], most: number): RichLine[] =>
    richText(text, room, cut)(most).map((line, at) => [{ text: at ? ' '.repeat(digits + 2) : `${String(number).padStart(digits)}  `, tone: 'dim' }, ...line])
  const clear: RichLine[] = spaced ? [[]] : []
  const left = rows - 1 - clear.length
  // Whole prompts tell more than cut ones, and air between them reads easier, so spare rows go to those first.
  for (const apart of spaced ? [1, 0] : [0]) for (const most of [4, 3, 2]) {
    if (lines.length !== total) break
    const blocks = lines.map(line => draw(line, most))
    if (blocks.reduce((sum, block) => sum + block.length + apart, -apart) > left) continue
    return [label, ...clear, ...blocks.flatMap((block, at) => at && apart ? [[], ...block] : block)]
  }
  const all = lines.length === total && total <= left
  const shown = all ? lines : lines.slice(-Math.max(1, left - 1))
  return [
    label, ...clear,
    ...(total > shown.length && left > 1 ? [[{ text: `${' '.repeat(digits)}  … ${total - shown.length} earlier`, tone: 'dim' }] as RichLine] : []),
    ...shown.map(({ number, text }): RichLine => cutLine([
      { text: `${String(number).padStart(digits)}  `, tone: 'dim' }, { text: boundedDisplayText(text, columns + 1), tone: 'plain' },
    ], columns)),
  ]
}

/** Lines the files get below the conversation when they have no card of their own. */
const FILES_BELOW = 5

/**
 * Builds the cards of the selected session from what was already read.
 *
 * Evidence may belong to a related session, while the title and what enter
 * opens stay those of the selected row. Every line fits its card, and there
 * are never more lines than rows.
 */
export function sessionCards(
  row: Row | undefined, detail: SessionDetail | null, evidence: MatchEvidence | null, now: number,
  { talk: size, prompts, files }: { talk: CardSize; prompts: CardSize; files: CardSize },
): Cards {
  if (!row || !detail || size.rows < 1 || size.columns < 1) return { talk: [], prompts: [], files: [] }
  const title = titleLines(row, evidence, size.columns)
  const talk: RichLine[] = [...title, metaLine(row, now)]
  const badge = qualityBadge(detail.reasons)
  if (badge) talk.push([{ text: `${badge} · Actions → Session details`, tone: 'warn' }])
  // The title answers for itself only when the match is in the part that shows.
  if (evidence && !(matchesTitle(row, evidence) && title.some(line => line.some(part => part.tone === 'hit')))) {
    if (evidence.uid !== row.uid) talk.push([{ text: `Matched related session ${boundedDisplayText(evidence.uid, size.columns)}`, tone: 'plain' }])
    talk.push(passage(evidence, size.columns))
  }
  const client = boundedDisplayText(row.clientLabel ?? row.client, 24) || 'reply'
  // Text stored without its order cannot claim to be the last thing said.
  const turns = detail.recent.length ? detail.recent.map(turn => ({ ...turn, name: turn.role === 'user' ? 'you' : client }))
    : [...(detail.latestUser ? [{ role: 'user', text: detail.latestUser, name: 'prompt text' }] : []),
      ...(detail.latestReply ? [{ role: 'assistant', text: detail.latestReply, name: 'reply text' }] : [])]
  /** Text without the differences a title irons out. */
  const plain = (value: string) => value.replace(/\s+/gu, ' ').trim().toLowerCase()
  // The title stands right above it.
  if (turns.length && plain(turns[0]!.text) === plain(row.title ?? '')) turns.shift()
  const known = detail.fileCount !== null
  const left = size.rows - talk.length - 1
  const below = files.columns || left < 12 ? [] : filesCard(detail.files, known, row.cwd, { columns: size.columns, rows: FILES_BELOW })
  const said = conversation(turns, { columns: size.columns, rows: left - (below.length ? below.length + 1 : 0) })
  if (said.length) talk.push([], ...said)
  if (below.length) talk.push([], ...below)
  /** Cuts a card to its room. */
  const fit = (lines: RichLine[], { columns, rows }: CardSize) => lines.slice(0, Math.max(0, rows)).map(line => cutLine(line, columns))
  return {
    talk: fit(talk, size),
    prompts: prompts.columns > 0 ? fit(promptsCard(detail.prompts, prompts), prompts) : [],
    files: files.columns > 0 ? fit(filesCard(detail.files, known, row.cwd, files), files) : [],
  }
}
