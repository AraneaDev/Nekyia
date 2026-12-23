import type Database from 'bun:sqlite'
import type { DialogueTurn } from '../types'

/** Commands that change the client and ask nothing of the session. */
export const HOUSEKEEPING = /^\/(?:exit|quit|clear|sandbox|add-dir|agents|rewind|rename|export|copy|feedback|release-notes|compact|reload-plugins|plugins?|login|logout|model|fast|effort|config|settings|status|usage|cost|context|mcp|hooks|permissions|memory|resume|help|doctor|theme|statusline|terminal-setup|ide|vim|upgrade)$/u

const PASSAGE_CHARS = 4096
const OVERLAP_CHARS = 256
const ENVELOPES = ['environment_context', 'skills_instructions', 'apps_instructions',
  'plugins_instructions', 'permissions instructions', 'collaboration_mode',
  'recommended_plugins', 'system-reminder', 'local-command-caveat', 'local-command-stdout']

/** Notes a client puts in front of what was typed, or leaves on their own. */
const MARKERS = /^\s*(?:\[(?:Image: (?:original|source)|Request interrupted by user)[^\]]*\]\s*)+/u

/** The text without the notes a client put in front of it. */
export function withoutMarkers(text: string): string {
  return text.replace(MARKERS, '')
}

/** Filter recognized harness envelopes for search only; retained history stays verbatim. */
export function searchableText(text: string): string {
  // Envelopes and instruction headers can come in either order within one turn,
  // so both are stripped until neither changes the text, and the whole-turn
  // header checks run against what is left rather than only the raw start.
  let result = text
  let previous: string
  do {
    previous = result
    result = result.replace(/^\s*# AGENTS\.md instructions for [^\n]*\r?\n\s*<INSTRUCTIONS>[\s\S]*?<\/INSTRUCTIONS>\s*/u, '')
    for (const tag of ENVELOPES) {
      result = result.replace(new RegExp(`^\\s*<${tag}>[\\s\\S]*?</${tag}>\\s*`, 'u'), '')
    }
  } while (result !== previous)
  result = result.trim()
  if (/^# AGENTS\.md instructions for [^\n]*$/u.test(result)) return ''
  if (/^Base directory for this skill:/u.test(result)) return ''
  return result
}

const HARNESS_START = new RegExp(
  `^(?:# AGENTS\\.md instructions for |Another Claude session sent a message:\\s*(?:\\n|$)|<(?:${ENVELOPES.join('|')}|task-notification)>)`, 'u',
)

/**
 * Whether text already passed through `searchableText` still opens with harness
 * text: a block cut off before its closing tag, or a message from an agent that
 * was indexed before those were told apart from prompts.
 */
export function startsWithHarnessText(text: string): boolean {
  return HARNESS_START.test(text)
}

/** Legacy facets have no message boundaries; standalone harness records split searchable segments. */
export function* legacySearchTurns(role: DialogueTurn['role'], text: string): Generator<DialogueTurn> {
  const tags = ENVELOPES.join('|')
  const envelope = new RegExp(`(?:^|\\n)(?:# AGENTS\\.md instructions for [^\\n]*\\r?\\n\\s*<INSTRUCTIONS>[\\s\\S]*?</INSTRUCTIONS>|[ \t]*<(?<tag>${tags})>[\\s\\S]*?</\\k<tag>>)`,'gu')
  let offset = 0
  for (const match of text.matchAll(envelope)) {
    const segment = text.slice(offset, match.index)
    if (segment.trim()) yield { role, text: segment }
    offset = match.index + match[0].length
  }
  const segment = text.slice(offset)
  if (segment.trim()) yield { role, text: segment }
}

/** Oversized tokens separate passages rather than manufacturing adjacency between their neighbors. */
function* chunks(text: string): Generator<string> {
  let start = 0
  for (const token of text.matchAll(/\S+/gu)) {
    if (token[0].length <= PASSAGE_CHARS) continue
    yield* boundedChunks(text.slice(start, token.index))
    start = token.index + token[0].length
  }
  yield* boundedChunks(text.slice(start))
}

/** Split at whitespace with bounded overlap, keeping tokens intact. */
function* boundedChunks(text: string): Generator<string> {
  let offset = 0
  while (offset < text.length) {
    let end = Math.min(text.length, offset + PASSAGE_CHARS)
    if (end < text.length && !/\s/u.test(text[end]!)) {
      while (end > offset && !/\s/u.test(text[end - 1]!)) end--
    }
    yield text.slice(offset, end)
    if (end === text.length) break
    offset = Math.max(offset + 1, end - OVERLAP_CHARS)
    // Starting inside a token would make an identifier's suffix searchable.
    while (offset < end && !/\s/u.test(text[offset - 1]!)) offset++
  }
}

const INSERT_PASSAGE = 'INSERT INTO session_passage (uid, title, prompt, reply) VALUES (?, ?, ?, ?)'

/**
 * Makes a title searchable, in rows of its own beside the dialogue.
 *
 * Titles get the same bounds as dialogue: no passage over the window size, and
 * no oversized token left searchable to manufacture phrase adjacency.
 */
export function writeTitlePassages(db: Database, uid: string, title: string): void {
  const insert = db.query(INSERT_PASSAGE)
  for (const heading of chunks(searchableText(title))) {
    if (heading.trim()) insert.run(uid, heading, '', '')
  }
}

/** Atomically replaced alongside the original session text and ordered history. */
export function writePassages(db: Database, uid: string, title: string, dialogue: readonly DialogueTurn[]): void {
  db.query('DELETE FROM session_passage WHERE uid = ?').run(uid)
  const insert = db.query(INSERT_PASSAGE)
  writeTitlePassages(db, uid, title)
  const seen = new Set<string>()
  for (const turn of dialogue) {
    if (turn.role !== 'user' && turn.role !== 'assistant') continue
    for (const text of chunks(searchableText(turn.text))) {
      if (!text.trim()) continue
      // Keyed by role too: an assistant echo of a prompt must not displace the
      // prompt, which is weighted higher and labels the excerpt.
      const key = `${turn.role}\0${text}`
      if (seen.has(key)) continue
      seen.add(key)
      insert.run(uid, '', turn.role === 'user' ? text : '', turn.role === 'assistant' ? text : '')
    }
  }
}
