import { expect, test } from 'bun:test'
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = join(import.meta.dir, '..')
const NODE = Bun.which('node') ?? 'node'

/** Hydrates 400 sessions of 10 ms solid work each, the shape real transcript parsing has. */
const BUSY = `
import { openIndexScreen } from './src/tui/index-screen'
import { hydrateAll } from './src/core/hydrate'
import { IndexDb } from './src/core/db'
import { DEFAULT_CONFIG } from './src/config'
const refs = Array.from({ length: 400 }, (_, i) => ({ uid: 'x:' + i, client: 'x', nativeId: String(i), cwd: '/p',
  gitBranch: null, title: 't', startedAt: 1, endedAt: 2, turns: 1, parentNativeId: null, tier: 'resume',
  origin: 'manifest', sourcePaths: [], fingerprint: 'f' }))
const adapter = { id: 'x', hydrate: async () => {
  const until = performance.now() + 10
  while (performance.now() < until);
  throw new Error('nothing to store')
} }
openIndexScreen(() => {}, { stream: { isTTY: true, write: text => process.stdout.write(text) }, term: 'xterm',
  on: (e, l) => process.on(e, l), off: (e, l) => process.off(e, l), kill: s => process.kill(process.pid, s) })
let told = false
await hydrateAll(IndexDb.open(':memory:'), DEFAULT_CONFIG, [adapter], refs, () => {
  if (!told) { told = true; process.stdout.write('BUSY') }
})
process.stdout.write('FINISHED')
`

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  test(`${signal} stops indexing that is busy, with the screen restored`, async () => {
    const child = spawn(process.execPath, ['-e', BUSY], { cwd: root, stdio: ['ignore', 'pipe', 'inherit'] })
    let out = ''
    child.stdout.on('data', chunk => {
      out += chunk
      if (String(chunk).includes('BUSY')) child.kill(signal)
    })
    const ended = await new Promise(resolve => child.on('close', (_code, by) => resolve(by)))
    expect(ended).toBe(signal)
    expect(out).not.toContain('FINISHED')
    expect(out).toEndWith('\x1b[?25h\x1b[?1049l')
  })
}

test('the launcher waits for the CLI to restore the terminal on Ctrl+C', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nekyia-launcher-'))
  try {
    writeFileSync(join(dir, 'bun'), `#!${NODE}
process.on('SIGINT', () => setTimeout(() => {
  process.stdout.write('RESTORED')
  process.removeAllListeners('SIGINT')
  process.kill(process.pid, 'SIGINT')
}, 200))
process.stdout.write('READY')
setInterval(() => {}, 1000)
`)
    chmodSync(join(dir, 'bun'), 0o755)
    // Its own process group, so the signal reaches both processes the way a terminal sends it.
    const child = spawn(NODE, [join(root, 'bin/nekyia.mjs')], {
      detached: true, env: { PATH: dir }, stdio: ['ignore', 'pipe', 'inherit'],
    })
    let out = ''
    let atExit = ''
    child.stdout.on('data', chunk => {
      out += chunk
      if (String(chunk).includes('READY')) process.kill(-child.pid!, 'SIGINT')
    })
    const ended = await new Promise(resolve => child.on('exit', (_code, by) => {
      // Give output already in the pipe a moment; the orphan would need 200 ms.
      setTimeout(() => { atExit = out; resolve(by) }, 50)
    }))
    expect(atExit).toContain('RESTORED')
    expect(ended).toBe('SIGINT')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
