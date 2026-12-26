import { expect, test } from 'bun:test'
import { join, resolve } from 'node:path'
import { COLOURS, colorDepth } from '../src/tui/kit/colours'

const root = resolve(import.meta.dir, '..')

test('terminals that show every color are known by more than COLORTERM', () => {
  expect(colorDepth({ COLORTERM: 'truecolor' })).toBe('full')
  expect(colorDepth({ COLORTERM: '24bit', TERM: 'xterm' })).toBe('full')
  // Windows Terminal says so only by being there, also inside WSL.
  expect(colorDepth({ TERM: 'xterm-256color', WT_SESSION: 'a' })).toBe('full')
  expect(colorDepth({ TERM: 'xterm-256color' })).toBe('256')
  expect(colorDepth({ TERM: 'xterm' })).toBe('basic')
  expect(colorDepth({})).toBe('basic')
  expect(colorDepth({ TERM: 'dumb', WT_SESSION: 'a', COLORTERM: 'truecolor' })).toBe('basic')
})

/** What the theme and the drawing library settle on in a process with this environment. */
function chosen(env: Record<string, string>): unknown {
  const clean = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(COLORTERM|TERM|WT_|FORCE_COLOR|NO_COLOR|TERM_PROGRAM|CI$|GITHUB_ACTIONS|TMUX)/u.test(key)))
  const run = Bun.spawnSync([process.execPath, '-e', `
    Object.defineProperty(process.stdout, 'isTTY', { value: true })
    const { withPickerRuntime } = await import(${JSON.stringify(join(root, 'src/tui/picker-runtime.ts'))})
    const theme = await withPickerRuntime(() => import(${JSON.stringify(join(root, 'src/tui/theme.ts'))}))
    console.log(JSON.stringify([theme.accent, theme.selection ?? null, process.env.COLORTERM ?? null]))
  `], { env: { ...clean, ...env } })
  return run.exitCode ? run.stderr.toString() : JSON.parse(run.stdout.toString())
}

test('Windows Terminal gets the designed palette, and the sessions it starts keep their environment', () => {
  expect(chosen({ TERM: 'xterm-256color', WT_SESSION: 'a' })).toEqual(['#3bff9e', '#16352d', null])
  expect(chosen({ TERM: 'xterm' })).toEqual(['greenBright', null, null])
})

test('the grounds for 256 colors are greys, which the nearest match keeps out of the blues and teals', () => {
  const { panel, selected, raised, sunken, stripe } = COLOURS.dark256
  for (const ground of [panel, selected, raised, sunken, stripe]) expect(ground).toMatch(/^#([0-9a-f]{2})\1\1$/u)
})
