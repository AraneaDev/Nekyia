import { expect, test } from 'bun:test'
import { join } from 'node:path'
import { DEFAULT_CONFIG } from '../src/config'
import { buildAdapter } from '../src/core/adapter'
import { IndexDb } from '../src/core/db'
import { scan } from '../src/core/discover'
import { hydrateAll, orderByPriority } from '../src/core/hydrate'
import { validateManifest } from '../src/manifests/load'
import type { Adapter } from '../src/core/adapter'
import type { SessionDoc, SessionRef } from '../src/types'

const FIX = join(import.meta.dir, 'fixtures')
const claude = buildAdapter(validateManifest({
  schema: 1, id: 'claude', name: 'Claude Code', roots: [join(FIX, 'claude')],
  format: 'jsonl-transcript', tier: 'resume',
  jsonl: { glob: 'projects/*/*.jsonl', variant: 'claude' },
  resume: { cmd: 'claude', args: ['--resume', '{id}'], cwd: '{cwd}' },
}))

const r = (client: string, nativeId = 'x'): SessionRef => ({
  uid: `${client}:${nativeId}`, client, nativeId, cwd: null, gitBranch: null, title: null,
  startedAt: 0, endedAt: 0, turns: null, parentNativeId: null, tier: 'search',
  origin: 'manifest', sourcePaths: [], fingerprint: '',
})

function doc(ref: SessionRef, prompt = ref.nativeId): SessionDoc {
  return { ref, prompts: [prompt], prose: [], files: [], truncated: false }
}

function fakeAdapter(
  id: string,
  hydrate: (ref: SessionRef) => SessionDoc | Promise<SessionDoc>,
): Adapter {
  return {
    id,
    manifest: {} as Adapter['manifest'],
    detect: () => true,
    discover: async () => ({ refs: [], diagnostics: [], authoritative: true }),
    hydrate: async (ref) => hydrate(ref),
    plan: () => null,
  }
}

test('codebuff is ordered last', () => {
  const ordered = orderByPriority([r('codebuff'), r('claude'), r('agy')])
  expect(ordered.map((x) => x.client)).toEqual(['claude', 'agy', 'codebuff'])
})

test('hydrateAll writes text that is then searchable', async () => {
  const db = IndexDb.open(':memory:')
  const s = await scan(db, DEFAULT_CONFIG, [claude])
  await hydrateAll(db, DEFAULT_CONFIG, [claude], s.changed)
  expect(db.ftsSearch('reconnect').map((h) => h.uid))
    .toEqual(['claude:11111111-2222-3333-4444-555555555555'])
  db.close()
})

test('hydrateAll stores the conversation in the order the transcript recorded it', async () => {
  const db = IndexDb.open(':memory:')
  const s = await scan(db, DEFAULT_CONFIG, [claude])
  await hydrateAll(db, DEFAULT_CONFIG, [claude], s.changed)

  const turns = db.raw().query(`
    SELECT role, text FROM session_turn WHERE uid = ? ORDER BY ordinal
  `).all('claude:11111111-2222-3333-4444-555555555555') as Array<{ role: string; text: string }>
  expect(turns.length).toBeGreaterThan(1)
  expect(turns[0]!.role).toBe('user')
  // Not grouped by speaker: the reply follows the prompt it answered.
  expect(turns.some((turn, index) => index > 0 && turn.role !== turns[index - 1]!.role)).toBe(true)
  db.close()
})

test('hydrateAll reports progress for every ref', async () => {
  const db = IndexDb.open(':memory:')
  const s = await scan(db, DEFAULT_CONFIG, [claude])
  const seen: number[] = []
  await hydrateAll(db, DEFAULT_CONFIG, [claude], s.changed, (p) => seen.push(p.done))
  expect(seen).toEqual([1])
  db.close()
})

test('a ref whose adapter is unknown yields a diagnostic, not a throw', async () => {
  const db = IndexDb.open(':memory:')
  const diags = await hydrateAll(db, DEFAULT_CONFIG, [claude], [r('ghost')])
  expect(diags.some((d) => d.client === 'ghost' && d.level === 'warn')).toBe(true)
  db.close()
})

