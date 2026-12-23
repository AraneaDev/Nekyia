import { chmodSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, extname, join } from 'node:path'
import { Glob } from 'bun'
import type { Config } from '../config'
import type { Manifest } from '../manifests/load'
import { MAX_SESSION_FILE_EVENTS, MAX_SESSION_FILES, isSafeNativeId, makeUid } from '../types'
import type { Diagnostic, DialogueTurn, FileEvent, FileEventKind, SessionDoc, SessionRef } from '../types'
import { collectPatchEntries, collectPaths, type PatchEntry } from './paths'
import { titleFromPrompts } from '../core/title'
import { userPromptText } from '../render'
import { breathe } from '../core/breathe'
import { readTranscriptPrefix, transcriptChunks } from './transcript-stream'

/** Directories that hold a row too long to keep in memory. */
const setAside = new Set<string>()
// They hold what was typed and answered, so a process that is told to stop takes them along.
process.on('exit', () => { for (const directory of setAside) clearAside(directory) })

/** Removes a row that was set aside. */
function clearAside(directory: string): void {
  setAside.delete(directory)
  rmSync(directory, { recursive: true, force: true })
}

const HEAD_BYTES = 16 * 1024
/**
 * How far into a Codex rollout discovery reads.
 *
 * Codex writes the whole system prompt into the `session_meta` row, so that
 * single first line runs past 16 KiB on current releases: measured over 97 real
 * rollouts, 95 of them had a first line between 16 and 19 KiB and none reached
 * 64 KiB, and at 16 KiB not one of the 97 yielded an id. A second-chance read
 * was measured against this flat bound and lost, because the retry fires on
 * nearly every file: 196 ms against 138 ms over 1000 rollouts of that shape.
 * Only the Codex variant pays the wider read.
 */
const CODEX_HEAD_BYTES = 64 * 1024
const MAX_ROW_CHARS = 4 * 1024 * 1024
const INJECTED_INPUT_PREFIXES = [
  '<recommended_plugins>',
  '<environment_context>',
  '<permissions instructions>',
  '<collaboration_mode>',
  '<apps_instructions>',
  '<plugins_instructions>',
  '<skills_instructions>',
  '<image_generation_notes>',
] as const

/**
 * Why a session was dropped, worded identically in every reader.
 *
 * The offending id is never repeated back: it is the untrusted value, and the
 * source path already says where to look for it.
 */
const UNSAFE_NATIVE_ID = 'session skipped: id is empty, over-long, or carries control or bidi characters'

/** The contract every store reader implements: cheap discovery first, expensive hydration only for sessions that changed. */
export interface FormatModule {
  discover(
    manifest: Manifest,
    root: string,
  ): Promise<{ refs: SessionRef[]; diagnostics: Diagnostic[] }>
  hydrate(
    manifest: Manifest,
    root: string,
    ref: SessionRef,
    config: Config,
  ): Promise<SessionDoc>
}

/**
 * Represents a basic JSON object mapping strings to unknown values.
 */
type JsonObject = Record<string, unknown>
/**
 * Type alias for a Bun file handle.
 */
type BunFileHandle = ReturnType<typeof Bun.file>
/**
 * Type alias for a Bun file writer.
 */
type BunFileWriter = ReturnType<BunFileHandle['writer']>

/**
 * Type guard checking if a value is a non-null object and not an array.
 */
function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Safely retrieves a nested value from an object using a dot-separated path.
 */
function get(value: unknown, path: string | undefined): unknown {
  if (!path) return undefined
  let current = value
  for (const part of path.split('.')) {
    if (!isObject(current)) return undefined
    current = current[part]
  }
  return current
}

/**
 * Extracts and concatenates trimmed text from a string or an array of text blocks.
 */
function textOf(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (!Array.isArray(value)) return ''
  return value
    .filter((block): block is JsonObject => isObject(block) && block.type === 'text')
    .map((block) => typeof block.text === 'string' ? block.text.trim() : '')
    .filter(Boolean)
    .join('\n')
    .trim()
}

/**
 * Extracts concatenated text from an array of blocks that match a specific type.
 */
function textOfType(
  value: unknown,
  type: 'input_text' | 'output_text',
  accept: (text: string) => boolean = () => true,
): string {
  if (!Array.isArray(value)) return ''
  return value
    .filter((block): block is JsonObject => isObject(block) && block.type === type)
    .map((block) => typeof block.text === 'string' ? block.text.trim() : '')
    .filter((text) => text.length > 0 && accept(text))
    .join('\n')
    .trim()
}

/**
 * Whether a Claude Code user row holds a prompt rather than something the
 * client put there itself, such as a message from an agent, a skill body or a
 * compaction summary.
 *
 * Only a mark that says so excludes a row. Older transcripts carry none, and a
 * prompt sent by a script names no origin, so both still count.
 */
function typedByUser(row: Record<string, unknown>): boolean {
  if (row.isMeta === true || row.isCompactSummary === true || row.promptSource === 'system') return false
  const kind = isObject(row.origin) ? row.origin.kind : undefined
  return typeof kind !== 'string' || kind === 'human'
}

