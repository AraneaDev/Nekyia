import { afterEach, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_CONFIG } from '../src/config'
import type { Adapter } from '../src/core/adapter'
import { buildAdapter } from '../src/core/adapter'
import { IndexDb } from '../src/core/db'
import { extractionFingerprint, scan } from '../src/core/discover'
import { validateManifest } from '../src/manifests/load'
import type { Diagnostic, SessionRef } from '../src/types'

const FIX = join(import.meta.dir, 'fixtures')
const tempDirs: string[] = []

afterEach(() => {
  for (const path of tempDirs.splice(0)) rmSync(path, { recursive: true, force: true })
})

function ref(client: string, nativeId: string, over: Partial<SessionRef> = {}): SessionRef {
  return {
    uid: `${client}:${nativeId}`,
    client,
    nativeId,
    cwd: '/home/dev/work/proj',
    gitBranch: null,
    title: nativeId,
    startedAt: 1,
    endedAt: 2,
    turns: 1,
    parentNativeId: null,
    tier: 'search',
    origin: 'manifest',
    sourcePaths: [`/${client}/${nativeId}`],
    fingerprint: `${nativeId}:1`,
    ...over,
  }
}

/**
 * What a completed index run records, so a later scan can tell an index that is
 * caught up from one that has never been read under this extraction policy.
 * `reindexWith` does exactly this, per client, once hydration has succeeded.
 */
function completePass(db: IndexDb, adapters: Adapter[], cfg = DEFAULT_CONFIG): void {
  for (const adapter of adapters) {
    db.setExtraction(adapter.id, extractionFingerprint(adapter.manifest, cfg))
  }
}

function fakeAdapter(
  id: string,
  options: {
    detected?: boolean
    refs?: SessionRef[]
    diagnostics?: Diagnostic[]
    authoritative?: boolean
    detectError?: unknown
    discoverError?: unknown
    discover?: () => Promise<{
      refs: SessionRef[]
      diagnostics: Diagnostic[]
      authoritative?: boolean
    }>
  } = {},
): Adapter {
  return {
    id,
    manifest: {} as Adapter['manifest'],
    detect() {
      if (options.detectError !== undefined) throw options.detectError
      return options.detected ?? true
    },
    async discover() {
      if (options.discover) {
        const result = await options.discover()
        return { ...result, authoritative: result.authoritative ?? true }
      }
      if (options.discoverError !== undefined) throw options.discoverError
      return {
        refs: options.refs ?? [],
        diagnostics: options.diagnostics ?? [],
        authoritative: options.authoritative ?? true,
      }
    },
    async hydrate() { throw new Error('not used') },
    plan() { return null },
  }
}

const claude = buildAdapter(validateManifest({
  schema: 1,
  id: 'claude',
  name: 'Claude Code',
  roots: [join(FIX, 'claude')],
  format: 'jsonl-transcript',
  tier: 'resume',
  jsonl: { glob: 'projects/*/*.jsonl', variant: 'claude' },
  resume: { cmd: 'claude', args: ['--resume', '{id}'], cwd: '{cwd}' },
}))

test('everything is changed against an empty index', async () => {
  const db = IndexDb.open(':memory:')
  const result = await scan(db, DEFAULT_CONFIG, [claude])
  expect(result.refs).toHaveLength(1)
  expect(result.changed).toHaveLength(1)
  db.close()
})

test('nothing is changed on a second scan with no edits', async () => {
  const db = IndexDb.open(':memory:')
  const first = await scan(db, DEFAULT_CONFIG, [claude])
  for (const item of first.changed) db.upsertRef(item)
  completePass(db, [claude])
  expect((await scan(db, DEFAULT_CONFIG, [claude])).changed).toEqual([])
  db.close()
})

test('excluded directories never reach the index', async () => {
  const db = IndexDb.open(':memory:')
  const result = await scan(db, {
    ...DEFAULT_CONFIG,
    exclude: ['/home/dev/work/proj/**', '/home/dev/work/proj'],
  }, [claude])
  expect(result.refs).toEqual([])
  expect(result.changed).toEqual([])
  db.close()
})

test('an excluded previously indexed ref is reported excluded, not missing', async () => {
  const db = IndexDb.open(':memory:')
  const indexed = ref('alpha', 'secret', { cwd: '/root/secret' })
  db.upsertRef(indexed)
  const result = await scan(db, {
    ...DEFAULT_CONFIG,
    exclude: ['/root/secret'],
  }, [fakeAdapter('alpha', { refs: [indexed] })])
  expect(result.refs).toEqual([])
  expect(result.excluded).toEqual(['alpha:secret'])
  expect(result.missing).toEqual([])
  db.close()
})

