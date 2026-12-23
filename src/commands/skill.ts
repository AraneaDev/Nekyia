import { readFileSync } from 'node:fs'

/** Prints the skill that ships with this version, so it can be saved where an agent looks for skills. */
export function runSkill(): number {
  process.stdout.write(readFileSync(new URL('../../skills/nekyia/SKILL.md', import.meta.url), 'utf8'))
  return 0
}
