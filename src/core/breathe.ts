/** Long enough to cost nothing measurable, short enough that Ctrl+C feels immediate. */
const BREATHE_MS = 50

let last = 0

/**
 * Lets the event loop turn, at most once every 50 ms.
 *
 * Reading and storing transcripts is synchronous work behind promises that are
 * already settled, so awaiting it never reaches the event loop. Signal handlers
 * and timers run there, and without this Ctrl+C waits until indexing is done.
 */
export async function breathe(): Promise<void> {
  if (performance.now() - last < BREATHE_MS) return
  await new Promise<void>(resolve => { setImmediate(resolve) })
  last = performance.now()
}