/**
 * Checks if the provided text starts with a known injected input prefix.
 */
function isInjectedInput(value: string): boolean {
  const trimmed = value.trimStart()
  return INJECTED_INPUT_PREFIXES.some((prefix) => trimmed.startsWith(prefix))
}

/**
 * Extracts standard text from Codex-specific input structures.
 */
function codexInputText(value: unknown): string {
  return textOfType(value, 'input_text', (text) => !isInjectedInput(text))
}

/**
 * Reads a timestamp in the unit a generic manifest declares.
 *
 * Without a declared unit a bare number is taken as milliseconds, which is what
 * every manifest written before `tsUnit` existed already relies on. Guessing
 * seconds from magnitude was considered and rejected: it would silently move
 * the start time of manifests that are correct today. A declared unit is read
 * exactly as the SQLite reader reads `timeUnit`, so a numeric unit refuses a
 * string and `iso` refuses a number rather than reinterpreting either.
 */
function parsedTimestamp(value: unknown, unit?: 'ms' | 's' | 'iso'): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    if (unit === 'iso') return null
    if (unit === undefined) return value
    const timestamp = unit === 's' ? value * 1000 : value
    return Math.abs(timestamp) <= Number.MAX_SAFE_INTEGER ? timestamp : null
  }
  if (typeof value === 'string') {
    if (unit === 'ms' || unit === 's') return null
    const parsed = Date.parse(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return null
}

/**
 * What one hydration knows about the files a session touched.
 *
 * The deduplicated set and the ordered log are filled through the same funnel,
 * so both ceilings are enforced in one place and neither can silently offer a
 * partial answer as a complete one.
 */
interface FileLog {
  files: Set<string>
  events: FileEvent[]
  filesTruncated: boolean
  eventsTruncated: boolean
}

/**
 * Initializes a new log for tracking file events and sizes.
 */
function newFileLog(): FileLog {
  return { files: new Set(), events: [], filesTruncated: false, eventsTruncated: false }
}

/**
 * Adds the paths one tool call mentions, and what the call did to them.
 *
 * Every reader of a tool call funnels through here, whatever grammar the call
 * was read out of. `files` keeps the path ceiling's exact prior behaviour:
 * reaching `MAX_SESSION_FILES` marks the document truncated, and no later path
 * can grow the set past it. The event log's ceiling is independent, because it
 * counts a different thing: a session can name few files and operate on them
 * many times, so the file cap being full must not silently stop the event log
 * too, and a full event log must not stop the file list either: each ceiling
 * marks its own flag and skips its own push, and neither abandons the paths
 * this call has left to name. Reaching either ceiling is reported on its own
 * flag rather than passed off as completeness.
 *
 * One call can name the same path more than once (an apply_patch body naming
 * a file under two verbs, say), so the cap check and add run at most once per
 * distinct path in this call: a path this call already resolved must not be
 * checked against the cap a second time, or a call that only touches one new
 * file could flip `filesTruncated` on its second mention of that same file.
 */
function recordFileCalls(
  log: FileLog,
  entries: readonly PatchEntry[],
  turn: number,
): void {
  const resolved = new Set<string>()
  for (const entry of entries) {
    if (!resolved.has(entry.path)) {
      resolved.add(entry.path)
      if (!log.files.has(entry.path)) {
        if (log.files.size >= MAX_SESSION_FILES) {
          log.filesTruncated = true
        } else {
          log.files.add(entry.path)
        }
      }
    }
    if (log.events.length >= MAX_SESSION_FILE_EVENTS) {
      log.eventsTruncated = true
    } else {
      log.events.push({ path: entry.path, kind: entry.kind, turn })
    }
  }
}

/**
 * Derives a safe native identifier from a given generic filename.
 */
function nativeIdFromFilename(path: string): string {
  const name = basename(path).replace(/\.jsonl\.zst$/, '.jsonl')
  if (name.endsWith('.jsonl')) return name.slice(0, -'.jsonl'.length)
  return name.slice(0, name.length - extname(name).length)
}

/**
 * The rollout id Codex spells into the filename, or null when the name does not
 * end in one.
 *
 * A rollout is named after the thread it records, so the name is the one place
 * the id survives when the metadata row itself is unreadable: too long for the
 * head read, or written by a Codex old enough to have used a different metadata
 * shape. The match is deliberately a full uuid rather than "whatever trails the
 * last dash", so an unrelated file that happens to sit under the glob cannot
 * mint a session out of its own name.
 */
const CODEX_ROLLOUT_ID = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl(?:\.zst)?$/i

/**
 * Extracts a Codex session identifier from a filename.
 */
function codexIdFromFilename(path: string): string | null {
  return CODEX_ROLLOUT_ID.exec(basename(path))?.[1] ?? null
}

/**
 * Whether a Codex `session_meta` row describes a worker rather than a session a
 * person sat in front of.
 *
 * Codex files subagent threads and SDK workers beside real sessions, in the same
 * directory and the same format. They cannot be resumed by hand and they swamp
 * the picker: of 97 rollouts on the machine this was measured on, 89 were
 * subagent threads sharing only two `session_id` values between them, so they
 * would not even survive indexing as distinct sessions.
 *
 * Only markers that name the worker outright are trusted, because a wrong
 * exclusion hides a session the user really had. `source.subagent` and
 * `thread_source` are what current Codex writes; the SDK's exec workers predate
 * both and are recognised by their own originator, never by `source === 'exec'`
 * alone, since that is also what a person running `codex exec` gets.
 */
function isCodexWorkerMetadata(payload: JsonObject): boolean {
  const source = payload.source
  if (isObject(source) && Object.hasOwn(source, 'subagent')) return true
  if (payload.thread_source === 'subagent') return true
  return source === 'exec' && payload.originator === 'codex_sdk_ts'
}

/**
 * Constructs a warning diagnostic message for a given path.
 */
function warn(client: string, path: string | null, error: unknown): Diagnostic {
  return {
    client,
    level: 'warn',
    path,
    message: error instanceof Error ? error.message : String(error),
  }
}

/**
 * Parses JSONL rows and checks for well-formedness from file head bytes.
 */
function parseHead(text: string): {
  rows: JsonObject[]
  malformed: boolean
  incompleteFinalLine: boolean
} {
  const rows: JsonObject[] = []
  let malformed = false
  const lines = text.split('\n')
  const incompleteFinalLine = !text.endsWith('\n')

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!.trim()
    if (!line) continue
    try {
      const parsed: unknown = JSON.parse(line)
      if (isObject(parsed)) rows.push(parsed)
      else malformed = true
    } catch {
      if (!(incompleteFinalLine && index === lines.length - 1)) malformed = true
    }
  }
  return { rows, malformed, incompleteFinalLine }
}

