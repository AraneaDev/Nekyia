#!/usr/bin/env node
// Copied by aranea-marketplace with the doc-kit. Fails when a made part was changed here, when the README misses a section, or when a text breaks a writing rule.
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { posix } from 'node:path'

// Named here, because not every tool's linter knows the globals of Node.
const { console, process } = globalThis
const wrong = []
const writing = []
const sum = content => createHash('sha256').update(content).digest('hex')
// Git may have checked a text file out with Windows line endings.
const text = file => readFileSync(file, 'utf8').replaceAll('\r\n', '\n')

function part(readme, name) {
  const [start, end] = [`<!-- aranea-${name}:start -->\n`, `\n<!-- aranea-${name}:end -->`]
  const from = readme.indexOf(start)
  const to = readme.indexOf(end, from)
  return from < 0 || to < 0 ? undefined : { made: readme.slice(from + start.length, to), from, to: to + end.length }
}

// Only phrases that are wrong wherever they stand. A word that is sometimes right, such as "actually", is for the writer to judge.
const PHRASES = [
  /\b(?:we|We|we're|We're|we've|We've|our|Our|ours)\b/g,
  /\bnot +(?:just|merely|simply)\b[^.;:|]{1,80}?(?:,|—) *(?:but|it's|it +is)\b/gi,
  /\b(?:it|this|that)(?:'s| +is) +not +(?:just +|merely +|simply +)?an? +[^.;:|]{1,60}?[,.;—] *(?:it's|it +is|this +is|that's)\b/gi,
  /\b(?:it|this|that) +isn't +(?:just +|merely +|simply +)?an? +[^.;:|]{1,60}?[,.;—] *(?:it's|it +is|this +is|that's)\b/gi,
  /\b(?:to +be +(?:fair|honest)|let's +be +(?:clear|honest)|I +want +to +be +(?:fair|honest|clear))\b/gi,
  /\bread +(?:that|this|it|the +list) +again\b/gi,
  /\b(?:worth +noting|important +to +note)\b/gi,
  /\bhere's +the +(?:thing|catch|kicker|trick)\b|\bthe +(?:result|catch|kicker)\?/gi,
  /\b(?:seamless(?:ly)?|effortless(?:ly)?|blazing(?:ly)?|game.chang(?:er|ing)|supercharg(?:e|es|ed|ing)|cutting.edge|leverag(?:e|es|ed|ing)|delv(?:e|es|ing)|empower(?:s|ed|ing)?|tapestry|testament +to)\b/gi,
  /[^\n|—]{0,25}[^\s|—] *— *[^\s|—][^\n|—]{0,25}/g,
]

/** The same text with everything that is not the writer's own sentence blanked, so that line numbers still count. */
function prose(source) {
  const blank = (by = ' ') => part => part.replace(/[^\n]/g, by)
  return source
    .replace(/<!--[\s\S]*?-->|^[ \t]*(```|~~~)[\s\S]*?^[ \t]*\1/gm, blank())
    .replace(/^[ \t]*>.*(?:\n[ \t]*\S.*)*/gm, blank())
    .replace(/`[^`\n]+`/g, blank('x'))
    .replace(/\]\([^)\n]*\)/g, blank())
    .replace(/<[^>\n]+>|https?:\/\/\S+/g, blank())
    .replace(/(?<![\w"])"(?:[^"\n]|\n(?!\s*\n))*"|“(?:[^”\n]|\n(?!\s*\n))*”/g, blank('x'))
}

function readWriting(file) {
  const lines = prose(text(file))
  // A sentence may go on at the next line. Only a new paragraph, item, heading or table row starts another one.
  const source = lines.replace(/(?<=^(?![ \t]*#{1,6}[ \t]).*\S[ \t]*)\n(?=[ \t]*[^\s|#])(?![ \t]*(?:[-*+]|\d+\.) )/gm, ' ')
  for (const phrase of PHRASES) {
    for (const { 0: found, index } of source.matchAll(phrase)) {
      writing.push(`${file}:${lines.slice(0, index + found.search(/\S/)).split('\n').length}: "${found.replace(/\s+/g, ' ')}"`)
    }
  }
}

/** The pages of the site: the index and every page that it lists. */
function pages() {
  const named = existsSync('website/kit/site.json') ? JSON.parse(readFileSync('website/kit/site.json', 'utf8')).folder : 'docs'
  const folder = posix.join(named, '.').replace(/\/$/, '')
  const index = posix.join(folder, 'README.md')
  if (!existsSync(index)) return []
  const listed = [...text(index).matchAll(/\]\(([^)#:\s]+\.md)(?:#[^)]*)?\)/g)].map(([, page]) => posix.join(folder, page))
  return [index, ...new Set(listed)].filter(page => page.startsWith(`${folder}/`) && existsSync(page))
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
  for (const file of ['README.md', ...pages()]) readWriting(file)
} catch (error) {
  wrong.push(`The doc-kit could not be read: ${error instanceof Error ? error.message : String(error)}`)
}
if (wrong.length > 0) {
  console.error(`${wrong.join('\n')}\nThe banner, the marked parts of README.md and website/kit are made in aranea-marketplace/doc-kit. Change them there and sync again.`)
}
if (writing.length > 0) {
  console.error(`${writing.join('\n')}\nWrite these sentences differently. The rules are at https://ui-kit.aranea.dev/writing.html`)
}
if (wrong.length + writing.length > 0) process.exit(1)
console.log('The doc-kit files are unchanged, README.md has every section and the texts follow the writing rules.')
