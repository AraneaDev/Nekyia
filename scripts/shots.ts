/**
 * Captures every interface state to docs/media, from the running picker.
 *
 *   bun run scripts/shots.ts             # all shots, as SVG
 *   bun run scripts/shots.ts inspect     # one shot by name
 *   bun run scripts/shots.ts --webp      # also write WebP beside each SVG
 *
 * SVG is the committed format: terminal output is text and rules, so it stays
 * crisp at any zoom and costs a fraction of a raster. WebP is there for places
 * that will not render SVG.
 *
 * The picker runs in the sandbox from scripts/demo-sandbox.ts: the invented
 * transcripts in test/fixtures/demo, indexed by the real indexer, with no way
 * to reach real history. Re-run this after any interface change; the shots
 * in the README are generated, not drawn.
 */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { prepareSandbox, privateWork, shellSetup, workDirectory, type Sandbox } from './demo-sandbox'

const root = join(import.meta.dir, '..')
const media = join(root, 'docs', 'media')
const work = privateWork()
const SESSION = 'nekyia-shots'

interface Shot {
  name: string
  what: string
  columns: number
  rows: number
  /** tmux keys sent after the picker is up. Strings starting with ':' are typed literally. */
  keys: string[]
  /** Text that must appear before the shot is taken. */
  settled?: string
}

/** A terminal that fills a 1080p screen: 1914 by 1076 pixels, just enough for the roomy layout. */
const WIDE = { columns: 224, rows: 58 }

const SHOTS: Shot[] = [
  {
    name: 'indexing',
    what: 'the indexing display with a controlled clock and sample counts',
    ...WIDE, keys: [],
  },
  {
    name: 'picker',
    what: 'browsing every session',
    ...WIDE,
    // The first row is the one session with several prompts and a branch, which
    // is everything the preview has to show.
    keys: ['Tab'],
  },
  {
    name: 'search',
    what: 'a query, with the match lit in each title',
    ...WIDE,
    // A query that matches once shows the feature; one that matches many shows
    // what it is for, which is picking a session out of a list at a glance.
    keys: ['Tab', ':the', 'Down', 'Down', 'Down', 'Down', 'Down'],
    settled: '\u25b8 the',
  },
  {
    name: 'passage',
    what: 'a quoted phrase matched inside a reply',
    ...WIDE,
    // The phrase is in the conversation, not the title, so the preview has to
    // show the passage it came from: the reason passage search exists.
    keys: ['Tab', ':"predate tenancy"'],
    settled: '\u25b8 "predate tenancy"',
  },
  {
    name: 'inspect',
    what: 'the history open at the second prompt',
    ...WIDE,
    keys: ['Tab', 'C-o', 'Right'],
    settled: 'prompt 2 of',
  },
  {
    name: 'scoped',
    what: 'narrowed to one project',
    ...WIDE,
    keys: ['Tab', 'Tab'],
  },
  {
    name: 'empty',
    what: 'a search that matched nothing',
    ...WIDE,
    keys: ['Tab', ':zzqqx'],
    settled: 'Nothing came up',
  },
  {
    name: 'narrow',
    what: 'the same picker on a narrow terminal',
    columns: 80, rows: 34,
    keys: ['Tab'],
  },
]

function run(command: string[]): string {
  const result = Bun.spawnSync(command)
  if (!result.success) {
    throw new Error(`${command.join(' ')} failed: ${result.stderr.toString().trim()}`)
  }
  return result.stdout.toString()
}

function pane(): string {
  return Bun.spawnSync(['tmux', 'capture-pane', '-t', SESSION, '-p']).stdout.toString()
}

const sleep = (ms: number) => Bun.sleepSync(ms)

/** Polls rather than guessing at a duration; the picker's start time varies. */
function waitFor(text: string, what: string, timeoutMs = 60_000): void {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (pane().includes(text)) return
    sleep(250)
  }
  throw new Error(`timed out waiting for ${what}\n--- pane ---\n${pane()}`)
}

function capture(shot: Shot, sandbox: Sandbox): void {
  Bun.spawnSync(['tmux', 'kill-session', '-t', SESSION])
  run([
    'tmux', 'new-session', '-d', '-s', SESSION,
    '-x', String(shot.columns), '-y', String(shot.rows), '-c', workDirectory(sandbox),
  ])
  const indexing = shot.name === 'indexing'
  const command = indexing ? `bun "${join(root, 'scripts', 'index-frame.ts')}"` : 'nek'
  run(['tmux', 'send-keys', '-t', SESSION, `${shellSetup(sandbox)}; ${command}`, 'Enter'])
  waitFor(indexing ? 'About 15s left' : 'type to search', `${shot.name} to appear`)

  for (const key of shot.keys) {
    if (key.startsWith(':')) run(['tmux', 'send-keys', '-t', SESSION, '-l', key.slice(1)])
    else run(['tmux', 'send-keys', '-t', SESSION, key])
    sleep(180)
  }
  if (shot.settled) waitFor(shot.settled, `${shot.name}: ${shot.settled}`)
  // One more beat so the measured layout has settled before the frame is taken.
  sleep(600)

  const out = join(media, `${shot.name}.svg`)
  run(['bun', 'run', join(root, 'scripts', 'capture-svg.ts'), SESSION, out, String(shot.columns), String(shot.rows)])
  if (alsoWebp) {
    const raster = out.replace(/\.svg$/u, '.webp')
    // Density lifts the rasteriser above the SVG's nominal size, so the text
    // is not resampled from a thumbnail.
    run(['convert', '-density', '192', '-background', 'none', out, '-quality', '92', raster])
  }
  Bun.spawnSync(['tmux', 'kill-session', '-t', SESSION])
  console.log(`  ${shot.name.padEnd(8)} ${shot.columns}x${shot.rows}  ${shot.what}`)
}

const argv = process.argv.slice(2)
const alsoWebp = argv.includes('--webp')
const wanted = argv.filter((value) => !value.startsWith('--'))
const chosen = wanted.length ? SHOTS.filter((shot) => wanted.includes(shot.name)) : SHOTS
if (!chosen.length) {
  console.error(`no such shot. known: ${SHOTS.map((shot) => shot.name).join(', ')}`)
  process.exit(2)
}

if (!Bun.spawnSync(['which', 'tmux']).success) {
  console.error('tmux is required: the shots are taken from a real terminal, not rendered')
  process.exit(2)
}

mkdirSync(media, { recursive: true })
console.log('indexing the demo fixture')
const sandbox = prepareSandbox(join(work, 'sandbox'))

for (const shot of chosen) capture(shot, sandbox)
console.log(`\nwrote ${chosen.length} shot(s) to docs/media`)
