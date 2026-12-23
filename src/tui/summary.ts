import type { Row } from '../core/query'
import type { MatchEvidence } from '../core/search-match'
import { qualityBadge, type FileFacts, type SessionDetail } from '../core/session-detail'
import { projectName, relTime } from '../render'
import { clientColor } from './List'
import { cutLine, lineWidth, richLines, wrapLine, type RichLine, type Segment } from './rich-text'
import { boundedDisplayText, boundedPathTail, sanitizeDisplaySample } from './text'

/** Room for the preview, in terminal cells. */
export interface PreviewSize {
  /** Width of the conversation text. */
  columns: number
  rows: number
  /** Width of a separate column for the files; 0 puts them below the conversation. */
  filesColumns: number
  now: number
}

/** The conversation, and the files when they have a column of their own. */
export interface PreviewPane { talk: RichLine[]; files: RichLine[] }

/** A titled part of the preview that can be drawn in any number of lines from one. */
interface Section {
  title: RichLine
  /** Lines it would take with all the room in the world. */
  wanted: number
  /** At most `room` lines, for a room of one or more. */
  lines: (room: number) => RichLine[]
}

const TITLE_LINES = 2
const REQUEST_LINES = 6
const REPLY_LINES = 10
/** Below this, "Your prompts" shows too little to be worth its heading. */
const FEWEST_PROMPT_LINES = 4

/**
 * Hands each block a share of the space one line at a time, so a session with a
 * long reply cannot push what was asked or which files moved off the pane.
 * Whatever a short block does not want falls to the others.
 */
export function shareLines(room: number, wanted: number[]): number[] {
  const given = wanted.map(() => 0)
  let left = Math.max(0, room)
  let moved = true
  while (left > 0 && moved) {
    moved = false
    for (let index = 0; index < wanted.length && left > 0; index++) {
      if (given[index]! >= wanted[index]!) continue
      given[index]!++
      left--
      moved = true
    }
  }
  return given
}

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
function metaLine(row: Row, now: number): RichLine {
  const client = boundedDisplayText(row.clientLabel ?? row.client, 24)
  const facts = [row.cwd ? projectName(row.cwd) : '', row.gitBranch ?? '', relTime(row.endedAt, now)].filter(Boolean)
  return [{ text: client, tone: 'plain', color: clientColor(client) }, { text: facts.map(fact => ` · ${boundedDisplayText(fact, 64)}`).join(''), tone: 'dim' }]
}

/** A heading with an optional quieter note beside it. */
const heading = (title: string, note = ''): RichLine => [{ text: title, tone: 'title' }, ...(note ? [{ text: `  ${note}`, tone: 'dim' } as Segment] : [])]

/** A request or reply; one line shows how it starts, because a count alone says nothing. */
function textSection(title: string, body: string, columns: number, limit: number): Section {
  return {
    title: heading(title), wanted: richLines(body, columns, limit).length,
    /** Draws the text, or its first line when there is no room for more. */
    lines: room => {
      if (room > 1) return richLines(body, columns, Math.min(room, limit))
      const [first, second] = richLines(body, columns, 2)
      return first ? [second ? cutLine(first, columns, true) : first] : []
    },
  }
}

/** A stored path as the reader of this session would write it. */
function shownPath(path: string, cwd: string | null, columns: number): string {
  const slashed = path.replaceAll('\\', '/')
  const base = cwd?.replaceAll('\\', '/').replace(/\/+$/u, '')
  const relative = base && slashed.startsWith(`${base}/`) ? slashed.slice(base.length + 1) : path
  return boundedPathTail(sanitizeDisplaySample(relative), columns)
}

/** The content of a section that is all heading. */
const nothing = (): RichLine[] => []

/** The files of a session, claiming no more about them than the index knows. */
function filesSection(files: FileFacts, known: boolean, cwd: string | null, columns: number): Section | null {
  const total = files.edited + files.read + files.unknown
  if (!files.entries.length) return known ? null : { title: heading('FILES', 'not recorded'), wanted: 0, lines: nothing }
  const counts = files.recorded
    ? (['edited', 'read', 'unknown'] as const).flatMap(state => files[state] ? [`${files[state]} ${state}`] : []).join(', ')
    : String(total)
  return {
    title: heading('FILES', `${files.atLeast ? 'at least ' : ''}${counts}`), wanted: total,
    /** Lists the files that fit and counts the rest. */
    lines: room => {
      const cut = total > room && room > 1
      const shown = files.entries.slice(0, cut ? room - 1 : room).map(({ path, state }): RichLine => [
        state === 'edited' ? { text: '● ', tone: 'accent' } : { text: state === 'read' ? '○ ' : '  ', tone: 'dim' },
        { text: shownPath(path, cwd, Math.max(1, columns - 2)), tone: state === 'read' ? 'dim' : 'plain' },
      ])
      return total > shown.length && room > 1 ? [...shown, [{ text: `  +${total - shown.length} more`, tone: 'dim' }]] : shown
    },
  }
}

