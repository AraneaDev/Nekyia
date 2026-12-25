import { COLOURS, chooseForTui, colorDepth } from './kit/colours'

/**
 * The picker's palette: the house style, with the terminal's own colors where
 * it has only sixteen. With 256 colors the drawing library picks the nearest ones.
 */
const { COLORTERM, TERM, WT_SESSION } = process.env
const depth = colorDepth({ COLORTERM, TERM, WT_SESSION })
const rich = depth !== 'basic'
const kit = COLOURS[chooseForTui({ depth })]
/** A color as a drawing property; none where the terminal keeps its own. */
const own = (color: string | null): string | undefined => color ?? undefined
export const accent = kit.accent ?? 'greenBright'
export const onAccent = rich ? '#08130d' : 'black'
export const secondary = kit.second ?? 'magentaBright'
export const selection = own(kit.selected)
export const selectedText = own(kit.text)
/** Backgrounds that set panes apart. Sixteen colors have none to spare, so there lines do it. */
export const panel = own(kit.panel)
/** The background of a prompt in the history, and of the code below it. */
export const raised = own(kit.raised)
export const sunken = own(kit.sunken)
export const zebra = own(kit.stripe)
export const good = kit.good ?? 'greenBright'
export const warning = kit.look ?? 'yellow'
export const wrong = kit.wrong ?? 'redBright'
export const inlineCode = rich ? '#9fd6c0' : 'cyan'
/** Props for text that is there to be found, not to be read first. A terminal's own dim is often too dark for that. */
export const quiet: { color?: string; dimColor?: boolean } = rich ? { color: own(kit.quiet) } : { dimColor: true }
/** The same on the selected row, whose background would swallow it. */
export const quietSelected: { color?: string; dimColor?: boolean } = rich ? { color: own(kit.quietSelected) } : { dimColor: true }
/** Props for the lines between panes. */
export const ruled: { color?: string; dimColor?: boolean } = rich ? { color: own(kit.line) } : { dimColor: true }
/** Colors of the clients seen most; the rest keep a color of the terminal. */
export const clientPalette: Readonly<Record<string, string>> = rich ? { claude: '#d68cff', codex: '#4fc3d9', opencode: '#8fd16f' } : {}
export const accentCode = depth === 'full' ? '38;2;59;255;158' : '92'
