/**
 * Builds the sandbox the README media is captured in: the invented transcripts
 * in test/fixtures/demo, indexed by the real indexer.
 *
 * HOME, both XDG directories and every client root (through
 * NEKYIA_ROOT_OVERRIDE) point into the given directory, so no real history can
 * reach the index, let alone a frame.
 *
 * Its projects are real, empty directories and its clients are commands that do
 * nothing, so the picker finds what it looks for, as it does for a user.
 *
 * The fixture is written as if "now" were ANCHOR. Its timestamps and file
 * times are shifted to the moment of capture, so the ages on screen, and so
 * the media itself, come out the same on every run.
 */
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = join(import.meta.dir, '..')
const fixture = join(root, 'test', 'fixtures', 'demo')
const ANCHOR = Date.parse('2026-01-15T12:00:00.000Z')

/** A directory only this user can write to, removed when the script ends. */
export function privateWork(): string {
  const dir = mkdtempSync(join(tmpdir(), 'nekyia-media-'))
  process.on('exit', () => { rmSync(dir, { recursive: true, force: true }) })
  return dir
}

/** This checkout's entry point, so a capture never depends on a global install. */
export const nekyia = join(root, 'bin', 'nekyia.mjs')

export interface Sandbox {
  HOME: string
  XDG_DATA_HOME: string
  XDG_CONFIG_HOME: string
  NEKYIA_ROOT_OVERRIDE: string
  PATH: string
}

/** Where the fixture says its projects are. */
const WORK = '/home/dev/work'

/** The directory that holds every project of the demo, where a capture starts. */
export function workDirectory(sandbox: Sandbox): string {
  return join(sandbox.HOME, 'work')
}

/** Moves every timestamp in the copied fixture from ANCHOR by delta, and every project to work. */
function shift(dir: string, delta: number, work: string): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) { shift(path, delta, work); continue }
    let latest = 0
    const text = readFileSync(path, 'utf8').replace(
      /"(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z)"/gu,
      (_match, stamp: string) => {
        const moved = Date.parse(stamp) + delta
        latest = Math.max(latest, moved)
        return `"${new Date(moved).toISOString()}"`
      },
    )
    for (const [, cwd] of text.matchAll(/"cwd":"([^"]+)"/gu)) {
      if (cwd!.startsWith(WORK)) mkdirSync(cwd!.replace(WORK, work), { recursive: true })
    }
    writeFileSync(path, text.replaceAll(WORK, work))
    // A transcript's age is its file time, so that moves with the content.
    if (latest) utimesSync(path, latest / 1000, latest / 1000)
  }
}

/** Recreates the sandbox under dir and indexes the fixture into it. */
export function prepareSandbox(dir: string): Sandbox {
  rmSync(dir, { recursive: true, force: true })
  const sandbox: Sandbox = {
    HOME: join(dir, 'home'),
    XDG_DATA_HOME: join(dir, 'data'),
    XDG_CONFIG_HOME: join(dir, 'config'),
    NEKYIA_ROOT_OVERRIDE: join(dir, 'roots'),
    PATH: `${join(dir, 'bin')}:${process.env.PATH}`,
  }
  for (const path of [sandbox.HOME, sandbox.XDG_DATA_HOME, sandbox.XDG_CONFIG_HOME, sandbox.NEKYIA_ROOT_OVERRIDE, join(dir, 'bin')]) mkdirSync(path, { recursive: true })
  for (const client of ['claude', 'codex']) writeFileSync(join(dir, 'bin', client), '#!/bin/sh\n', { mode: 0o755 })
  cpSync(fixture, sandbox.NEKYIA_ROOT_OVERRIDE, { recursive: true })
  shift(sandbox.NEKYIA_ROOT_OVERRIDE, Date.now() - ANCHOR, workDirectory(sandbox))

  const indexed = Bun.spawnSync(['bun', nekyia, 'index', '--yes', '--quiet'], {
    env: { ...process.env, ...sandbox },
  })
  if (!indexed.success) throw new Error(`index failed: ${indexed.stderr.toString().trim()}`)
  return sandbox
}

/**
 * A shell line that enters the sandbox and defines `nek` as this checkout, for
 * a tmux pane about to launch the picker.
 */
export function shellSetup(sandbox: Sandbox): string {
  const exports = Object.entries(sandbox).map(([key, value]) => `${key}='${value.replaceAll("'", "'\\''")}'`).join(' ')
  return `unset NO_COLOR; export COLORTERM=truecolor FORCE_COLOR=3 LANG=C.UTF-8 ${exports} PS1='$ '; nek() { bun ${nekyia} "$@"; }; clear`
}
