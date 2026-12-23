import { afterEach, beforeEach, expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startRefresh, type RefreshEvent } from '../src/commands/background-refresh'
import { runReindex } from '../src/commands/reindex'
import type { Adapter } from '../src/core/adapter'
import { IndexDb } from '../src/core/db'

const saved = { ...process.env }
let dir: string
const index = () => join(dir, 'data/nekyia/index.db')

beforeEach(() => {
  dir = mkdtempSync(join(realpathSync(tmpdir()), 'nekyia-background-'))
  process.env.XDG_DATA_HOME = join(dir, 'data')
  process.env.XDG_CONFIG_HOME = join(dir, 'config')
  process.env.NEKYIA_ROOT_OVERRIDE = join(dir, 'roots')
  const project = join(dir, 'roots/claude/projects/-w-api')
  mkdirSync(project, { recursive: true })
  mkdirSync(join(dir, 'data/nekyia'), { recursive: true })
  for (const id of ['0000000a', '0000000b']) {
    const sessionId = `${id}-0000-4000-8000-000000000001`
    writeFileSync(join(project, `${sessionId}.jsonl`), `${JSON.stringify({
      type: 'user', sessionId, cwd: '/w/api', uuid: 'u', parentUuid: null, timestamp: '2026-12-01T10:00:00.000Z',
      message: { role: 'user', content: 'why is the queue full' },
    })}\n`)
  }
})
afterEach(() => {
  for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key]
  Object.assign(process.env, saved)
  rmSync(dir, { recursive: true, force: true })
})

/** Collects everything up to and including the last event. */
function events(command?: string[]): Promise<RefreshEvent[]> {
  const seen: RefreshEvent[] = []
  return new Promise(resolve => { startRefresh(event => { seen.push(event); if (event.kind !== 'progress') resolve(seen) }, command) })
}
const consent = () => writeFileSync(join(dir, 'data/nekyia/consent-v1'), 'nekyia-index-consent-v1\n', { mode: 0o600 })

test('the process gets the environment of this moment, never the one Nekyia was started with', async () => {
  const mark = join(dir, 'home')
  await events([process.execPath, '-e', `require('fs').writeFileSync(${JSON.stringify(mark)}, String(process.env.XDG_DATA_HOME))`])
  expect(await Bun.file(mark).text()).toBe(join(dir, 'data'))
}, 20_000)

test('the index is refreshed in a process of its own, which tells how far it is', async () => {
  consent()
  const seen = await events()
  expect(seen[0]).toEqual({ kind: 'progress', done: 0, total: 2 })
  expect(seen.filter(event => event.kind === 'progress').at(-1)).toEqual({ kind: 'progress', done: 2, total: 2 })
  expect(seen.at(-1)).toEqual({ kind: 'done', errors: false })
  const db = IndexDb.openReadonly(index())
  expect(db.searchRefs()).toHaveLength(2)
  db.close()
  expect((await events())[0]).toEqual({ kind: 'progress', done: 0, total: 0 })
}, 20_000)

test('without consent nothing is read or created', async () => {
  const last = (await events()).at(-1)!
  expect(last.kind).toBe('failed')
  expect(existsSync(index())).toBe(false)
}, 20_000)

test('a configuration that cannot be honoured is the reason that is given', async () => {
  consent()
  mkdirSync(join(dir, 'config/nekyia'), { recursive: true })
  writeFileSync(join(dir, 'config/nekyia/config.json'), '{ broken')
  const last = (await events()).at(-1)!
  expect(last.kind === 'failed' && last.reason).toContain('refusing to index')
}, 20_000)

test('a process that ends or cannot start without a word has failed', async () => {
  expect(await events([process.execPath, '-e', 'process.exit(3)'])).toEqual([{ kind: 'failed', reason: 'the refresh stopped early' }])
  expect((await events([join(dir, 'missing')])).map(event => event.kind)).toEqual(['failed'])
}, 20_000)

test('stopping ends the process and says nothing more', async () => {
  const mark = join(dir, 'pid')
  const seen: RefreshEvent[] = []
  const stop = startRefresh(event => { seen.push(event) }, [process.execPath, '-e', `require('fs').writeFileSync(${JSON.stringify(mark)}, String(process.pid)); setInterval(() => {}, 1000)`])
  for (let i = 0; i < 200 && !existsSync(mark); i++) await Bun.sleep(20)
  const pid = Number(await Bun.file(mark).text())
  stop(); stop()
  let alive = true
  for (let i = 0; i < 100 && alive; i++) { try { process.kill(pid, 0) } catch { alive = false } await Bun.sleep(20) }
  expect(alive).toBe(false)
  expect(seen).toEqual([])
}, 20_000)

