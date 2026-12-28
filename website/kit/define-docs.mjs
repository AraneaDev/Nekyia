import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vitepress'

import { describePage, llms, markdownOf, readIndex } from './pages.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const read = file => readFileSync(file, 'utf8')
const site = JSON.parse(read(new URL('site.json', import.meta.url)))

/** Puts the menu of the Aranea tools in the place of VitePress' own title. For `vite.resolve.alias`. */
export const toolsTitle = { find: /^.*\/VPNavBarTitle\.vue$/, replacement: fileURLToPath(new URL('title.mjs', import.meta.url)) }

/** The version that was released last. A repository without releases has none. */
function version() {
  const manifest = resolve(root, '.release-please-manifest.json')
  return existsSync(manifest) ? JSON.parse(read(manifest))['.'] : undefined
}

/** The pages Git knows or would add. Notes that Git ignores are not part of the site. */
function pagesIn(docs, exclude) {
  const isOut = file => exclude.some(path => file === path || file.startsWith(path + '/'))
  const all = readdirSync(docs, { recursive: true }).map(file => file.replaceAll('\\', '/')).filter(file => file.endsWith('.md'))
  try {
    const known = new Set(execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: docs, encoding: 'utf8' }).split('\0'))
    return { pages: all.filter(file => known.has(file) && !isOut(file)), ignored: all.filter(file => !known.has(file) || isOut(file)) }
  } catch {
    return { pages: all.filter(file => !isOut(file)), ignored: all.filter(isOut) }
  }
}

/** The index of the pages. A page that is not in it stops the build. */
function indexOf(docs, pages) {
  const sections = readIndex(read(resolve(docs, 'README.md')))
  const listed = new Set(['README.md', 'index.md', ...sections.flatMap(({ items }) => items.map(({ page }) => page + '.md'))])
  for (const page of pages) if (!listed.has(page)) throw new Error(`Add ${page} to ${site.folder}/README.md`)
  return sections
}

