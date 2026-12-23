import { existsSync, realpathSync, statSync } from 'node:fs'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { buildAdapter, buildAdapters, originFor, type Adapter } from '../core/adapter'
import { IndexDb } from '../core/db'
import { extractionFingerprint, scan, type Scan } from '../core/discover'
import { hydrateAll } from '../core/hydrate'
import { indexPath, loadConfigChecked, type Config } from '../config'
import { loadManifests } from '../manifests/load'
import type { Diagnostic, SessionRef } from '../types'
import { IndexProgress } from './index-progress'

/** Controls an index refresh, including whether to discard and rebuild. */
export interface ReindexOptions {
  picker?: boolean
  /** Whether the picker opened a screen of its own for the progress. */
  screen?: boolean
  onNotice?: (message: string) => void
  /** Receives the progress instead of the terminal. The first call follows the scan and gives the total. */
  onProgress?: (done: number, total: number) => void
  /** Receives every line that would otherwise go to stderr; `quiet` still silences them. */
  error?: (message: string) => void
  rebuild?: boolean
  quiet?: boolean
  yes?: boolean
  /** Test hook for the consent boundary. */
  consent?: (adapters: Adapter[], opts: { yes?: boolean }) => Promise<boolean>
  /** Test hook that avoids reading process-global manifests. */
  adapterSet?: AdapterSet
}

/** A resolved set of adapters and whatever went wrong building them. */
export interface AdapterSet {
  adapters: Adapter[]
  diagnostics: Diagnostic[]
}

/**
 * Determines whether the candidate path is lexically contained within the root path.
 */
function contained(root: string, candidate: string): boolean {
  const fromRoot = relative(root, candidate)
  return fromRoot === ''
    || (!isAbsolute(fromRoot) && fromRoot !== '..' && !fromRoot.startsWith(`..${sep}`))
}

/** Resolves one fixture client without allowing a custom manifest to escape the fixture tree. */
export function safeOverrideRoot(base: string, clientId: string): string | null {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(clientId)) return null
  const lexicalBase = resolve(base)
  const candidate = resolve(lexicalBase, clientId)
  if (!contained(lexicalBase, candidate)) return null

  try {
    const realBase = realpathSync(lexicalBase)
    if (existsSync(candidate) && !contained(realBase, realpathSync(candidate))) return null
  } catch {
    return null
  }
  return candidate
}

/** Re-points every manifest root at a fixture tree. Test hook only. */
export function adaptersForRun(): AdapterSet {
  const base = process.env.NEKYIA_ROOT_OVERRIDE
  if (!base) return buildAdapters()
  const { manifests, diagnostics, sources } = loadManifests()
  const adapters: Adapter[] = []
  for (const manifest of manifests) {
    const root = safeOverrideRoot(base, manifest.id)
    if (!root) {
      diagnostics.push({
        client: manifest.id,
        level: 'error',
        path: base,
        message: 'fixture root override rejected unsafe client path',
      })
      continue
    }
    adapters.push(buildAdapter({ ...manifest, roots: [root] }, originFor(sources.get(manifest.id))))
  }
  return { adapters, diagnostics }
}

/** Where messages go for a caller that supplied no sink of its own. */
const stderrLine = (message: string): void => { console.error(message) }

/**
 * Reports diagnostics to the given sink, unless the quiet flag is true.
 */
function showDiagnostics(diagnostics: Diagnostic[], quiet: boolean, error: (message: string) => void): void {
  if (quiet) return
  for (const diagnostic of diagnostics) {
    if (diagnostic.level === 'ok') continue
    const location = diagnostic.path ? ` (${diagnostic.path})` : ''
    error(`[${diagnostic.level}] ${diagnostic.client}: ${diagnostic.message}${location}`)
  }
}

/**
 * Checks whether a diagnostic represents a failure to hydrate a session.
 */
function hydrationFailed(diagnostic: Diagnostic): boolean {
  return diagnostic.message === 'no adapter for client'
    || diagnostic.message.startsWith('hydrate failed:')
}

