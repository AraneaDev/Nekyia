import { Database } from 'bun:sqlite'
import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { IndexDb } from '../src/core/db'
import { DEFAULT_CONFIG } from '../src/config'
import { reindexWith } from '../src/commands/reindex'
import type { Adapter } from '../src/core/adapter'
import { runPick, type PickDependencies } from '../src/commands/pick'
import type { LivePickerProps } from '../src/tui/LivePicker'
import type { SessionRef } from '../src/types'

function ref(uid: string): SessionRef {
  return { uid, client: 'claude', nativeId: uid, cwd: '/project', gitBranch: 'main', title: uid, startedAt: 1, endedAt: 2, turns: 1, parentNativeId: null, tier: 'resume', origin: 'manifest', sourcePaths: [], fingerprint: 'x' }
}
function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'nekyia-refresh-'))
  const path = join(dir, 'index.db')
  const writer = IndexDb.open(path)
  writer.upsertRef(ref('selected')); writer.upsertRef(ref('reader')); writer.close()
  const snapshots: LivePickerProps[] = [], messages: string[] = [], events: string[] = []
  const deps: PickDependencies = {
    isTTY: () => true, needsConsent: () => false, indexExists: () => true, indexOutdated: () => false, refreshUnfinished: IndexDb.unfinished,
    indexPath: () => path, indexedAt: () => 100, loadConfig: () => DEFAULT_CONFIG,
    buildAdapters: () => ({ adapters: [], diagnostics: [] }), cwd: () => '/project', now: () => 5000,
    openDb: value => { events.push('open'); return IndexDb.openReadonly(value) },
    mount: props => {
      snapshots.push(props); events.push('mount')
      return { waitUntilExit: async () => {}, unmount: () => { events.push('unmount') } }
    },
    openScreen: print => {
      events.push('enter')
      const held: string[] = []
      let open = true
      return {
        error: value => { if (open) held.push(value); else print(value) },
        leave: () => {
          if (!open) return
          open = false
          events.push('leave')
          held.forEach(print)
        },
      }
    },
    consentFits: () => true,
    startRefresh: () => { throw new Error('only the picker starts one') },
    ensureIndex: async () => { events.push('refresh'); return 0 },
    checkPlan: () => { throw new Error('must not launch') }, runPlan: async () => { throw new Error('must not launch') },
    error: value => { messages.push(value); events.push(`error:${value}`) },
  }
  return { deps, path, snapshots, messages, events, cleanup: () => rmSync(dir, { recursive: true, force: true }) }
}

for (const [age, hours, refreshes] of [
  [undefined, 1, false], [-1, 1, false], [3_599_999, 1, false], [3_600_000, 1, true], [7_200_000, 1, true],
  [1, 0, true], [7_200_000, 3, false], [7_200_000, undefined, false],
] as const) {
  test(`an index of age ${age} opens at once and refreshes beside it: ${refreshes} (after ${hours} hours)`, async () => {
    const fixture = setup()
    const now = 36_000_000
    try {
      fixture.deps.now = () => now
      fixture.deps.indexedAt = () => age === undefined ? undefined : now - age
      fixture.deps.loadConfig = () => ({ ...DEFAULT_CONFIG, autoReindexAfterHours: hours })
      expect(await runPick(fixture.deps)).toBe(0)
      expect(fixture.events).toEqual(['open', 'mount', 'unmount'])
      expect(fixture.snapshots[0]!.refreshOnOpen).toBe(refreshes)
      expect(fixture.snapshots[0]!.indexedAt).toBe(age === undefined ? undefined : now - age)
    } finally { fixture.cleanup() }
  })
}

test('every index the picker opened is closed, once', async () => {
  const fixture = setup()
  const closed: number[] = []
  try {
    let opened = 0
    fixture.deps.openDb = () => { const id = ++opened; return { close: () => { closed.push(id) } } as unknown as IndexDb }
    fixture.deps.mount = ({ source, db }) => ({ waitUntilExit: async () => { source.open(); source.close(db); source.close(db) }, unmount: () => {} })
    expect(await runPick(fixture.deps)).toBe(0)
    expect(closed).toEqual([1, 2])
  } finally { fixture.cleanup() }
})

