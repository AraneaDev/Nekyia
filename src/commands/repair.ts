import {
  closeSync, constants, fstatSync, fsyncSync, lstatSync, mkdtempSync, openSync,
  readSync, renameSync, rmSync, writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'

const MAX_BYTES = 128 * 1024 * 1024

/** Examine each physical line independently. Never round-trip JSON through stringify. */
function inspect(source: Buffer) {
  const decoder = new TextDecoder('utf-8', { fatal: true })
  const clean = Buffer.allocUnsafe(source.length)
  const ranges: string[] = []
  let kept = 0, removed = 0, blanks = 0, offset = 0, line = 0, start = 0
  /** Bound the report even when a file contains millions of damaged rows. */
  function finishRange() {
    if (start && ranges.length < 20) ranges.push(start === line ? String(start) : `${start}-${line}`)
    else if (start && ranges.length === 20) ranges.push('…')
    start = 0
  }
  for (let pos = 0; pos < source.length;) {
    const lf = source.indexOf(10, pos)
    const end = lf === -1 ? source.length : lf + 1
    let valid = false
    let blank = false
    try {
      const text = decoder.decode(source.subarray(pos, end)).trim()
      if (text) {
        const value: unknown = JSON.parse(text)
        valid = value !== null && typeof value === 'object' && !Array.isArray(value)
      } else blank = true
    } catch (error) {
      // Invalid UTF-8 and malformed JSON are recoverable. Other failures must abort.
      if (!(error instanceof SyntaxError || error instanceof TypeError)) throw error
    }
    if (valid || blank) {
      finishRange()
      if (blank) blanks++
      else {
        kept++
        offset += source.copy(clean, offset, pos, end)
      }
    } else {
      start ||= line + 1
      removed++
    }
    line++
    pos = end
  }
  finishRange()
  return { kept, removed, blanks, ranges, clean: clean.subarray(0, offset) }
}

/** Create a private, exclusive file and flush its contents before proceeding. */
function save(path: string, bytes: Buffer): void {
  const fd = openSync(path, 'wx', 0o600)
  try {
    writeFileSync(fd, bytes)
    fsyncSync(fd)
  } finally { closeSync(fd) }
}

/** Preview by default. Only replace a stopped client's unchanged transcript after backup. */
export function runRepair(path: string, apply: boolean): number {
  const before = lstatSync(path, { bigint: true })
  if (!before.isFile() || before.nlink !== 1n) throw new Error('expected a regular transcript (no symlinks or hard links)')
  if (before.size > MAX_BYTES) throw new Error('repair supports transcripts up to 128 MiB')
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    /** Check both the open handle and the path in case the client rotated the file. */
    function checkUnchanged() {
      for (const stat of [fstatSync(fd, { bigint: true }), lstatSync(path, { bigint: true })]) {
        if (stat.dev !== before.dev || stat.ino !== before.ino || stat.size !== before.size ||
          stat.mtimeNs !== before.mtimeNs || stat.ctimeNs !== before.ctimeNs) {
          throw new Error('transcript changed during repair, stop the client and retry')
        }
      }
    }
    checkUnchanged()
    const source = Buffer.alloc(Number(before.size))
    for (let pos = 0; pos < source.length;) {
      const n = readSync(fd, source, pos, source.length - pos, pos)
      if (!n) throw new Error('transcript changed during repair')
      pos += n
    }
    const { kept, removed, blanks, ranges, clean } = inspect(source)
    checkUnchanged()
    console.log(`Valid rows: ${kept} · Malformed rows: ${removed}`)
    if (removed) console.log('Malformed lines: ' + ranges.join(', '))
    if (!kept) throw new Error('no valid JSON objects to recover, original left untouched')
    if (!removed) return 0
    if (blanks) console.log(`Blank lines to remove: ${blanks}`)
    if (!apply) {
      console.log('Preview only. Stop the client before using --apply to back up the original and remove malformed rows.')
      return 0
    }
    const dir = mkdtempSync(join(dirname(path), '.nekyia-repair-'))
    const backup = join(dir, 'original.bak')
    const replacement = join(dir, 'clean.tmp')
    save(backup, source)
    const directory = openSync(dir, constants.O_RDONLY | constants.O_DIRECTORY)
    try { fsyncSync(directory) } finally { closeSync(directory) }
    console.log('Backup: ' + backup)
    try {
      save(replacement, clean)
      checkUnchanged()
      renameSync(replacement, path)
    } finally { rmSync(replacement, { force: true }) }
    console.log('Repaired transcript. Run nek index to refresh the searchable copy.')
    return 0
  } finally { closeSync(fd) }
}