/** Indexes using caller-owned resources. Exported to keep failure semantics directly testable. */
export async function reindexWith(
  db: IndexDb,
  cfg: Config,
  adapterSet: AdapterSet,
  opts: ReindexOptions = {},
): Promise<number> {
  const quiet = opts.quiet === true
  const error = opts.error ?? stderrLine
  // A rejected manifest means the adapter set is incomplete. Scanning without
  // that client would make global missing detection authoritative by accident.
  // Abort before any database mutation; warning-only diagnostics remain usable.
  if (adapterSet.diagnostics.some((diagnostic) => diagnostic.level === 'error')) {
    showDiagnostics(adapterSet.diagnostics, quiet, error)
    return 1
  }
  const progress = new IndexProgress(opts.onProgress ? { quiet: true } : opts)
  let discovered: Scan
  let changed: SessionRef[]
  let hydrationDiagnostics: Diagnostic[]
  try {
    progress.scan()
    discovered = await scan(db, cfg, adapterSet.adapters)

    // An exclusion is a retention decision, so it hard-deletes: the row, its
    // stored text and its search entries go before anything else touches the
    // database. scan keeps the two lists disjoint, so nothing is deleted here
    // and then marked below, or the reverse.
    db.deleteSessions(discovered.excluded)
    // Missing is reversible state. Rebuild never hard-deletes old rows: each
    // successfully hydrated replacement commits atomically, while a failure
    // leaves the previous fingerprint and searchable document available.
    db.markMissing(discovered.missing)
    changed = opts.rebuild ? discovered.refs : discovered.changed

    for (const adapter of adapterSet.adapters) {
      const recorded = db.getExtraction(adapter.id)
      const wanted = extractionFingerprint(adapter.manifest, cfg)
      if (recorded !== null && recorded !== wanted) db.restate(adapter.id, wanted)
    }

    progress.start(changed.length)
    opts.onProgress?.(0, changed.length)
    hydrationDiagnostics = await hydrateAll(
      db, cfg, adapterSet.adapters, changed, (report) => { progress.progress(report); opts.onProgress?.(report.done, report.total) },
    )
    // After hydration, which knows better whenever it can read the source.
    db.fillMissingTitles()
  } finally {
    progress.close()
  }
  const discoveryDiagnostics = [...adapterSet.diagnostics, ...discovered.diagnostics]

  // Recorded only now, and only for a client that got everything it asked for.
  // The value claims the stored documents were produced by this policy, so a
  // client with a failed hydration keeps its old one and is asked again next
  // run rather than being written off as current.
  const failedClients = new Set(
    hydrationDiagnostics.filter(hydrationFailed).map((diagnostic) => diagnostic.client),
  )
  for (const adapter of adapterSet.adapters) {
    if (failedClients.has(adapter.id)) continue
    db.setExtraction(adapter.id, extractionFingerprint(adapter.manifest, cfg))
  }
  db.finishRefresh(Date.now())

  const diagnostics = [...discoveryDiagnostics, ...hydrationDiagnostics]
  const failed = hydrationDiagnostics.filter(hydrationFailed).length
  const hasErrors = diagnostics.some(diagnostic => diagnostic.level === 'error') || failed > 0
  // The picker restores the shell on exit. Keep successful refresh output
  // inside it, but preserve full diagnostics for failures and explicit index.
  if (opts.picker && !hasErrors) {
    const warnings = diagnostics.filter(diagnostic => diagnostic.level === 'warn').length
    if (warnings && !quiet) {
      opts.onNotice?.(`${warnings} index warning${warnings === 1 ? '' : 's'} · Run nek index for details`)
    }
    return 0
  }
  showDiagnostics(diagnostics, quiet, error)
  if (!quiet) {
    // `changed` is what was attempted. A hydration that failed leaves the
    // previous document in place, so counting it as updated would report work
    // that did not happen, in the one line most runs are read by.
    const parts = [
      `${discovered.refs.length} sessions`,
      `${changed.length - failed} updated`,
      ...(failed > 0 ? [`${failed} failed`] : []),
      `${discovered.missing.length} missing`,
    ]
    error(parts.join(', '))
  }
  return discoveryDiagnostics.some((diagnostic) => diagnostic.level === 'error')
    || hydrationDiagnostics.some(hydrationFailed)
    ? 1
    : 0
}

/**
 * The age to record before anything is written, or null when the index has one.
 *
 * Writing changes the date of the file, so a refresh that stops halfway would
 * otherwise pass for a finished one.
 */
function ageBeforeWriting(path: string): number | null {
  if (!existsSync(path)) return 0
  try {
    return IndexDb.refreshedAt(path) === null ? statSync(path).mtimeMs : null
  } catch {
    // Opening the index for writing says what is wrong with it.
    return null
  }
}

/** Refreshes fingerprints, then hydrates only the sessions that changed. */
export async function runReindex(opts: ReindexOptions = {}): Promise<number> {
  const error = opts.error ?? stderrLine
  // Indexing is the operation that acts on `exclude`, and it acts permanently.
  // A config that could not be honoured falls back to an empty exclusion list,
  // so continuing would write the directories the user asked Nekyia to stay out
  // of. Refuse here, before consent and before IndexDb.open creates anything.
  const { problem } = loadConfigChecked()
  if (problem !== null) {
    if (!opts.quiet) {
      error(`refusing to index: ${problem}`)
      error('fix the config, or move it aside to index with the defaults.')
    }
    return 1
  }
  const adapterSet = opts.adapterSet ?? adaptersForRun()
  // Manifest construction errors make the adapter set incomplete. Refuse before
  // consent and, critically, before IndexDb.open creates any first-run files.
  if (adapterSet.diagnostics.some((diagnostic) => diagnostic.level === 'error')) {
    showDiagnostics(adapterSet.diagnostics, opts.quiet === true, error)
    return 1
  }

  const { askConsent, indexPathIsObstructed, needsConsent, recordConsent } = await import('./firstrun')
  if (indexPathIsObstructed()) {
    if (!opts.quiet) error('index path exists but is not a regular file')
    return 1
  }
  if (needsConsent()) {
    // The plan defines explicit --rebuild as authorization. It still records
    // the same marker before discovery or database creation.
    const accepted = opts.rebuild === true
      ? true
      : opts.consent
        ? await opts.consent(adapterSet.adapters, { yes: opts.yes })
        : await askConsent(adapterSet.adapters, {
          yes: opts.yes,
          ...(opts.quiet ? { /**
                              * Discards output when running in quiet mode.
                              */
          write: () => {} } : {}),
        })
    if (!accepted) return 1
    if (indexPathIsObstructed()) {
      if (!opts.quiet) error('index path exists but is not a regular file')
      return 1
    }
    try {
      recordConsent()
    } catch (cause) {
      if (!opts.quiet) {
        const detail = cause instanceof Error ? cause.message : String(cause)
        error(`could not record indexing consent: ${detail}`)
      }
      return 1
    }
  }

  const age = ageBeforeWriting(indexPath())
  const db = IndexDb.open(indexPath())
  try {
    if (age !== null) db.setRefreshedAt(age)
    db.beginRefresh()
    // Read again now that this refresh holds the index: whoever changes the
    // configuration after this and indexes, takes over.
    const latest = loadConfigChecked()
    if (latest.problem !== null) {
      if (!opts.quiet) error(`refusing to index: ${latest.problem}`)
      return 1
    }
    return await reindexWith(db, latest.config, adapterSet, opts)
  } finally {
    db.close()
  }
}