test('an index in an older format is converted before the picker reads it', async () => {
  const fixture = setup()
  try {
    /** Stamps the index with a format version. */
    const stamp = (version: string) => { const raw = new Database(fixture.path); raw.run("UPDATE meta SET value = ? WHERE key = 'schema_version'", [version]); raw.close() }
    const current = new Database(fixture.path).query("SELECT value FROM meta WHERE key = 'schema_version'").get() as { value: string }
    stamp('4')
    expect(IndexDb.isOutdated(fixture.path)).toBe(true)
    fixture.deps.indexOutdated = IndexDb.isOutdated
    fixture.deps.now = () => 9000
    fixture.deps.ensureIndex = async () => { fixture.events.push('refresh'); stamp(current.value); return 0 }
    expect(await runPick(fixture.deps)).toBe(0)
    expect(fixture.events).toEqual(['enter', 'refresh', 'open', 'leave', 'mount', 'unmount'])
    expect(fixture.snapshots[0]).toMatchObject({ refreshOnOpen: false, indexedAt: 9000 })
    expect(IndexDb.isOutdated(fixture.path)).toBe(false)
  } finally { fixture.cleanup() }
})

test('a conversion that fails still opens the index, with its old age and the reason', async () => {
  const fixture = setup()
  try {
    fixture.deps.indexOutdated = () => true
    fixture.deps.ensureIndex = async () => { throw new Error('disk full') }
    expect(await runPick(fixture.deps)).toBe(0)
    expect(fixture.snapshots[0]!.initialNotice).toContain('Refresh failed: disk full')
    expect(fixture.snapshots[0]!.indexedAt).toBe(100)
  } finally { fixture.cleanup() }
})

test('a notice from setup shows in the picker', async () => {
  const fixture = setup()
  try {
    fixture.deps.indexOutdated = () => true
    fixture.deps.ensureIndex = async notify => { notify('3 index warnings'); return 0 }
    expect(await runPick(fixture.deps)).toBe(0)
    expect(fixture.snapshots[0]!.initialNotice).toBe('3 index warnings')
    expect(fixture.messages).toEqual([])
  } finally { fixture.cleanup() }
})

test('unreadable index age remains a controlled lifecycle failure with database cleanup', async () => {
  const fixture = setup()
  try {
    fixture.deps.indexedAt = () => { throw new Error('age unavailable') }
    expect(await runPick(fixture.deps)).toBe(1)
    expect(fixture.messages.join(' ')).toContain('age unavailable')
  } finally { fixture.cleanup() }
})


/** Fixture that has to go through setup first, unless told otherwise. */
function startup(outdated = true) {
  const fixture = setup()
  fixture.deps.indexOutdated = () => outdated
  return fixture
}
/** Position of the first printed error, or -1. */
const firstError = (events: string[]) => events.findIndex(event => event.startsWith('error:'))

test('setup indexes on its own screen', async () => {
  const fixture = startup()
  try {
    expect(await runPick(fixture.deps)).toBe(0)
    expect(fixture.events).toEqual(['enter', 'refresh', 'open', 'leave', 'mount', 'unmount'])
  } finally { fixture.cleanup() }
})

test('without setup the screen never opens', async () => {
  const fixture = startup(false)
  try {
    expect(await runPick(fixture.deps)).toBe(0)
    expect(fixture.events).toEqual(['open', 'mount', 'unmount'])
  } finally { fixture.cleanup() }
})

test('fatal first-run error is printed after leaving', async () => {
  const fixture = startup()
  try {
    fixture.deps.needsConsent = () => true
    fixture.deps.ensureIndex = async () => 1
    expect(await runPick(fixture.deps)).toBe(1)
    expect(fixture.events).toEqual(['enter', 'leave', 'error:no session index found; first-run indexing did not complete'])
  } finally { fixture.cleanup() }
})

test('indexing exception still leaves the screen', async () => {
  const fixture = startup()
  try {
    let exists = true
    fixture.deps.indexExists = () => exists
    fixture.deps.ensureIndex = async () => { exists = false; throw new Error('disk full') }
    expect(await runPick(fixture.deps)).toBe(1)
    expect(fixture.events.filter(event => event === 'leave')).toHaveLength(1)
    expect(fixture.events.indexOf('leave')).toBeLessThan(firstError(fixture.events))
    expect(fixture.messages.join(' ')).toContain('disk full')
  } finally { fixture.cleanup() }
})

test('an unexpected exception during setup still leaves the screen', async () => {
  const fixture = startup()
  try {
    fixture.deps.openDb = () => { throw new Error('locked') }
    expect(await runPick(fixture.deps)).toBe(1)
    expect(fixture.events).toEqual(['enter', 'refresh', 'leave', 'error:could not open the session index: locked'])
  } finally { fixture.cleanup() }
})

test('partial failure keeps its diagnostics', async () => {
  const fixture = startup()
  try {
    fixture.deps.ensureIndex = async (_notice, onError) => { onError('[error] a'); return 1 }
    expect(await runPick(fixture.deps)).toBe(0)
    const at = fixture.events.indexOf('error:[error] a')
    expect(at).toBeGreaterThan(fixture.events.indexOf('leave'))
    expect(at).toBeLessThan(fixture.events.indexOf('mount'))
    expect(fixture.snapshots[0]!.initialNotice).toContain('Indexing completed with errors')
  } finally { fixture.cleanup() }
})

