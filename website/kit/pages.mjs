import { posix } from 'node:path'

/** A page without its settings, and those settings as text. */
function parted(source) {
  const [, settings, body] = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(source) ?? [null, '', source]
  return { settings, body }
}

const setting = (settings, name) => new RegExp(`^\\s*${name}:\\s*(.+?)\\s*$`, 'm').exec(settings)?.[1].replace(/^(["'])(.*)\1$/, '$2')

const plain = text => text
  .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
  .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
  .replace(/<[^>]+>/g, '')
  .replace(/[*`]+/g, '')
  .replace(/\s+/g, ' ')
  .trim()

/** What a page is about in at most 160 characters: its own description, or else its first paragraph. */
export function describePage(source) {
  const { settings, body } = parted(source)
  const own = setting(settings, 'description') ?? setting(settings, 'tagline')
  if (own) return own
  const blocks = body.replace(/^(```|~~~)[\s\S]*?^\1/gm, '').replace(/<!--[\s\S]*?-->/g, '').split(/\r?\n\s*\r?\n/)
  const first = blocks.filter(block => !/^\s*(#|[-*+] |\d+\. |\||>|:::|<)/.test(block))
    .map(block => plain(block).replace(/(?:^|(?<=[.!?]) )[^.!?]*:$/, '')).find(text => text !== '')
  if (first === undefined || first.length <= 160) return first
  return first.slice(0, 159).replace(/\s+\S*$/, '') + '…'
}

/**
 * The Markdown of a page, for somebody who takes it away from the site.
 * @param source The file.
 * @param page Its path below the pages, such as `guides/start.md`.
 * @param site What `site.json` says, with `folder` for where the pages are in the repository.
 */
export function markdownOf(source, page, { docs, repository, folder, branch = 'main' }) {
  const { settings, body } = parted(source)
  const title = /^layout:\s*home/m.test(settings)
    ? ['# ' + setting(settings, 'name'), setting(settings, 'text'), setting(settings, 'tagline')].filter(Boolean).join('\n\n') + '\n\n'
    : ''
  const full = (path, isImage) => {
    if (/^(?:[a-z]+:|\/\/|#)/i.test(path)) return path
    const [, file, rest] = /^([^?#]*)(.*)$/.exec(path)
    const target = file.startsWith('/') ? file.slice(1) : posix.join(posix.dirname(page), file)
    const inRepository = posix.join(folder, target)
    if (isImage) return `${repository.replace('github.com', 'raw.githubusercontent.com')}/${branch}/${inRepository}${rest}`
    if (target.startsWith('../') && !/README\.md$/.test(target)) return `${repository}/blob/${branch}/${inRepository}${rest}`
    return `${docs}/${target.replace(/^(?:\.\.\/)+/, '')}${rest}`
  }
  const text = body.split(/(^(?:```|~~~)[\s\S]*?^(?:```|~~~)[^\n]*$)/m)
    .map((part, i) => i % 2 === 1 ? part : part.replace(/(!?)\[([^\]]*)\]\(([^)\s]+)\)/g, (_, bang, label, path) => `${bang}[${label}](${full(path, bang !== '')})`))
    .join('')
  return `${title}${text.trim()}\n`
}

/** The index an agent reads first: https://llmstxt.org. */
export function llms({ name, promise, docs }, sections) {
  const list = ({ title, items }) => `## ${title}\n\n${items.map(({ text, page, description }) => `- [${text}](${docs}/${page}.md)${description ? ': ' + description : ''}`).join('\n')}\n`
  return `# ${name}\n\n> ${promise}\n\n${sections.map(list).join('\n')}`
}

/** The sections of the index on GitHub, which doubles as the sidebar: `- [Title](page.md): what it is about`. */
export function readIndex(source) {
  const sections = []
  for (const line of source.replace(/\r?\n[ \t]+(?=[^\s*+-])/g, ' ').split(/\r?\n/)) {
    const section = /^## (.+)/.exec(line)
    if (section) sections.push({ title: section[1], items: [] })
    const item = /^- \[([^\]]+)\]\((?:\.\/)?([^#)]+)\.md\)(?::\s+(.+))?/.exec(line)
    if (!item || item[2].startsWith('../')) continue
    if (sections.length === 0) throw new Error(`Put ${item[2]}.md below a "## " heading in the index.`)
    sections.at(-1).items.push({ text: item[1], page: item[2], description: item[3] && plain(item[3]) })
  }
  return sections.filter(section => section.items.length > 0)
}
