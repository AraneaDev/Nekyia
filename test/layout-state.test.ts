import { afterEach, beforeEach, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_LAYOUT, layoutStore, settling, type LayoutState } from '../src/core/layout-state'

let dir: string
let file: string
beforeEach(() => { dir = mkdtempSync(join(realpathSync(tmpdir()), 'nekyia-layout-')); file = join(dir, 'picker-layout.json') })
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

const moved: LayoutState = { listShare: 0.4, projects: false, preview: true, stats: false, oneOffs: true }

test('a saved layout comes back and leaves the bookmarks file alone', async () => {
  expect(layoutStore(dir).load()).toEqual({ listShare: null, projects: true, preview: true, stats: true, oneOffs: false })
  await layoutStore(dir).save(moved)
  expect(layoutStore(dir).load()).toEqual(moved)
  expect(existsSync(join(dir, 'ui-state.json'))).toBe(false)
})

for (const [name, text] of [
  ['invalid JSON', '{"version":2,'],
  ['an array', '[]'],
  ['a wrong type', '{"version":2,"projects":"yes"}'],
  ['a layout that divided the width', '{"version":1,"listShare":0.4,"projects":true,"preview":true,"stacked":true,"stats":false}'],
  ['a share outside 0 to 1', '{"version":2,"listShare":1.5}'],
] as const) {
  test(`${name} loads as the default layout and is replaced by the next save`, async () => {
    writeFileSync(file, text)
    expect(layoutStore(dir).load()).toEqual(DEFAULT_LAYOUT)
    await layoutStore(dir).save(moved)
    expect(layoutStore(dir).load()).toEqual(moved)
  })
}

test('a file from a newer version is neither read nor replaced', async () => {
  const text = '{"version":3,"projects":false}'
  writeFileSync(file, text)
  expect(layoutStore(dir).load()).toEqual(DEFAULT_LAYOUT)
  expect(layoutStore(dir).save(moved)).rejects.toThrow('newer version')
  expect(readFileSync(file, 'utf8')).toBe(text)
})

test('missing and unknown keys are tolerated', () => {
  writeFileSync(file, '{"version":2,"projects":false,"later":true}')
  expect(layoutStore(dir).load()).toEqual({ ...DEFAULT_LAYOUT, projects: false })
})

test('quitting waits for a save that is still busy, and for the one queued behind it', async () => {
  const written: Array<number | null> = []
  const { store, settled } = settling({ load: () => DEFAULT_LAYOUT, save: async layout => { await Bun.sleep(20); written.push(layout.listShare) } })
  // The picker writes one layout at a time and then the latest.
  void (async () => { await store.save({ ...moved, listShare: 0.1 }); await store.save({ ...moved, listShare: 0.2 }) })()
  await settled()
  expect(written).toEqual([0.1, 0.2])
  const failing = settling({ load: () => DEFAULT_LAYOUT, save: async () => { throw new Error('locked') } })
  failing.store.save(moved).catch(() => {})
  await failing.settled()
})