test('config warning survives the screen', async () => {
  const fixture = startup()
  try {
    fixture.deps.loadConfig = onError => { onError('warning: x'); return DEFAULT_CONFIG }
    expect(await runPick(fixture.deps)).toBe(0)
    const at = fixture.events.lastIndexOf('error:warning: x')
    expect(at).toBeGreaterThan(fixture.events.indexOf('leave'))
    expect(at).toBeLessThan(fixture.events.indexOf('mount'))
  } finally { fixture.cleanup() }
})

for (const [name, consent, fits, entered] of [
  ['first run stays on the normal screen when the consent text does not fit', true, false, false],
  ['first run uses its own screen when the consent text fits', true, true, true],
  ['a conversion ignores the consent text', false, false, true],
] as const) {
  test(name, async () => {
    const fixture = startup()
    try {
      let needed: boolean = consent
      fixture.deps.needsConsent = () => needed
      fixture.deps.consentFits = () => fits
      fixture.deps.ensureIndex = async () => { needed = false; fixture.events.push('refresh'); return 0 }
      expect(await runPick(fixture.deps)).toBe(0)
      expect(fixture.events.slice(0, 2)).toEqual(entered ? ['enter', 'refresh'] : ['refresh', 'open'])
      expect(fixture.events.includes('enter')).toBe(entered)
    } finally { fixture.cleanup() }
  })
}

test('the age of the index is when a refresh was last finished, not when the file was written', async () => {
  const fixture = setup()
  try {
    expect(IndexDb.refreshedAt(fixture.path)).toBeNull()
    const db = IndexDb.open(fixture.path)
    const before = Date.now()
    await reindexWith(db, DEFAULT_CONFIG, { adapters: [], diagnostics: [] }, { quiet: true })
    const finished = IndexDb.refreshedAt(fixture.path)!
    expect(finished).toBeGreaterThanOrEqual(before)
    // A refresh that stops halfway writes sessions but does not finish.
    const adapter = { id: 'claude', discover: async () => { throw new Error('stopped') } } as unknown as Adapter
    await Bun.sleep(5)
    db.upsertRef(ref('halfway'))
    await reindexWith(db, DEFAULT_CONFIG, { adapters: [adapter], diagnostics: [{ client: 'claude', level: 'error', path: null, message: 'broken' }] }, { quiet: true })
    db.close()
    expect(IndexDb.refreshedAt(fixture.path)).toBe(finished)
    const { indexedAt: _mocked, ...deps } = fixture.deps
    expect(await runPick(deps)).toBe(0)
    expect(fixture.snapshots[0]!.indexedAt).toBe(finished)
  } finally { fixture.cleanup() }
})

test('an index that still has to be converted is never refreshed beside the picker', async () => {
  const fixture = setup()
  try {
    fixture.deps.indexOutdated = () => true
    fixture.deps.ensureIndex = async () => { throw new Error('disk full') }
    const said: unknown[] = []
    fixture.deps.mount = ({ source }) => ({ waitUntilExit: async () => { source.refresh(event => said.push(event)); await Bun.sleep(5) }, unmount: () => {} })
    expect(await runPick(fixture.deps)).toBe(0)
    expect(said).toEqual([{ kind: 'failed', reason: 'restart Nekyia to convert the index' }])
  } finally { fixture.cleanup() }
})

test('a refresh that was stopped goes on at the next start, however recent the index is', async () => {
  for (const [hours, refreshes] of [[1, true], [undefined, false]] as const) {
    const fixture = setup()
    try {
      const db = IndexDb.open(fixture.path)
      db.beginRefresh()
      db.close()
      fixture.deps.indexedAt = () => 4999
      fixture.deps.loadConfig = () => ({ ...DEFAULT_CONFIG, autoReindexAfterHours: hours })
      expect(await runPick(fixture.deps)).toBe(0)
      expect(fixture.snapshots[0]!.refreshOnOpen).toBe(refreshes)
    } finally { fixture.cleanup() }
  }
})

test('the settings are read again for a new index, unless they cannot be', async () => {
  const fixture = setup()
  try {
    const changed = { ...DEFAULT_CONFIG, hiddenClients: ['codex'] }
    let reads = 0
    fixture.deps.loadConfig = onError => { if (++reads === 4) onError('warning: broken'); return reads < 3 ? DEFAULT_CONFIG : changed }
    expect(await runPick(fixture.deps)).toBe(0)
    const { source } = fixture.snapshots[0]!
    expect(source.settings()).toEqual({ cfg: changed, adapters: [] })
    expect(source.settings()).toBeNull()
  } finally { fixture.cleanup() }
})
