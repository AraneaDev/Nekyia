import type { Row } from './core/query'
import type { TrackedFiles } from './core/git'
import type { TimelineSession } from './core/timeline'
import { boundedDisplayText, boundedPathTail, padColumns } from './tui/text'

const MIN = 60_000
const HOUR = 3_600_000
const DAY = 86_400_000
const WEEK = 7 * DAY
const YEAR = 365 * DAY

/** Formats an age as a short, column-friendly span. Anything undateable reads as `now` rather than a misleading number. */
export function relTime(ms: number, now: number = Date.now()): string {
  if (!Number.isFinite(ms) || !Number.isFinite(now)) return 'now'
  const delta = Math.max(0, now - ms)
  if (delta < MIN) return 'now'
  if (delta < HOUR) return `${Math.floor(delta / MIN)}m`
  if (delta < DAY) return `${Math.floor(delta / HOUR)}h`
  if (delta < WEEK) return `${Math.floor(delta / DAY)}d`
  if (delta < YEAR) return `${Math.floor(delta / WEEK)}w`
  return `${Math.floor(delta / YEAR)}y`
}

/** Reduces a working directory to the project name a person would recognise it by. */
export function projectName(cwd: string | null): string {
  if (!cwd) return '-'
  const parts = cwd.split(/[\\/]/).filter(Boolean)
  return parts[parts.length - 1] ?? '/'
}

/** Marks whether a row resumes the exact session or starts a fresh briefed one. */
export function tierGlyph(tier: string): string {
  return tier === 'resume' ? '*' : 'o'
}

/** Width of the project column, in terminal columns rather than code units. */
const PROJECT_COLUMNS = 16
/**
 * Width the title may claim. The columns before it cost 38, so 120 keeps a full
 * row inside a wide terminal while leaving room for a title worth reading, and
 * it bounds a transcript that opens with a whole pasted file.
 */
const TITLE_COLUMNS = 120

/**
 * Renders one search result as a fixed-width terminal line.
 *
 * Titles and project names come from indexed transcripts, so they reach the
 * terminal only through `boundedDisplayText`: an escape sequence or a bidi
 * override in a pasted prompt would otherwise clear the screen or reverse the
 * line. Bounding by display width rather than code units is also what keeps
 * the project column aligned when the name is CJK or carries an emoji.
 */
export function formatRow(row: Row, now: number = Date.now()): string {
  const suffix = row.collapsed ? `  +${row.collapsed}` : ''
  const project = boundedDisplayText(projectName(row.cwd), PROJECT_COLUMNS)
  const title = boundedDisplayText(row.title ?? '(no title)', TITLE_COLUMNS)
  return [
    tierGlyph(row.tier),
    (row.clientLabel ?? row.client).padEnd(9),
    relTime(row.endedAt, now).padStart(4),
    padColumns(project, PROJECT_COLUMNS),
    title + suffix,
  ].join('  ')
}

/** Blocks the harness writes into the transcript as if the user had typed them. */
const HARNESS_BLOCKS = [
  /<local-command-caveat>[\s\S]*?<\/local-command-caveat>/gu,
  /<local-command-stdout>[\s\S]*?<\/local-command-stdout>/gu,
  /<system-reminder>[\s\S]*?<\/system-reminder>/gu,
  /<command-message>[\s\S]*?<\/command-message>/gu,
]
const COMMAND_NAME = /<command-name>([\s\S]*?)<\/command-name>/u
const COMMAND_ARGS = /<command-args>([\s\S]*?)<\/command-args>/u
/** A skill's body is injected whole; it is instructions, not a request. */
const INJECTED_SKILL = /^Base directory for this skill:/u

/**
 * Reduces one transcript message to what the user actually asked.
 *
 * Slash commands arrive wrapped in tags and keep their intent in the arguments,
 * so they come back as the command and what was passed to it. Caveats, command
 * output and injected skill bodies are written by the harness rather than typed,
 * so they come back empty and the caller skips them.
 */
export function userPromptText(text: string): string {
  if (typeof text !== 'string') return ''
  const name = COMMAND_NAME.exec(text)?.[1]?.trim()
  if (name) {
    const args = COMMAND_ARGS.exec(text)?.[1]?.trim()
    return args ? `${name} ${args}` : name
  }
  let rest = text
  for (const block of HARNESS_BLOCKS) rest = rest.replace(block, ' ')
  rest = rest.trim()
  return INJECTED_SKILL.test(rest) ? '' : rest
}