test('the process does not outlive a picker that was killed', async () => {
  consent()
  const mark = join(dir, 'pid')
  const child = `require('fs').writeFileSync(${JSON.stringify(mark)}, String(process.pid)); process.on('disconnect', () => process.exit()); setInterval(() => {}, 1000)`
  const parent = Bun.spawn([process.execPath, '-e', `const { startRefresh } = await import(${JSON.stringify(join(import.meta.dir, '../src/commands/background-refresh.ts'))}); startRefresh(() => {}, [process.execPath, '-e', ${JSON.stringify(child)}]); setInterval(() => {}, 1000)`], { stdout: 'ignore', stderr: 'ignore' })
  for (let i = 0; i < 300 && !existsSync(mark); i++) await Bun.sleep(20)
  const pid = Number(await Bun.file(mark).text())
  parent.kill('SIGKILL')
  let alive = true
  for (let i = 0; i < 200 && alive; i++) { try { process.kill(pid, 0) } catch { alive = false } await Bun.sleep(20) }
  expect(alive).toBe(false)
}, 20_000)

test('a refresh that is stopped takes the parts of transcripts it had set aside along', async () => {
  consent()
  const temp = join(dir, 'temp')
  mkdirSync(temp)
  process.env.TMPDIR = temp
  const sessionId = '0000000c-0000-4000-8000-000000000001'
  writeFileSync(join(dir, `roots/claude/projects/-w-api/${sessionId}.jsonl`), `${JSON.stringify({
    type: 'user', sessionId, cwd: '/w/api', uuid: 'u', parentUuid: null, timestamp: '2026-12-01T10:00:00.000Z', message: { role: 'user', content: 'x'.repeat(90_000_000) },
  })}\n`)
  const seen: RefreshEvent[] = []
  const stop = startRefresh(event => { seen.push(event) })
  const parts = () => readdirSync(temp).filter(name => name.startsWith('nekyia-jsonl-spool-'))
  for (let i = 0; i < 2000 && !parts().length; i++) await Bun.sleep(5)
  expect(parts()).toHaveLength(1)
  stop()
  for (let i = 0; i < 200 && parts().length; i++) await Bun.sleep(20)
  expect(parts()).toEqual([])
}, 30_000)

test('the first refresh of an index from an older version keeps its age until it is finished', async () => {
  consent()
  await events()
  const raw = new Database(index())
  raw.run("DELETE FROM meta WHERE key = 'refreshed_at'")
  raw.close()
  const written = new Date('2026-12-01T10:00:00Z')
  utimesSync(index(), written, written)
  const adapterSet = { adapters: [{ id: 'claude', manifest: { id: 'claude' }, detect: () => { throw new Error('x') }, discover: async () => { throw new Error('x') } } as unknown as Adapter], diagnostics: [] }
  const during: Array<number | null> = []
  await runReindex({ quiet: true, adapterSet, onProgress: () => { during.push(IndexDb.refreshedAt(index())) } })
  expect(during[0]).toBe(written.getTime())
}, 20_000)

test('a first run that stops halfway does not count as a refresh', async () => {
  consent()
  const during: Array<number | null> = []
  await runReindex({ quiet: true, adapterSet: { adapters: [], diagnostics: [] }, onProgress: () => { during.push(IndexDb.refreshedAt(index())) } })
  expect(during[0]).toBe(0)
  expect(IndexDb.refreshedAt(index())).toBeGreaterThan(0)
}, 20_000)

test('an exclusion that is saved while a refresh starts already counts', async () => {
  await runReindex({
    quiet: true,
    consent: async () => {
      mkdirSync(join(dir, 'config/nekyia'), { recursive: true })
      writeFileSync(join(dir, 'config/nekyia/config.json'), JSON.stringify({ exclude: ['/w/api', '/w/api/**'] }))
      return true
    },
  })
  const db = IndexDb.openReadonly(index())
  expect(db.allUids()).toEqual([])
  db.close()
}, 20_000)

test('a refresh that another one overtook ends without calling it a failure', async () => {
  consent()
  await events()
  const seen: RefreshEvent[] = []
  const project = join(dir, 'roots/claude/projects/-w-api')
  for (let i = 0; i < 400; i++) {
    const sessionId = `0000${String(i).padStart(4, '0')}-1000-4000-8000-000000000001`
    writeFileSync(join(project, `${sessionId}.jsonl`), `${JSON.stringify({ type: 'user', sessionId, cwd: '/w/api', uuid: 'u', parentUuid: null, timestamp: '2026-12-01T10:00:00.000Z', message: { role: 'user', content: 'x'.repeat(100_000) } })}\n`)
  }
  const db = IndexDb.open(index())
  await new Promise<void>(resolve => {
    startRefresh(event => {
      seen.push(event)
      if (event.kind !== 'progress') resolve()
      else if (seen.length === 1) db.beginRefresh()
    })
  })
  db.close()
  expect(seen.at(-1)).toEqual({ kind: 'done', errors: false, notice: 'Another refresh took over' })
}, 30_000)