test('priority ordering is stable and does not mutate its input', () => {
  const input = [r('codebuff', 'one'), r('claude'), r('agy'), r('codebuff', 'two')]
  const before = [...input]
  const ordered = orderByPriority(input)
  expect(ordered.map((ref) => ref.uid)).toEqual([
    'claude:x', 'agy:x', 'codebuff:one', 'codebuff:two',
  ])
  expect(input).toEqual(before)
  expect(ordered).not.toBe(input)
})

test('an empty queue performs no work or progress', async () => {
  const db = IndexDb.open(':memory:')
  let progress = 0
  expect(await hydrateAll(db, DEFAULT_CONFIG, [], [], () => progress++)).toEqual([])
  expect(progress).toBe(0)
  db.close()
})

test('concurrency is capped and every ref is persisted', async () => {
  const db = IndexDb.open(':memory:')
  let active = 0
  let peak = 0
  const adapter = fakeAdapter('alpha', async (ref) => {
    active++
    peak = Math.max(peak, active)
    await new Promise((resolve) => setTimeout(resolve, 2))
    active--
    return doc(ref)
  })
  const refs = Array.from({ length: 40 }, (_, index) => r('alpha', String(index)))
  expect(await hydrateAll(db, DEFAULT_CONFIG, [adapter], refs)).toEqual([])
  expect(peak).toBeGreaterThan(1)
  expect(peak).toBeLessThanOrEqual(16)
  expect(db.allUids()).toHaveLength(40)
  db.close()
})

test('diagnostics and progress follow queue order despite completion order', async () => {
  const db = IndexDb.open(':memory:')
  const adapter = fakeAdapter('alpha', async (ref) => {
    if (ref.nativeId === 'slow-failure') {
      await new Promise((resolve) => setTimeout(resolve, 10))
      throw new Error('slow boom')
    }
    return doc(ref)
  })
  const progress: Array<[number, string]> = []
  const diagnostics = await hydrateAll(db, DEFAULT_CONFIG, [adapter], [
    r('alpha', 'slow-failure'),
    r('ghost'),
    r('alpha', 'okay'),
  ], ({ done, client }) => progress.push([done, client]))

  expect(progress).toEqual([[1, 'alpha'], [2, 'ghost'], [3, 'alpha']])
  expect(diagnostics.map((diagnostic) => diagnostic.client)).toEqual(['alpha', 'ghost'])
  expect(db.getRef('alpha:okay')?.uid).toBe('alpha:okay')
  db.close()
})

test('database and progress callback failures are isolated', async () => {
  const db = IndexDb.open(':memory:')
  const originalUpsertHydrated = db.upsertHydrated.bind(db)
  db.upsertHydrated = (value) => {
    if (value.ref.nativeId === 'db-failure') throw new Error('db boom')
    originalUpsertHydrated(value)
  }
  const adapter = fakeAdapter('alpha', (ref) => doc(ref, `search-${ref.nativeId}`))
  const seen: number[] = []
  const diagnostics = await hydrateAll(db, DEFAULT_CONFIG, [adapter], [
    r('alpha', 'db-failure'),
    r('alpha', 'callback-failure'),
    r('alpha', 'survivor'),
  ], (progress) => {
    seen.push(progress.done)
    if (progress.done === 2) throw new Error('callback boom')
  })

  expect(seen).toEqual([1, 2, 3])
  expect(diagnostics.map((diagnostic) => diagnostic.message)).toEqual([
    'hydrate failed: db boom',
    'progress callback failed: callback boom',
  ])
  expect(db.ftsSearch('survivor').map((hit) => hit.uid)).toEqual(['alpha:survivor'])
  db.close()
})

test('hydrateAll shields caller refs from adapter mutation', async () => {
  const db = IndexDb.open(':memory:')
  const input = r('alpha')
  input.sourcePaths = ['/original']
  const adapter = fakeAdapter('alpha', (received) => {
    received.title = 'mutated'
    received.sourcePaths.push('/added')
    return doc(received)
  })
  await hydrateAll(db, DEFAULT_CONFIG, [adapter], [input])
  expect(input.title).toBeNull()
  expect(input.sourcePaths).toEqual(['/original'])
  db.close()
})

