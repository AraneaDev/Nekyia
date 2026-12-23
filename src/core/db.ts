import Database from 'bun:sqlite'
import { lstatSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type { DialogueTurn, SessionDoc, SessionRef } from '../types'
import { HOUSEKEEPING, legacySearchTurns, writePassages, writeTitlePassages } from './passages'
import { titleFromPrompts } from './title'

/**
 * A session as the index holds it: the discovered reference, whether its source
 * has since disappeared, and what hydration could not carry over.
 */
export interface StoredRef extends SessionRef {
  missing: boolean
  /**
   * A size cap stopped indexing short of the whole session.
   *
   * Raising `maxFileBytes` recovers it on the next `nekyia index`: the cap is
   * part of what a client's sessions were extracted with, so moving it makes
   * them due a re-read even though their sources have not changed.
   */
  truncated: boolean
  /** Content was lost to a parse or read failure rather than to a cap, so no setting recovers it. */
  degraded: boolean
}

/** One full-text match: the session it belongs to and its weighted relevance. */
export interface FtsHit {
  uid: string
  score: number
}

const SCHEMA_VERSION = 5
/** The oldest stamped schema this build still opens. Older indexes are migrated up to SCHEMA_VERSION. */
const MIN_SCHEMA_VERSION = 1
/**
 * The version that introduced `session_turn`.
 *
 * Read wherever the table's existence is in question rather than assumed: an
 * index opened by a path that cannot migrate may still be stamped below this.
 */
export const TURN_SCHEMA_VERSION = 3
/**
 * The version that introduced `session_file_event` and the two session columns
 * describing what a reader could see.
 *
 * Read wherever the table's existence is in question rather than assumed: an
 * index opened by a path that cannot migrate may still be stamped below this.
 */
export const FILE_EVENT_SCHEMA_VERSION = 4
/** What the stored operations say became of one file. */
export type FileState = 'edited' | 'read' | 'unknown'
/** How long a statement waits for another process's lock; SQLite otherwise gives up instantly. */
const BUSY_TIMEOUT_MS = 5_000

/** Kinds `writeFileEvents` accepts; anything else is a format this build does not know and is dropped. */
const FILE_EVENT_KINDS = new Set<string>(['read', 'write', 'edit', 'delete', 'move', 'unknown'])

/** The whole schema as version 1 shipped it, kept verbatim as the first rung of the ladder. */
const SCHEMA_V1 = `
  CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY,
    value TEXT
  );
  CREATE TABLE IF NOT EXISTS session (
    uid TEXT PRIMARY KEY,
    client TEXT NOT NULL,
    native_id TEXT NOT NULL,
    cwd TEXT,
    git_branch TEXT,
    title TEXT,
    started_at INTEGER NOT NULL,
    ended_at INTEGER NOT NULL,
    turns INTEGER,
    parent_native_id TEXT,
    tier TEXT NOT NULL,
    origin TEXT NOT NULL,
    source_paths TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    missing INTEGER NOT NULL DEFAULT 0,
    truncated INTEGER NOT NULL DEFAULT 0,
    hydrated INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS session_cwd_idx ON session(cwd);
  CREATE INDEX IF NOT EXISTS session_ended_at_idx ON session(ended_at DESC);
  CREATE TABLE IF NOT EXISTS session_text (
    rowid INTEGER PRIMARY KEY,
    uid TEXT UNIQUE NOT NULL,
    title TEXT,
    prompts TEXT,
    prose TEXT
  );
  CREATE VIRTUAL TABLE IF NOT EXISTS session_fts USING fts5(
    title,
    prompts,
    prose,
    content='session_text',
    content_rowid='rowid',
    tokenize='porter unicode61'
  );
  CREATE TABLE IF NOT EXISTS session_file (
    uid TEXT NOT NULL,
    path TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS session_file_uid_idx ON session_file(uid);
  CREATE INDEX IF NOT EXISTS session_file_path_idx ON session_file(path);
`

/**
 * One step per schema version: `MIGRATIONS[n]` takes an index from version n-1 to n.
 *
 * `migrate` runs every step above the stamped version in order, each in its own
 * transaction that stamps its own version as it commits, so an upgrade
 * interrupted halfway resumes at the step it stopped on rather than claiming a
 * version the file does not have. A brand new index walks the same ladder,
 * which is what keeps a freshly created database column-for-column identical to
 * a migrated one.
 *
 * Adding version 5 means adding a `5:` step here, a `5:` entry to
 * SESSION_COLUMNS, and raising SCHEMA_VERSION. A step that needs the readers to
 * fill something in, rather than only reshaping what is stored, also means
 * raising `EXTRACTION_VERSION` in `core/discover`: the ladder here changes what
 * the index can hold, and that constant is what makes a plain `nekyia index`
 * go and get it. A step that adds a table rather
 * than a column repeats the previous SESSION_COLUMNS entry and adds the table
 * to `validateExistingSchema` behind the version that introduced it.
 */
/**
 * The triggers that keep `passage_fts` in step with `session_passage`.
 *
 * One definition serves both the migration that creates them and the validation
 * that checks them, so a trigger with the right name but a different body (a
 * wrong event, table or FTS operation) is refused rather than trusted. The text
 * is the version 1.4.0 shipped, so indexes it converted keep matching.
 */
const PASSAGE_TRIGGER_SQL: Readonly<Record<string, string>> = {
  passage_insert: `CREATE TRIGGER passage_insert AFTER INSERT ON session_passage BEGIN
        INSERT INTO passage_fts(rowid, title, prompt, reply) VALUES (new.rowid, new.title, new.prompt, new.reply);
      END`,
  passage_delete: `CREATE TRIGGER passage_delete AFTER DELETE ON session_passage BEGIN
        INSERT INTO passage_fts(passage_fts, rowid, title, prompt, reply)
          VALUES ('delete', old.rowid, old.title, old.prompt, old.reply);
      END`,
  passage_session_delete: `CREATE TRIGGER passage_session_delete AFTER DELETE ON session BEGIN
        DELETE FROM session_passage WHERE uid = old.uid;
      END`,
}

const MIGRATIONS: Record<number, (db: Database) => void> = {
  /**
   * Migrates from schema version 0 to 1 (initial setup).
   */
  1: (db) => { db.exec(SCHEMA_V1) },
  // Sessions indexed under version 1 recorded one conflated flag, so they keep
  // whatever `truncated` they were stamped with and start out not degraded.
  // The next hydration of each session writes the split values.
  /**
   * Migrates from schema version 1 to 2, adding the degraded column.
   */
  2: (db) => { db.exec('ALTER TABLE session ADD COLUMN degraded INTEGER NOT NULL DEFAULT 0') },
  // Ordered dialogue, which the grouped `session_text` facets cannot express.
  // Sessions indexed before this step have no turns until they are hydrated
  // again, and the history view falls back to the grouped facets for them.
  /**
   * Migrates from schema version 2 to 3, adding the session_turn table for dialogue history.
   */
  3: (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS session_turn (
        uid TEXT NOT NULL,
        ordinal INTEGER NOT NULL,
        role TEXT NOT NULL,
        text TEXT NOT NULL,
        PRIMARY KEY (uid, ordinal)
      );
      CREATE INDEX IF NOT EXISTS session_turn_uid_idx ON session_turn(uid);
    `)
  },
  // An ordered log of file operations, which the deduplicated `session_file`
  // set cannot express: the same file can be read, edited and then deleted.
  // Sessions indexed before this step keep `unknown` detail and no events
  // until their next hydration, exactly as `session_turn` handled it. A plain
  // `nekyia index` hydrates only what changed, so for a transcript that has not
  // moved that next hydration is `nekyia index --rebuild`, which is what the
  // timeline's remediation line names.
  /**
   * Migrates from schema version 3 to 4, adding file events and truncation details.
   */
  4: (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS session_file_event (
        uid TEXT NOT NULL,
        ordinal INTEGER NOT NULL,
        turn INTEGER,
        path TEXT NOT NULL,
        kind TEXT NOT NULL,
        PRIMARY KEY (uid, ordinal)
      );
      CREATE INDEX IF NOT EXISTS session_file_event_uid_idx ON session_file_event(uid);
      CREATE INDEX IF NOT EXISTS session_file_event_path_idx ON session_file_event(path);
      ALTER TABLE session ADD COLUMN file_detail TEXT NOT NULL DEFAULT 'unknown';
      ALTER TABLE session ADD COLUMN file_events_truncated INTEGER NOT NULL DEFAULT 0;
    `)
  },
  /** Backfill passages from retained history without rereading unavailable source transcripts. */
  5: (db) => {
    db.exec(`
      DROP TABLE session_fts;
      CREATE TABLE session_passage (
        rowid INTEGER PRIMARY KEY, uid TEXT NOT NULL,
        title TEXT NOT NULL, prompt TEXT NOT NULL, reply TEXT NOT NULL
      );
      CREATE INDEX session_passage_uid_idx ON session_passage(uid);
      CREATE VIRTUAL TABLE passage_fts USING fts5(
        title, prompt, reply, content='session_passage', content_rowid='rowid', tokenize='porter unicode61'
      );
    `)
    for (const sql of Object.values(PASSAGE_TRIGGER_SQL)) db.exec(sql)
    const turns = db.query('SELECT role, text FROM session_turn WHERE uid = ? ORDER BY ordinal')
    // Keep large text out of the eager read, including on Bun versions without SQLite iterators.
    const ids = db.query('SELECT uid FROM session_text').all() as Array<{ uid: string }>
    const text = db.query('SELECT uid, title, prompts, prose FROM session_text WHERE uid = ?')
    for (const { uid } of ids) {
      const row = text.get(uid) as TextRow & { uid: string }
      const dialogue = turns.all(row.uid) as DialogueTurn[]
      for (const [role, text] of [['user', row.prompts], ['assistant', row.prose]] as const) {
        if (text && dialogue.filter(turn => turn.role === role).map(turn => turn.text).join('\n') !== text) {
          dialogue.push(...legacySearchTurns(role, text))
        }
      }
      writePassages(db, row.uid, row.title ?? '', dialogue)
    }
  },
}

