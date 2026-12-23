import { expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { reindexWith } from '../src/commands/reindex'
import { DEFAULT_CONFIG } from '../src/config'
import { buildAdapter, type Adapter } from '../src/core/adapter'
import { IndexDb } from '../src/core/db'
import { validateManifest } from '../src/manifests/load'
import type { SessionRef } from '../src/types'

test('an index run titles a session whose transcript was deleted, once', async () => {
  const root = mkdtempSync(join(tmpdir(), 'nekyia-titles-'))
  const db = IndexDb.open(':memory:')
  try {
    const dir = join(root, 'projects', 'p')
    mkdirSync(dir, { recursive: true })
    const write = (id: string, content: string) => {
      const path = join(dir, `${id}.jsonl`)
      writeFileSync(path, `${JSON.stringify({ type: 'user', cwd: '/p', timestamp: '2026-12-01T10:00:00Z', message: { role: 'user', content } })}\n`)
      return path
    }
    const gone = write('aaaaaaaa-0000-4000-8000-000000000000', 'old question')
    write('bbbbbbbb-0000-4000-8000-000000000000', 'still here')
    const adapter = buildAdapter(validateManifest({
      schema: 1, id: 'claude', name: 'Claude Code', roots: [root], format: 'jsonl-transcript', tier: 'resume',
      jsonl: { glob: 'projects/*/*.jsonl', variant: 'claude' }, resume: { cmd: 'claude', args: ['--resume', '{id}'] },
    }))
    const run = () => reindexWith(db, DEFAULT_CONFIG, { adapters: [adapter], diagnostics: [] }, { quiet: true })
    const row = () => db.raw().query('SELECT * FROM session WHERE native_id LIKE ?').get('aaaaaaaa%') as Record<string, unknown>

    expect(await run()).toBe(0)
    rmSync(gone)
    db.raw().query('UPDATE session SET title = NULL WHERE native_id LIKE ?').run('aaaaaaaa%')

    expect(await run()).toBe(0)
    const filled = row()
    expect(filled).toMatchObject({ title: 'old question', missing: 1 })
    expect(await run()).toBe(0)
    expect(row()).toEqual(filled)
  } finally {
    db.close()
    rmSync(root, { recursive: true, force: true })
  }
})

test('a session that can no longer be read is titled from the index in the same run', async () => {
  const db = IndexDb.open(':memory:')
  const ref: SessionRef = {
    uid: 'x:1', client: 'x', nativeId: '1', cwd: '/p', gitBranch: null, title: null, startedAt: 1, endedAt: 2, turns: 1,
    parentNativeId: null, tier: 'search', origin: 'manifest', sourcePaths: ['/gone'], fingerprint: 'old',
  }
  db.upsertHydrated({ ref, prompts: ['old question'], prose: [], files: [], truncated: false })
  const broken: Adapter = {
    id: 'x', manifest: {} as Adapter['manifest'], detect: () => true, plan: () => null,
    discover: async () => ({ refs: [{ ...ref, fingerprint: 'new' }], diagnostics: [], authoritative: false }),
    hydrate: async () => { throw new Error('unreadable') },
  }
  try {
    await reindexWith(db, DEFAULT_CONFIG, { adapters: [broken], diagnostics: [] }, { quiet: true })
    expect(db.getRef('x:1')).toMatchObject({ title: 'old question', missing: false, fingerprint: 'old' })
  } finally { db.close() }
})

test('a reread under new rules that stops halfway goes on with the rest', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nekyia-restate-'))
  const db = IndexDb.open(join(dir, 'index.db'))
  try {
    const read: string[] = []
    let stopAfter = Infinity
    const refs = ['a', 'b', 'c'].map((id): SessionRef => ({ uid: `claude:${id}`, client: 'claude', nativeId: id, cwd: '/w', gitBranch: null, title: id, startedAt: 1, endedAt: 2, turns: 1, parentNativeId: null, tier: 'resume', origin: 'manifest', sourcePaths: [], fingerprint: 'same' }))
    const adapter = {
      id: 'claude', manifest: { id: 'claude' }, detect: () => true, discover: async () => ({ refs, diagnostics: [], authoritative: true }),
      hydrate: async (ref: SessionRef) => {
        if (read.length >= stopAfter) throw new Error('stopped')
        read.push(ref.nativeId); return { ref, prompts: ['p'], prose: [], files: [], truncated: false }
      },
    } as unknown as Adapter
    const run = () => reindexWith(db, DEFAULT_CONFIG, { adapters: [adapter], diagnostics: [] }, { quiet: true })
    await run()
    expect(read.splice(0)).toHaveLength(3)
    await run()
    expect(read).toHaveLength(0)
    db.setExtraction('claude', 'old rules')
    stopAfter = 1
    await run()
    const first = read.splice(0)
    expect(first).toHaveLength(1)
    stopAfter = Infinity
    await run()
    expect([...first, ...read].sort()).toEqual(['a', 'b', 'c'])
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }) }
})

test('a stored title that is only a command to the client is replaced, and no longer found', () => {
  const db = IndexDb.open(':memory:')
  try {
    const add = (id: string, title: string, prompts: string[]) => db.upsertHydrated({
      ref: { uid: `claude:${id}`, client: 'claude', nativeId: id, cwd: '/p', gitBranch: null, title, startedAt: 1, endedAt: 2, turns: 1, parentNativeId: null, tier: 'resume', origin: 'manifest', sourcePaths: [], fingerprint: 'x' },
      prompts, prose: [], files: [], truncated: false, dialogue: prompts.map(text => ({ role: 'user', text })),
    } as Parameters<IndexDb['upsertHydrated']>[0])
    add('one', '/clear', ['/clear', 'fix the budget'])
    add('two', '/login', ['/login'])
    add('three', '/review the budget', ['/review the budget'])
    expect(db.fillMissingTitles()).toBe(1)
    expect(['one', 'two', 'three'].map(id => db.getRef(`claude:${id}`)!.title)).toEqual(['fix the budget', null, '/review the budget'])
    expect(db.raw().query("SELECT count(*) AS n FROM session_passage WHERE title IN ('/clear', '/login')").get()).toEqual({ n: 0 })
    expect(db.fillMissingTitles()).toBe(0)
  } finally { db.close() }
})