/** Keeps relative links working on GitHub, and sends the ones to a file outside the pages there. */
const repositoryLinks = docs => md => {
  md.core.ruler.push('repository-links', state => {
    const source = state.env.realPath ?? state.env.path
    for (const token of state.tokens.flatMap(block => block.children ?? [])) {
      const href = token.type === 'link_open' && token.attrGet('href')
      if (!href || /^(?:[a-z]+:|[/#?])/i.test(href)) continue
      const [, path, suffix] = /^([^?#]+)(.*)$/.exec(href)
      const target = resolve(dirname(source), decodeURIComponent(path))
      const local = relative(docs, target).replaceAll('\\', '/')
      if (local === 'README.md') token.attrSet('href', '/all-pages' + suffix)
      if (!local.startsWith('../')) continue
      const file = relative(root, target).replaceAll('\\', '/')
      if (file.startsWith('../')) throw new Error('Outside repository: ' + href)
      token.attrSet('href', `${site.repository}/${statSync(target).isDirectory() ? 'tree' : 'blob'}/${site.branch ?? 'main'}/${file}${suffix}`)
    }
  })
}

/**
 * The settings of an AraneaDev documentation site. What is the same everywhere
 * is here; a site gives only what differs.
 * @param options.exclude Files and folders below the pages that are not part of the site.
 * @param options.nav Entries before "All pages".
 * @param options.markdown A function that gets the Markdown parser, for a site with its own rules.
 * @param options.vite Extra Vite settings.
 * @param options.config Any other VitePress setting, put over the ones made here.
 */
export function defineDocs({ exclude = [], nav = [], markdown, vite = {}, config = {} } = {}) {
  const docs = resolve(root, site.folder)
  const { pages, ignored } = pagesIn(docs, exclude)
  const index = indexOf(docs, pages)
  const sidebar = index.map(({ title, items }) => ({ text: title, items: items.map(({ text, page }) => ({ text, link: '/' + page })) }))
  const about = new Map(index.flatMap(({ items }) => items.map(({ page, description }) => [page + '.md', description])))
  const describe = (page, own) => own ?? about.get(page) ?? describePage(read(resolve(docs, page)))
  const logo = 'data:image/svg+xml,' + encodeURIComponent(read(new URL('mark.svg', import.meta.url)))
  const card = site.docs + '/og-image.png'
  const cardAlt = `${site.name}: ${site.promise}`
  const released = version()
  const isClean = config.cleanUrls === true
  const addressOf = page => `${site.docs}/${page.replace(/(^|\/)index\.md$/, '$1').replace(/\.md$/, isClean ? '' : '.html')}`

  return defineConfig({
    lang: 'en',
    title: site.name,
    description: site.promise,
    srcDir: relative(resolve(root, 'website'), docs),
    srcExclude: ignored,
    rewrites: { 'README.md': 'all-pages.md' },
    appearance: 'dark',
    lastUpdated: true,
    sitemap: { hostname: site.docs },
    head: [
      ['meta', { name: 'theme-color', content: '#08090b' }],
      ['meta', { property: 'og:type', content: 'website' }],
      ['meta', { property: 'og:site_name', content: site.name }],
      ['meta', { property: 'og:image', content: card }],
      ['meta', { property: 'og:image:alt', content: cardAlt }],
      ['meta', { property: 'og:image:width', content: '1200' }],
      ['meta', { property: 'og:image:height', content: '630' }],
      ['meta', { name: 'twitter:card', content: 'summary_large_image' }],
      ['meta', { name: 'twitter:image', content: card }],
      ['meta', { name: 'twitter:image:alt', content: cardAlt }],
      ['link', { rel: 'icon', href: logo, type: 'image/svg+xml' }],
    ],
    ...config,
    transformPageData(page, context) {
      if (page.isNotFound || page.relativePath === '404.md') return config.transformPageData?.(page, context)
      page.description = describe(page.filePath, page.frontmatter.description) ?? site.promise
      page.frontmatter.head = [
        ...page.frontmatter.head ?? [],
        ['link', { rel: 'canonical', href: addressOf(page.relativePath) }],
        ['link', { rel: 'alternate', type: 'text/markdown', href: `${site.docs}/${page.filePath}` }],
        ['meta', { property: 'og:title', content: page.title || site.name }],
        ['meta', { property: 'og:description', content: page.description }],
        ['meta', { property: 'og:url', content: addressOf(page.relativePath) }],
      ]
      return config.transformPageData?.(page, context)
    },
    async buildEnd(context) {
      for (const page of pages) {
        const file = resolve(context.outDir, page)
        mkdirSync(dirname(file), { recursive: true })
        writeFileSync(file, markdownOf(read(resolve(docs, page)), page, site))
      }
      writeFileSync(resolve(context.outDir, 'llms.txt'), llms(site, index.map(({ title, items }) => ({
        title, items: items.map(item => ({ ...item, description: describe(item.page + '.md') })),
      }))))
      await config.buildEnd?.(context)
    },
    markdown: { ...config.markdown, config: md => { repositoryLinks(docs)(md); markdown?.(md) } },
    vite: {
      ...vite,
      resolve: { ...vite.resolve, alias: [toolsTitle, ...vite.resolve?.alias ?? []] },
      // A repository can have another version of this package in its own node_modules, which the build would take.
      ssr: { ...vite.ssr, noExternal: ['estree-walker', ...vite.ssr?.noExternal ?? []] },
      plugins: [{
        // Pages outside website/ take Vue and VitePress from the packages of the site.
        name: 'docs-imports', enforce: 'pre',
        resolveId(id, importer, options) {
          if (importer?.replaceAll('\\', '/').startsWith(docs.replaceAll('\\', '/')) && /^(vue|vitepress)(\/|$)/.test(id)) {
            return this.resolve(id, fileURLToPath(import.meta.url), { ...options, skipSelf: true })
          }
        },
      }, ...vite.plugins ?? []],
    },
    themeConfig: {
      logo: { src: logo, alt: '' },
      search: { provider: 'local' },
      sidebar,
      socialLinks: [{ icon: 'github', link: site.repository }],
      outline: { level: [2, 3] },
      editLink: { pattern: `${site.repository}/edit/${site.branch ?? 'main'}/${site.folder}/:path`, text: 'Edit this page on GitHub' },
      lastUpdated: { text: 'Last updated', formatOptions: { dateStyle: 'medium' } },
      footer: {
        message: 'Built by <a href="https://tim-schipper.nl/en">Tim Schipper</a> and released as open source under <a href="https://aranea.dev">aranea.dev</a>.',
        copyright: 'Released under the MIT license.',
      },
      ...config.themeConfig,
      nav: [
        ...nav,
        { text: 'All pages', link: '/all-pages' },
        // The menu itself links to the page with all tools.
        ...(site.page.endsWith('/tools') ? [] : [{ text: 'Tool page', link: site.page }]),
        ...(released ? [{ text: 'v' + released, link: `${site.repository}/releases` }] : []),
      ],
    },
  })
}