const SESSION_COLUMNS_V1 = [
  'uid', 'client', 'native_id', 'cwd', 'git_branch', 'title', 'started_at', 'ended_at',
  'turns', 'parent_native_id', 'tier', 'origin', 'source_paths', 'fingerprint', 'missing',
  'truncated', 'hydrated',
]

/**
 * The `session` columns each schema version leaves behind, in the order SQLite reports them.
 *
 * A migrated index and a newly created one agree because both walk the same
 * ladder: ADD COLUMN appends, and the create step is the version 1 schema.
 */
const SESSION_COLUMNS: Record<number, string[]> = {
  1: SESSION_COLUMNS_V1,
  2: [...SESSION_COLUMNS_V1, 'degraded'],
  // Version 3 added the `session_turn` table, not a `session` column.
  3: [...SESSION_COLUMNS_V1, 'degraded'],
  4: [...SESSION_COLUMNS_V1, 'degraded', 'file_detail', 'file_events_truncated'],
  5: [...SESSION_COLUMNS_V1, 'degraded', 'file_detail', 'file_events_truncated'],
}

/**
 * Collapses SQL to a comparable form: SQLite keeps a trigger's text as written,
 * so only whitespace and letter case may differ between equivalent definitions.
 */
function normalizedSql(sql: string): string {
  return sql.replace(/\s+/g, ' ').replace(/\s*;\s*$/u, '').trim().toLowerCase()
}

/**
 * Reads the stamped schema version, or 0 for an index that has never been stamped.
 *
 * A value that is not a plain safe integer is a corrupt or foreign stamp rather
 * than a version this build could reason about, so it throws instead of being
 * coerced into one.
 */
function storedSchemaVersion(db: Database): number {
  const hasMeta = db.query(`
    SELECT 1 AS present FROM sqlite_master WHERE type = 'table' AND name = 'meta'
  `).get() !== null
  if (!hasMeta) return 0
  const stored = db.query("SELECT value FROM meta WHERE key = 'schema_version'")
    .get() as { value: string | null } | null
  if (!stored) return 0
  if (stored.value === null || !/^\d+$/.test(stored.value)) {
    throw new Error(`invalid schema version: ${String(stored.value)}`)
  }
  const version = Number(stored.value)
  if (!Number.isSafeInteger(version)) throw new Error(`invalid schema version: ${stored.value}`)
  return version
}

/**
 * Narrows a stamped version to one this build can work with.
 *
 * Unstamped and newer-than-us are both refused here; older but known versions
 * are returned as they are, because the paths that cannot migrate still read
 * them correctly and the paths that can migrate them will.
 */
function supportedVersion(version: number): number {
  if (version < MIN_SCHEMA_VERSION || version > SCHEMA_VERSION) {
    throw new Error(`unsupported schema version: ${version === 0 ? 'missing' : version}`)
  }
  return version
}

/**
 * A schema complaint that also says how to get out of it.
 *
 * There is no repair for an index whose shape does not match its stamp, and the
 * command a user reaches for does not help: `nekyia index --rebuild` reopens the
 * same file and re-runs the same refused validation. The only way out is to
 * remove the file, so the message names it.
 */
function schemaError(reason: string, db: Database): Error {
  const file = db.filename && db.filename !== ':memory:' ? db.filename : 'the index file'
  return new Error(
    `${reason}; this index cannot be repaired, so delete ${file} and run "nekyia index"`
    + ' ("--rebuild" reopens the same file and does not fix it)',
  )
}

/**
 * Represents a session row as read directly from the SQLite database.
 */
interface SessionRow {
  uid: string
  client: string
  native_id: string
  cwd: string | null
  git_branch: string | null
  title: string | null
  started_at: number
  ended_at: number
  turns: number | null
  parent_native_id: string | null
  tier: SessionRef['tier']
  origin: SessionRef['origin']
  source_paths: string
  fingerprint: string
  missing: number
  truncated: number
  /** Absent from a version 1 index, which had no column for it. */
  degraded?: number
}

/**
 * Represents a full-text search document row.
 */
interface TextRow {
  rowid: number
  title: string
  prompts: string
  prose: string
}

/**
 * Reads the stored provenance, degrading to no known source when the column is unreadable.
 *
 * The field is written as a JSON array by this module, but a truncated write or
 * a hand-edited index would otherwise throw a SyntaxError out of every read that
 * maps rows through here, including a search over the whole table.
 */
function parseSourcePaths(value: string): string[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(value)
  } catch {
    return []
  }
  if (!Array.isArray(parsed) || !parsed.every((entry) => typeof entry === 'string')) return []
  return parsed as string[]
}

/**
 * A stored session without its provenance: what a search actually consumes.
 *
 * `sourcePaths` and `fingerprint` exist for discovery and hydration, which
 * resolve a session back to the files it came from. A search reads every row in
 * the index on every keystroke, so it selects the narrower shape rather than
 * parsing complete provenance in JavaScript. SQL projects only the archive
 * capability from the first source path so presentation cannot enable resume.
 *
 * `truncated` and `degraded` are left out for the same reason: nothing a result
 * row renders mentions them, and only the handover, which reads one session at a
 * time through `getRef`, has anything to say about them. Leaving them out also
 * keeps the projection compatible with the columns in a version 1 index, so a
 * search over an index this build has not migrated yet still works.
 */
export type SearchRef = Omit<StoredRef, 'sourcePaths' | 'fingerprint' | 'truncated' | 'degraded'> & {
  /** Derived from the first persisted source path, without materializing provenance in JS. */
  isArchived?: boolean
}

/**
 * One indexed file facet, returned without transcript content.
 *
 * A caller that needs stricter path semantics than substring matching has to see
 * which path matched and which session recorded it, because a relative facet
 * only means something against its own session's working directory.
 */
export interface FileFacet {
  uid: string
  path: string
}

/** One stored file event, without any content the call carried. */
export interface FileEventRow {
  uid: string
  ordinal: number
  turn: number | null
  path: string
  kind: string
}

