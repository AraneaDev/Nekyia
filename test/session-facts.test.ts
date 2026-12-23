import { expect, test } from 'bun:test'
import { IndexDb } from '../src/core/db'
import { readFigures } from '../src/core/figures'
import { readSessionDetail } from '../src/core/session-detail'
import type { SessionDoc, SessionRef } from '../src/types'

const ref: SessionRef = {
  uid: 'a', client: 'claude', nativeId: 'a', cwd: '/w', gitBranch: null, title: 'Title', startedAt: 1, endedAt: 2,
  turns: 2, parentNativeId: null, tier: 'resume', origin: 'manifest', sourcePaths: [], fingerprint: 'x',
}

/** An index holding one session with these facts. */
function indexed(over: Partial<SessionDoc>): IndexDb {
  const db = IndexDb.open(':memory:')
  db.upsertHydrated({ ref, prompts: [], prose: [], files: [], truncated: false, ...over })
  return db
}

/** A recorded log of `[kind, path]` operations. */
function logged(events: Array<[string, string]>, over: Partial<SessionDoc> = {}): IndexDb {
  return indexed({
    fileDetail: 'ordered', files: [...new Set(events.map(([, path]) => path))],
    fileEvents: events.map(([kind, path]) => ({ kind, path, turn: 0 })) as SessionDoc['fileEvents'], ...over,
  })
}

test('one change anywhere in the log makes a file edited, however often it was read', () => {
  const db = logged([
    ['read', 'b.ts'], ['read', 'a.ts'], ['edit', 'a.ts'], ['read', 'a.ts'],
    ['write', 'w.ts'], ['delete', 'd.ts'], ['move', 'm.ts'], ['unknown', 'u.ts'], ['unknown', 'b.ts'],
  ])
  expect(readSessionDetail(db, 'a').files).toEqual({
    recorded: true, atLeast: false, edited: 4, read: 1, unknown: 1,
    entries: [
      { path: 'a.ts', state: 'edited' }, { path: 'd.ts', state: 'edited' }, { path: 'm.ts', state: 'edited' }, { path: 'w.ts', state: 'edited' },
      { path: 'b.ts', state: 'read' }, { path: 'u.ts', state: 'unknown' },
    ],
  })
  db.close()
})

test('a late edit and more files than are listed still count exactly', () => {
  const events: Array<[string, string]> = Array.from({ length: 1500 }, (_, i) => ['read', `f${String(i % 600).padStart(3, '0')}`])
  const db = logged([...events, ['edit', 'f599']])
  const files = readSessionDetail(db, 'a').files
  expect(files).toMatchObject({ edited: 1, read: 599, unknown: 0, atLeast: false })
  expect(files.entries).toHaveLength(200)
  expect(files.entries[0]).toEqual({ path: 'f599', state: 'edited' })
  db.close()
})

test('an incomplete log cannot prove that a file was only read', () => {
  const db = logged([['edit', 'a.ts'], ['read', 'b.ts']], { fileEventsTruncated: true, files: ['a.ts', 'b.ts', 'c.ts'] })
  expect(readSessionDetail(db, 'a').files).toMatchObject({ recorded: true, atLeast: true, edited: 1, read: 0, unknown: 2 })
  db.close()
})

test('without recorded operations the paths are listed and nothing is claimed about them', () => {
  const db = indexed({ files: ['b.ts', 'a.ts'] })
  expect(readSessionDetail(db, 'a').files).toEqual({
    recorded: false, atLeast: false, edited: 0, read: 0, unknown: 2,
    entries: [{ path: 'a.ts', state: 'unknown' }, { path: 'b.ts', state: 'unknown' }],
  })
  db.raw().exec("DROP TABLE session_file_event; UPDATE meta SET value = '3' WHERE key = 'schema_version'")
  expect(db.fileSummaryForUid('a')).toMatchObject({ edited: 0, read: 0, unknown: 2 })
  db.close()
})