test('a failed document write keeps the old fingerprint and remains retryable', async () => {
  const db = IndexDb.open(':memory:')
  const oldRef = { ...r('alpha'), fingerprint: 'old-fingerprint', title: 'Old title' }
  db.upsertRef(oldRef)
  db.upsertDoc(doc(oldRef, 'oldsearchableprompt'))
  const changedRef = { ...oldRef, fingerprint: 'new-fingerprint', title: 'New title' }
  const adapter = fakeAdapter('alpha', (ref) => doc(ref, 'newfailingprompt'))
  adapter.discover = async () => ({
    refs: [changedRef], diagnostics: [], authoritative: true,
  })
  db.raw().exec(`CREATE TRIGGER fail_hydrated_doc BEFORE INSERT ON session_text
    WHEN NEW.prompts LIKE '%newfailing%' BEGIN SELECT RAISE(FAIL, 'doc write failed'); END`)

  const diagnostics = await hydrateAll(db, DEFAULT_CONFIG, [adapter], [changedRef])

  expect(diagnostics.map((diagnostic) => diagnostic.message))
    .toEqual(['hydrate failed: doc write failed'])
  expect(db.getRef(changedRef.uid)?.fingerprint).toBe('old-fingerprint')
  expect(db.getRef(changedRef.uid)?.title).toBe('Old title')
  expect(db.ftsSearch('oldsearchableprompt').map((hit) => hit.uid)).toEqual([oldRef.uid])
  expect(db.ftsSearch('newfailingprompt')).toEqual([])
  expect((await scan(db, DEFAULT_CONFIG, [adapter])).changed).toEqual([changedRef])
  db.close()
})

test('codebuff hydration starts only after all other clients settle', async () => {
  const db = IndexDb.open(':memory:')
  let release!: () => void
  const gate = new Promise<void>((resolve) => { release = resolve })
  let ordinaryStarted = false
  let codebuffStarted = false
  const ordinary = fakeAdapter('alpha', async (ref) => {
    ordinaryStarted = true
    await gate
    return doc(ref)
  })
  const codebuff = fakeAdapter('codebuff', (ref) => {
    codebuffStarted = true
    return doc(ref)
  })

  const running = hydrateAll(db, DEFAULT_CONFIG, [ordinary, codebuff], [
    r('codebuff'), r('alpha'),
  ])
  await Promise.resolve()
  expect(ordinaryStarted).toBeTrue()
  expect(codebuffStarted).toBeFalse()
  release()
  await running
  expect(codebuffStarted).toBeTrue()
  db.close()
})

test('a reader that returns nothing rather than throwing keeps the old copy and stays retryable', async () => {
  // The retry invariant only held for readers that throw. A reader that
  // catches its own I/O failure and returns an empty degraded document was
  // committed like a success: the good copy was deleted and the new
  // fingerprint stamped over it, so the next scan saw nothing to retry.
  const db = IndexDb.open(':memory:')
  const oldRef = { ...r('alpha'), fingerprint: 'old-fingerprint', title: 'Old title' }
  db.upsertRef(oldRef)
  db.upsertDoc(doc(oldRef, 'oldsearchableprompt'))
  const changedRef = { ...oldRef, fingerprint: 'new-fingerprint', title: 'New title' }
  const adapter = fakeAdapter('alpha', (ref) => ({
    ref, prompts: [], prose: [], files: [], truncated: false, degraded: true,
  }))
  adapter.discover = async () => ({
    refs: [changedRef], diagnostics: [], authoritative: true,
  })

  const diagnostics = await hydrateAll(db, DEFAULT_CONFIG, [adapter], [changedRef])

  expect(diagnostics.map((diagnostic) => diagnostic.level)).toEqual(['warn'])
  expect(diagnostics[0]!.message).toStartWith('hydrate failed:')
  expect(db.getRef(changedRef.uid)?.fingerprint).toBe('old-fingerprint')
  expect(db.getRef(changedRef.uid)?.title).toBe('Old title')
  expect(db.ftsSearch('oldsearchableprompt').map((hit) => hit.uid)).toEqual([oldRef.uid])
  expect((await scan(db, DEFAULT_CONFIG, [adapter])).changed).toEqual([changedRef])
  db.close()
})

