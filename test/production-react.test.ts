import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dir, '..')

/** Loads the picker's React in its own process, from a directory that is not this checkout. */
function loaded(nodeEnv: string | undefined, tsconfig?: string) {
  const cwd = mkdtempSync(join(tmpdir(), 'nekyia-react-'))
  try {
    if (tsconfig) writeFileSync(join(cwd, 'tsconfig.json'), tsconfig)
    const script = join(cwd, 'probe.ts')
    writeFileSync(script, `
      import { withProductionReact } from ${JSON.stringify(join(root, 'src/tui/production-react.ts'))}
      const { ProjectStrip } = await withProductionReact(() => import(${JSON.stringify(join(root, 'src/tui/Projects.tsx'))}))
      await import(${JSON.stringify(join(root, 'src/commands/pick.ts'))})
      const { default: React } = await import(${JSON.stringify(join(root, 'node_modules/react/index.js'))})
      const { renderToString } = await import(${JSON.stringify(join(root, 'node_modules/ink/build/index.js'))})
      const child = Bun.spawnSync([process.execPath, '-e', 'console.log(process.env.NODE_ENV ?? "unset")'])
      console.log(JSON.stringify({
        development: 'captureOwnerStack' in React,
        drawn: Bun.stripANSI(renderToString(React.createElement(ProjectStrip, { projects: [{ cwd: null, label: 'all', count: 3 }], selected: 0, columns: 40 }))).trim(),
        child: child.stdout.toString().trim(),
      }))`)
    const env: Record<string, string | undefined> = { ...process.env, NODE_ENV: nodeEnv }
    if (nodeEnv === undefined) delete env.NODE_ENV
    const run = Bun.spawnSync([process.execPath, script], { cwd, env })
    return run.exitCode ? run.stderr.toString() : JSON.parse(run.stdout.toString())
  } finally { rmSync(cwd, { recursive: true, force: true }) }
}

test('the picker draws with production React and leaves NODE_ENV as it was for the sessions it starts', () => {
  for (const nodeEnv of [undefined, 'development', 'production']) {
    expect(loaded(nodeEnv)).toEqual({ development: false, drawn: 'all 3', child: nodeEnv ?? 'unset' })
  }
  expect(loaded(undefined, '{"compilerOptions":{"jsx":"react-jsx"}}')).toEqual({ development: false, drawn: 'all 3', child: 'unset' })
}, 30_000)

test('a failed load puts NODE_ENV back', async () => {
  const { withProductionReact } = await import('../src/tui/production-react')
  const before = process.env.NODE_ENV
  await expect(withProductionReact(() => Promise.reject(new Error('broken')))).rejects.toThrow('broken')
  expect(process.env.NODE_ENV).toBe(before)
})