test('prompts are the newest ones with their own numbers', () => {
  const dialogue = Array.from({ length: 300 }, (_, i) => [
    { role: 'user' as const, text: `prompt ${i + 1} ${'x'.repeat(600)}` }, { role: 'assistant' as const, text: 'reply' },
  ]).flat()
  const db = indexed({ dialogue })
  const { prompts } = readSessionDetail(db, 'a')
  expect(prompts).toMatchObject({ total: 300, atLeast: false })
  expect(prompts.lines).toHaveLength(200)
  expect(prompts.lines[0]).toMatchObject({ number: 101 })
  expect(prompts.lines.at(-1)).toMatchObject({ number: 300 })
  expect(prompts.lines.at(-1)!.text).toStartWith('prompt 300 ')
  expect(prompts.lines.at(-1)!.text).toHaveLength(512)
  db.close()
})

test('the last request and the prompts are what was typed, stored twice or not', () => {
  const user = (text: string) => ({ role: 'user' as const, text })
  const db = indexed({ dialogue: [
    user('build the picker please'), user('Tool loaded.'), user('ja'), { role: 'assistant' as const, text: 'ok' }, user('ja'), user('ja'),
    user(`The user sent a new message while you were working:\n${'long '.repeat(300)}end\n\nThis is how Claude Code surfaces messages`), user('/exit'),
    user('This session is being continued from a previous conversation'), user('Another Claude session sent a message:\nx'),
  ] })
  const detail = readSessionDetail(db, 'a')
  expect(detail.prompts.lines.map(line => [line.number, line.text.slice(0, 23)])).toEqual([[1, 'build the picker please'], [2, 'ja'], [3, 'ja'], [4, 'long long long long lon']])
  expect(detail.prompts.total).toBe(4)
  expect(detail.latestUser).toStartWith('long ')
  expect(detail.latestUser).toEndWith(' end')
  db.close()
  // A session nobody typed in still says what it was asked.
  const agent = indexed({ dialogue: [user('Another Claude session sent a message:\nreview this')] })
  expect(readSessionDetail(agent, 'a')).toMatchObject({ latestUser: 'Another Claude session sent a message:\nreview this', prompts: { total: 0 } })
  agent.close()
})

test('incomplete history gives a lower bound, and grouped text has no prompts to number', () => {
  const cut = indexed({ dialogue: [{ role: 'user', text: 'one' }, { role: 'user', text: 'two' }], truncated: true })
  expect(readSessionDetail(cut, 'a').prompts).toMatchObject({ total: 2, atLeast: true })
  cut.close()
  const grouped = indexed({ prompts: ['one', 'two'] })
  expect(readSessionDetail(grouped, 'a').prompts).toEqual({ total: null, atLeast: false, lines: [] })
  grouped.raw().exec("DROP TABLE session_turn; UPDATE meta SET value = '2' WHERE key = 'schema_version'")
  expect(grouped.askedTurns('a')).toEqual([])
  grouped.close()
})

test('both reads find their session through an index', () => {
  const db = indexed({})
  const seen: string[] = []
  const raw = db.raw()
  const query = raw.query.bind(raw)
  raw.query = ((sql: string) => { seen.push(sql); return query(sql) }) as typeof raw.query
  db.fileSummaryForUid('a')
  db.askedTurns('a')
  raw.query = query
  const plans = seen.filter(sql => /session_(file|turn)/u.test(sql)).map(sql => {
    const holes = Array.from({ length: raw.prepare(sql).paramsCount }, () => 'a')
    return (query(`EXPLAIN QUERY PLAN ${sql}`).all(...holes) as Array<{ detail: string }>).map(row => row.detail).join('\n')
  })
  expect(plans.length).toBeGreaterThanOrEqual(2)
  for (const plan of plans) expect(plan).not.toMatch(/SCAN session_(file|turn)/u)
  db.close()
})

