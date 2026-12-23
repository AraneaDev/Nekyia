import { expect, test } from 'bun:test'
import { DEFAULT_CONFIG } from '../src/config'
import { IndexDb } from '../src/core/db'
import { projectEntries, withScope } from '../src/core/projects'
import { countByDirectory, querySnapshot, readSessionSnapshot, type QueryOpts, type SessionSnapshot } from '../src/core/query'
import type { SessionRef } from '../src/types'

const NOW = 1_800_000_000_000
const ref = (id: string, over: Partial<SessionRef> = {}): SessionRef => ({
  uid: `${over.client ?? 'claude'}:${id}`, client: 'claude', nativeId: id, cwd: '/w/api', gitBranch: 'main', title: id, startedAt: NOW - 1, endedAt: NOW,
  turns: 1, parentNativeId: null, tier: 'resume', origin: 'manifest', sourcePaths: [], fingerprint: 'x', ...over,
})
/** The part of a snapshot the entries read, newest first by default. */
const seen = (...cwds: Array<string | null>): SessionSnapshot => cwds.map((cwd, i) => ({ ...ref(String(i), { cwd, endedAt: NOW - i }) })) as unknown as SessionSnapshot
const labels = (...cwds: Array<string | null>) => projectEntries(seen(...cwds), new Set()).map(entry => entry.label)

test('entries are the directories, newest first, after all', () => {
  expect(projectEntries(seen('/w/b', '/w/a', '/w/b', null, '/w/a/'), new Set())).toEqual([
    { cwd: null, label: 'all' }, { cwd: '/w/b', label: 'b' }, { cwd: '/w/a', label: 'a' },
  ])
  expect(projectEntries(seen(), new Set())).toEqual([{ cwd: null, label: 'all' }])
})

test('a hidden client brings no entry', () => {
  const snapshot = [ref('1', { client: 'codex', cwd: '/w/x' }), ref('2')] as unknown as SessionSnapshot
  expect(projectEntries(snapshot, new Set(['codex'])).map(entry => entry.label)).toEqual(['all', 'api'])
})

test('directories with the same name show as much of their path as tells them apart', () => {
  expect(labels('/a/api', '/b/api', '/c/web')).toEqual(['all', 'a/api', 'b/api', 'web'])
  expect(labels('/x/one/src/api', '/x/two/src/api', '/y/api')).toEqual(['all', 'one/src/api', 'two/src/api', 'y/api'])
  expect(labels('/api', '/b/api')).toEqual(['all', '/api', 'b/api'])
  expect(labels('C:\\w\\api', 'D:\\w\\api')).toEqual(['all', 'C:/w/api', 'D:/w/api'])
  expect(labels('/', '/w/all')).toEqual(['all', '/', 'w/all'])
  const many = labels(...Array.from({ length: 300 }, (_, i) => `/tmp/run${i}/work/api`))
  expect(new Set(many).size).toBe(301)
})

test('a scope that is no entry is shown right below all', () => {
  const entries = projectEntries(seen('/w/api', '/w/web'), new Set())
  expect(withScope(entries, null)).toEqual({ entries, selected: 0 })
  expect(withScope(entries, '/w/web/')).toEqual({ entries, selected: 2 })
  const extra = withScope(entries, '/w')
  expect(extra.selected).toBe(1)
  expect(extra.entries.map(entry => entry.label)).toEqual(['all', 'w', 'api', 'web'])
  expect(withScope(entries, '/other/api').entries[1]).toEqual({ cwd: '/other/api', label: 'other/api' })
})

/** An index with every kind of session a count has to get right. */
function varied(): IndexDb {
  const db = IndexDb.open(':memory:')
  const dirs = ['/w/api', '/w/api/src', '/w/api-old', '/w', '/', '/w/web/', 'C:\\w\\api', '//srv/share/api', 'relative/dir', null]
  for (let i = 0; i < 240; i++) {
    const client = i % 5 ? 'claude' : 'codex'
    const one = ref(String(i), {
      client, cwd: dirs[i % dirs.length]!, gitBranch: i % 3 ? 'main' : 'dev', startedAt: NOW - i * 7_200_000 - 1, endedAt: NOW - i * 7_200_000,
      parentNativeId: i % 4 === 3 ? String(i - 3) : null,
    })
    db.upsertHydrated({ ref: one, prompts: [], prose: [], files: i % 6 ? [] : ['src/a.ts'], truncated: false })
  }
  db.markMissing(['claude:12', 'claude:33'])
  return db
}

test('a count is exactly what choosing the directory lists, under every filter', () => {
  const db = varied()
  const snapshot = readSessionSnapshot(db)
  const scopes = ['/w/api', '/w/api/', '/w', '/', '/w/api-old', '/w/web', 'C:\\w', 'c:/', '//srv/share', 'relative', '/nowhere']
  const cfgs = [DEFAULT_CONFIG, { ...DEFAULT_CONFIG, hiddenClients: ['codex'] }]
  const filters: QueryOpts[] = [
    {}, { includeMissing: true }, { client: 'codex' }, { branch: 'dev', includeMissing: true }, { file: 'a.ts' }, { exactFile: '/w/api/src/a.ts' },
    { since: NOW - 86_400_000 * 3 }, { bookmarkedUids: new Set(['claude:1', 'claude:2', 'claude:3']) }, { client: 'absent' },
  ]
  for (const cfg of cfgs) for (const opts of filters) {
    const counts = countByDirectory(db, cfg, snapshot, opts)
    expect(counts.all).toBe(querySnapshot(db, cfg, snapshot, opts).length)
    for (const cwd of scopes) {
      const listed = querySnapshot(db, cfg, snapshot, { ...opts, cwd }).length
      if (counts.under(cwd) !== listed) throw new Error(`${cwd} ${JSON.stringify(opts)}: ${counts.under(cwd)} instead of ${listed}`)
    }
  }
  expect(countByDirectory(db, DEFAULT_CONFIG, snapshot, {}).under('/w')).toBeGreaterThan(20)
  db.close()
})

test('two thousand sessions in five hundred directories are counted at once', () => {
  const db = IndexDb.open(':memory:')
  for (let i = 0; i < 2000; i++) db.upsertRef(ref(String(i), { cwd: `/home/dev/work/group${i % 20}/project${i % 500}/packages/core` }))
  const snapshot = readSessionSnapshot(db)
  let entries = projectEntries(snapshot, new Set())
  // The best of a few runs: one alone also measures whatever else the machine is doing.
  const times = Array.from({ length: 5 }, () => {
    const start = performance.now()
    entries = projectEntries(snapshot, new Set())
    const counts = countByDirectory(db, DEFAULT_CONFIG, snapshot, {})
    for (const entry of entries) if (entry.cwd) counts.under(entry.cwd)
    return performance.now() - start
  })
  expect(Math.min(...times)).toBeLessThan(100)
  expect(entries).toHaveLength(501)
  db.close()
})
