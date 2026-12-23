/** The terminal while indexing owns it, before or between picker sessions. */
export interface IndexScreen {
  /** Held until leave() while the screen is open; printed at once afterwards. */
  error(message: string): void
  /** Idempotent. Restores the terminal, then prints held messages in order. */
  leave(): void
}

/** Process and terminal access, injectable so tests never touch the real ones. */
export interface ScreenRuntime {
  stream: { isTTY?: boolean; write(text: string): unknown }
  term: string | undefined
  on(event: string, listener: () => void): void
  off(event: string, listener: () => void): void
  kill(signal: NodeJS.Signals): void
}

const ENTER = '\x1b[?1049h\x1b[2J\x1b[H'
/** Shows the cursor too, in case whatever ran on the screen had hidden it. */
const LEAVE = '\x1b[?25h\x1b[?1049l'
const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const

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
  /** Restores the terminal once, whichever way indexing ended. */
  const leave = (): void => {
    if (!open) return
    open = false
    for (const [event, listener] of listeners) runtime.off(event, listener)
    runtime.stream.write(LEAVE)
    for (const message of held) print(message)
  }
  const listeners: [string, () => void][] = [
    ['exit', leave],
    // The listener is gone before the signal is sent again, so the default
    // action still ends the process and the shell sees how it died.
    ...SIGNALS.map((signal): [string, () => void] => [signal, () => { leave(); runtime.kill(signal) }]),
  ]
  for (const [event, listener] of listeners) runtime.on(event, listener)
  runtime.stream.write(ENTER)
  return {
    /** Holds a message while the screen is open. */
    error: message => { if (open) held.push(message); else print(message) },
    leave,
  }
}