test('sessions in the index but gone from disk are reported missing', async () => {
  const db = IndexDb.open(':memory:')
  const first = await scan(db, DEFAULT_CONFIG, [claude])
  for (const item of first.changed) db.upsertRef(item)
  db.upsertRef({ ...first.refs[0]!, uid: 'claude:vanished', nativeId: 'vanished' })
  expect((await scan(db, DEFAULT_CONFIG, [claude])).missing).toEqual(['claude:vanished'])
  db.close()
})

test('missing is global, including clients whose manifests were omitted', async () => {
  const db = IndexDb.open(':memory:')
  db.upsertRef(ref('alpha', 'gone'))
  db.upsertRef(ref('removed-manifest', 'gone'))

  const result = await scan(db, DEFAULT_CONFIG, [fakeAdapter('alpha', { detected: false })])

  expect(result.missing).toEqual(['alpha:gone', 'removed-manifest:gone'])
  expect(result.diagnostics).toEqual([
    { client: 'alpha', level: 'ok', path: null, message: 'not installed' },
  ])
  db.close()
})

test('transient adapter failures protect their unseen sessions from missing', async () => {
  const db = IndexDb.open(':memory:')
  for (const client of ['detect-broken', 'discover-broken', 'diagnostic-broken']) {
    db.upsertRef(ref(client, 'existing'))
  }
  db.upsertRef(ref('removed-manifest', 'gone'))

  const result = await scan(db, DEFAULT_CONFIG, [
    fakeAdapter('detect-broken', { detectError: new Error('detect boom') }),
    fakeAdapter('discover-broken', { discoverError: new Error('discover boom') }),
    fakeAdapter('diagnostic-broken', {
      authoritative: false,
      diagnostics: [{
        client: 'diagnostic-broken', level: 'warn', path: '/store', message: 'partial failure',
      }],
    }),
  ])

  expect(result.missing).toEqual(['removed-manifest:gone'])
  db.close()
})

test('excluded discovered refs are reported excluded even when their client scan is partial', async () => {
  const db = IndexDb.open(':memory:')
  const excluded = ref('partial', 'excluded', { cwd: '/root/secret' })
  db.upsertRef(excluded)
  db.upsertRef(ref('partial', 'unseen'))

  const result = await scan(db, { ...DEFAULT_CONFIG, exclude: ['/root/secret'] }, [
    fakeAdapter('partial', {
      refs: [excluded],
      authoritative: false,
      diagnostics: [{
        client: 'partial', level: 'warn', path: '/partial/broken', message: 'one file failed',
      }],
    }),
  ])

  expect(result.refs).toEqual([])
  expect(result.excluded).toEqual(['partial:excluded'])
  expect(result.missing).toEqual([])
  db.close()
})

test('a returned missing ref is changed even when its fingerprint is unchanged', async () => {
  const db = IndexDb.open(':memory:')
  const returned = ref('alpha', 'restored')
  db.upsertRef(returned)
  db.markMissing([returned.uid])
  completePass(db, [fakeAdapter('alpha')])

  const restored = await scan(db, DEFAULT_CONFIG, [fakeAdapter('alpha', { refs: [returned] })])
  expect(restored.changed).toEqual([returned])
  db.upsertRef(restored.changed[0]!)
  expect(db.getRef(returned.uid)?.missing).toBeFalse()
  expect((await scan(db, DEFAULT_CONFIG, [fakeAdapter('alpha', { refs: [returned] })])).changed)
    .toEqual([])
  db.close()
})

test('an adapter that is not installed contributes nothing and does not fail', async () => {
  const db = IndexDb.open(':memory:')
  const absent = buildAdapter(validateManifest({
    schema: 1,
    id: 'ghost',
    name: 'Ghost',
    roots: ['/nonexistent'],
    format: 'jsonl-transcript',
    tier: 'search',
    jsonl: { glob: '*.jsonl', variant: 'claude' },
  }))
  const result = await scan(db, DEFAULT_CONFIG, [claude, absent])
  expect(result.refs).toHaveLength(1)
  expect(result.diagnostics).toContainEqual({
    client: 'ghost', level: 'ok', path: null, message: 'not installed',
  })
  db.close()
})

