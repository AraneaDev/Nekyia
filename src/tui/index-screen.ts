/** The terminal while indexing owns it, before or between picker sessions. */
export interface IndexScreen {
  /** Held until leave() while the screen is open; printed at once afterwards. */
  error(message: string): void
  /** Idempotent. Restores the terminal, then prints held messages in order. */
  leave(): void
}

/** Called with what the process event carries, such as the error that nothing caught. */
type ScreenListener = (detail?: unknown) => void

/** Process and terminal access, injectable so tests never touch the real ones. */
export interface ScreenRuntime {
  stream: { isTTY?: boolean; write(text: string): unknown }
  term: string | undefined
  on(event: string, listener: ScreenListener): void
  off(event: string, listener: ScreenListener): void
  kill(signal: NodeJS.Signals): void
  exit(code: number): void
  /** Whether the terminal is ours now, rather than the shell's or another job's. */
  foreground(): boolean
  /** Runs a check every second until the returned function is called. */
  every(check: () => void): () => void
}

const ENTER = '\x1b[?1049h\x1b[2J\x1b[H'
/** Shows the cursor too, in case whatever ran on the screen had hidden it. */
const LEAVE = '\x1b[?25h\x1b[?1049l'
const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const

/** Whether indexing goes on behind the shell, so that the terminal is not ours to draw on. */
let away = false

/** Tells whoever draws on the index screen that the shell has the terminal now. */
export function indexScreenAway(): boolean {
  return away
}

/** Calls back when the process continues with the terminal in hand, until the returned function is called. */
export function whenContinued(repaint: () => void): () => void {
  /** The index screen listens first, so it has already come back when the shell gave the terminal up. */
  const listener = (): void => { if (!away) repaint() }
  process.on('SIGCONT', listener)
  return () => { process.off('SIGCONT', listener) }
}

/**
 * Uses stderr, the stream the consent prompt and the progress display already
 * write to, so their output cannot overtake the switch between screens.
 */
function processRuntime(): ScreenRuntime {
  return {
    stream: process.stderr,
    term: process.env.TERM,
    /** Listens for a process event. */
    on: (event, listener) => { process.on(event, listener) },
    /** Stops listening for a process event. */
    off: (event, listener) => { process.off(event, listener) },
    /** Sends a signal to this process. */
    kill: signal => { process.kill(process.pid, signal) },
    /** Ends this process. */
    exit: code => { process.exit(code) },
    /** Compares our process group with the one the terminal listens to. */
    foreground: () => {
      const { stdout, exitCode } = Bun.spawnSync(['ps', '-o', 'pgid=,tpgid=', '-p', String(process.pid)])
      const [own, front] = stdout.toString().trim().split(/\s+/u)
      return exitCode !== 0 || !front || own === front
    },
    /** Keeps checking without keeping the process alive. */
    every: check => {
      const timer = setInterval(check, 1000)
      timer.unref()
      return () => { clearInterval(timer) }
    },
  }
}

/**
 * Gives indexing a screen of its own, leaving the shell session untouched.
 *
 * The alternate screen takes everything on it along when it closes, so a
 * message printed there would never be read. Messages are held back instead
 * and printed once the normal screen is back. A terminal that cannot switch
 * gets neither sequences nor delays.
 */
export function openIndexScreen(
  print: (message: string) => void,
  runtime: ScreenRuntime = processRuntime(),
): IndexScreen {
  if (!runtime.stream.isTTY || runtime.term === 'dumb') {
    return { error: print, /** Nothing was opened. */ leave: () => {} }
  }
  const held: string[] = []
  let open = true
  /** Ends the wait for the terminal while indexing goes on in the background. */
  let stopWaiting: (() => void) | undefined
  /** Restores the terminal once, whichever way indexing ended. */
  const leave = (): void => {
    if (!open) return
    open = false
    stopWaiting?.()
    for (const [event, listener] of listeners) runtime.off(event, listener)
    if (!away) runtime.stream.write(LEAVE)
    away = false
    for (const message of held) print(message)
  }
  /** An error that nothing caught would otherwise be printed on a screen that closes. */
  const crash = (error: unknown): void => {
    leave()
    print(error instanceof Error ? error.stack ?? error.message : String(error))
    runtime.exit(1)
  }
  const listeners: [string, ScreenListener][] = [
    ['exit', () => { leave() }],
    ['uncaughtException', crash],
    ['unhandledRejection', crash],
    // Suspended, the shell gets its own screen; back in front, indexing gets this one again.
    ['SIGTSTP', () => { if (!away) runtime.stream.write(LEAVE); away = true; runtime.kill('SIGSTOP') }],
    ['SIGCONT', () => {
      if (!away) return
      stopWaiting?.()
      stopWaiting = undefined
      if (runtime.foreground()) {
        away = false
        runtime.stream.write(ENTER)
        return
      }
      // In the background the terminal belongs to someone else. A shell that brings a
      // running job to the front says nothing, so the signal comes from here then.
      stopWaiting = runtime.every(() => { if (runtime.foreground()) runtime.kill('SIGCONT') })
    }],
    // The listener is gone before the signal is sent again, so the default
    // action still ends the process and the shell sees how it died.
    ...SIGNALS.map((signal): [string, ScreenListener] => [signal, () => { leave(); runtime.kill(signal) }]),
  ]
  for (const [event, listener] of listeners) runtime.on(event, listener)
  runtime.stream.write(ENTER)
  return {
    /** Holds a message while the screen is open. */
    error: message => { if (open) held.push(message); else print(message) },
    leave,
  }
}
