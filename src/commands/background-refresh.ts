import { fileURLToPath } from 'node:url'

/** What a background refresh tells the picker. The last event is never `progress`. */
export type RefreshEvent =
  | { kind: 'progress'; done: number; total: number }
  /** With errors, some clients failed and the others are up to date. */
  | { kind: 'done'; errors: boolean; notice?: string }
  | { kind: 'failed'; reason: string }

/** The process that does the work, as a command line. */
function refreshCommand(): string[] {
  return [process.execPath, fileURLToPath(new URL('./refresh-process.ts', import.meta.url))]
}

/**
 * Refreshes the index in a process of its own, so that neither its work nor a
 * crash reaches the screen. Returns what stops it. Sessions that were already
 * stored stay stored, because each one is written as a whole.
 */
export function startRefresh(onEvent: (event: RefreshEvent) => void, command: string[] = refreshCommand()): () => void {
  let over = false
  /** Passes an event on, unless the last one was already given. */
  const tell = (event: RefreshEvent): void => {
    if (over) return
    if (event.kind !== 'progress') over = true
    onEvent(event)
  }
  let child: ReturnType<typeof Bun.spawn>
  try {
    child = Bun.spawn(command, {
      stdin: 'ignore', stdout: 'ignore', stderr: 'ignore', serialization: 'json',
      // Bun would hand over the environment this process was started with, not the current one.
      env: process.env,
      /** Receives what the process reports. */
      ipc: (event: RefreshEvent) => tell(event),
      /** A process that ends without a last word was killed or crashed. */
      onExit: () => { setTimeout(() => tell({ kind: 'failed', reason: 'the refresh stopped early' }), 50) },
    })
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    queueMicrotask(() => tell({ kind: 'failed', reason }))
    return () => { over = true }
  }
  child.unref()
  return () => {
    if (over) return
    over = true
    child.kill('SIGTERM')
  }
}