test('detect and discover exceptions are contained as diagnostics', async () => {
  const db = IndexDb.open(':memory:')
  const result = await scan(db, DEFAULT_CONFIG, [
    fakeAdapter('detect-broken', { detectError: new Error('detect boom') }),
    fakeAdapter('discover-broken', { discoverError: new Error('discover boom') }),
  ])

  expect(result.refs).toEqual([])
  expect(result.diagnostics).toEqual([
    { client: 'detect-broken', level: 'error', path: null, message: 'detect failed: detect boom' },
    { client: 'discover-broken', level: 'error', path: null, message: 'discover failed: discover boom' },
  ])
  db.close()
})

test('adapter discovery actually overlaps', async () => {
  const db = IndexDb.open(':memory:')
  let active = 0
  let maximumActive = 0
  const discover = async () => {
    active += 1
    maximumActive = Math.max(maximumActive, active)
    await Bun.sleep(25)
    active -= 1
    return { refs: [], diagnostics: [] }
  }

  await scan(db, DEFAULT_CONFIG, [
    fakeAdapter('alpha', { discover }),
    fakeAdapter('beta', { discover }),
  ])

  expect(maximumActive).toBe(2)
  db.close()
})

test('duplicate UIDs deterministically keep the first adapter result without mutating refs', async () => {
  const db = IndexDb.open(':memory:')
  const sourcePaths = Object.freeze(['/alpha/one'])
  const first = Object.freeze(ref('alpha', 'one', {
    title: 'first', sourcePaths: sourcePaths as unknown as string[],
  }))
  const second = ref('alpha', 'one', {
    title: 'second', fingerprint: 'second:2', sourcePaths: ['/alpha/two'],
  })

  const result = await scan(db, DEFAULT_CONFIG, [
    fakeAdapter('alpha', { refs: [first] }),
    fakeAdapter('alpha', { refs: [second] }),
  ])

  expect(result.refs).toEqual([first])
  expect(result.changed).toEqual([first])
  expect(first.title).toBe('first')
  expect(first.sourcePaths).toEqual(['/alpha/one'])
  expect(result.diagnostics).toContainEqual({
    client: 'alpha',
    level: 'warn',
    path: '/alpha/one',
    message: 'duplicate uid alpha:one; kept /alpha/one, dropped /alpha/two',
  })
  db.close()
})

test('diagnostics retain deterministic adapter order despite completion order', async () => {
  const db = IndexDb.open(':memory:')
  const diagnostic = (client: string): Diagnostic => ({
    client, level: 'warn', path: null, message: `${client} warning`,
  })
  const result = await scan(db, DEFAULT_CONFIG, [
    fakeAdapter('slow', { discover: async () => {
      await Bun.sleep(20)
      return { refs: [], diagnostics: [diagnostic('slow')] }
    } }),
    fakeAdapter('fast', { diagnostics: [diagnostic('fast')] }),
  ])

  expect(result.diagnostics).toEqual([diagnostic('slow'), diagnostic('fast')])
  db.close()
})

