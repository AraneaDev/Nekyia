import console from 'node:console'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { URL, fileURLToPath } from 'node:url'
import { strict as assert } from 'node:assert'

const root = fileURLToPath(new URL('../', import.meta.url))
const dist = resolve(root, 'website/.vitepress/dist')
const docs = resolve(root, 'docs')
const base = '/'
const site = 'https://nekyia.aranea.dev' + base
const sitemap = readFileSync(resolve(dist, 'sitemap.xml'), 'utf8')
/** Notes that are never published. */
const notes = ['superpowers/', 'audits/']
const pages = readdirSync(docs, { recursive: true }).map(page => page.replaceAll('\\', '/'))
  .filter(page => page.endsWith('.md') && !notes.some(folder => page.startsWith(folder)))
  .map(page => page === 'README.md' ? 'all-pages.md' : page)
for (const page of pages) {
  const name = page.replace(/\.md$/, '.html')
  const html = readFileSync(resolve(dist, name), 'utf8')
  const url = site + page.replace(/(^|\/)index\.md$/, '$1').replace(/\.md$/, '')
  assert(html.includes('rel="canonical" href="' + url + '"'), 'Canonical URL for ' + page)
  assert(sitemap.includes('<loc>' + url + '</loc>'), 'Sitemap entry for ' + page)
  for (const [, path] of html.matchAll(/(?:href|src)="(\/[^"]*)"/g)) {
    assert(path.startsWith(base), page + ' escapes the project path: ' + path)
    const target = resolve(dist, decodeURIComponent(path.slice(base.length).split(/[?#]/)[0]))
    assert(existsSync(target) || existsSync(target + '.html'), page + ' links to missing ' + path)
  }
}
assert(!existsSync(resolve(dist, 'superpowers')))
assert(readdirSync(resolve(dist, 'assets/chunks')).some(name => name.includes('localSearchIndex')), 'Missing search index')
const media = resolve(docs, 'media')
const recording = readFileSync(resolve(media, 'demo.gif'))
const frame = [recording.readUInt16LE(6), recording.readUInt16LE(8)]
assert.deepEqual(frame, [1914, 1076], 'Unexpected demo dimensions')
for (const name of readdirSync(media).filter(name => name.endsWith('.svg') && name !== 'nekyia.svg' && !name.startsWith('banner'))) {
  const shot = readFileSync(resolve(media, name), 'utf8')
  // One capture shows the picker in a small window on purpose.
  const size = name === 'narrow.svg' ? [704, 644] : frame
  assert(shot.includes('viewBox="0 0 ' + size.join(' ') + '"'), 'Inconsistent dimensions in ' + name)
}
console.log('Verified ' + pages.length + ' pages, assets, search index and sitemap')
