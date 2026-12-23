import { cutLine, lineWidth, type RichLine, type Segment } from './rich-text'
import { boundedPathTail, ellipsizedDisplayText } from './text'

/** One fact in the status line. The highest rank is the first to go when space runs out. */
export interface HeaderPart {
  text: string
  color?: string
  dim?: boolean
  rank: number
  /** What follows the text without a dot in between. */
  more?: RichLine
  /** What separates it from the fact before it, instead of a dot. */
  after?: string
}

const SEARCH_COLUMNS = 24
/** A long branch or project name gives up its end before another fact has to go. */
const NAME_COLUMNS = 28

/** Joins the facts with dots, leaving out the least important until they fit. */
function statusLine(parts: readonly HeaderPart[], columns: number): RichLine {
  let kept = parts.filter(part => part.text || part.more?.length)
  /** Draws what is left. */
  const line = (): RichLine => kept.flatMap(({ text, color, dim, more = [], after = ' · ' }, index): Segment[] => [
    ...(index ? [{ text: after, tone: 'dim' } as Segment] : []), { text, tone: dim ? 'dim' : 'plain', ...(color ? { color } : {}) }, ...more,
  ])
  if (lineWidth(line()) > columns) {
    kept = kept.map(part => part.rank < 2 ? part : { ...part, text: ellipsizedDisplayText(part.text, NAME_COLUMNS) })
  }
  while (kept.length > 1 && lineWidth(line()) > columns) {
    const rank = Math.max(...kept.map(part => part.rank))
    kept.splice(kept.findLastIndex(part => part.rank === rank), 1)
  }
  return columns > 0 ? cutLine(line(), columns) : []
}

/** The search field: its end stays visible, because that is where typing happens. */
function searchField(search: string, columns: number): RichLine {
  if (!search) return cutLine([{ text: 'type to search', tone: 'dim' }], columns)
  return columns < 2 ? [] : [{ text: boundedPathTail(search, columns - 1), tone: 'plain' }, { text: '█', tone: 'accent' }]
}

/** Name, search field and status, on one shared line or with the search on a line of its own. */
export function headerLines({ search, field: given, parts, columns, lines }: {
  /** Stands in the place of the search field. */
  field?: RichLine
  search: string; parts: readonly HeaderPart[]; columns: number; lines: 1 | 2
}): RichLine[] {
  const name: RichLine = [{ text: ' 憶', tone: 'accent' }, { text: ' nekyia', tone: 'bold' }]
  const prompt: Segment = { text: ' ▸ ', tone: 'accent' }
  if (lines === 2) {
    const status = statusLine(parts, columns - lineWidth(name) - 3)
    return [
      cutLine([...name, ...(status.length ? [{ text: ' · ', tone: 'dim' } as Segment, ...status] : [])], columns),
      cutLine([prompt, ...searchField(search, columns - 3)], columns),
    ]
  }
  const left: RichLine = [...name, { text: '  ', tone: 'plain' }, prompt]
  const room = columns - lineWidth(left)
  const status = statusLine(parts, room - (given ? lineWidth(given) : SEARCH_COLUMNS) - 2)
  // One empty column after the search and one at the edge of the screen.
  const space = room - (status.length ? lineWidth(status) + 2 : 0)
  const field = given ? cutLine(given, space) : searchField(search, space)
  const filler = ' '.repeat(Math.max(0, room - lineWidth(field) - lineWidth(status) - 1))
  return [cutLine([...left, ...field, ...(status.length ? [{ text: filler, tone: 'plain' } as Segment, ...status, { text: ' ', tone: 'plain' } as Segment] : [])], columns)]
}
