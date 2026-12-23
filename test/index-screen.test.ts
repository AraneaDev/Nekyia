import { IndexProgress } from '../src/commands/index-progress'
import { beforeEach, expect, test } from 'bun:test'
import { indexScreenAway, openIndexScreen, type ScreenRuntime } from '../src/tui/index-screen'

const ENTER = '\x1b[?1049h\x1b[2J\x1b[H'
const LEAVE = '\x1b[?25h\x1b[?1049l'

let log: string[]
let listeners: Map<string, (detail?: unknown) => void>
let runtime: ScreenRuntime
let front: boolean
let check: (() => void) | undefined
const print = (message: string) => { log.push(message) }

beforeEach(() => {
  log = []
  front = true
  check = undefined
  listeners = new Map()
  runtime = {
    stream: { isTTY: true, write: text => log.push(text) },
    term: 'xterm-256color',
    on: (event, listener) => { listeners.set(event, listener) },
    off: (event, listener) => { if (listeners.get(event) === listener) listeners.delete(event) },
    kill: signal => { log.push(`kill ${signal}`) },
    foreground: () => front,
    every: next => { check = next; return () => { check = undefined } },
    exit: code => { log.push(`exit ${code}`) },
  }
})

test('holds messages until the normal screen is back', () => {
  const screen = openIndexScreen(print, runtime)
  screen.error('one')
  screen.error('two')
  expect(log).toEqual([ENTER])
  screen.leave()
  screen.leave()
  screen.error('three')
  expect(log).toEqual([ENTER, LEAVE, 'one', 'two', 'three'])
  expect(listeners.size).toBe(0)
})

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
  test(`${signal} restores the screen and re-raises`, () => {
    openIndexScreen(print, runtime).error('held')
    listeners.get(signal)!()
    expect(log).toEqual([ENTER, LEAVE, 'held', `kill ${signal}`])
    expect(listeners.size).toBe(0)
  })
}

test('process exit restores the screen', () => {
  openIndexScreen(print, runtime)
  listeners.get('exit')!()
  expect(log).toEqual([ENTER, LEAVE])
})

for (const [name, change] of [
  ['a redirected stream', () => { runtime.stream.isTTY = false }],
  ['a dumb terminal', () => { runtime.term = 'dumb' }],
] as const) {
  test(`writes no sequences and holds nothing with ${name}`, () => {
    change()
    const screen = openIndexScreen(print, runtime)
    screen.error('now')
    screen.leave()
    expect(log).toEqual(['now'])
    expect(listeners.size).toBe(0)
  })
}

for (const event of ['uncaughtException', 'unhandledRejection']) {
  test(`an error that nothing caught is printed on the normal screen (${event})`, () => {
    openIndexScreen(print, runtime).error('held')
    const error = new Error('broken')
    error.stack = 'Error: broken\n    at somewhere'
    listeners.get(event)!(error)
    expect(log).toEqual([ENTER, LEAVE, 'held', error.stack, 'exit 1'])
  })
}

test('suspending gives the shell its own screen back, and continuing takes it again', () => {
  const screen = openIndexScreen(print, runtime)
  listeners.get('SIGTSTP')!()
  listeners.get('SIGCONT')!()
  screen.leave()
  expect(log).toEqual([ENTER, LEAVE, 'kill SIGSTOP', ENTER, LEAVE])
  expect(listeners.size).toBe(0)
})

test('continuing in the background leaves the terminal to the shell', () => {
  const screen = openIndexScreen(print, runtime)
  listeners.get('SIGTSTP')!()
  front = false
  listeners.get('SIGCONT')!()
  expect(indexScreenAway()).toBe(true)
  let drawn = ''
  const progress = new IndexProgress({ screen: true, stream: { isTTY: true, columns: 80, rows: 24, write: text => { drawn += text; return true } } })
  progress.scan()
  progress.close()
  expect(drawn).toBe('')
  check!()
  expect(log).toHaveLength(3)
  screen.leave()
  expect(indexScreenAway()).toBe(false)
  expect(log).toEqual([ENTER, LEAVE, 'kill SIGSTOP'])
})

test('the scan shows again after coming back from the shell, until it closes', () => {
  let drawn = ''
  let repaint = () => {}
  let forgotten = 0
  const progress = new IndexProgress({
    screen: true, onContinue: again => { repaint = again; return () => { forgotten++ } },
    stream: { isTTY: true, columns: 80, rows: 24, write: text => { drawn += text; return true } },
  })
  progress.scan()
  drawn = ''
  repaint()
  expect(drawn).toStartWith('\x1b[2J\x1b[H')
  expect(drawn).toContain('Scanning local session folders')
  progress.close()
  expect(forgotten).toBe(1)
})

test('coming to the front from the background brings the screen back', () => {
  const screen = openIndexScreen(print, runtime)
  listeners.get('SIGTSTP')!()
  front = false
  listeners.get('SIGCONT')!()
  front = true
  check!()
  expect(log.at(-1)).toBe('kill SIGCONT')
  listeners.get('SIGCONT')!()
  expect(log.at(-1)).toBe(ENTER)
  expect(check).toBeUndefined()
  expect(indexScreenAway()).toBe(false)
  screen.leave()
})
