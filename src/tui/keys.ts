/**
 * Keeps as many hints as the width allows, in the order given, so a narrow
 * terminal loses the least useful key rather than truncating the last one
 * mid-word and leaving a hint nobody can read.
 */
export function fitKeys(keys: [string, string][], columns: number): [string, string][] {
  const out: [string, string][] = []
  let used = 0
  for (const entry of keys) {
    const width = entry[0].length + 1 + entry[1].length + (out.length ? 3 : 0)
    if (used + width > Math.max(0, columns)) break
    out.push(entry)
    used += width
  }
  return out
}
