import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { URL, fileURLToPath } from 'node:url'
import { env } from 'node:process'
import { defineConfig } from 'vitepress'
import { SCRATCH_DIRECTORIES, brokenIndexLinks, readIndex, routeOf, sidebarOf, unlistedPages } from './navigation.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const docs = resolve(root, 'docs')
const repo = 'https://github.com/AraneaDev/Nekyia'
const ref = env.NEKYIA_DOCS_REF || 'main'
const {version} = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'))
const groups = readIndex(docs)
const problems = [...unlistedPages(docs, groups), ...brokenIndexLinks(docs, groups)]
if (problems.length) throw Error('Check docs/README.md for missing or unlisted pages: ' + problems.join(', '))
const icon = readFileSync(resolve(root, 'docs/media/nekyia.svg'), 'utf8')
const logo = 'data:image/svg+xml,' + encodeURIComponent(icon)
const base = '/'
const origin = 'https://nekyia.aranea.dev'

const card = 'https://nekyia.aranea.dev/og-image.png'
const cardAlt = "Nekyia — Find the conversation you almost remember."

export default defineConfig({
  title: 'Nekyia',
  description: 'Search across coding agents, resume sessions, hand work to another agent and recover saved context after a crash.',
  lang: 'en-US', base, cleanUrls: true, appearance: 'dark',
  srcDir: '../docs',
  srcExclude: SCRATCH_DIRECTORIES.map(dir => dir + '/**'),
  rewrites: { 'README.md': 'all-pages.md' },
  ignoreDeadLinks: false,
  sitemap: { hostname: origin + base },
  head: [
    ['meta', { property: 'og:image', content: card }],
    ['meta', { property: 'og:image:alt', content: cardAlt }],
    ['meta', { property: 'og:image:width', content: '1200' }],
    ['meta', { property: 'og:image:height', content: '630' }],
    ['meta', { name: 'twitter:card', content: 'summary_large_image' }],
    ['meta', { name: 'twitter:image', content: card }],
    ['meta', { name: 'twitter:image:alt', content: cardAlt }],
    ['link', { rel: 'icon', href: logo, type: 'image/svg+xml' }],
    ['meta', { name: 'theme-color', content: '#08090b' }],
    ['meta', { name: 'color-scheme', content: 'dark light' }],
  ],
  transformHead({ pageData }) {
    const path = pageData.relativePath.replace(/(?:index)?\.md$/, '')
    return [['link', { rel: 'canonical', href: origin + base + path }]]
  },
  vite: {
    // Pages under docs/ import Vue and VitePress from the separate site package.
    plugins: [{
      name: 'nekyia-docs-imports', enforce: 'pre',
      resolveId(id, importer, options) {
        if (importer?.startsWith(docs + '/') && /^(vue|vitepress)(\/|$)/.test(id)) {
          return this.resolve(id, fileURLToPath(import.meta.url), {...options, skipSelf: true})
        }
      },
    }],
  },
  markdown: { image: {lazyLoading: true} },
  themeConfig: {
    logo: {src: logo, alt: ''},
    nav: [
      {text: 'Explore', items: groups.map(group => ({text: group.title, link: routeOf(group.items[0].page)}))},
      {text:'All pages',link:'/all-pages'},
      {text:'v'+version,link:repo+'/releases/tag/v'+version},
    ],
    sidebar: sidebarOf(groups, repo+'/tree/'+ref),
    search: {provider:'local'},
    outline: {level:[2,3]},
    editLink: {pattern:repo+'/edit/main/docs/:path',text:'Edit this page on GitHub'},
    socialLinks: [{icon:'github',link:repo}],
    footer: {
      message: 'Built by <a href="https://tim-schipper.nl/en">Tim Schipper</a> and released as open source under <a href="https://aranea.dev">aranea.dev</a>.',
      copyright: '<a href="https://aranea.dev/tools/nekyia">Nekyia on aranea.dev</a> · Released under the MIT license.',
    },
  },
})