/**
 * Creates a base session reference object with default metadata.
 */
function baseRef(
  manifest: Manifest,
  path: string,
  stat: { size: number; mtime: Date },
  nativeId: string,
  startedAt: number,
  cwd: string | null,
  gitBranch: string | null,
  title: string | null,
): SessionRef {
  const endedAt = stat.mtime.getTime()
  return {
    uid: makeUid(manifest.id, nativeId),
    client: manifest.id,
    nativeId,
    cwd,
    gitBranch,
    title,
    startedAt,
    endedAt,
    turns: null,
    parentNativeId: null,
    tier: manifest.tier,
    origin: 'manifest',
    sourcePaths: [path],
    fingerprint: `${Math.floor(endedAt)}:${stat.size}`,
  }
}

/**
 * Extracts a session reference from a Claude-format JSONL file.
 */
function discoverClaude(
  manifest: Manifest,
  path: string,
  stat: { size: number; mtime: Date },
  rows: JsonObject[],
  headTruncated: boolean,
  diagnostics: Diagnostic[],
): SessionRef | null {
  const nativeId = nativeIdFromFilename(path)
  if (!nativeId) return null
  // The id is the file's own name, and a filename may legally carry control or
  // bidi characters. One that cannot round-trip through a uid would index a
  // session `forget` then refuses to remove, leaving prune --client as the
  // only way out.
  if (!isSafeNativeId(nativeId)) {
    diagnostics.push(warn(manifest.id, path, UNSAFE_NATIVE_ID))
    return null
  }
  const first = rows[0]
  if (!first) {
    return headTruncated
      ? baseRef(
        manifest,
        path,
        stat,
        nativeId,
        stat.mtime.getTime(),
        null,
        null,
        null,
      )
      : null
  }
  let cwd: string | null = null
  let branch: string | null = null
  let title: string | null = null
  let startedAt = stat.mtime.getTime()
  let hasStartedAt = false

  for (const row of rows) {
    if (cwd === null && typeof row.cwd === 'string') cwd = row.cwd
    if (branch === null && typeof row.gitBranch === 'string') branch = row.gitBranch
    if (!hasStartedAt) {
      const parsed = parsedTimestamp(row.timestamp)
      if (parsed !== null) {
        startedAt = parsed
        hasStartedAt = true
      }
    }
    if (title === null && row.toolUseResult === undefined) {
      const message = isObject(row.message) ? row.message : undefined
      if (message?.role === 'user' && typedByUser(row)) {
        const text = userPromptText(textOf(message.content))
        if (text) title = titleFromPrompts([text])
      }
    }
  }

  return baseRef(manifest, path, stat, nativeId, startedAt, cwd, branch, title)
}

/**
 * The id a Codex metadata row claims, or null when it claims none.
 *
 * `session_id` is preferred because it is the field every Codex release has
 * written and the one already indexed. `id` is the newer name for the same
 * thing and is read as a fallback, so a rollout that only carries the new field
 * is still found rather than skipped.
 */
function codexMetadataId(payload: JsonObject): string | null {
  if (typeof payload.session_id === 'string' && payload.session_id.length > 0) {
    return payload.session_id
  }
  if (typeof payload.id === 'string' && payload.id.length > 0) return payload.id
  return null
}

/**
 * The branch Codex recorded for the checkout a session started in.
 *
 * Codex writes it beside the cwd, under `git`, and leaves the object out
 * entirely outside a repository. An empty name, as a detached head can leave,
 * names no branch.
 */
