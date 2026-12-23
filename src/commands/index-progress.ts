import { indexScreenAway, whenContinued } from '../tui/index-screen'
import { accentCode } from '../tui/theme'
import type { Progress } from '../core/hydrate'
import { boundedDisplayText } from '../tui/text'

const STALL_MS = 10_000

/** Runtime inputs for a transient stderr display and its monotonic clock. */
interface Options {
  /** Calls back when the process continues after being suspended. */
  onContinue?: (repaint: () => void) => () => void
  quiet?: boolean
  picker?: boolean
  /** Whether a screen of our own is open, which may be cleared and drawn on anywhere. */
  screen?: boolean
  stream?: { isTTY?: boolean; columns: number; rows: number; write(text: string): unknown }
  color?: boolean
  now?: () => number
  repeat?: (tick: () => void) => () => void
}

/** Keep the interval from extending the lifetime of an interrupted command. */
function repeat(tick: () => void): () => void {
  const timer = setInterval(tick, 250)
  timer.unref()
  return () => clearInterval(timer)
}

/** Round deliberately coarsely, especially for queues with several different clients. */
function remaining(seconds: number): string {
  if (seconds < 5) return 'Under 5s left'
  if (seconds < 60) return `About ${Math.round(seconds / 5) * 5}s left`
  return `About ${Math.round(seconds / 60)} min left`
}

/** Use the terminal palette on limited displays and leave monochrome output plain. */
function mint(text: string, color: boolean): string {
  return color && text ? `\x1b[1;${accentCode}m${text}\x1b[0m` : text
}

/** Static mark for the consent screen and the transient scan display. */
export function wordmark(columns: number, rows: number, color = false): string[] {
  return rows >= 20 && columns >= 48
    ? ['     ◇', '  ╲  │  ╱', '───  ◆  ───', '   ╱   ╲', '', 'N E K Y I A', ''].map(line => mint(line, color))
    : []
}

/** Owns the lines between discovery and the first diagnostic or summary. */
export class IndexProgress {
  private stream
  private now
  private interactive
  private color
  private lines = 0
  private percent = -1
  private started = 0
  private lastReport = 0
  private lastDraw = 0
  private sampleTime = 0
  private sampleDone = 0
  private rate = 0
  private report: Progress = { done: 0, total: 0, client: '' }
  private stop?: () => void
  private forget?: () => void

  /** Use stderr alone to decide whether cursor positioning is safe. */
  constructor(private options: Options = {}) {
    this.stream = options.stream ?? process.stderr
    this.now = options.now ?? performance.now.bind(performance)
    this.interactive = this.stream.isTTY && (options.stream !== undefined || process.env.TERM !== 'dumb')
    this.color = options.color ?? (!process.env.NO_COLOR && process.stderr.hasColors?.())
  }

  /** No total exists until discovery finishes. */
  scan(): void {
    if (!this.interactive || this.options.quiet) return
    if (this.options.screen) {
      // Coming back from the shell the screen is empty, and nothing else draws while folders are scanned.
      this.forget = (this.options.onContinue ?? whenContinued)(() => { this.lines = 0; this.draw(this.now()) })
    }
    this.draw(this.now())
  }

  /** Start the clock only for sessions actually queued. */
  start(total: number): void {
    if (!total || !this.interactive || this.options.quiet) return
    this.started = this.lastReport = this.now()
    this.report = { done: 0, total, client: '' }
    this.draw(this.started)
    this.stop = (this.options.repeat ?? repeat)(() => {
      const now = this.now()
      const stalled = now - this.lastReport >= STALL_MS
      if (this.lastReport > this.lastDraw || (stalled && now - this.lastDraw >= 1000)) this.draw(now)
    })
  }