/**
 * A subset of SessionRow optimized for search performance without JSON or hydration fields.
 */
type SearchRow = Omit<SessionRow, 'source_paths' | 'fingerprint' | 'truncated' | 'degraded'> & { is_archived?: number }

/** The columns `searchRefs` selects, in the order `SearchRow` declares them. */
const SEARCH_COLUMNS = `
  uid, client, native_id, cwd, git_branch, title, started_at, ended_at,
  turns, parent_native_id, tier, origin, missing,
  CASE WHEN json_valid(source_paths)
    THEN COALESCE(substr(json_extract(source_paths, '$[0]'), -10) = '.jsonl.zst', 0)
    ELSE 0 END AS is_archived
`

/** Maps the narrow index row onto the shared session shape, keeping snake_case confined to this module. */
function rowToSearchRef(row: SearchRow): SearchRef {
  return {
    uid: row.uid,
    client: row.client,
    nativeId: row.native_id,
    cwd: row.cwd,
    gitBranch: row.git_branch,
    title: row.title,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    turns: row.turns,
    parentNativeId: row.parent_native_id,
    tier: row.tier,
    origin: row.origin,
    missing: Boolean(row.missing),
    ...(row.is_archived === undefined ? {} : { isArchived: Boolean(row.is_archived) }),
  }
}

/**
 * Maps a raw index row onto the full stored shape, provenance included.
 *
 * `degraded` is absent from a version 1 row, which is read as false: that index
 * recorded no read failures separately from size caps.
 */
export function rowToRef(row: SessionRow): StoredRef {
  return {
    ...rowToSearchRef(row),
    sourcePaths: parseSourcePaths(row.source_paths),
    fingerprint: row.fingerprint,
    truncated: Boolean(row.truncated),
    degraded: Boolean(row.degraded),
  }
}

/** Thrown to a refresh that writes after another one took over. */
export class RefreshTakenOver extends Error {
  /** Says so in words that can be shown as they are. */
  constructor() { super('another refresh of the index took over') }
}

/**
 * Owns the SQLite index: schema, migrations, and every read and write.
 *
 * Metadata and search facets are committed together per session, so a
 * half-hydrated session is never visible to a query.
 */
export class IndexDb {
  /** Identifies the refresh that writes through this connection; null when none does. */
  private refreshId: string | null = null
  /**
   * Wraps an open bun:sqlite database handle.
   */
  private constructor(private readonly db: Database) {}

  /**
   * Asserts the database path points to a file within a safe, accessible directory.
   */
  private static validatePath(path: string, create: boolean): void {
    if (path === ':memory:') return
    const parent = dirname(path)
    if (create) mkdirSync(parent, { recursive: true })
    // This closes the ordinary final-component symlink case. A hostile actor
    // with write access to the parent can still swap it after lstat and before
    // SQLite opens the path; fully eliminating that TOCTOU needs fd-relative
    // database opening, which bun:sqlite does not expose.
    const parentInfo = lstatSync(parent)
    if (!parentInfo.isDirectory() || parentInfo.isSymbolicLink()) {
      throw new Error('database parent is not a safe directory')
    }
    try {
      const info = lstatSync(path)
      if (!info.isFile() || info.isSymbolicLink()) {
        throw new Error('database path is not a regular file')
      }
    } catch (error) {
      const missing = typeof error === 'object' && error !== null
        && 'code' in error && error.code === 'ENOENT'
      if (!missing || !create) throw error
    }
  }

  /**
   * Connects to a SQLite index at the given path, initializing it if requested and absent.
   */
  static open(path: string, create = true): IndexDb {
    IndexDb.validatePath(path, create)

    const db = new Database(path, { readwrite: true, create })
    try {
      db.exec(`PRAGMA busy_timeout=${BUSY_TIMEOUT_MS}`)
      db.exec('PRAGMA journal_mode=WAL')
      db.exec('PRAGMA synchronous=NORMAL')

      // An existing index below the current version is checked against the shape
      // its own stamp promises before any step touches it. A step that reads a
      // table the file should have but does not would otherwise fail with a raw
      // SQL error, not the delete-and-reindex message `schemaError` gives.
      // A fresh file (stamp 0) has nothing to check yet: the ladder creates it.
      const stamped = storedSchemaVersion(db)
      if (stamped >= MIN_SCHEMA_VERSION && stamped < SCHEMA_VERSION) IndexDb.validateExistingSchema(db)
      // An index is stamped in the same transaction that creates its tables, so
      // an unstamped file that already has tables is not one of ours, or is one
      // this build cannot vouch for. Migrating it would write Nekyia's schema into
      // someone else's database before anything refused it.
      if (stamped === 0 && db.query("SELECT 1 AS present FROM sqlite_master WHERE type = 'table' LIMIT 1").get()) {
        // Not `schemaError`: its advice is to delete the file, which is the wrong
        // thing to tell anyone about a database that may belong to something else.
        throw new Error(`not a Nekyia index: ${db.filename || 'the file'} has tables but no schema version, so it was left untouched`)
      }

      const index = new IndexDb(db)
      index.migrate()
      // `migrate` trusts the stamp and runs only the steps above it, so a file
      // whose stamp disagrees with its actual shape comes out of the ladder
      // stamped current and still missing something. Validating afterwards turns
      // that into an error the user can act on instead of an index that lies.
      IndexDb.validateExistingSchema(db)
      return index
    } catch (error) {
      db.close()
      throw error
    }
  }