function codexBranch(payload: JsonObject): string | null {
  const git = isObject(payload.git) ? payload.git : undefined
  return typeof git?.branch === 'string' && git.branch.length > 0 ? git.branch : null
}

/**
 * Extracts a session reference from a Codex-format JSONL file.
 */
function discoverCodex(
  manifest: Manifest,
  path: string,
  stat: { size: number; mtime: Date },
  rows: JsonObject[],
  headTruncated: boolean,
  diagnostics: Diagnostic[],
): SessionRef | null {
  let nativeId: string | null = null
  let cwd: string | null = null
  let branch: string | null = null
  let title: string | null = null
  let startedAt = stat.mtime.getTime()
  let hasMetadata = false

  for (const row of rows) {
    const payload = isObject(row.payload) ? row.payload : undefined
    if (!hasMetadata && row.type === 'session_meta' && payload) {
      // A worker thread is dropped outright rather than falling through to the
      // filename, which would index the very rollouts this recognises.
      if (isCodexWorkerMetadata(payload)) return null
      const id = codexMetadataId(payload)
      if (id !== null) {
        // The id is transcript content, so it can hold anything. One that cannot
        // round-trip through a uid would index a session `forget` then refuses to
        // remove, leaving prune --client as the only way out.
        if (!isSafeNativeId(id)) {
          diagnostics.push(warn(manifest.id, path, UNSAFE_NATIVE_ID))
          return null
        }
        nativeId = id
        if (typeof payload.cwd === 'string') cwd = payload.cwd
        branch = codexBranch(payload)
        startedAt = parsedTimestamp(row.timestamp) ?? startedAt
        hasMetadata = true
      }
    }
    if (title === null && row.type === 'response_item' && payload?.type === 'message'
      && payload.role === 'user') {
      const text = codexInputText(payload.content)
      if (text) title = titleFromPrompts([text])
    } else if (title === null && row.type === 'message' && row.role === 'user') {
      // Codex once wrote the response items themselves, one per line, with no
      // envelope around them.
      const text = codexInputText(row.content)
      if (text) title = titleFromPrompts([text])
    }
  }

  if (nativeId === null && (headTruncated || rows.length > 0)) {
    // No metadata row was readable, but the file held something: either the row
    // ran past the head read or this rollout predates the metadata row. The
    // filename still names the thread. An empty or unreadable file is left
    // alone, so a stub rollout does not become a session with nothing in it.
    const recovered = codexIdFromFilename(path)
    // A uuid always clears the uid bound; the check is kept so no id reaches an
    // index without passing through the one gate.
    if (recovered !== null && isSafeNativeId(recovered)) nativeId = recovered
  }

  return nativeId === null
    ? null
    : baseRef(manifest, path, stat, nativeId, startedAt, cwd, branch, title)
}

/**
 * Extracts a session reference from a generic JSONL file.
 */
function discoverGeneric(
  manifest: Manifest & { format: 'jsonl-transcript' },
  path: string,
  stat: { size: number; mtime: Date },
  rows: JsonObject[],
  diagnostics: Diagnostic[],
): SessionRef | null {
  const spec = manifest.jsonl.generic
  const idFrom = spec?.idFrom ?? 'filename'
  let nativeId = idFrom === 'filename' ? nativeIdFromFilename(path) : null
  let cwd: string | null = null
  let title: string | null = null
  let startedAt = stat.mtime.getTime()
  let hasStartedAt = false
  const userRoles = new Set(spec?.userRoles ?? ['user', 'human'])

  for (const row of rows) {
    if (nativeId === null) {
      const value = get(row, idFrom)
      if (typeof value === 'string' && value.length > 0) nativeId = value
    }
    if (cwd === null) {
      const value = get(row, spec?.cwdPath)
      if (typeof value === 'string') cwd = value
    }
    if (spec?.tsPath && !hasStartedAt) {
      const parsed = parsedTimestamp(get(row, spec.tsPath), spec.tsUnit)
      if (parsed !== null) {
        startedAt = parsed
        hasStartedAt = true
      }
    }
    if (title === null) {
      const role = get(row, spec?.rolePath)
      const text = textOf(get(row, spec?.textPath))
      if (typeof role === 'string' && userRoles.has(role) && text) title = titleFromPrompts([text])
    }
  }

  if (!nativeId) return null
  // Whether the id came from a row or from the filename, it is content Nekyia
  // did not choose, so it is held to the same bound the uid consumers enforce.
  if (!isSafeNativeId(nativeId)) {
    diagnostics.push(warn(manifest.id, path, UNSAFE_NATIVE_ID))
    return null
  }
  return baseRef(manifest, path, stat, nativeId, startedAt, cwd, null, title)
}

/**
 * Asynchronously parses JSONL rows from a file stream.
 */