  /** Sample batches instead of individual callbacks, which often arrive in bursts. */
  progress(report: Progress): void {
    if (this.options.quiet) return
    const { done, total } = report
    const percent = Math.floor(done / total * 100)
    if (!this.interactive) {
      if (percent !== this.percent) this.stream.write(`\rindexing ${done}/${total} (${percent}%)`)
      this.percent = percent
      return
    }

    const now = this.now()
    const resumed = now - this.lastReport >= STALL_MS
    this.lastReport = now
    this.report = report
    const elapsed = (now - this.started) / 1000
    const interval = elapsed - this.sampleTime
    if (elapsed >= 2 && done >= 5 && interval >= 1) {
      const sample = (done - this.sampleDone) / interval
      this.rate = this.rate ? this.rate + (sample - this.rate) * (1 - Math.exp(-interval / 5)) : sample
      this.sampleTime = elapsed
      this.sampleDone = done
    }
    if (resumed || done === total || now - this.lastDraw >= 100) this.draw(now)
  }

  /** Erase only our own lines, leaving scrollback untouched. */
  private erase(): string {
    return this.lines ? '\r\x1b[2K' + '\x1b[A\r\x1b[2K'.repeat(this.lines - 1) : ''
  }

  /** Fit the current terminal, dropping decoration before the count and ETA. */
  private draw(now: number): void {
    if (indexScreenAway()) return
    const { columns, rows } = this.stream
    const width = Math.max(1, Math.min(58, columns - 1))
    const margin = ' '.repeat(Math.max(0, Math.floor((Math.min(columns, 512) - width) / 2)))
    const { done, total, client } = this.report
    const lines = wordmark(columns, rows, this.color).map(line =>
      line ? ' '.repeat(Math.floor((width - 11) / 2)) + line : '')
    if (width >= 44 && rows >= 6) {
      const scan = total ? '✓ Scan folders' : mint('Scan folders', this.color)
      const index = mint('Index sessions', Boolean(total && this.color))
      const stages = scan + '  →  ' + index + (this.options.picker ? '  →  Search' : '')
      lines.push(' '.repeat(Math.floor((width - Bun.stringWidth(stages)) / 2)) + stages, '')
    }
    if (!total) {
      lines.push(boundedDisplayText('Scanning local session folders…', width))
    } else {
      const stalled = now - this.lastReport >= STALL_MS
      const eta = done === total ? 'Finishing…'
        : stalled ? `Still indexing · ${Math.floor((now - this.started) / 1000)}s elapsed`
        : this.rate ? remaining((total - done) / this.rate) : 'Estimating…'
      const count = `${done}/${total}`
      const percent = `${Math.floor(done / total * 100)}%`
      const left = width >= count.length + 25 ? 'Indexing sessions  ' + count : count
      lines.push(boundedDisplayText(left, width) + (width > left.length + percent.length
        ? ' '.repeat(width - left.length - percent.length) + mint(percent, this.color) : ''))
      if (rows >= 5 && width >= 24) {
        const filled = Math.floor(width * done / total)
        lines.push(mint('━'.repeat(filled), this.color) + '─'.repeat(width - filled))
      }
      const room = width - Bun.stringWidth(eta) - 2
      const label = room >= 20 ? 'Last processed · ' : ''
      const name = boundedDisplayText(client, room - label.length)
      const status = name ? label + name : ''
      lines.push(status + ' '.repeat(Math.max(0, room + 2 - Bun.stringWidth(status))) +
        mint(boundedDisplayText(eta, width), this.color))
    }
    // Measured with every line the later phase adds, so the frame never jumps.
    const height = total ? lines.length : lines.length + (rows >= 5 && width >= 24 ? 2 : 1)
    const above = this.options.screen ? Math.max(0, Math.floor((rows - height) / 2)) : 0
    const frame = [...Array.from({ length: above }, () => ''), ...lines.map(line => line ? margin + line : '')]
    // What consent left on a screen of our own can go.
    const start = this.lines ? this.erase() : this.options.screen ? '\x1b[2J\x1b[H' : ''
    this.stream.write(start + frame.join('\n'))
    this.lines = frame.length
    this.lastDraw = now
  }

  /** Clear before any diagnostic, including errors raised during discovery. */
  close(): void {
    this.stop?.()
    this.forget?.()
    if (this.lines && !indexScreenAway()) this.stream.write(this.erase())
    if (this.percent >= 0) this.stream.write('\n')
    this.lines = 0
    this.percent = -1
  }
}