test('sidecar entry changes affect only their matching session fingerprint', async () => {
  const root = mkdtempSync(join(tmpdir(), 'nekyia-discover-sidecar-'))
  tempDirs.push(root)
  const sessions = join(root, 'sessions')
  mkdirSync(sessions)
  const firstId = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'
  const secondId = 'ffffffff-1111-2222-3333-444444444444'
  writeFileSync(join(sessions, 'first.jsonl'), [
    JSON.stringify({ type: 'session_meta', payload: { session_id: firstId, cwd: '/home/dev/work/proj' } }),
    JSON.stringify({ type: 'event_msg', payload: { type: 'user_message', message: 'from transcript' } }),
  ].join('\n'))
  writeFileSync(join(sessions, 'second.jsonl'), [
    JSON.stringify({ type: 'session_meta', payload: { session_id: secondId, cwd: '/home/dev/work/other' } }),
    JSON.stringify({ type: 'event_msg', payload: { type: 'user_message', message: 'second transcript' } }),
  ].join('\n'))
  const history = join(root, 'history.jsonl')
  const historyLine = (session_id: string, text: string) => JSON.stringify({ session_id, text })
  writeFileSync(history, [historyLine(firstId, 'first'), historyLine(secondId, 'second')].join('\n'))
  const adapter = buildAdapter(validateManifest({
    schema: 1,
    id: 'codex-test',
    name: 'Codex test',
    roots: [root],
    format: 'jsonl-transcript',
    tier: 'resume',
    jsonl: { glob: 'sessions/*.jsonl', variant: 'codex' },
    sidecar: { file: 'history.jsonl', idField: 'session_id', textField: 'text' },
    resume: { cmd: 'codex', args: ['resume', '{id}'], cwd: '{cwd}' },
  }))
  const db = IndexDb.open(':memory:')

  const first = await scan(db, DEFAULT_CONFIG, [adapter])
  expect(first.changed).toHaveLength(2)
  for (const item of first.changed) {
    expect(item.sourcePaths).toContain(history)
    db.upsertRef(item)
  }
  completePass(db, [adapter])

  writeFileSync(history, [
    historyLine(firstId, 'a meaningfully longer prompt'),
    historyLine(secondId, 'second'),
  ].join('\n'))
  const edited = await scan(db, DEFAULT_CONFIG, [adapter])
  expect(edited.changed.map((item) => item.nativeId)).toEqual([firstId])
  db.upsertRef(edited.changed[0]!)

  writeFileSync(history, historyLine(secondId, 'second'))
  const removed = await scan(db, DEFAULT_CONFIG, [adapter])
  expect(removed.changed.map((item) => item.nativeId)).toEqual([firstId])
  expect(removed.changed[0]!.sourcePaths).not.toContain(history)
  db.upsertRef(removed.changed[0]!)

  writeFileSync(history, [historyLine(firstId, 'added back'), historyLine(secondId, 'second')].join('\n'))
  const added = await scan(db, DEFAULT_CONFIG, [adapter])
  expect(added.changed.map((item) => item.nativeId)).toEqual([firstId])
  expect(added.changed[0]!.sourcePaths).toContain(history)
  db.close()
})

test('an exclusion reaches an indexed session whose source has already disappeared', async () => {
  // Exclusions were evaluated only against what a scan rediscovered, so a
  // session whose transcript was deleted could never be tested against a new
  // exclusion: it fell to `missing`, which is reversible and keeps the indexed
  // text searchable. The README promises `index --rebuild` deletes what was
  // already indexed there, and the stored directory is enough to keep it.
  const db = IndexDb.open(':memory:')
  const gone = ref('alpha', 'gone', { cwd: '/root/secret' })
  db.upsertRef(gone)
  const result = await scan(db, {
    ...DEFAULT_CONFIG,
    exclude: ['/root/secret'],
  }, [fakeAdapter('alpha', { refs: [] })])
  expect(result.excluded).toEqual(['alpha:gone'])
  expect(result.missing).toEqual([])
  db.close()
})

test('a gone session outside every exclusion is still only missing, never deleted', async () => {
  const db = IndexDb.open(':memory:')
  const gone = ref('alpha', 'gone', { cwd: '/root/work' })
  db.upsertRef(gone)
  const result = await scan(db, {
    ...DEFAULT_CONFIG,
    exclude: ['/root/secret'],
  }, [fakeAdapter('alpha', { refs: [] })])
  expect(result.excluded).toEqual([])
  expect(result.missing).toEqual(['alpha:gone'])
  db.close()
})

test('a rediscovered session is judged on where it is now, not where it was indexed', async () => {
  // The live directory is the truth. A session that moved out of an excluded
  // directory must come back rather than be deleted on its stored path.
  const db = IndexDb.open(':memory:')
  db.upsertRef(ref('alpha', 'moved', { cwd: '/root/secret' }))
  const moved = ref('alpha', 'moved', { cwd: '/root/work', fingerprint: 'moved:2' })
  const result = await scan(db, {
    ...DEFAULT_CONFIG,
    exclude: ['/root/secret'],
  }, [fakeAdapter('alpha', { refs: [moved] })])
  expect(result.excluded).toEqual([])
  expect(result.missing).toEqual([])
  expect(result.changed.map((value) => value.uid)).toEqual(['alpha:moved'])
  db.close()
})