async function rowsFromStream(
  path: string,
  visit: (row: JsonObject) => void,
  manifest: Manifest & { format: 'jsonl-transcript' },
): Promise<boolean> {
  const decoder = new TextDecoder()
  let buffer = ''
  let scanner = new JsonRowScanner(manifest)
  let spoolDir: string | null = null
  let spoolFile: BunFileHandle | null = null
  let spoolWriter: BunFileWriter | null = null
  let skippedOversizedRow = false

  /**
   * Processes a single line from the JSONL stream.
   */
  function visitLine(line: string): void {
    const trimmed = line.trim()
    if (!trimmed) return
    try {
      const parsed: unknown = JSON.parse(trimmed)
      if (isObject(parsed)) visit(parsed)
    } catch {
      // A malformed transcript row must not make hydration fail.
    }
  }

  /**
   * Finalizes processing of a JSONL row.
   */
  async function finishRow(): Promise<void> {
    const file = spoolFile
    const writer = spoolWriter
    const directory = spoolDir
    spoolDir = null
    spoolFile = null
    spoolWriter = null
    if (file && writer && directory) {
      try {
        await writer.end()
        const disposition = classifyOversizedRow(scanner, manifest)
        if (disposition === 'discard') {
          skippedOversizedRow = true
        } else {
          visitLine(await file.text())
        }
      } finally {
        try {
          await file.delete()
        } finally {
          clearAside(directory)
        }
      }
    } else {
      visitLine(buffer)
    }
    buffer = ''
    scanner = new JsonRowScanner(manifest)
  }

  /**
   * Initializes file spooling for large rows.
   */
  async function startSpool(segment: string): Promise<void> {
    // Only a row too long to parse is judged by its structure, so only that row is scanned.
    scanner.feed(buffer)
    scanner.feed(segment)
    const directory = mkdtempSync(join(tmpdir(), 'nekyia-jsonl-spool-'))
    spoolDir = directory
    setAside.add(directory)
    chmodSync(directory, 0o700)
    const file = Bun.file(join(directory, 'row.jsonl'))
    spoolFile = file
    const writer = file.writer({ highWaterMark: 64 * 1024 })
    spoolWriter = writer
    await writer.write(buffer)
    await writer.write(segment)
    buffer = ''
  }

  /**
   * Cleans up temporary files used for row spooling.
   */
  async function cleanupSpool(): Promise<void> {
    const file = spoolFile
    const writer = spoolWriter
    const directory = spoolDir
    spoolDir = null
    spoolFile = null
    spoolWriter = null
    try {
      if (writer) await writer.end()
    } finally {
      try {
        if (file) await file.delete()
      } finally {
        if (directory) clearAside(directory)
      }
    }
  }

  /**
   * Consumes and processes a chunk of stream data.
   */
  async function consume(text: string): Promise<void> {
    let offset = 0
    while (offset < text.length) {
      const newline = text.indexOf('\n', offset)
      const end = newline < 0 ? text.length : newline
      const segment = text.slice(offset, end)
      if (spoolWriter) {
        scanner.feed(segment)
        await spoolWriter.write(segment)
      } else {
        if (buffer.length + segment.length > MAX_ROW_CHARS) {
          // Unknown large rows may contain user prompts or tool inputs. Spooling
          // bounds memory until the structural scanner can classify the complete
          // row; only proven private output or prose is discarded without parsing.
          await startSpool(segment)
        } else {
          buffer += segment
        }
      }

      if (newline < 0) return
      await finishRow()
      offset = newline + 1
    }
  }

  try {
    for await (const chunk of transcriptChunks(path)) {
      await consume(decoder.decode(chunk, { stream: true }))
      await breathe()
    }
    await consume(decoder.decode())
    if (buffer || spoolFile) await finishRow()
    return skippedOversizedRow
  } finally {
    await cleanupSpool()
  }
}

/**
 * Context for scanning JSON strings.
 */
type ScanContext = {
  kind: 'object' | 'array'
  path: string[]
  key: string | null
  expectingKey: boolean
}

/**
 * Scanner for efficiently extracting specific paths from JSON rows.
 */
class JsonRowScanner {
  private readonly contexts: ScanContext[] = []
  private readonly keys = new Set<string>()
  private readonly values = new Map<string, Set<string>>()
  private readonly relevantKeys = new Set<string>()
  private readonly relevantValues = new Set<string>()
  private inString = false
  private escaped = false
  private token = ''
  private tokenTruncated = false

  /**
   * Initializes the scanner or object state.
   */
  constructor(manifest: Manifest & { format: 'jsonl-transcript' }) {
    if (manifest.jsonl.variant === 'codex') {
      this.relevantValues.add('payload.type')
      this.relevantValues.add('payload.role')
    } else if (manifest.jsonl.variant === 'claude') {
      this.relevantKeys.add('toolUseResult')
      this.relevantValues.add('message.role')
      this.relevantValues.add('message.content.type')
    } else if (manifest.jsonl.generic?.rolePath) {
      this.relevantValues.add(manifest.jsonl.generic.rolePath)
    }
  }

