import { beforeEach, expect, test } from 'bun:test'
import { openIndexScreen, type ScreenRuntime } from '../src/tui/index-screen'

const ENTER = '\x1b[?1049h\x1b[2J\x1b[H'
const LEAVE = '\x1b[?25h\x1b[?1049l'

let log: string[]
let listeners: Map<string, (detail?: unknown) => void>
let runtime: ScreenRuntime
const print = (message: string) => { log.push(message) }

beforeEach(() => {
  log = []
  listeners = new Map()
  runtime = {
    stream: { isTTY: true, write: text => log.push(text) },
    term: 'xterm-256color',
    on: (event, listener) => { listeners.set(event, listener) },
    off: (event, listener) => { if (listeners.get(event) === listener) listeners.delete(event) },
    kill: signal => { log.push(`kill ${signal}`) },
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
