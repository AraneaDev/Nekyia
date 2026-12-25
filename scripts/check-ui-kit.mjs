#!/usr/bin/env node
// Copied by aranea-marketplace with the UI kit. Fails when the copy was changed here.
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const folder = process.argv[2] ?? 'hooks/kit'
const wrong = []
try {
  const { files } = JSON.parse(readFileSync(join(folder, 'kit.json'), 'utf8'))
  const present = readdirSync(folder)
  for (const [name, sum] of Object.entries(files)) {
    if (!present.includes(name)) {
      wrong.push(`${name} is missing`)
      continue
    }
    // Git may have checked the file out with Windows line endings.
    const text = readFileSync(join(folder, name), 'utf8').replaceAll('\r\n', '\n')
    if (createHash('sha256').update(text).digest('hex') !== sum) wrong.push(`${name} was changed`)
  }
  for (const name of present) if (name !== 'kit.json' && !Object.hasOwn(files, name)) wrong.push(`${name} is not part of the kit`)
} catch (error) {
  wrong.push(`the kit could not be read: ${error instanceof Error ? error.message : String(error)}`)
}
if (wrong.length > 0) {
  console.error(`The UI kit in ${folder} is not the one that was copied:\n  ${wrong.join('\n  ')}\nChange it in aranea-marketplace/ui-kit and sync again.`)
  process.exit(1)
}
console.log(`The UI kit in ${folder} is unchanged.`)