test('a question asked again is a prompt, a replayed stretch is not', () => {
  const user = (text: string) => ({ role: 'user' as const, text })
  const reply = (text: string) => ({ role: 'assistant' as const, text })
  const again = indexed({ dialogue: [user('run the tests again'), reply('3 failures'), user('now fix the parser'), reply('Parser fixed.'), user('run the tests again'), reply('All green.')] })
  const detail = readSessionDetail(again, 'a')
  expect(detail.prompts.total).toBe(3)
  expect(detail.recent.map(turn => turn.text)).toEqual(['run the tests again', '3 failures', 'now fix the parser', 'Parser fixed.', 'run the tests again', 'All green.'])
  again.close()
  const first = [user('build the picker'), reply('a'), user('ja'), reply('b'), user('make it wider please'), reply('c')]
  const replayed = indexed({ dialogue: [...first, user('This session is being continued from a previous conversation'), ...first, user('and now push it')] })
  expect(readSessionDetail(replayed, 'a').prompts.lines.map(line => line.text)).toEqual(['build the picker', 'ja', 'make it wider please', 'and now push it'])
  replayed.close()
})

test('a question stays in view however many replies follow it', () => {
  const db = indexed({ dialogue: [{ role: 'user', text: 'do it all' }, ...Array.from({ length: 200 }, (_, i) => ({ role: 'assistant' as const, text: `step ${i}` }))] })
  expect(readSessionDetail(db, 'a').recent.map(turn => turn.text)).toEqual(['do it all', 'step 199'])
  db.close()
})

test('two questions stored again behind each other, or around a client command, count once', () => {
  const user = (text: string) => ({ role: 'user' as const, text })
  const reply = { role: 'assistant' as const, text: 'ok' }
  const db = indexed({ dialogue: [
    user('are there open comments'), reply, user('go and build it'), user('are there open comments'), user('go and build it'), reply,
    user('now write the plan'), user('/sandbox'), user('now write the plan'), reply, user('yes'), reply, user('go on'), reply, user('yes'), reply, user('go on'),
  ] })
  expect(readSessionDetail(db, 'a').prompts.lines.map(line => line.text)).toEqual(['are there open comments', 'go and build it', 'now write the plan', 'yes', 'go on', 'yes', 'go on'])
  db.close()
})

test('requests repeated after new replies all count, copies with the same replies do not', () => {
  const user = (text: string) => ({ role: 'user' as const, text })
  const reply = (text: string) => ({ role: 'assistant' as const, text })
  const ask = ['run the tests again', 'fix the parser please', 'show the diff please']
  const long = (word: string) => reply(`${word} `.repeat(20))
  const again = indexed({ dialogue: [user(ask[0]!), long('one'), user(ask[1]!), long('second'), user(ask[2]!), long('three'), user(ask[0]!), long('other'), user(ask[1]!), long('changed')] })
  expect(readSessionDetail(again, 'a').prompts.total).toBe(5)
  again.close()
  const first = [user(ask[0]!), long('one'), user(ask[1]!), long('second')]
  const copied = indexed({ dialogue: [...first, user(ask[2]!), long('three'), ...first, user('and push')] })
  expect(readSessionDetail(copied, 'a').prompts.lines.map(line => line.text)).toEqual([...ask, 'and push'])
  copied.close()
})

test('prompts that differ only past the part that is read stay apart', () => {
  const db = indexed({ dialogue: [{ role: 'user', text: `${'x'.repeat(9500)} one` }, { role: 'user', text: `${'x'.repeat(9500)} second` }] })
  const detail = readSessionDetail(db, 'a')
  expect(detail.prompts.total).toBe(2)
  expect(detail.recent).toHaveLength(2)
  expect(readFigures(db, ['a']).get('a')!.prompts).toBe(2)
  db.close()
})

test('a history longer than what is read gives a lower bound', () => {
  const db = indexed({ dialogue: Array.from({ length: 20_001 }, (_, i) => ({ role: 'user' as const, text: `question ${i}` })) })
  expect(readSessionDetail(db, 'a').prompts).toMatchObject({ atLeast: true, total: 20_000 })
  db.close()
})
