import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { reindexWith } from '../src/commands/reindex'
import { DEFAULT_CONFIG } from '../src/config'
import type { Adapter } from '../src/core/adapter'
import { IndexDb, RefreshTakenOver } from '../src/core/db'
import claudeManifest from '../src/manifests/builtin/claude.json'
import { validateManifest } from '../src/manifests/load'
import type { SessionDoc, SessionRef } from '../src/types'

let dir: string
let path: string
let older: IndexDb
let newer: IndexDb
beforeEach(() => {
  dir = mkdtempSync(join(realpathSync(tmpdir()), 'nekyia-takeover-'))
  path = join(dir, 'index.db')
  older = IndexDb.open(path)
  newer = IndexDb.open(path)
})
afterEach(() => { older.close(); newer.close(); rmSync(dir, { recursive: true, force: true }) })

const ref = (id: string, cwd = '/work/secret'): SessionRef => ({
  uid: `claude:${id}`, client: 'claude', nativeId: id, cwd, gitBranch: null, title: id, startedAt: 1, endedAt: 2, turns: 1,
  parentNativeId: null, tier: 'resume', origin: 'manifest', sourcePaths: [`/store/${id}.jsonl`], fingerprint: `print-${id}`,
})
const doc = (one: SessionRef): SessionDoc => ({ ref: one, prompts: ['text'], prose: [], files: [], truncated: false })

/** Lists these sessions; `reading` runs while the first of them is being read. */
function adapter(refs: SessionRef[], reading: () => Promise<void> = async () => {}): Adapter {
  let first = true
  return {
    id: 'claude', manifest: validateManifest(claudeManifest), detect: () => true,
    discover: async () => ({ refs, diagnostics: [], authoritative: true }),
    hydrate: async one => { if (first) { first = false; await reading() } return doc(one) },
    plan: () => null,
  }
}

test('a refresh that was overtaken writes nothing more', () => {
  older.beginRefresh()
  older.upsertHydrated(doc(ref('a')))
  newer.beginRefresh()
  for (const write of [
    () => older.upsertHydrated(doc(ref('b'))),
    () => older.deleteSessions(['claude:a']),
    () => older.markMissing(['claude:a']),
    () => older.restate('claude', 'old rules'),
    () => older.setExtraction('claude', 'old rules'),
    () => older.recordArchivedSource(ref('a')),
    () => older.fillMissingTitles(),
    () => older.finishRefresh(5),
  ]) expect(write).toThrow(RefreshTakenOver)
  expect(newer.allUids()).toEqual(['claude:a'])
  expect(newer.getRef('claude:a')!.missing).toBe(false)
  expect(newer.getExtraction('claude')).toBeNull()
})

test('an overtaken refresh cannot bring back what a newer one removed', async () => {
  older.beginRefresh()
  const running = reindexWith(older, DEFAULT_CONFIG, {
    diagnostics: [],
    adapters: [adapter([ref('a'), ref('b')], async () => {
      newer.beginRefresh()
      await reindexWith(newer, { ...DEFAULT_CONFIG, exclude: ['/work/secret', '/work/secret/**'] }, { diagnostics: [], adapters: [adapter([ref('a'), ref('b')])] }, { quiet: true })
    })],
  }, { quiet: true })
  await expect(running).rejects.toThrow(RefreshTakenOver)
  expect(newer.allUids()).toEqual([])
  expect(IndexDb.unfinished(path)).toBe(false)
})

test('a refresh counts as unfinished until its end', () => {
  expect(IndexDb.unfinished(path)).toBe(false)
  older.beginRefresh()
  expect(IndexDb.unfinished(path)).toBe(true)
  older.finishRefresh(1234)
  expect(IndexDb.unfinished(path)).toBe(false)
  expect(IndexDb.refreshedAt(path)).toBe(1234)
})

test('removing a session by hand needs no refresh', () => {
  older.upsertHydrated(doc(ref('a')))
  newer.beginRefresh()
  older.deleteSession('claude:a')
  expect(newer.allUids()).toEqual([])
})
