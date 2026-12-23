import { expect, test } from 'bun:test'
import { reindexWith, type AdapterSet } from '../src/commands/reindex'
import { DEFAULT_CONFIG } from '../src/config'
import { IndexDb } from '../src/core/db'

const broken: AdapterSet = {
  adapters: [], diagnostics: [{ level: 'error', client: 'x', message: 'bad manifest', path: null }],
}

/** Runs a refusal against a throwaway index and returns what reached the sink. */
async function refused(quiet: boolean): Promise<string[]> {
  const db = IndexDb.open(':memory:')
  const seen: string[] = []
  try {
    expect(await reindexWith(db, DEFAULT_CONFIG, broken, { quiet, error: message => { seen.push(message) } })).toBe(1)
  } finally { db.close() }
  return seen
}

test('sends diagnostics to the supplied sink', async () => {
  expect(await refused(false)).toEqual(['[error] x: bad manifest'])
})

test('quiet silences the sink', async () => {
  expect(await refused(true)).toEqual([])
})
