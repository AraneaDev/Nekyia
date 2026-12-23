import { HOUSEKEEPING, searchableText, startsWithHarnessText, withoutMarkers } from './passages'

/**
 * Titles are bounded here only to keep one runaway line out of the index. The
 * limit matches the widest the display will ever draw, so a wide terminal is
 * never short of text that was thrown away at index time.
 */
const TITLE_LIMIT = 512

/** The first line of a text, trimmed and cut to TITLE_LIMIT. */
function firstLine(value: string): string {
  const line = value.split(/\r?\n/, 1)[0]!.trim()
  return line.length <= TITLE_LIMIT ? line : `${line.slice(0, TITLE_LIMIT - 1)}…`
}

/** A line holding nothing but one tag, such as the wrapper around a paste. */
const LONE_TAG = /^<\/?[a-z][\w-]*(?:\s[^<>]*)?>$/iu

/**
 * The title a session gets from the first of its prompts that has any text.
 *
 * Text a client injected is passed over, and so is a tag wrapped around the
 * user's own text: neither tells one session from another.
 * A command that only changes the client, such as /clear, says as little.
 */
export function titleFromPrompts(prompts: readonly string[]): string | null {
  for (const prompt of prompts) {
    const text = withoutMarkers(searchableText(prompt))
    if (startsWithHarnessText(text)) continue
    for (const line of text.split(/\r?\n/)) {
      if (line.trim() && !LONE_TAG.test(line.trim()) && !HOUSEKEEPING.test(line.trim())) return firstLine(line)
    }
  }
  return null
}