/** A command typed after `!`, which a client stores between tags and may store its output behind. */
const SHELL_INPUT = /^\s*<bash-input>([\s\S]*?)<\/bash-input>/u
/** Notes a client puts in front of what was typed, or leaves on their own. */
const MARKERS = /^(?:\[(?:Image: (?:original|source)|Request interrupted by user)[^\]]*\]\s*)+/u
/** Commands that change the client and ask nothing of the session. */
const HOUSEKEEPING = /^\/(?:exit|quit|clear|sandbox|add-dir|agents|rewind|rename|export|copy|feedback|release-notes|compact|reload-plugins|plugins?|login|logout|model|fast|effort|config|settings|status|usage|cost|context|mcp|hooks|permissions|memory|resume|help|doctor|theme|statusline|terminal-setup|ide|vim|upgrade)$/u
/** How messages start that a client writes into the transcript in the user's name. */
const NOT_TYPED = [
  /^<bash-std(?:out|err)>/u, /^(?:Tool loaded\.\s+)?Base directory for this skill: /u,
  /^Tool loaded\.$/u,
  /^Another Claude session sent a message:\s*\n/u,
  /^This session is being continued from a previous conversation/u,
  /^Continue from where you left off\.$/u,
  /^\(Re-invocation of \//u,
  /^\[Your previous response had/u,
  /^<(?:task-notification|agent-message|codex_internal_context|artifact-content-authored-by-others|send_user_message_question_reply)\b/u,
  HOUSEKEEPING,
]
/** A message sent during a turn arrives between these two sentences. */
const MID_TURN = /^The user sent a new message while you were working:\s*/u
const MID_TURN_NOTE = /\s*\n\nThis is how Claude Code surfaces messages[\s\S]*$/u

/** What the user typed in a stored prompt, or nothing when a client wrote it. */
export function typedPrompt(text: string): string {
  const command = SHELL_INPUT.exec(text)?.[1]?.trim()
  if (command) return `! ${command}`
  // Tags in the middle of a sentence are what it is about, not a stored command.
  const quoted = COMMAND_NAME.test(text) && !/^\s*</u.test(text)
  const prompt = (quoted ? text.trim() : userPromptText(text)).replace(MARKERS, '')
  if (NOT_TYPED.some(pattern => pattern.test(prompt))) return ''
  return MID_TURN.test(prompt) ? prompt.replace(MID_TURN, '').replace(MID_TURN_NOTE, '').trim() : prompt
}

const KIND_COLUMNS = 8
/** Width a path may claim on a timeline row, leaving the ordinal and kind columns their space. */
const PATH_COLUMNS = 120
/**
 * How much of a path is read before it is bounded. Generous, so sanitizing
 * happens over the whole visible candidate rather than a prefix of it, and
 * bounded, so one absurd path cannot pull an unbounded string through the
 * grapheme segmenter.
 */
const PATH_SCAN_COLUMNS = 512

/**
 * Renders a directory's history, grouped by the session that made it.
 *
 * The grouping carries the honesty: everything inside a group is in the order
 * it happened, and only the groups are placed by end time, which the index
 * knows coarsely. A flat stream would present one ordering that is accurate
 * only in parts.
 *
 * The header names a session count that predates file events only when one
 * exists, and absence of an `untracked` marker means tracked only when git was
 * actually consulted, which is why the git line is never omitted.
 */
export function formatTimeline(
  sessions: TimelineSession[],
  { dir, git, now = Date.now() }: { dir: string; git: TrackedFiles; now?: number },
): string[] {
  const base = `${dir.replace(/\/+$/u, '')}/`
  const entries = sessions.reduce((total, session) => total + session.entries.length, 0)
  const stale = sessions.filter((session) => session.detail === 'unknown').length
  const tracked = sessions
    .flatMap((session) => session.entries)
    .filter((entry) => git.tracked.has(entry.resolved)).length

  const lines: string[] = [
    `${dir} · ${sessions.length} sessions · ${entries} events · `
    + (git.consulted ? `git: ${tracked} of ${entries} tracked` : 'git was not consulted'),
    'exact order inside a session, end-time order between them',
  ]
  if (stale > 0) {
    lines.push(`${stale} sessions indexed before file events; run "nekyia index --rebuild"`)
  }

  for (const session of sessions) {
    lines.push('')
    lines.push(formatRow({ ...session.ref, score: 0, collapsed: 0 }, now))
    if (session.detail === 'paths') {
      lines.push('     this client records file names only; no operations, no order')
    }
    if (session.detail === 'unknown') {
      lines.push('     indexed before file events; "nekyia index --rebuild" fills this in')
    }
    if (session.eventsTruncated) {
      lines.push('     event log capped for this session')
    }
    if (session.ref.missing) {
      lines.push('     source missing; the transcript this was read from is gone')
    }
    for (const entry of session.entries) {
      const position = entry.turn === null ? '' : String(entry.turn)
      const kind = entry.kind === 'unknown' ? '?' : entry.kind
      const relative = entry.resolved.startsWith(base)
        ? entry.resolved.slice(base.length)
        : entry.resolved
      // A path came out of a transcript, so it reaches the terminal only after
      // bounding: an escape sequence would clear the screen and a bidi override
      // would reverse the line, taking the `untracked` marker with it.
      const path = boundedPathTail(
        boundedDisplayText(relative, PATH_SCAN_COLUMNS),
        PATH_COLUMNS,
      )
      const marker = git.consulted && !git.tracked.has(entry.resolved) ? '  untracked' : ''
      lines.push(`  ${position.padStart(5)}  ${kind.padEnd(KIND_COLUMNS)}${path}${marker}`)
    }
  }
  return lines
}