  /**
   * Checks that a file really is a Nekyia index at a version this build reads.
   *
   * The column list, and the set of tables, are the ones that version leaves
   * behind rather than the newest ones, so an index a migrating command has not
   * reached yet is recognised instead of being rejected as foreign. Returns the
   * version it validated against.
   */
  private static validateExistingSchema(db: Database): number {
    const version = supportedVersion(storedSchemaVersion(db))

    const expected: Record<string, string[]> = {
      meta: ['key', 'value'],
      session: SESSION_COLUMNS[version]!,
      session_text: ['rowid', 'uid', 'title', 'prompts', 'prose'],
      session_file: ['uid', 'path'],
    }
    if (version < 5) expected.session_fts = ['title', 'prompts', 'prose']
    if (version >= TURN_SCHEMA_VERSION) {
      expected.session_turn = ['uid', 'ordinal', 'role', 'text']
    }
    if (version >= FILE_EVENT_SCHEMA_VERSION) {
      expected.session_file_event = ['uid', 'ordinal', 'turn', 'path', 'kind']
    }
    if (version >= 5) {
      expected.session_passage = ['rowid', 'uid', 'title', 'prompt', 'reply']
      expected.passage_fts = ['title', 'prompt', 'reply']
    }
    for (const [table, columns] of Object.entries(expected)) {
      const object = db.query(
        "SELECT type FROM sqlite_master WHERE name = ? AND type = 'table'",
      ).get(table) as { type: string } | null
      if (!object) throw schemaError(`index schema table is missing: ${table}`, db)
      // Table names are internal constants, never caller input.
      const found = db.query(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>
      if (found.map((row) => row.name).join('\0') !== columns.join('\0')) {
        throw schemaError(`index schema columns do not match: ${table}`, db)
      }
    }
    const table = version < 5 ? 'session_fts' : 'passage_fts'
    const content = version < 5 ? 'session_text' : 'session_passage'
    const fts = db.query('SELECT sql FROM sqlite_master WHERE name = ?').get(table) as { sql: string | null } | null
    const ftsSql = fts?.sql?.replace(/\s+/g, ' ').toLowerCase() ?? ''
    if (!ftsSql.startsWith(`create virtual table ${table} using fts5(`)
      || !ftsSql.includes(`content='${content}'`)
      || !ftsSql.includes("content_rowid='rowid'")) {
      throw schemaError('index search schema does not match', db)
    }
    if (version >= 5) {
      // Passages reach `passage_fts` only through these triggers. Without one,
      // writes still commit while search silently stops seeing new or removed
      // text, so a missing trigger is as fatal as a missing table.
      for (const [trigger, expected] of Object.entries(PASSAGE_TRIGGER_SQL)) {
        const found = db.query(
          "SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = ?",
        ).get(trigger) as { sql: string | null } | null
        if (!found) throw schemaError(`index search trigger is missing: ${trigger}`, db)
        if (normalizedSql(found.sql ?? '') !== normalizedSql(expected)) {
          throw schemaError(`index search trigger does not match: ${trigger}`, db)
        }
      }
    }
    return version
  }

  /**
   * Opens a validated existing Nekyia index for mutation without migration or PRAGMA writes.
   *
   * An index stamped at an older supported version is opened at that version:
   * `forget` and `prune` only delete rows, so neither has a reason to force a
   * schema upgrade onto a file the user asked it to remove something from.
   */
  static openExistingWritable(path: string): IndexDb {
    if (path === ':memory:') throw new Error('existing in-memory index is unsupported')
    IndexDb.validatePath(path, false)
    // A read-only preflight ensures foreign/newer files are never opened by a
    // writable SQLite connection at all.
    const inspection = new Database(path, { readonly: true, strict: true })
    try {
      // A connection-level setting, not a write to the file, so it is safe on a
      // foreign database and on a read-only handle.
      inspection.exec(`PRAGMA busy_timeout=${BUSY_TIMEOUT_MS}`)
      IndexDb.validateExistingSchema(inspection)
    } finally {
      inspection.close()
    }
    IndexDb.validatePath(path, false)
    const db = new Database(path, { readwrite: true, create: false, strict: true })
    try {
      db.exec(`PRAGMA busy_timeout=${BUSY_TIMEOUT_MS}`)
      IndexDb.validateExistingSchema(db)
      return new IndexDb(db)
    } catch (error) {
      db.close()
      throw error
    }
  }

  /** Whether this version of Nekyia would convert the index before writing to it. */
  static isOutdated(path: string): boolean {
    const db = IndexDb.openReadonly(path)
    try { return db.schemaVersion() < SCHEMA_VERSION } finally { db.close() }
  }

  /** Opens an existing index without creating, migrating, journalling, or writing it. */
  static openReadonly(path: string): IndexDb {
    if (path === ':memory:') throw new Error('readonly in-memory index is unsupported')
    IndexDb.validatePath(path, false)
    const db = new Database(path, { readonly: true, strict: true })
    try {
      db.exec(`PRAGMA busy_timeout=${BUSY_TIMEOUT_MS}`)
      const hasMeta = db.query(`
        SELECT 1 AS present FROM sqlite_master WHERE type = 'table' AND name = 'meta'
      `).get() !== null
      if (!hasMeta) throw new Error('index schema metadata is missing')
      // A readonly handle cannot migrate, so an older index it can still read is
      // opened as it is: refusing would take `doctor` and `last` away from a user
      // whose index simply has not been through a writing command yet.
      supportedVersion(storedSchemaVersion(db))
      return new IndexDb(db)
    } catch (error) {
      db.close()
      throw error
    }
  }

  /**
   * Brings the open index up to SCHEMA_VERSION one version at a time.
   *
   * Every step commits with its own version stamp, so a crash between steps
   * leaves a consistent index that the next run resumes from.
   */
  private migrate(): void {
    let version = storedSchemaVersion(this.db)
    if (version > SCHEMA_VERSION) throw new Error(`unsupported schema version: ${version}`)

    while (version < SCHEMA_VERSION) {
      const next = version + 1
      const step = MIGRATIONS[next]
      if (!step) throw new Error(`no migration to schema version: ${next}`)
      this.db.transaction(() => {
        step(this.db)
        this.db.query('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)')
          .run('schema_version', String(next))
      })()
      version = next
    }
  }

  /**
   * Upserts a session's metadata row into the `session` table without managing transactions.
   */
  private writeRef(ref: SessionRef): void {
    this.db.query(`
      INSERT INTO session (
        uid, client, native_id, cwd, git_branch, title, started_at, ended_at,
        turns, parent_native_id, tier, origin, source_paths, fingerprint, missing
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
      ON CONFLICT(uid) DO UPDATE SET
        cwd = excluded.cwd,
        git_branch = excluded.git_branch,
        title = excluded.title,
        started_at = excluded.started_at,
        ended_at = excluded.ended_at,
        turns = excluded.turns,
        parent_native_id = excluded.parent_native_id,
        tier = excluded.tier,
        origin = excluded.origin,
        source_paths = excluded.source_paths,
        fingerprint = excluded.fingerprint,
        missing = 0
    `).run(
      ref.uid,
      ref.client,
      ref.nativeId,
      ref.cwd,
      ref.gitBranch,
      ref.title,
      ref.startedAt,
      ref.endedAt,
      ref.turns,
      ref.parentNativeId,
      ref.tier,
      ref.origin,
      JSON.stringify(ref.sourcePaths),
      ref.fingerprint,
    )
  }

  /**
   * Indexes a session's metadata, adding a new row or updating an existing one.
   */
  upsertRef(ref: SessionRef): void {
    this.writeRef(ref)
  }

  /**
   * Records that an already indexed session now exists only as an archive,
   * without touching its document or fingerprint.
   *
   * For a session whose new archive could not be read: the previous document is
   * still the best search copy, and the old fingerprint is what makes the next
   * scan retry. But the old plain source path would keep offering a native
   * resume that cannot open an archive, so the source and tier move now.
   */
  recordArchivedSource(ref: SessionRef): void {
    this.write(() => {
      this.db.query('UPDATE session SET source_paths = ?, tier = ? WHERE uid = ?')
        .run(JSON.stringify(ref.sourcePaths), ref.tier, ref.uid)
    })
  }

  /**
   * Drops old document contents and reconstructs full-text search entries, turns, and file events.
   */
  private writeDoc(doc: SessionDoc): void {
    this.db.query('DELETE FROM session_text WHERE uid = ?').run(doc.ref.uid)

    const title = doc.ref.title ?? ''
    const prompts = doc.prompts.join('\n')
    const prose = doc.prose.join('\n')
    this.db.query(
      'INSERT INTO session_text (uid, title, prompts, prose) VALUES (?, ?, ?, ?)',
    ).run(doc.ref.uid, title, prompts, prose)

    this.db.query('DELETE FROM session_file WHERE uid = ?').run(doc.ref.uid)
    const insertFile = this.db.query('INSERT INTO session_file (uid, path) VALUES (?, ?)')
    for (const path of new Set(doc.files)) insertFile.run(doc.ref.uid, path)

    writePassages(this.db, doc.ref.uid, title, [
      ...doc.dialogue ?? [],
      ...doc.prompts.map(text => ({ role: 'user' as const, text })),
      ...doc.prose.map(text => ({ role: 'assistant' as const, text })),
    ])
    this.writeTurns(doc.ref.uid, doc.dialogue)
    this.writeFileEvents(doc)

    this.db.query('UPDATE session SET hydrated = 1, truncated = ?, degraded = ? WHERE uid = ?')
      .run(doc.truncated ? 1 : 0, doc.degraded ? 1 : 0, doc.ref.uid)
  }

  /**
   * Replaces a session's ordered turns, renumbering them from zero.
   *
   * A reader that cannot order its turns passes nothing, which still clears
   * whatever an earlier hydration left behind: a stale ordering would be read
   * as this session's history. Turns are validated here rather than trusted,
   * because a manifest-described format decides what a role is.
   *
   * Only writers reach this, and every writing path opens through `open`, which
   * migrates. The table therefore always exists by the time this runs.
   */
  private writeTurns(uid: string, dialogue: DialogueTurn[] | undefined): void {
    this.db.query('DELETE FROM session_turn WHERE uid = ?').run(uid)
    if (!Array.isArray(dialogue) || dialogue.length === 0) return
    const insertTurn = this.db.query(
      'INSERT INTO session_turn (uid, ordinal, role, text) VALUES (?, ?, ?, ?)',
    )
    let ordinal = 0
    for (const turn of dialogue) {
      if (!turn) continue
      if (turn.role !== 'user' && turn.role !== 'assistant') continue
      if (typeof turn.text !== 'string' || turn.text.length === 0) continue
      insertTurn.run(uid, ordinal++, turn.role, turn.text)
    }
  }

  /**
   * Replaces a session's file events, renumbering them from zero.
   *
   * The ordinal is assigned here rather than trusted from the reader, so
   * density is guaranteed in one place. A reader that passes nothing still
   * clears what an earlier hydration left behind: a stale log would be read as
   * this session's history. Kinds are validated rather than trusted, because a
   * manifest-described format decides what a tool is.
   *
   * Only writers reach this, and every writing path opens through `open`, which
   * migrates, so the table always exists by the time this runs.
   */
  private writeFileEvents(doc: SessionDoc): void {
    const uid = doc.ref.uid
    this.db.query('DELETE FROM session_file_event WHERE uid = ?').run(uid)
    const insert = this.db.query(
      'INSERT INTO session_file_event (uid, ordinal, turn, path, kind) VALUES (?, ?, ?, ?, ?)',
    )
    let ordinal = 0
    for (const event of doc.fileEvents ?? []) {
      if (!event || typeof event.path !== 'string' || event.path.length === 0) continue
      if (!FILE_EVENT_KINDS.has(event.kind)) continue
      const turn = typeof event.turn === 'number' && Number.isSafeInteger(event.turn)
        && event.turn >= 0
        ? event.turn
        : null
      insert.run(uid, ordinal++, turn, event.path, event.kind)
    }
    this.db.query(
      'UPDATE session SET file_detail = ?, file_events_truncated = ? WHERE uid = ?',
    ).run(
      doc.fileDetail === 'ordered' ? 'ordered' : 'paths',
      doc.fileEventsTruncated ? 1 : 0,
      uid,
    )
  }

  /**
   * Persists a session's full text, turns, and file events inside a transaction.
   */
  upsertDoc(doc: SessionDoc): void {
    this.db.transaction((value: SessionDoc) => {
      this.writeDoc(value)
    })(doc)
  }

  /** Persists discovery metadata and hydrated facets as one retry-safe transaction. */
  upsertHydrated(doc: SessionDoc): void {
    this.write(() => {
      this.writeRef(doc.ref)
      this.writeDoc(doc)
    })
  }

  /**
   * Every indexed session in the shape a search consumes.
   *
   * The provenance columns are left out of the SELECT as well as the mapping,
   * so a search over the whole table never reads or parses them.
   */
  searchRefs(): SearchRef[] {
    // Column list is an internal constant, never caller input.
    const rows = this.db.query(`SELECT ${SEARCH_COLUMNS} FROM session`).all() as SearchRow[]
    return rows.map(rowToSearchRef)
  }

  /**
   * Retrieves a single session's metadata by its UID, or null if it is not indexed.
   */
  getRef(uid: string): StoredRef | null {
    const row = this.db.query('SELECT * FROM session WHERE uid = ?').get(uid) as SessionRow | null
    return row ? rowToRef(row) : null
  }

  /**
   * Sessions whose uid or native id starts with this text, newest first.
   *
   * The text counts literally, so `%` and `_` are no wildcards. Without a colon
   * only native ids are compared: the start of a client's name is no session.
   * With one it can be either, because a native id may contain a colon too.
   */
  uidsStartingWith(text: string): string[] {
    for (const collation of ['BINARY', 'NOCASE']) {
      const rows = this.db.query(`
        SELECT uid FROM session WHERE substr(native_id, 1, length(?1)) = ?1 COLLATE ${collation}
          OR (instr(?1, ':') > 0 AND substr(uid, 1, length(?1)) = ?1 COLLATE ${collation})
        ORDER BY ended_at DESC, uid
      `).all(text) as Array<{ uid: string }>
      if (rows.length) return rows.map((row) => row.uid)
    }
    return []
  }

  /**
   * What this build extracted a client's sessions with, as it last recorded it.
   *
   * Kept per client rather than per session because that is the granularity the
   * inputs actually have: every session of one client is read under the same
   * manifest and the same size cap, so a column on `session` would hold the
   * same value in every row. `meta` already stores exactly this shape.
   */
  getExtraction(client: string): string | null {
    const row = this.db.query('SELECT value FROM meta WHERE key = ?')
      .get(`extraction:${client}`) as { value: string } | null
    return row?.value ?? null
  }

  /**
   * Records what a client's sessions have now been extracted with.
   *
   * Written only once the sessions it covers are actually stored, since the
   * value is a claim that the index matches it.
   */
  setExtraction(client: string, fingerprint: string): void {
    this.write(() => { this.setMeta(`extraction:${client}`, fingerprint) })
  }

  /**
   * Marks every session of a client to be read again under new rules.
   *
   * The rules are recorded here, before the reading: each session that is
   * stored takes its own mark away, so a run that stops halfway leaves exactly
   * the rest to be read.
   */
  restate(client: string, fingerprint: string): void {
    this.write(() => {
      this.db.query("UPDATE session SET fingerprint = '' WHERE client = ?").run(client)
      this.setExtraction(client, fingerprint)
    })
  }

  /**
   * Announces a refresh. From here on this connection writes only until another
   * refresh announces itself: that one read the configuration later, so what an
   * older one still has in hand may no longer be wanted.
   */
  beginRefresh(): void {
    const id = crypto.randomUUID()
    this.setMeta('refresh_running', id)
    this.refreshId = id
  }

  /** Ends the refresh and records when; until then the index counts as unfinished. */
  finishRefresh(time: number): void {
    this.write(() => {
      this.setRefreshedAt(time)
      this.db.query("DELETE FROM meta WHERE key = 'refresh_running'").run()
    })
    this.refreshId = null
  }

  /** Whether the last refresh of this index has not come to its end, or is still going. */
  static unfinished(path: string): boolean {
    const db = IndexDb.openReadonly(path)
    try { return db.getMeta('refresh_running') !== null } finally { db.close() }
  }

  /** Writes as a whole, or throws when another refresh has taken over from this one. */
  private write(change: () => void): void {
    this.db.transaction(() => {
      if (this.refreshId !== null && this.getMeta('refresh_running') !== this.refreshId) throw new RefreshTakenOver()
      change()
      // Locked before the check, so nobody can take over between it and the change.
    }).immediate()
  }

  /** Reads one value the index keeps about itself. */
  private getMeta(key: string): string | null {
    const row = this.db.query('SELECT value FROM meta WHERE key = ?').get(key) as { value: string | null } | null
    return row?.value ?? null
  }

  /** Records one value the index keeps about itself. */
  private setMeta(key: string, value: string): void {
    this.db.query('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(key, value)
  }

  /** Records that a refresh was finished, which writing sessions alone does not tell. */
  setRefreshedAt(time: number): void {
    this.setMeta('refreshed_at', String(time))
  }

  /** When a refresh of this index was last finished: 0 for never, null when an older version wrote the index. */
  static refreshedAt(path: string): number | null {
    const db = IndexDb.openReadonly(path)
    try { return db.refreshedAt() } finally { db.close() }
  }

  /** The same for an index that is already open. */
  refreshedAt(): number | null {
    const time = Number(this.getMeta('refreshed_at') ?? NaN)
    return Number.isFinite(time) && time >= 0 ? time : null
  }

  /**
   * Returns a map of all indexed session UIDs to their source file fingerprints.
   */
  getFingerprints(): Map<string, string> {
    const rows = this.db.query('SELECT uid, fingerprint FROM session').all() as Array<{
      uid: string
      fingerprint: string
    }>
    return new Map(rows.map((row) => [row.uid, row.fingerprint]))
  }

  /**
   * The directory every indexed session recorded, whatever became of its source.
   *
   * Retention has to be decided on what the index holds, not only on what a
   * scan could still find: a session whose transcript has been deleted is never
   * rediscovered, so an exclusion added afterwards would never be tested
   * against it. Two columns, over a table the scan already reads in full.
   */
  storedDirectories(): Array<{ uid: string; cwd: string | null }> {
    return this.db.query('SELECT uid, cwd FROM session').all() as Array<{
      uid: string
      cwd: string | null
    }>
  }

  /**
   * Returns a set of all session UIDs currently marked as missing.
   */
  getMissingUids(): Set<string> {
    const rows = this.db.query('SELECT uid FROM session WHERE missing = 1').all() as Array<{
      uid: string
    }>
    return new Set(rows.map((row) => row.uid))
  }

  /**
   * Every client the index actually holds sessions for, in a stable order.
   *
   * The picker cycles through these rather than through the clients this build
   * knows how to read, so stepping the filter never lands on one that can only
   * ever come back empty. Sorted so the cycle is the same on every run.
   */
  indexedClients(): string[] {
    const rows = this.db.query('SELECT DISTINCT client FROM session ORDER BY client')
      .all() as Array<{ client: string }>
    return rows.map((row) => row.client)
  }

  /**
   * Retrieves all session UIDs in the index, sorted alphabetically.
   */
  allUids(): string[] {
    const rows = this.db.query('SELECT uid FROM session ORDER BY uid').all() as Array<{ uid: string }>
    return rows.map((row) => row.uid)
  }

  /**
   * Performs a full-text search across all indexed sessions and returns matches ordered by relevance score.
   */
  ftsSearch(query: string): FtsHit[] {
    if (this.schemaVersion() < 5) {
      return this.db.query(`
        SELECT st.uid, -bm25(session_fts, 8.0, 4.0, 1.0) AS score
        FROM session_fts JOIN session_text AS st ON st.rowid = session_fts.rowid
        WHERE session_fts MATCH ? ORDER BY score DESC
      `).all(query) as FtsHit[]
    }
    // bm25 must be evaluated before grouping: FTS5 auxiliary functions cannot
    // run in an aggregate context. Best passage avoids rewarding transcript length.
    const hits = this.db.query(`
      WITH hits AS MATERIALIZED (
        SELECT p.uid, -bm25(passage_fts, 8.0, 4.0, 1.0) AS score
        FROM passage_fts JOIN session_passage p ON p.rowid = passage_fts.rowid
        WHERE passage_fts MATCH ?
      ) SELECT uid, max(score) AS score FROM hits GROUP BY uid
    `).all(query) as FtsHit[]
    const best = new Map(hits.map(hit => [hit.uid, hit.score]))
    const units = query.match(/"[^"]+"\*?/gu) ?? []
    if (units.length > 1) {
      // A lower-ranked fallback preserves queries distributed over several
      // turns. Intersect searchable terms, never the unfiltered original text.
      let eligible: Set<string> | null = null
      for (const unit of units) {
        const matches = this.db.query(`
          SELECT DISTINCT p.uid FROM passage_fts
          JOIN session_passage p ON p.rowid = passage_fts.rowid WHERE passage_fts MATCH ?
        `).all(unit) as Array<{ uid: string }>
        const matched = new Set(matches.map(row => row.uid).filter(uid => !best.has(uid)))
        if (eligible === null) eligible = matched
        else for (const uid of eligible as Set<string>) if (!matched.has(uid)) eligible.delete(uid)
        if (!eligible.size) break
      }
      const floor = best.size ? [...best.values()].reduce((a, b) => Math.min(a, b)) : 1
      for (const uid of eligible ?? []) best.set(uid, floor * 0.1)
    }
    return [...best].map(([uid, score]) => ({ uid, score })).sort((a, b) => b.score - a.score)
  }

  /** Native selected-row excerpts: token and text budgets are independent. */
  matchSnippets(uid: string, expression: string, start: string, end: string, ellipsis: string): string[] | null {
    try {
      if (this.schemaVersion() >= 5) {
        const passage = this.db.query(`
          SELECT substr(snippet(passage_fts, 0, ?, ?, ?, 32), 1, 8193) AS title,
            substr(snippet(passage_fts, 1, ?, ?, ?, 32), 1, 8193) AS prompt,
            substr(snippet(passage_fts, 2, ?, ?, ?, 32), 1, 8193) AS reply
          FROM passage_fts JOIN session_passage p ON p.rowid = passage_fts.rowid
          WHERE p.uid = ? AND passage_fts MATCH ?
          ORDER BY bm25(passage_fts, 8.0, 4.0, 1.0) LIMIT 1
        `).get(start, end, ellipsis, start, end, ellipsis, start, end, ellipsis, uid, expression) as
          { title: string; prompt: string; reply: string } | null
        if (passage) return [passage.title, passage.prompt, passage.reply]
        const units = expression.match(/"[^"]+"\*?/gu) ?? []
        if (units.length > 1) {
          for (const unit of units) {
            const excerpt = this.matchSnippets(uid, unit, start, end, ellipsis)
            if (excerpt) return excerpt
          }
        }
        return null
      }
      const row = this.db.query(`
        SELECT substr(snippet(session_fts, 0, ?, ?, ?, 32), 1, 8193) AS title,
          substr(snippet(session_fts, 1, ?, ?, ?, 32), 1, 8193) AS prompt,
          substr(snippet(session_fts, 2, ?, ?, ?, 32), 1, 8193) AS reply
        FROM session_fts JOIN session_text AS st ON st.rowid = session_fts.rowid
        WHERE st.uid = ? AND session_fts MATCH ? LIMIT 1
      `).get(start, end, ellipsis, start, end, ellipsis, start, end, ellipsis, uid, expression) as
        { title: string; prompt: string; reply: string } | null
      return row ? [row.title ?? '', row.prompt ?? '', row.reply ?? ''] : null
    } catch { return null }
  }

  /** Bounded forward history, retaining the real database ordinals. */
  retainedTurns(uid: string, maxBytes = 1_048_576, maxTurns = 4096): {
    turns: Array<{ ordinal: number; role: string; text: string }>; capped: boolean
  } {
    if (this.schemaVersion() < TURN_SCHEMA_VERSION) return { turns: [], capped: false }
    const stats = this.db.query(`
      SELECT COUNT(*) AS count, COALESCE(SUM(length(CAST(text AS BLOB))), 0) AS bytes
      FROM session_turn WHERE uid = ? AND role IN ('user', 'assistant')
    `).get(uid) as { count: number; bytes: number }
    const turns = this.db.query(`
      WITH ordered AS (
        SELECT ordinal, role, text,
          COALESCE(SUM(length(CAST(text AS BLOB))) OVER (
            ORDER BY ordinal ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
          ), 0) AS before_bytes
        FROM session_turn WHERE uid = ? AND role IN ('user', 'assistant')
      )
      SELECT ordinal, role,
        CAST(substr(CAST(text AS BLOB), 1, max(0, ? - before_bytes)) AS TEXT) AS text
      FROM ordered WHERE before_bytes < ? ORDER BY ordinal LIMIT ?
    `).all(uid, maxBytes, maxBytes, maxTurns) as Array<{ ordinal: number; role: string; text: string }>
    return { turns, capped: stats.count > maxTurns || stats.bytes > maxBytes }
  }

  /** Fetch each latest retained role independently from the reverse ordinal index. */
  latestTurn(uid: string, role: 'user' | 'assistant', maxBytes = 65_536, upTo = Number.MAX_SAFE_INTEGER): { text: string; capped: boolean } | null {
    if (this.schemaVersion() < TURN_SCHEMA_VERSION) return null
    const row = this.db.query(`
      SELECT CAST(substr(CAST(text AS BLOB), 1, ?) AS TEXT) AS text,
        length(CAST(text AS BLOB)) > ? AS capped
      FROM session_turn WHERE uid = ? AND role = ? AND ordinal <= ? ORDER BY ordinal DESC LIMIT 1
    `).get(maxBytes, maxBytes, uid, role, upTo) as { text: string; capped: number } | null
    return row ? { text: row.text, capped: Boolean(row.capped) } : null
  }

  /** Legacy grouped facets with fixed text caps, never a claim of turn ordering. */
  groupedText(uid: string, maxBytes = 65_536): { prompts: string | null; prose: string | null } | null {
    return this.db.query(`
      SELECT CAST(substr(CAST(prompts AS BLOB), 1, ?) AS TEXT) AS prompts,
        CAST(substr(CAST(prose AS BLOB), 1, ?) AS TEXT) AS prose
      FROM session_text WHERE uid = ?
    `).get(maxBytes, maxBytes, uid) as { prompts: string | null; prose: string | null } | null
  }

  /** A bounded lower-bound count instead of materializing every path. */
  boundedFileCount(uid: string, limit = 500): { count: number; capped: boolean } {
    const row = this.db.query(`
      SELECT COUNT(*) AS count FROM (
        SELECT 1 FROM session_file WHERE uid = ? LIMIT ?
      )
    `).get(uid, limit + 1) as { count: number }
    return { count: Math.min(row.count, limit), capped: row.count > limit }
  }

  /**
   * Finds all session UIDs that touched a file whose path contains the given substring fragment.
   */
  uidsTouchingFile(fragment: string): string[] {
    const literal = fragment.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_')
    const rows = this.db.query(`
      SELECT DISTINCT uid FROM session_file WHERE path LIKE ? ESCAPE '\\' ORDER BY uid
    `).all(`%${literal}%`) as Array<{ uid: string }>
    return rows.map((row) => row.uid)
  }

  /**
   * Candidate facets for callers that need stricter path semantics than substring search.
   *
   * The fragment is only a prefilter: it narrows the table down using the same
   * indexed `path` column `uidsTouchingFile` uses, and the caller decides what
   * actually matches once it can resolve each facet against its session.
   */
  fileFacetsContaining(fragment: string): FileFacet[] {
    const literal = fragment.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_')
    return this.db.query(`
      SELECT uid, path FROM session_file
      WHERE path LIKE ? ESCAPE '\\'
      ORDER BY uid, path COLLATE BINARY
    `).all(`%${literal}%`) as FileFacet[]
  }

  /** Bounded legacy/path-only reader fallback, retaining a cap caveat. */
  filePathsForUid(uid: string, limit = 500): { paths: string[]; capped: boolean } {
    const rowLimit = Math.max(1, Math.min(500, Number.isFinite(limit) ? Math.floor(limit) : 500))
    const rows = this.db.query(`
      SELECT substr(path, 1, 2048) AS path FROM session_file
      WHERE uid = ? ORDER BY path COLLATE BINARY LIMIT ?
    `).all(uid, rowLimit + 1) as Array<{ path: string }>
    return { paths: rows.slice(0, rowLimit).map(row => row.path), capped: rows.length > rowLimit }
  }

  /**
   * What became of each file in one session, decided over every stored
   * operation: a file is edited when any of them changed it, whatever else
   * happened to it. The counts are exact; only the list of files is limited.
   */
  fileSummaryForUid(uid: string, limit = 200): {
    files: Array<{ path: string; state: FileState }>; edited: number; read: number; unknown: number
  } {
    const events = this.schemaVersion() >= FILE_EVENT_SCHEMA_VERSION
      ? `SELECT path, CASE WHEN kind IN ('write', 'edit', 'delete', 'move') THEN 2 WHEN kind = 'read' THEN 1 ELSE 0 END AS weight
         FROM session_file_event WHERE uid = ?1 UNION ALL`
      : ''
    const rows = this.db.query(`
      WITH operation AS (${events} SELECT path, 0 AS weight FROM session_file WHERE uid = ?1),
      file AS (SELECT path, MAX(weight) AS weight FROM operation GROUP BY path)
      SELECT substr(path, 1, 2048) AS path, weight,
        SUM(weight = 2) OVER () AS edited, SUM(weight = 1) OVER () AS read, SUM(weight = 0) OVER () AS unknown
      FROM file ORDER BY weight DESC, path COLLATE BINARY LIMIT ?2
    `).all(uid, Math.max(1, Math.floor(limit))) as Array<{ path: string; weight: number; edited: number; read: number; unknown: number }>
    const states: FileState[] = ['unknown', 'read', 'edited']
    return {
      files: rows.map(row => ({ path: row.path, state: states[row.weight]! })),
      edited: rows[0]?.edited ?? 0, read: rows[0]?.read ?? 0, unknown: rows[0]?.unknown ?? 0,
    }
  }

  /** The newest turns with the start of their text, oldest first. */
  recentTurns(uid: string, limit = 120): Array<{ ordinal: number; role: string; size: number; text: string }> {
    if (this.schemaVersion() < TURN_SCHEMA_VERSION) return []
    return (this.db.query(`
      SELECT ordinal, role, length(text) AS size, substr(text, 1, 9000) AS text FROM session_turn
      WHERE uid = ? AND role IN ('user', 'assistant') ORDER BY ordinal DESC LIMIT ?
    `).all(uid, Math.max(1, Math.floor(limit))) as Array<{ ordinal: number; role: string; size: number; text: string }>).reverse()
  }

  /** What the figures of these sessions are counted from: turns in order, and the files each one changed. */
  figureFacts(uids: readonly string[]): {
    turns: Map<string, Array<{ role: string; size: number; text: string }>>
    recorded: Set<string>
    edited: Map<string, string[]>
  } {
    const turns = new Map<string, Array<{ role: string; size: number; text: string }>>()
    const edited = new Map<string, string[]>()
    const recorded = new Set<string>()
    const list = JSON.stringify(uids)
    if (this.schemaVersion() >= TURN_SCHEMA_VERSION) {
      for (const { uid, ...turn } of this.db.query(`
        SELECT uid, role, length(text) AS size, CASE role WHEN 'user' THEN substr(text, 1, 4096) ELSE '' END AS text
        FROM session_turn WHERE uid IN (SELECT value FROM json_each(?)) AND role IN ('user', 'assistant') ORDER BY uid, ordinal
      `).all(list) as Array<{ uid: string; role: string; size: number; text: string }>) {
        const known = turns.get(uid)
        if (known) known.push(turn)
        else turns.set(uid, [turn])
      }
    }
    for (const [uid, { detail }] of this.fileDetailsFor([...uids])) if (detail === 'ordered') recorded.add(uid)
    if (recorded.size) {
      for (const { uid, path } of this.db.query(`
        SELECT DISTINCT uid, path FROM session_file_event
        WHERE uid IN (SELECT value FROM json_each(?)) AND kind NOT IN ('read', 'unknown')
      `).all(JSON.stringify([...recorded])) as Array<{ uid: string; path: string }>) {
        const known = edited.get(uid)
        if (known) known.push(path)
        else edited.set(uid, [path])
      }
    }
    return { turns, recorded, edited }
  }

  /** A session's newest turns, oldest first: the start of what was asked, and of a reply only its size. */
  askedTurns(uid: string, limit = 20_000): Array<{ ordinal: number; role: string; size: number; text: string }> {
    if (this.schemaVersion() < TURN_SCHEMA_VERSION) return []
    return (this.db.query(`
      SELECT ordinal, role, length(text) AS size, CASE role WHEN 'user' THEN substr(text, 1, 4096) ELSE '' END AS text FROM session_turn
      WHERE uid = ? AND role IN ('user', 'assistant') ORDER BY ordinal DESC LIMIT ?
    `).all(uid, Math.max(1, Math.floor(limit))) as Array<{ ordinal: number; role: string; size: number; text: string }>).reverse()
  }

  /** One session's recorded file facets, as stored. */
  fileFacetsForUid(uid: string): string[] {
    const rows = this.db.query(`
      SELECT path FROM session_file WHERE uid = ? ORDER BY path COLLATE BINARY
    `).all(uid) as Array<{ path: string }>
    return rows.map((row) => row.path)
  }

  /**
   * Sessions holding a path that already starts with this absolute prefix.
   *
   * Asked as a half-open range rather than a prefix `LIKE`, because both are
   * prefix matches but only one is index-served: SQLite turns `LIKE` into an
   * index range only when the column collation matches `case_sensitive_like`,
   * which by default it does not, so the `LIKE` form scanned both tables and
   * over-matched case besides. `'0'` is the character after `'/'`, so the range
   * ends exactly where the directory does. A prefix that already ends in a
   * slash names a root, and must not grow a second one.
   *
   * It is only half of a directory's candidates: a session that named its files
   * relatively is found by its own working directory instead.
   */
  uidsUnderPrefix(prefix: string): string[] {
    const low = prefix.endsWith('/') ? prefix : `${prefix}/`
    const high = `${low.slice(0, -1)}0`
    const events = this.schemaVersion() >= FILE_EVENT_SCHEMA_VERSION
      ? this.db.query(
        'SELECT DISTINCT uid FROM session_file_event WHERE path >= ? AND path < ?',
      ).all(low, high) as Array<{ uid: string }>
      : []
    const files = this.db.query(
      'SELECT DISTINCT uid FROM session_file WHERE path >= ? AND path < ?',
    ).all(low, high) as Array<{ uid: string }>
    return [...new Set([...events, ...files].map((row) => row.uid))].sort()
  }

  /** Every stored event for these sessions, in order. Empty on an index below version 4. */
  fileEventsFor(uids: string[]): FileEventRow[] {
    if (uids.length === 0 || this.schemaVersion() < FILE_EVENT_SCHEMA_VERSION) return []
    // Placeholders are generated from the list length, never from its contents.
    const holes = uids.map(() => '?').join(', ')
    return this.db.query(`
      SELECT uid, ordinal, turn, path, kind FROM session_file_event
      WHERE uid IN (${holes}) ORDER BY uid, ordinal
    `).all(...uids) as FileEventRow[]
  }

  /** A selected reader's bounded file log, preserving ordinals and path-size limits. */
  fileEventsForUid(uid: string, limit = 500): { events: FileEventRow[]; capped: boolean } {
    if (this.schemaVersion() < FILE_EVENT_SCHEMA_VERSION) return { events: [], capped: false }
    const rowLimit = Math.max(1, Math.min(500, Number.isFinite(limit) ? Math.floor(limit) : 500))
    const rows = this.db.query(`
      SELECT uid, ordinal, turn, substr(path, 1, 2048) AS path, kind
      FROM session_file_event WHERE uid = ? ORDER BY ordinal LIMIT ?
    `).all(uid, rowLimit + 1) as FileEventRow[]
    return { events: rows.slice(0, rowLimit), capped: rows.length > rowLimit }
  }

  /** What each session's reader could see, and whether its log was capped. */
  fileDetailsFor(uids: string[]): Map<string, { detail: string; eventsTruncated: boolean }> {
    const out = new Map<string, { detail: string; eventsTruncated: boolean }>()
    if (uids.length === 0) return out
    if (this.schemaVersion() < FILE_EVENT_SCHEMA_VERSION) {
      for (const uid of uids) out.set(uid, { detail: 'unknown', eventsTruncated: false })
      return out
    }
    const holes = uids.map(() => '?').join(', ')
    const rows = this.db.query(`
      SELECT uid, file_detail, file_events_truncated FROM session WHERE uid IN (${holes})
    `).all(...uids) as Array<{ uid: string; file_detail: string; file_events_truncated: number }>
    for (const row of rows) {
      out.set(row.uid, {
        detail: row.file_detail,
        eventsTruncated: Boolean(row.file_events_truncated),
      })
    }
    return out
  }

  /**
   * Deletes a single session and all its associated data from the index.
   */
  deleteSession(uid: string): void {
    this.deleteSessions([uid])
  }

  /** Deletes all indexed facets for a set of sessions in one transaction. */
  deleteSessions(uids: string[]): void {
    this.write(() => {
      const readText = this.db.query(
        'SELECT rowid, title, prompts, prose FROM session_text WHERE uid = ?',
      )
      const deleteFts = this.schemaVersion() < 5 ? this.db.query(`
        INSERT INTO session_fts(session_fts, rowid, title, prompts, prose)
        VALUES ('delete', ?, ?, ?, ?)
      `) : null
      const deleteText = this.db.query('DELETE FROM session_text WHERE uid = ?')
      const deleteFile = this.db.query('DELETE FROM session_file WHERE uid = ?')
      // `forget` and `prune` open an older index without migrating it, so the
      // turn table need not exist. Preparing the statement at all would throw
      // there and take both commands away from every user who has not
      // reindexed since version 3.
      const deleteTurn = storedSchemaVersion(this.db) >= TURN_SCHEMA_VERSION
        ? this.db.query('DELETE FROM session_turn WHERE uid = ?')
        : null
      // Same reasoning as deleteTurn: an index stamped below FILE_EVENT_SCHEMA_VERSION
      // may not have this table, and forget/prune open without migrating.
      const deleteEvent = storedSchemaVersion(this.db) >= FILE_EVENT_SCHEMA_VERSION
        ? this.db.query('DELETE FROM session_file_event WHERE uid = ?')
        : null
      const deleteRef = this.db.query('DELETE FROM session WHERE uid = ?')
      // Deleted by UID rather than left to the session trigger alone: passages
      // written for a UID with no session row would otherwise stay searchable
      // after the session is forgotten. The passage trigger clears their FTS rows.
      const deletePassages = storedSchemaVersion(this.db) >= 5
        ? this.db.query('DELETE FROM session_passage WHERE uid = ?')
        : null

      for (const value of new Set(uids)) {
        const old = readText.get(value) as TextRow | null
        if (old) {
          deleteFts?.run(old.rowid, old.title, old.prompts, old.prose)
          deleteText.run(value)
        }
        deleteFile.run(value)
        deleteTurn?.run(value)
        deleteEvent?.run(value)
        deletePassages?.run(value)
        deleteRef.run(value)
      }
    })
  }

  /**
   * Marks a batch of session UIDs as missing because their transcript file could not be found.
   */
  markMissing(uids: string[]): void {
    this.write(() => {
      const update = this.db.query('UPDATE session SET missing = 1 WHERE uid = ?')
      for (const uid of uids) update.run(uid)
    })
  }

  /**
   * Titles sessions from the prompts the index still holds, and returns how
   * many it titled.
   *
   * Hydration does this for every session it can read. What is left are
   * sessions whose source is gone or could not be read. Only the opening
   * prompts are looked at, and only their start. A title that is no more than
   * a command to the client, which older versions stored, is replaced as well.
   */
  fillMissingTitles(): number {
    const untitled = (this.db.query("SELECT uid, title FROM session WHERE title IS NULL OR title LIKE '/%'")
      .all() as Array<{ uid: string; title: string | null }>).filter(({ title }) => title === null || HOUSEKEEPING.test(title.trim()))
    const turns = this.db.query(`
      SELECT substr(text, 1, 65536) AS text FROM session_turn
      WHERE uid = ? AND role = 'user' ORDER BY ordinal LIMIT 20
    `)
    const grouped = this.db.query('SELECT substr(prompts, 1, 65536) AS text FROM session_text WHERE uid = ?')
    let filled = 0
    this.write(() => {
      for (const { uid, title: before } of untitled) {
        const stored = turns.all(uid) as Array<{ text: string }>
        const prompts = stored.length ? stored : grouped.all(uid) as Array<{ text: string }>
        const title = titleFromPrompts(prompts.map(prompt => prompt.text))
        if (title === before) continue
        if (before !== null) this.db.query('DELETE FROM session_passage WHERE uid = ? AND title = ?').run(uid, before)
        this.db.query('UPDATE session SET title = ? WHERE uid = ?').run(title, uid)
        this.db.query('UPDATE session_text SET title = ? WHERE uid = ?').run(title, uid)
        if (title !== null) writeTitlePassages(this.db, uid, title)
        if (title !== null) filled++
      }
    })
    return filled
  }

  /** The schema version of the open index, which is below SCHEMA_VERSION only on a path that cannot migrate. */
  schemaVersion(): number {
    return storedSchemaVersion(this.db)
  }

  /**
   * Provides direct access to the underlying bun:sqlite database handle.
   */
  raw(): Database {
    return this.db
  }

  /**
   * Closes the database connection.
   */
  close(): void {
    this.db.close()
  }
}