  /**
   * Feeds a new chunk of data into the scanner.
   */
  feed(text: string): void {
    for (const character of text) {
      if (this.inString) {
        if (this.escaped) {
          this.appendToken(`\\${character}`)
          this.escaped = false
        } else if (character === '\\') {
          this.escaped = true
        } else if (character === '"') {
          this.inString = false
          this.finishString()
        } else {
          this.appendToken(character)
        }
        continue
      }

      if (character === '"') {
        this.inString = true
        this.token = ''
        this.tokenTruncated = false
      } else if (character === '{') {
        this.contexts.push({
          kind: 'object',
          path: this.takeValuePath(),
          key: null,
          expectingKey: true,
        })
      } else if (character === '[') {
        this.contexts.push({
          kind: 'array',
          path: this.takeValuePath(),
          key: null,
          expectingKey: false,
        })
      } else if (character === '}' || character === ']') {
        this.contexts.pop()
      } else if (character === ',') {
        const context = this.contexts.at(-1)
        if (context?.kind === 'object') {
          context.key = null
          context.expectingKey = true
        }
      }
    }
  }

  /**
   * Checks if the scanner is currently positioned at a specified key.
   */
  hasKey(path: string): boolean {
    return this.keys.has(path)
  }

  /**
   * Checks if the scanner has found a specified value.
   */
  hasValue(path: string, value: string): boolean {
    return this.values.get(path)?.has(value) ?? false
  }

  /**
   * Extracts values found at a specific path.
   */
  valuesAt(path: string): ReadonlySet<string> {
    return this.values.get(path) ?? new Set()
  }

  /**
   * Finalizes the reading of a string token in the scanner.
   */
  private finishString(): void {
    const context = this.contexts.at(-1)
    if (!context) return
    const decoded = this.decodeToken()
    if (context.kind === 'object' && context.expectingKey) {
      context.key = decoded
      context.expectingKey = false
      if (decoded !== null) {
        const path = [...context.path, decoded].join('.')
        if (this.relevantKeys.has(path)) this.keys.add(path)
      }
      return
    }

    const path = context.kind === 'object' && context.key !== null
      ? [...context.path, context.key]
      : context.path
    const key = path.join('.')
    if (decoded !== null && this.relevantValues.has(key)) {
      const values = this.values.get(key) ?? new Set<string>()
      if (values.size < 16) values.add(decoded)
      this.values.set(key, values)
    }
    if (context.kind === 'object') context.key = null
  }

  /**
   * Appends a token to the scanner's current buffer.
   */
  private appendToken(text: string): void {
    if (this.token.length + text.length <= 256) this.token += text
    else this.tokenTruncated = true
  }

  /**
   * Decodes a token parsed by the scanner.
   */
  private decodeToken(): string | null {
    if (this.tokenTruncated) return null
    try {
      const decoded: unknown = JSON.parse(`"${this.token}"`)
      return typeof decoded === 'string' ? decoded : null
    } catch {
      return null
    }
  }

  /**
   * Extracts the value at the current path in the scanner.
   */
  private takeValuePath(): string[] {
    const context = this.contexts.at(-1)
    if (!context) return []
    if (context.kind === 'array' || context.key === null) return context.path
    const path = [...context.path, context.key]
    context.key = null
    return path
  }
}

/**
 * Determines the appropriate action for a row that exceeds maximum size limits.
 */
function classifyOversizedRow(
  scanner: JsonRowScanner,
  manifest: Manifest & { format: 'jsonl-transcript' },
): 'discard' | 'preserve' | 'unknown' {
  if (manifest.jsonl.variant === 'codex') {
    if (scanner.hasValue('payload.type', 'function_call_output')) return 'discard'
    if (scanner.hasValue('payload.type', 'function_call')) return 'preserve'
    if (scanner.hasValue('payload.type', 'message')) {
      if (scanner.hasValue('payload.role', 'user')) return 'preserve'
      if (scanner.valuesAt('payload.role').size > 0) return 'discard'
    }
    return 'unknown'
  }
  if (manifest.jsonl.variant === 'claude') {
    if (scanner.hasKey('toolUseResult')) return 'discard'
    if (scanner.hasValue('message.role', 'user')) return 'preserve'
    if (scanner.hasValue('message.role', 'assistant')) {
      return scanner.hasValue('message.content.type', 'tool_use')
        ? 'preserve'
        : 'discard'
    }
    return 'unknown'
  }
  const rolePath = manifest.jsonl.generic?.rolePath
  if (!rolePath) return 'unknown'
  const roles = scanner.valuesAt(rolePath)
  const userRoles = new Set(manifest.jsonl.generic?.userRoles ?? ['user', 'human'])
  if ([...roles].some((role) => userRoles.has(role))) return 'preserve'
  return roles.size > 0 ? 'discard' : 'unknown'
}

/**
 * What a Claude tool name says it did to the file it named.
 *
 * Anything absent is `unknown` on purpose. A shell command that happens to
 * mention a path proves nothing about what it did to it, and a guess there
 * would be exactly the false comfort this index refuses to offer.
 *
 * These six entries were checked against a real store rather than assumed, with
 * `scripts/recovery-census.ts`: over roughly a thousand sessions, no tool that
 * edits a file was missing from this map, and the calls that did fall through to
 * `unknown` were a few hundred across a dozen MCP and utility tools, none of
 * whose names suggest an edit. So `unknown` in a timeline means "a tool took this
 * path and did something this map cannot name", which is a small and largely
 * uninteresting share, rather than a gap worth widening the map to close.
 *
 * That measurement came from one developer's machine and does not generalise;
 * re-run the script against a store that disagrees before adding an entry here.
 */
