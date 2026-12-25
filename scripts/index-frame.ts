/** Exercise the real display with repeatable sample timings for the README. */
import { IndexProgress } from '../src/commands/index-progress'

let elapsed = 0
const progress = new IndexProgress({ picker: true, screen: true, now: () => elapsed })
progress.scan()
progress.start(648)
elapsed = 26_000
progress.progress({ done: 419, total: 648, client: 'Codex' })
await Bun.sleep(15_000)
progress.close()
