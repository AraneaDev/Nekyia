import { projectName } from '../render'
import { normalizedPath, type SessionSnapshot } from './query'

/** A directory sessions were recorded in; `cwd` is null for the whole index. */
export interface Project { cwd: string | null; label: string }

/** The last `depth` segments of a path, or the path itself when it has fewer. */
function pathEnd(cwd: string, depth: number): string {
  const path = cwd.replaceAll('\\', '/').replace(/(?<=[^/])\/+$/u, '')
  const parts = path.split('/').filter(Boolean)
  return parts.length >= depth ? parts.slice(-depth).join('/') : path
}

/** Names every directory by as little of its path as sets it apart from the others. */
function labelled(cwds: readonly string[]): Project[] {
  const labels = cwds.map(cwd => projectName(cwd) || cwd)
  let open = labels.map((_, index) => index)
  // Each round compares only the names that still clash, so hundreds of
  // directories with one name cost a few passes rather than every pair.
  for (let depth = 2; open.length; depth++) {
    const uses = new Map<string, number>([['all', 1]])
    for (const label of labels) uses.set(label, (uses.get(label) ?? 0) + 1)
    open = open.filter(index => uses.get(labels[index]!)! > 1)
    let changed = false
    for (const index of open) {
      const longer = pathEnd(cwds[index]!, depth)
      if (longer !== labels[index]) { labels[index] = longer; changed = true }
    }
    if (!changed) break
  }
  return cwds.map((cwd, index) => ({ cwd, label: labels[index]! }))
}

/** Lists `all` and then every directory in the index, the most recently used first. */
export function projectEntries(snapshot: SessionSnapshot, hidden: ReadonlySet<string>): Project[] {
  const newest = new Map<string, { cwd: string; endedAt: number }>()
  for (const { client, cwd, endedAt } of snapshot) {
    const key = cwd && !hidden.has(client) ? normalizedPath(cwd) : null
    if (!key || !cwd) continue
    const at = Number.isFinite(endedAt) ? endedAt : 0
    const known = newest.get(key)
    if (!known) newest.set(key, { cwd, endedAt: at })
    else known.endedAt = Math.max(known.endedAt, at)
  }
  const cwds = [...newest.values()].sort((left, right) => right.endedAt - left.endedAt).map(({ cwd }) => cwd)
  return [{ cwd: null, label: 'all' }, ...labelled(cwds)]
}

/** Finds the scope among the entries, adding it below `all` when it is a directory of no session itself. */
export function withScope(entries: readonly Project[], scope: string | null): { entries: readonly Project[]; selected: number } {
  const wanted = scope === null ? null : normalizedPath(scope)
  const found = entries.findIndex(({ cwd }) => (cwd === null ? null : normalizedPath(cwd)) === wanted)
  if (found >= 0 || scope === null) return { entries, selected: Math.max(0, found) }
  const taken = new Set(entries.map(({ label }) => label))
  let label = projectName(scope) || scope
  for (let depth = 2; taken.has(label) && label !== pathEnd(scope, depth); depth++) label = pathEnd(scope, depth)
  return { entries: [entries[0]!, { cwd: scope, label }, ...entries.slice(1)], selected: 1 }
}