test('a degraded document that still read something is committed rather than discarded', async () => {
  // Only a total read failure is treated as a failure. A partial parse that
  // recovered real prompts is worth more than the previous copy, and the
  // degraded flag on the row is what says the rest was lost.
  const db = IndexDb.open(':memory:')
  const ref = { ...r('alpha'), fingerprint: 'new-fingerprint' }
  const adapter = fakeAdapter('alpha', (value) => ({
    ref: value, prompts: ['partialsurvivingprompt'], prose: [], files: [],
    truncated: false, degraded: true,
  }))

  const diagnostics = await hydrateAll(db, DEFAULT_CONFIG, [adapter], [ref])

  expect(diagnostics).toEqual([])
  expect(db.ftsSearch('partialsurvivingprompt').map((hit) => hit.uid)).toEqual([ref.uid])
  expect(db.getRef(ref.uid)?.fingerprint).toBe('new-fingerprint')
  db.close()
})

test('an empty session that read cleanly is still committed', async () => {
  // Nothing was lost: a session really can hold no prompts. Refusing this one
  // would leave it unindexed and rediscovered on every scan forever.
  const db = IndexDb.open(':memory:')
  const ref = { ...r('alpha'), fingerprint: 'new-fingerprint' }
  const adapter = fakeAdapter('alpha', (value) => ({
    ref: value, prompts: [], prose: [], files: [], truncated: false,
  }))

  const diagnostics = await hydrateAll(db, DEFAULT_CONFIG, [adapter], [ref])

  expect(diagnostics).toEqual([])
  expect(db.getRef(ref.uid)?.fingerprint).toBe('new-fingerprint')
  db.close()
})

test('a failed read of a newly archived session moves its source but keeps the entry and fingerprint', async () => {
  const db = IndexDb.open(':memory:')
  const plain: SessionRef = { ...r('claude', 'arch'), tier: 'resume', sourcePaths: ['/p/arch.jsonl'], fingerprint: 'old' }
  db.upsertHydrated(doc(plain, 'kept prompt'))
  const archived: SessionRef = { ...plain, tier: 'search', sourcePaths: ['/p/arch.jsonl.zst'], fingerprint: 'new' }
  for (const failing of [
    fakeAdapter('claude', () => { throw new Error('corrupt archive') }),
    fakeAdapter('claude', (ref) => ({ ...doc(ref), prompts: [], degraded: true })),
  ]) {
    const diagnostics = await hydrateAll(db, DEFAULT_CONFIG, [failing], [archived])
    expect(diagnostics.some(item => item.message.startsWith('hydrate failed'))).toBe(true)
    const stored = db.getRef(archived.uid)!
    expect(stored.sourcePaths).toEqual(['/p/arch.jsonl.zst'])
    expect(stored.tier).toBe('search')
    // The old fingerprint is what makes the next scan retry the archive.
    expect(stored.fingerprint).toBe('old')
    expect(db.ftsSearch('"kept"').map(hit => hit.uid)).toEqual([archived.uid])
  }
  db.close()
})

test('a failed read of a plain session leaves its stored source alone', async () => {
  const db = IndexDb.open(':memory:')
  const plain: SessionRef = { ...r('claude', 'plain'), tier: 'resume', sourcePaths: ['/p/plain.jsonl'], fingerprint: 'old' }
  db.upsertHydrated(doc(plain))
  await hydrateAll(db, DEFAULT_CONFIG, [fakeAdapter('claude', () => { throw new Error('io') })],
    [{ ...plain, sourcePaths: ['/q/plain.jsonl'], fingerprint: 'new' }])
  expect(db.getRef(plain.uid)!.sourcePaths).toEqual(['/p/plain.jsonl'])
  db.close()
})

for (const [name, given, prompts, expected] of [
  ['a missing title is filled from the first prompt', null, ['first', 'second'], 'first'],
  ['a title found by discovery is kept', 'kept', ['first'], 'kept'],
  ['a session without prompts keeps no title', null, [], null],
] as const) {
  test(name, async () => {
    const db = IndexDb.open(':memory:')
    const ref = { ...r('fake'), title: given }
    const adapter = fakeAdapter('fake', (value) => ({
      ref: value, prompts: [...prompts], prose: ['reply'], files: [], truncated: false,
    }))
    await hydrateAll(db, DEFAULT_CONFIG, [adapter], [ref])
    expect(db.getRef(ref.uid)?.title).toBe(expected)
    expect(db.raw().query('SELECT title FROM session_text WHERE uid = ?').get(ref.uid))
      .toEqual({ title: expected ?? '' })
    expect(db.raw().query("SELECT title FROM session_passage WHERE uid = ? AND title <> ''").all(ref.uid))
      .toEqual(expected === null ? [] : [{ title: expected }])
    db.close()
  })
}