/** The newest prompts that fit, numbered by their place in the session. */
function promptSection({ total, atLeast, lines }: SessionDetail['prompts'], columns: number, room: number): RichLine[] {
  if (total < 2 || room < FEWEST_PROMPT_LINES) return []
  const all = lines.length === total && total < room
  const shown = all ? lines : lines.slice(-(room - 2))
  const digits = String(total).length
  return [
    heading('YOUR PROMPTS', `${atLeast ? 'at least ' : ''}${total} in this session`),
    ...(total > shown.length ? [[{ text: `${' '.repeat(digits)}  … ${total - shown.length} earlier`, tone: 'dim' }] as RichLine] : []),
    ...shown.map(({ number, text }): RichLine => cutLine([
      { text: `${String(number).padStart(digits)}  `, tone: 'dim' }, { text: boundedDisplayText(text, columns + 1), tone: 'plain' },
    ], columns)),
  ]
}

/** Lines the sections need for their headings and one line of content each. */
function fewestLines(sections: Section[]): number {
  return sections.reduce((sum, { wanted }) => sum + 1 + Math.min(1, wanted), 0)
}

/** Sections with a heading each, or one line per section when that is all there is room for. */
function drawSections(sections: Section[], room: number, columns: number): RichLine[] {
  if (!sections.length) return []
  if (fewestLines(sections) > room) {
    return sections.map(({ title, lines, wanted }) => title.length > 1 || !wanted ? title
      : cutLine([...title, { text: '  ', tone: 'plain' }, ...lines(1)[0] ?? []], columns))
  }
  const forLines = room - sections.length
  const gaps = sections.length - 1
  // Blank lines are welcome, but not at the price of a section's second line.
  const spaced = forLines - gaps >= sections.reduce((sum, { wanted }) => sum + Math.min(2, wanted), 0)
  const shares = shareLines(forLines - (spaced ? gaps : 0), sections.map(({ wanted }) => wanted))
  return sections.flatMap(({ title, lines }, index) => [
    ...(spaced && index ? [[]] : []), title, ...(shares[index] ? lines(shares[index]) : []),
  ])
}

/**
 * Builds the preview of the selected session from what was already read.
 *
 * Evidence may belong to a related session, while the title and what enter
 * opens stay those of the selected row. Every line fits its column, and there
 * are never more lines than rows.
 */
export function previewPane(
  row: Row | undefined, detail: SessionDetail | null, evidence: MatchEvidence | null,
  { columns, rows, filesColumns, now }: PreviewSize,
): PreviewPane {
  if (!row || !detail || rows < 1 || columns < 1) return { talk: [], files: [] }
  const talk: RichLine[] = [...titleLines(row, evidence, columns), metaLine(row, now)]
  const badge = qualityBadge(detail.reasons)
  if (badge) talk.push([{ text: `${badge} · Actions → Session details`, tone: 'warn' }])
  if (evidence && !matchesTitle(row, evidence)) {
    if (evidence.uid !== row.uid) talk.push([{ text: `Matched related session ${boundedDisplayText(evidence.uid, columns)}`, tone: 'plain' }])
    talk.push(passage(evidence, columns))
  }

  const incomplete = detail.reasons.some(reason => ['truncated', 'degraded', 'reader-cap'].includes(reason))
  /** Compares wording only: a title is its prompt with the line breaks taken out. */
  const plain = (text: string) => text.trim().replace(/\s+/gu, ' ').toLocaleLowerCase()
  const title = plain(row.title ?? '')
  const sections: Section[] = []
  if (detail.latestUser && plain(detail.latestUser) !== title) {
    sections.push(textSection(detail.ordered ? 'LAST REQUEST' : 'PROMPT TEXT', detail.latestUser, columns, REQUEST_LINES))
  }
  if (detail.latestReply && plain(detail.latestReply) !== title) {
    const label = !detail.ordered ? 'REPLY TEXT' : incomplete ? 'LAST RETAINED REPLY' : 'LAST REPLY'
    sections.push(textSection(label, detail.latestReply, columns, REPLY_LINES))
  }
  const files = filesSection(detail.files, detail.fileCount !== null, row.cwd, filesColumns || columns)
  const below = files && !filesColumns ? [...sections, files] : sections
  // A pane too short for a blank line below the title spends it on content.
  const tight = below.length > 0 && fewestLines(below) > rows - talk.length - 1
  const room = rows - talk.length - (tight ? 0 : 1)
  const drawn = drawSections(below, room, columns)
  const prompts = tight ? [] : promptSection(detail.prompts, columns, room - (drawn.length ? drawn.length + 1 : 0))
  const at = prompts.length && below.at(-1) === files ? drawn.indexOf(files!.title) : drawn.length
  const said = drawn.slice(0, at)
  // The blank line drawn between the sections now belongs above the prompts.
  if (prompts.length && said.length && !said.at(-1)!.length) said.pop()
  for (const block of [said, prompts, drawn.slice(at)]) {
    if (block.length) talk.push(...(tight ? [] : [[]]), ...block)
  }
  return {
    talk: talk.slice(0, rows).map(line => cutLine(line, columns)),
    files: files && filesColumns ? drawSections([files], rows, filesColumns).slice(0, rows).map(line => cutLine(line, filesColumns)) : [],
  }
}
