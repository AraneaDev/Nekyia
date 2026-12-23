/**
 * Titles are bounded here only to keep one runaway line out of the index. The
 * limit matches the widest the display will ever draw, so a wide terminal is
 * never short of text that was thrown away at index time.
 */
export const TITLE_LIMIT = 512

/** The first line of a text, trimmed and cut to TITLE_LIMIT. */
export function firstLine(value: string): string {
  const line = value.split(/\r?\n/, 1)[0]!.trim()
  return line.length <= TITLE_LIMIT ? line : `${line.slice(0, TITLE_LIMIT - 1)}…`
}

/** The title a session gets from the first of its prompts that has any text. */
export function titleFromPrompts(prompts: readonly string[]): string | null {
  for (const prompt of prompts) {
    const title = firstLine(prompt.trimStart())
    if (title) return title
  }
  return null
}
