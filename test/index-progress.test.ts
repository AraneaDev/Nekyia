import { expect, test } from 'bun:test'
import { IndexProgress } from '../src/commands/index-progress'

function screen(tty = true, picker = true, quiet = false, columns = 80) {
  let time = 0
  let tick: (() => void) | undefined
  const frames: string[] = []
  const progress = new IndexProgress({
    picker, quiet, color: false,
    stream: { isTTY: tty, columns, rows: 24, write: (text) => frames.push(text) },
    now: () => time,
    repeat: (fn) => {
      tick = fn
      return () => { tick = undefined }
    },
  })
  return {
    frames, progress,
    last: () => frames.at(-1) ?? '',
    at(ms: number, done?: number, total = 100, client = 'codex') {
      time = ms
      if (done !== undefined) progress.progress({ done, total, client })
      else tick?.()
      return frames.at(-1) ?? ''
    },
    ticking: () => !!tick,
  }
}

test('discovery has no percentage and contributes no time to the first estimate', () => {
  const ui = screen()
  ui.progress.scan()
  expect(ui.last()).toContain('Scan folders')
  expect(ui.last()).not.toContain('%')
  ui.at(30000)
  ui.progress.start(100)
  expect(ui.last()).toContain('Search')
  expect(ui.at(31500, 5)).toContain('Estimating…')
  expect(ui.at(32000, 10)).toContain('About 20s left')
  expect(ui.last()).toContain('10/100')
  expect(ui.last()).toContain('10%')
  expect(ui.last()).toContain('codex')
})

test('waits for five reports and smooths bursts while allowing slower clients to raise ETA', () => {
  const ui = screen()
  ui.progress.start(100)
  expect(ui.at(2000, 4)).toContain('Estimating…')
  expect(ui.at(2500, 5)).toContain('About 50s left')
  expect(ui.at(2600, 15)).toContain('About 45s left')
  expect(ui.at(11600, 16, 100, 'other')).toContain('min left')
  expect(ui.last()).toContain('other')
})

test('stale estimates give way to elapsed time, resume with reports and stop on cleanup', () => {
  const ui = screen()
  ui.progress.start(100)
  const frame = ui.at(2000, 10)
  expect(ui.at(11999)).toBe(frame)
  expect(ui.at(12000)).toContain('Still indexing')
  expect(ui.last()).toContain('12s elapsed')
  expect(ui.last()).not.toContain('left')
  expect(ui.at(12100, 99)).toContain('Under 5s left')
  expect(ui.at(12101, 100)).toContain('Finishing…')
  ui.progress.close()
  expect(ui.ticking()).toBe(false)
  expect(ui.last()).toContain('\x1b[2K')
})

test('short standalone runs never promise search and fit narrow terminals with wide client names', () => {
  const ui = screen(true, false, false, 40)
  ui.progress.scan()
  ui.progress.start(2)
  ui.at(200, 1, 2, '界'.repeat(60) + '\n')
  expect(ui.at(201, 2, 2)).toContain('Finishing…')
  expect(ui.frames.join('')).not.toContain('Search')
  for (const frame of ui.frames) {
    for (const line of frame.split('\n')) expect(Bun.stringWidth(line)).toBeLessThan(40)
  }
})

test('unchanged scans skip hydration, redirected runs keep plain counts and quiet runs stay silent', () => {
  for (const ui of [screen(), screen(false), screen(true, true, true)]) {
    ui.progress.scan()
    ui.progress.start(0)
    ui.progress.close()
    expect(ui.frames.join('')).not.toContain('Estimating')
    expect(ui.ticking()).toBe(false)
  }
  for (const quiet of [true, false]) {
    const ui = screen(false, false, quiet)
    ui.progress.scan()
    ui.progress.start(1)
    ui.at(100, 1, 1)
    ui.progress.close()
    expect(ui.frames.join('')).toBe(quiet ? '' : '\rindexing 1/1 (100%)\n')
  }
})

test('throttles reports but immediately clears a stalled frame when completions resume', () => {
  const ui = screen()
  ui.progress.start(100)
  ui.at(10, 1)
  ui.at(20, 2)
  expect(ui.frames.length).toBe(1)
  expect(ui.at(250)).toContain('2/100')
  expect(ui.at(10020)).toContain('Still indexing')
  expect(ui.at(10030, 3)).toContain('3/100')
})

test('colored bars reset their styling before client text and cleanup', () => {
  const frames: string[] = []
  const progress = new IndexProgress({
    color: true,
    stream: { isTTY: true, columns: 80, rows: 24, write: text => frames.push(text) },
  })
  progress.start(1)
  progress.progress({ done: 1, total: 1, client: 'codex' })
  progress.close()
  expect(frames[1]).toMatch(/\x1b\[1;(?:92|38;2;59;255;158)m━+\x1b\[0m\n.*codex/)
})

test('the picker centers its loading screen and keeps it in place between phases', () => {
  const frames: string[] = []
  const progress = new IndexProgress({
    picker: true, screen: true, color: false, now: () => 0, repeat: () => () => {},
    stream: { isTTY: true, columns: 318, rows: 96, write: text => frames.push(text) },
  })
  progress.scan()
  progress.start(100)
  progress.progress({ done: 100, total: 100, client: 'codex' })
  /** The screen row a text ends up on, counted from the top of the cleared screen. */
  const row = (frame: string, text: string) => frame.slice(frame.lastIndexOf('\x1b') + 1).split('\n').findIndex(line => line.includes(text))
  expect(frames[0]!.startsWith('\x1b[2J\x1b[H')).toBe(true)
  // Twelve lines centered on ninety-six rows.
  expect(frames.map(frame => row(frame, '◇'))).toEqual([42, 42, 42])
  expect(row(frames.at(-1)!, 'Finishing…')).toBe(53)
})

test('setup in the normal terminal clears nothing but its own lines', () => {
  const frames: string[] = []
  const progress = new IndexProgress({
    picker: true, color: false, now: () => 0, repeat: () => () => {},
    stream: { isTTY: true, columns: 318, rows: 96, write: text => frames.push(text) },
  })
  progress.scan()
  expect(frames[0]).not.toContain('\x1b[')
  expect(frames[0]!.split('\n')[0]).toContain('◇')
  expect(frames[0]).toContain('Search')
})

test('a standalone run stays below what the shell already shows', () => {
  const ui = screen(true, false)
  ui.progress.scan()
  expect(ui.last()).not.toContain('\x1b[2J')
  expect(ui.last().split('\n')[0]).toContain('◇')
})
