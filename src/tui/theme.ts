import { colorDepth } from './color-support'

/**
 * The picker's palette, with the terminal's own colors where it has only
 * sixteen. With 256 colors the drawing library picks the nearest ones.
 */
const depth = colorDepth(process.env)
const rich = depth !== 'basic'
export const accent = rich ? '#3bff9e' : 'greenBright'
export const onAccent = rich ? '#08130d' : 'black'
export const secondary = rich ? '#b8a8ff' : 'magentaBright'
export const selection = rich ? '#16352d' : undefined
export const selectedText = rich ? '#edf3f6' : undefined
/** Backgrounds that set panes apart. Sixteen colors have none to spare, so there lines do it. */
// The nearest of 256 colors to the first one is a bright teal.
export const panel = depth === 'full' ? '#191d26' : rich ? '#1c1c1c' : undefined
/** The background of a prompt in the history, and of the code below it. */
export const raised = depth === 'full' ? '#222a35' : rich ? '#262626' : undefined
export const sunken = depth === 'full' ? '#10141a' : rich ? '#121212' : undefined
export const zebra = rich ? '#15181d' : undefined
export const warning = rich ? '#e5c07b' : 'yellow'
export const inlineCode = rich ? '#9fd6c0' : 'cyan'
/** Props for text that is there to be found, not to be read first. A terminal's own dim is often too dark for that. */
export const quiet: { color?: string; dimColor?: boolean } = rich ? { color: '#74808a' } : { dimColor: true }
/** The same on the selected row, whose background would swallow it. */
export const quietSelected: { color?: string; dimColor?: boolean } = rich ? { color: '#a3b8b0' } : { dimColor: true }
/** Props for the lines between panes. */
export const ruled: { color?: string; dimColor?: boolean } = rich ? { color: '#333b43' } : { dimColor: true }
/** Colors of the clients seen most; the rest keep a color of the terminal. */
export const clientPalette: Readonly<Record<string, string>> = rich ? { claude: '#d68cff', codex: '#4fc3d9', opencode: '#8fd16f' } : {}
export const accentCode = depth === 'full' ? '38;2;59;255;158' : '92'
