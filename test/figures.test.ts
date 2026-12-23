import { afterEach, beforeEach, expect, test } from 'bun:test'
import { IndexDb, type SearchRef } from '../src/core/db'
import { knownFigures, readFigures, scopeFigures, type SessionFigures } from '../src/core/figures'
import { barRow } from '../src/tui/bars'
import type { SessionDoc } from '../src/types'

let db: IndexDb
beforeEach(() => { db = IndexDb.open(':memory:') })
afterEach(() => { db.close() })

const NOW = new Date(2026, 11, 23, 15).getTime()
/** Adds one session. */
function add(id: string, doc: Partial<SessionDoc>, over: Partial<SearchRef> = {}): void {
  db.upsertHydrated({
    ref: { uid: id, client: 'claude', nativeId: id, cwd: '/w', gitBranch: null, title: id, startedAt: 1, endedAt: NOW, turns: 1, parentNativeId: null, tier: 'resume', origin: 'manifest', sourcePaths: [], fingerprint: 'x', ...over },
    prompts: [], prose: [], files: [], truncated: false, ...doc,
  })
}
/** A session as the snapshot holds it. */
const ref = (uid: string, endedAt: number, client = 'claude') => ({ uid, client, endedAt }) as SearchRef

test('prompts are the typed ones, without the copies a client stored', () => {
  add('a', { dialogue: [
    { role: 'user', text: 'make the picker faster' }, { role: 'assistant', text: 'Done.' }, { role: 'user', text: 'Tool loaded.' },
    { role: 'user', text: 'yes' }, { role: 'user', text: 'yes' }, { role: 'assistant', text: 'Ok.' }, { role: 'user', text: 'yes' },
  ] })
  expect(readFigures(db, ['a']).get('a')!.prompts).toBe(3)
})

test('edited files count once, reads do not, and a client that recorded nothing says so', () => {
  add('a', { fileDetail: 'ordered', files: ['x', 'y'], fileEvents: [
    { kind: 'edit', path: 'x', turn: 0 }, { kind: 'write', path: 'x', turn: 0 }, { kind: 'read', path: 'y', turn: 0 },
  ] })
  add('b', { files: ['x'] })
  const figures = readFigures(db, ['a', 'b', 'gone'])
  expect(figures.get('a')!.edited).toEqual(['x'])
  expect(figures.get('b')!.edited).toBeNull()
  expect(figures.get('gone')).toEqual({ prompts: null, edited: null, activity: [], asked: [] })
  expect(knownFigures(db).size).toBe(3)
})

test('activity has a step per message up to ten, the longest at the top', () => {
  add('short', { dialogue: [{ role: 'user', text: 'x'.repeat(25) }, { role: 'assistant', text: 'y'.repeat(100) }] })
  expect(readFigures(db, ['short']).get('short')!.activity).toEqual([0.5, 1])
  add('long', { dialogue: Array.from({ length: 95 }, (_, i) => ({ role: 'assistant' as const, text: 'z'.repeat(i + 1) })) })
  const { activity } = readFigures(db, ['long']).get('long')!
  expect(activity).toHaveLength(10)
  expect(activity.at(-1)).toBe(1)
  expect([...activity].sort((a, b) => a - b)).toEqual([...activity])
})

test('the band adds up a project, by local calendar day', () => {
  const day = 86_400_000
  const known = new Map<string, SessionFigures>([
    ['a', { prompts: 4, edited: ['/w/app.ts', '/w/b.ts'], activity: [], asked: [] }], ['b', { prompts: 2, edited: ['/w/app.ts'], activity: [], asked: [] }], ['c', { prompts: 0, edited: null, activity: [], asked: [] }],
  ])
  const refs = [ref('a', NOW), ref('b', NOW - 6 * day), ref('c', NOW - 27 * day, 'codex'), ref('d', NOW - 40 * day)]
  const figures = scopeFigures(refs.slice(0, 3), uid => uid, known, NOW)
  expect(figures).toMatchObject({ counting: false, sessions: 3, thisWeek: 2, prompts: 6, files: { count: 2, most: 'app.ts' }, busiest: { hour: 15 } })
  expect([figures.days[0], figures.days[21], figures.days[27], figures.days.length]).toEqual([1, 1, 1, 28])
  expect(figures.clients.map(({ client, share }) => [client, Math.round(share * 100)])).toEqual([['claude', 67], ['codex', 33]])
  // One session that was not counted yet makes every sum a guess.
  expect(scopeFigures(refs, uid => uid, known, NOW)).toMatchObject({ counting: true, prompts: null, files: null })
  expect(scopeFigures([], uid => uid, known, NOW)).toMatchObject({ thisWeek: 0, counting: false, clients: [], prompts: null, files: null, busiest: null })
})

test('unusable and future times count nowhere', () => {
  const figures = scopeFigures([ref('a', Number.NaN), ref('b', 0), ref('c', NOW + 9 * 86_400_000)], uid => uid, new Map(), NOW)
  expect(figures.days.every(count => count === 0)).toBe(true)
})

test('bars fill their height and keep a line for nothing', () => {
  expect(barRow([0, 1, 2, 4, 8], 1, 0)).toBe('▁▁▂▄█')
  expect([barRow([0, 4, 8], 2, 0), barRow([0, 4, 8], 2, 1)]).toEqual(['  █', '▁██'])
  expect(barRow([0, 0], 1, 0)).toBe('▁▁')
  expect(barRow([], 2, 0)).toBe('')
})

test('related sessions count as one, and what they share once', () => {
  const same = [{ role: 'user' as const, text: 'build the picker' }, { role: 'assistant' as const, text: 'Done.' }, { role: 'user' as const, text: 'yes' }]
  add('root', { dialogue: same })
  add('fork1', { dialogue: [...same, { role: 'assistant', text: 'x' }, { role: 'user', text: 'yes' }] })
  add('fork2', { dialogue: [...same, { role: 'assistant', text: 'x' }, { role: 'user', text: 'make it wider' }] })
  const refs = ['root', 'fork1', 'fork2'].map(uid => ref(uid, NOW))
  expect(scopeFigures(refs, () => 'one', readFigures(db, refs.map(({ uid }) => uid)), NOW)).toMatchObject({ sessions: 1, thisWeek: 1, prompts: 4, clients: [{ client: 'claude', share: 1 }] })
})

test('a session that cannot be read has no figures, the rest do', () => {
  add('good', { dialogue: [{ role: 'user', text: 'hello there' }] })
  const read = db.figureFacts.bind(db)
  db.figureFacts = uids => { if (uids.includes('bad')) throw new Error('database disk image is malformed'); return read(uids) }
  const figures = readFigures(db, ['bad', 'good'])
  expect(figures.get('bad')).toMatchObject({ prompts: null, edited: null })
  expect(figures.get('good')!.prompts).toBe(1)
})

test('a total that misses a session says it is a minimum', () => {
  add('known', { dialogue: [{ role: 'user', text: 'hello there' }] })
  add('unread', {})
  const figures = scopeFigures([ref('known', NOW), ref('unread', NOW)], uid => uid, readFigures(db, ['known', 'unread']), NOW)
  expect(figures).toMatchObject({ counting: false, prompts: 1, promptsAtLeast: true })
  expect(scopeFigures([ref('known', NOW)], uid => uid, readFigures(db, ['known']), NOW).promptsAtLeast).toBe(false)
})