const CLAUDE_TOOL_KINDS: Record<string, FileEventKind> = {
  Read: 'read',
  NotebookRead: 'read',
  Write: 'write',
  Edit: 'edit',
  MultiEdit: 'edit',
  NotebookEdit: 'edit',
}

/**
 * Processes a row from a Claude session transcript and extracts dialogue and file events.
 */
function hydrateClaude(
  row: JsonObject,
  budget: AssistantBudget,
  prompts: string[],
  prose: string[],
  dialogue: DialogueTurn[],
  log: FileLog,
): number {
  if (row.toolUseResult !== undefined) return 0
  const message = isObject(row.message) ? row.message : undefined
  if (!message || (message.role !== 'user' && message.role !== 'assistant')) return 0

  if (Array.isArray(message.content)) {
    for (const block of message.content) {
      if (isObject(block) && block.type === 'tool_use') {
        const kind = typeof block.name === 'string'
          ? CLAUDE_TOOL_KINDS[block.name] ?? 'unknown'
          : 'unknown'
        recordFileCalls(
          log,
          collectPaths(block.input).map((path) => ({ path, kind })),
          dialogue.length,
        )
      }
    }
  }
  const text = textOf(message.content)
  if (message.role === 'user') {
    if (!typedByUser(row)) return 0
    const asked = userPromptText(text)
    if (!asked) return 0
    prompts.push(asked)
    dialogue.push({ role: 'user', text: asked })
  } else {
    if (!text) return 0
    if (retainAssistant(budget, text)) {
      prose.push(text)
      dialogue.push({ role: 'assistant', text })
    }
  }
  return 1
}

/**
 * Processes a row from a Codex session transcript and extracts dialogue and file events.
 */
function hydrateCodex(
  row: JsonObject,
  budget: AssistantBudget,
  prompts: string[],
  prose: string[],
  dialogue: DialogueTurn[],
  log: FileLog,
): number {
  // A row that is not an envelope is read as the response item itself, which is
  // how Codex wrote rollouts before `response_item` existed. The type and role
  // below still have to match, so no other row shape is picked up by this.
  const payload = row.type === 'response_item'
    ? isObject(row.payload) ? row.payload : undefined
    : row
  if (!payload) return 0

  if (payload.type === 'function_call') {
    if (typeof payload.arguments === 'string') {
      try {
        const parsed: unknown = JSON.parse(payload.arguments)
        recordFileCalls(
          log,
          collectPaths(parsed).map((path) => ({ path, kind: 'unknown' as FileEventKind })),
          dialogue.length,
        )
      } catch {
        // Malformed tool arguments have no indexable content.
      }
    }
    return 0
  }
  if (payload.type === 'custom_tool_call') {
    // Current Codex records a file edit as the patch body of a custom call
    // instead of as JSON arguments, so the structured walk above never sees it.
    // Only the call's own input is read: `custom_tool_call_output` is tool
    // output and is left out of the index like every other tool result, and
    // even here nothing but the file names reaches searchable text.
    if (typeof payload.input === 'string') {
      const name = typeof payload.name === 'string' ? payload.name : undefined
      recordFileCalls(log, collectPatchEntries(payload.input, name), dialogue.length)
    }
    return 0
  }
  if (payload.type !== 'message') return 0
  if (payload.role === 'user') {
    const text = userPromptText(codexInputText(payload.content))
    if (!text) return 0
    prompts.push(text)
    dialogue.push({ role: 'user', text })
    return 1
  }
  if (payload.role === 'assistant') {
    const text = textOfType(payload.content, 'output_text')
    if (!text) return 0
    if (retainAssistant(budget, text)) {
      prose.push(text)
      dialogue.push({ role: 'assistant', text })
    }
    return 1
  }
  return 0
}

/**
 * Processes a row from a generic session transcript based on configured roles.
 */
function hydrateGeneric(
  row: JsonObject,
  budget: AssistantBudget,
  prompts: string[],
  prose: string[],
  dialogue: DialogueTurn[],
  userRoles: Set<string>,
  assistantRoles: Set<string>,
  rolePath: string | undefined,
  textPath: string | undefined,
): number {
  const role = get(row, rolePath)
  const text = textOf(get(row, textPath))
  if (typeof role !== 'string' || !text) return 0
  if (userRoles.has(role)) {
    const asked = userPromptText(text)
    if (!asked) return 0
    prompts.push(asked)
    dialogue.push({ role: 'user', text: asked })
  }
  else if (assistantRoles.has(role)) {
    if (retainAssistant(budget, text)) {
      prose.push(text)
      dialogue.push({ role: 'assistant', text })
    }
  } else return 0
  return 1
}

/** Retained assistant text has a separate budget from source and prompt bytes. */
interface AssistantBudget {
  remaining: number
  truncated: boolean
}

/** Budget assistant UTF-8 text independently of raw tool traffic; never split a message. */
function retainAssistant(budget: AssistantBudget, text: string): boolean {
  const bytes = Buffer.byteLength(text, 'utf8')
  if (bytes > budget.remaining) {
    budget.truncated = true
    return false
  }
  budget.remaining -= bytes
  return true
}

