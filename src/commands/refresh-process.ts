// Runs apart from the picker and reports to it. See background-refresh.ts.
import { setPriority } from 'node:os'
import type { RefreshEvent } from './background-refresh'
import { RefreshTakenOver } from '../core/db'
import { runReindex } from './reindex'

/** Often enough to look alive, seldom enough to cost nothing. */
const REPORT_MS = 50

/** Reports to the picker; resolves once the message is on its way. */
function send(event: RefreshEvent): Promise<void> {
  return new Promise(resolve => { process.send!(event, undefined, undefined, () => resolve()) })
}

/** Refreshes the index and ends with exactly one closing event. */
async function run(): Promise<void> {
  const errors: string[] = []
  let notice: string | undefined
  let scanned = false
  let reported = -Infinity
  let last: RefreshEvent
  try {
    const code = await runReindex({
      picker: true,
      /** The first run asks in the terminal; here there is nobody to ask. */
      consent: async () => false,
      /** Keeps a message for the picker. */
      onNotice: message => { notice = message },
      /** Keeps an error, which has no terminal to go to. */
      error: message => { errors.push(message) },
      /** Passes on how far it is, leaving out steps nobody could see. */
      onProgress: (done, total) => {
        if (scanned && done < total && performance.now() - reported < REPORT_MS) return
        scanned = true
        reported = performance.now()
        void send({ kind: 'progress', done, total })
      },
    })
    last = code === 0 ? { kind: 'done', errors: false, ...(notice ? { notice } : {}) }
      : scanned ? { kind: 'done', errors: true, notice: 'Run nek index for details' }
        : { kind: 'failed', reason: errors[0] ?? 'indexing needs permission first; run nek index' }
  } catch (error) {
    last = error instanceof RefreshTakenOver ? { kind: 'done', errors: false, notice: 'Another refresh took over' }
      : { kind: 'failed', reason: error instanceof Error ? error.message : String(error) }
  }
  await send(last)
}

if (import.meta.main && process.send) {
  // Without a picker there is nobody left to refresh for.
  process.on('disconnect', () => process.exit(0))
  // Exiting, unlike being killed, clears what was set aside on disk.
  process.on('SIGTERM', () => process.exit(0))
  try { setPriority(10) } catch { /* Only a courtesy to whoever is typing. */ }
  await run()
  process.exit(0)
}