test('raising the size cap makes the sessions it truncated changed again', async () => {
  // A fingerprint answers "has the source changed", and the source has not. But
  // what was extracted from it depends on the cap that was in force, so a
  // session indexed under a small cap holds less than the same source would
  // yield now. Comparing the source alone leaves that session looking current
  // for good, and `truncated` promises the opposite: that raising the cap can
  // recover it.
  const db = IndexDb.open(':memory:')
  const indexed = ref('alpha', 'capped')
  const adapter = fakeAdapter('alpha', { refs: [indexed] })

  const small = { ...DEFAULT_CONFIG, maxFileBytes: 1_024 }
  const first = await scan(db, small, [adapter])
  expect(first.changed).toHaveLength(1)
  for (const item of first.changed) db.upsertRef(item)
  completePass(db, [adapter], small)
  expect((await scan(db, small, [adapter])).changed).toEqual([])

  const large = { ...DEFAULT_CONFIG, maxFileBytes: 64 * 1_024 * 1_024 }
  expect((await scan(db, large, [adapter])).changed.map((item) => item.uid))
    .toEqual(['alpha:capped'])
  db.close()
})

test('a ranking preference is not an extraction policy and re-reads nothing', async () => {
  // The whole point of separating the two. Changing how results are ordered
  // must not cost a full re-read of every transcript on disk.
  const db = IndexDb.open(':memory:')
  const indexed = ref('alpha', 'ranked')
  const adapter = fakeAdapter('alpha', { refs: [indexed] })

  const first = await scan(db, DEFAULT_CONFIG, [adapter])
  for (const item of first.changed) db.upsertRef(item)
  completePass(db, [adapter])

  const reranked = { ...DEFAULT_CONFIG, halfLifeDays: DEFAULT_CONFIG.halfLifeDays + 30 }
  expect((await scan(db, reranked, [adapter])).changed).toEqual([])
  db.close()
})

test('an index that never recorded an extraction is left alone rather than re-read', async () => {
  // Every index written before this build knows nothing about what extracted
  // it. Guessing is worse either way: calling it current risks serving a stale
  // document, and calling it stale re-reads every transcript on disk the first
  // time someone upgrades. Nothing about these sessions changed, so nothing
  // here has grounds to re-read them; the value is recorded at the end of the
  // run and every later change to it is caught.
  const db = IndexDb.open(':memory:')
  const indexed = ref('alpha', 'legacy')
  db.upsertRef(indexed)
  const adapter = fakeAdapter('alpha', { refs: [indexed] })

  expect((await scan(db, DEFAULT_CONFIG, [adapter])).changed).toEqual([])
  db.close()
})

test('a JSONL reader change re-reads JSONL clients while other readers stay unchanged', () => {
  // Non-JSONL clients retain their prior extraction fingerprint; changed
  // JSONL readers must re-read existing sessions under the new text budget.
  const unchanged: Record<string, string> = {
    agy: '193270a4512140593f92d7fdbf9acccc77829973ba0c66ee5c83084f9eb39d14',
    codebuff: 'c5734bcac2e7e0fcf5af7ff9adfd04898fa65149afd862bf0ec6c6bddc4ac413',
    copilot: '547eab08b75a76687ebed2ae90e32e8b872cf6df901d6f08e40c5850233d8df4',
    cursor: '37f82d7cfcd9bac607892d0dce3b5f6d742fb43440c043ac7caa635962269419',
    goose: '8c92442655233f9d22413c1f9928be4fdd62c54293ddd6a6b7991e81b5c27bae',
    kilo: '8f9a486785cae8f4a57d4ea2ba28d14ea5c75eff0031bc9b9ac2f69ee5667b61',
    opencode: '119016222fd10b32cb6a46b8771aaa4bcf318e7674ef81d7f8f939c08029426d',
  }
  const codexBefore = '5db559810a04205a74955d07fe8e5d0260d20f7f50412da98778368ac43c95fe'

  const builtin = join(import.meta.dir, '..', 'src', 'manifests', 'builtin')
  const now = Object.fromEntries(readdirSync(builtin).map((name) => {
    const manifest = validateManifest(JSON.parse(readFileSync(join(builtin, name), 'utf8')))
    return [manifest.id, extractionFingerprint(manifest, DEFAULT_CONFIG)]
  }))

  const { codex, claude, ...others } = now
  expect(others).toEqual(unchanged)
  expect(codex).not.toBe(codexBefore)
  expect(claude).not.toBe('193734f9650a5629517a47ff29beccdd3d5ed2ba69dbafd9ff115a18932665aa')
  // Version 3 dropped late titles and counted agent messages as prompts.
  expect(claude).not.toBe('ac82cb7736a1229fa71e710f25481a2070d9f5457a8f0f56aa1949563b7cd531')
  expect(codex).not.toBe('84d60d0800f7be221beb7ccd89319c33642eaa1bed6c80ef039e215fec5aa041')
})
