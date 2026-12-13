import { expect, test, spyOn } from 'bun:test'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { appendFileSync, linkSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { runRepair } from '../src/commands/repair'
import { planCli } from '../src/cli'

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'nek-repair-'))
  const file = join(dir, 'session.jsonl')
  const run = (...args: string[]) => Bun.spawnSync(['bun', 'src/cli.ts', 'repair', file, ...args])
  return { dir, file, run, cleanup: () => rmSync(dir, { recursive: true, force: true }) }
}

test('repair requires one explicit path and restricts --apply to repair', () => {
  expect(() => planCli(['repair'])).toThrow()
  expect(() => planCli(['repair', 'a', 'b'])).toThrow()
  expect(() => planCli(['repair', 'x.jsonl', '--yes'])).toThrow()
  expect(() => planCli(['index', '--apply'])).toThrow()
  expect(planCli(['repair', 'x.jsonl'], '/tmp')).toEqual({ kind: 'repair', path: '/tmp/x.jsonl', apply: false })
})

test('repair previews binary damage without writing, backs up exact bytes and preserves valid lines', () => {
  const { dir, file, run, cleanup } = fixture()
  try {
    const kept = ' {"text":"private 🐝","id":99999999999999999999}\r\n{"x":2}'
    const bytes = Buffer.concat([Buffer.from([255, 0, 10]), Buffer.from('{"bad"\n\n' + kept + '\n[]\n{"partial"')])
    writeFileSync(file, bytes)
    const preview = run()
    expect(preview.exitCode).toBe(0)
    expect(preview.stdout.toString()).toContain('1-2, 6-7')
    expect(preview.stdout.toString()).not.toContain('private')
    expect(readFileSync(file)).toEqual(bytes)
    expect(readdirSync(dir)).toEqual(['session.jsonl'])
    const applied = run('--apply')
    expect(applied.exitCode).toBe(0)
    const backup = applied.stdout.toString().match(/Backup: (.+)/)![1]!
    expect(readFileSync(backup)).toEqual(bytes)
    expect(statSync(backup).mode & 0o777).toBe(0o600)
    expect(readFileSync(file, 'utf8')).toBe(kept + '\n')
    expect(run('--apply').exitCode).toBe(0)
    expect(readdirSync(dir)).toHaveLength(2)
  } finally { cleanup() }
})

test('repair refuses an empty result, symlinks and hard links', () => {
  const { dir, file, run, cleanup } = fixture()
  try {
    writeFileSync(file, 'broken')
    expect(run('--apply').exitCode).toBe(1)
    expect(readFileSync(file, 'utf8')).toBe('broken')
    const original = join(dir, 'source.jsonl')
    writeFileSync(original, 'broken\n{}\n')
    rmSync(file)
    symlinkSync(original, file)
    expect(run('--apply').exitCode).toBe(1)
    rmSync(file)
    linkSync(original, file)
    expect(run('--apply').exitCode).toBe(1)
    expect(readFileSync(original, 'utf8')).toBe('broken\n{}\n')
  } finally { cleanup() }
})

test('a concurrent append after backup prevents replacement', () => {
  const { file, cleanup } = fixture()
  const spy = spyOn(console, 'log').mockImplementation((line: string) => {
    if (line.startsWith('Backup: ')) appendFileSync(file, '{"new":true}\n')
  })
  try {
    writeFileSync(file, 'invalid\n\n{}\n')
    expect(() => runRepair(file, true)).toThrow('changed during repair')
    expect(readFileSync(file, 'utf8')).toBe('invalid\n\n{}\n{"new":true}\n')
  } finally { spy.mockRestore(); cleanup() }
})