/** Streams plain and zstd-compressed transcripts without retaining tool output. */
export const jsonlTranscript: FormatModule = {
  /**
   * Discovers JSONL transcripts matching the given manifest in the root directory.
   */
  async discover(manifest, root) {
    const refs: SessionRef[] = []
    const diagnostics: Diagnostic[] = []
    if (manifest.format !== 'jsonl-transcript') {
      return { refs, diagnostics: [warn(manifest.id, root, 'not a jsonl manifest')] }
    }

    try {
      const paths = new Set<string>()
      for (const pattern of [manifest.jsonl.glob, `${manifest.jsonl.glob}.zst`]) {
        for await (const path of new Glob(pattern).scan({ cwd: root, absolute: true, onlyFiles: true })) {
          paths.add(path)
        }
      }
      const seen = new Set<string>()
      const orderedPaths = [...paths].sort((a, b) =>
        Number(a.endsWith('.jsonl.zst')) - Number(b.endsWith('.jsonl.zst')) || a.localeCompare(b))
      for (const path of orderedPaths) {
        // A compressed copy beside its plain transcript is the same session, and
        // the plain one already won. Reading it anyway costs I/O, and a corrupt
        // copy would warn, which marks the whole client non-authoritative and
        // stops genuinely removed sessions from being marked missing.
        if (path.endsWith('.jsonl.zst') && paths.has(path.slice(0, -'.zst'.length))) continue
        try {
          const file = Bun.file(path)
          const stat = await file.stat()
          const headBytes = manifest.jsonl.variant === 'codex' ? CODEX_HEAD_BYTES : HEAD_BYTES
          const { text: head, truncated: headTruncated } = await readTranscriptPrefix(path, headBytes)
          const parsed = parseHead(head)
          if (parsed.malformed) diagnostics.push(warn(manifest.id, path, 'malformed JSONL row'))
          const ref = manifest.jsonl.variant === 'claude'
            ? discoverClaude(
              manifest,
              path,
              stat,
              parsed.rows,
              parsed.rows.length === 0
                && !parsed.malformed
                && parsed.incompleteFinalLine
                && headTruncated,
              diagnostics,
            )
            : manifest.jsonl.variant === 'codex'
              ? discoverCodex(
                manifest,
                path,
                stat,
                parsed.rows,
                parsed.incompleteFinalLine && headTruncated,
                diagnostics,
              )
              : discoverGeneric(manifest, path, stat, parsed.rows, diagnostics)
          if (ref && !seen.has(ref.uid)) {
            seen.add(ref.uid)
            if (path.endsWith('.jsonl.zst')) ref.tier = 'search'
            refs.push(ref)
          }
        } catch (error) {
          diagnostics.push(warn(manifest.id, path, error))
        }
      }
    } catch (error) {
      diagnostics.push(warn(manifest.id, root, error))
    }
    return { refs, diagnostics }
  },

  /**
   * Hydrates a JSONL transcript session reference into a full session document.
   */
  async hydrate(manifest, _root, ref, config) {
    if (manifest.format !== 'jsonl-transcript') {
      throw new Error('not a jsonl manifest')
    }
    const path = ref.sourcePaths[0]
    if (!path) throw new Error(`session has no source path: ${ref.uid}`)
    const budget: AssistantBudget = {
      remaining: Number.isFinite(config.maxFileBytes) ? Math.max(0, Math.floor(config.maxFileBytes)) : 0,
      truncated: false,
    }
    const prompts: string[] = []
    const prose: string[] = []
    // The same text as `prompts` and `prose`, kept in the order it was said.
    const dialogue: DialogueTurn[] = []
    const log = newFileLog()
    const generic = manifest.jsonl.generic
    const genericUserRoles = new Set(generic?.userRoles ?? ['user', 'human'])
    const genericAssistantRoles = new Set(generic?.assistantRoles ?? ['assistant'])
    let turns = 0

    const oversizedRow = await rowsFromStream(path, (row) => {
      turns += manifest.jsonl.variant === 'claude'
        ? hydrateClaude(row, budget, prompts, prose, dialogue, log)
        : manifest.jsonl.variant === 'codex'
          ? hydrateCodex(row, budget, prompts, prose, dialogue, log)
          : hydrateGeneric(
            row,
            budget,
            prompts,
            prose,
            dialogue,
            genericUserRoles,
            genericAssistantRoles,
            generic?.rolePath,
            generic?.textPath,
          )
    }, manifest)

    // The generic reader has no tool grammar to read, so it never claims an
    // order it cannot produce.
    const ordered = manifest.jsonl.variant === 'claude' || manifest.jsonl.variant === 'codex'
    return {
      ref: { ...ref, turns },
      prompts,
      prose,
      dialogue,
      files: [...log.files],
      fileEvents: ordered ? log.events : undefined,
      fileDetail: ordered ? 'ordered' : 'paths',
      fileEventsTruncated: log.eventsTruncated,
      truncated: budget.truncated || oversizedRow || log.filesTruncated,
    }
  },
}
