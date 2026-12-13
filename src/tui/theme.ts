/** Reading Room colors. Keep text cues when Ink disables color or the terminal uses ANSI. */
const rich = /^(truecolor|24bit)$/iu.test(process.env.COLORTERM ?? '')
export const accent = rich ? '#efbb7f' : 'yellow'
export const secondary = rich ? '#bcb1df' : 'magentaBright'
export const selection = rich ? '#413343' : undefined
export const selectedText = rich ? '#fff7ed' : undefined
