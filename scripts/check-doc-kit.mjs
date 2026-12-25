#!/usr/bin/env node
// Copied by aranea-marketplace with the doc-kit. Fails when a made part was changed here, or the README misses a section.
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'

// Named here, because not every tool's linter knows the globals of Node.
const { console, process } = globalThis
const wrong = []
const sum = content => createHash('sha256').update(content).digest('hex')
// Git may have checked a text file out with Windows line endings.
const text = file => readFileSync(file, 'utf8').replaceAll('\r\n', '\n')

function part(readme, name) {
  const [start, end] = [`<!-- aranea-${name}:start -->\n`, `\n<!-- aranea-${name}:end -->`]
  const from = readme.indexOf(start)
  const to = readme.indexOf(end, from)
  return from < 0 || to < 0 ? undefined : { made: readme.slice(from + start.length, to), from, to: to + end.length }
}

try {
  const { files, readme: sums } = JSON.parse(readFileSync('.github/doc-kit.json', 'utf8'))
  for (const [file, expected] of Object.entries(files)) {
    if (!existsSync(file)) wrong.push(`${file} is missing.`)
    else if (sum(file.endsWith('.png') ? readFileSync(file) : text(file)) !== expected) wrong.push(`${file} was changed.`)
  }
  if (existsSync('website/kit')) {
    for (const name of readdirSync('website/kit')) if (!Object.hasOwn(files, `website/kit/${name}`)) wrong.push(`website/kit/${name} is not part of the kit.`)
  }

  const readme = text('README.md')
  const [top, end] = [part(readme, 'top'), part(readme, 'end')]
  if (top === undefined || sum(top.made) !== sums.top) wrong.push('The top of README.md was changed.')
  if (end === undefined || sum(end.made) !== sums.end) wrong.push('The end of README.md was changed.')
  if (top && end) {
    const own = readme.slice(top.to, end.from).replace(/^(```|~~~)[\s\S]*?^\1/gm, '').replace(/<!--[\s\S]*?-->/g, '')
    const sections = [...own.matchAll(/^## (.+)$/gm)].map(([, title]) => title.trim())
    const intro = own.split(/^## /m)[0]
    const picture = /!\[[^\]]+\]\([^)]+\)|<img\s[^>]*alt="[^"]+"/
    if (!/^[A-Za-z*`[]/m.test(intro.replace(/^\s*\[?!\[.*$/gm, ''))) wrong.push('README.md needs a paragraph below the top that says what the tool does.')
    if (!picture.test(own)) wrong.push('README.md needs a picture with an alt text.')
    if (!sections.includes('Install')) wrong.push('README.md needs a section "## Install".')
    else if (sections.at(-1) === 'Install') wrong.push('README.md needs a section after Install that shows a first task.')
  }
} catch (error) {
  wrong.push(`The doc-kit could not be read: ${error instanceof Error ? error.message : String(error)}`)
}
if (wrong.length > 0) {
  console.error(`${wrong.join('\n')}\nThe banner, the marked parts of README.md and website/kit are made in aranea-marketplace/doc-kit. Change them there and sync again.`)
  process.exit(1)
}
console.log('The doc-kit files are unchanged and README.md has every section.')
