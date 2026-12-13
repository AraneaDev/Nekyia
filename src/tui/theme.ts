/** Knossos palette with ANSI equivalents for terminals without true color. */
const rich = /^(truecolor|24bit)$/iu.test(process.env.COLORTERM ?? '')
export const accent = rich ? '#3bff9e' : 'greenBright'
export const secondary = rich ? '#b8a8ff' : 'magentaBright'
export const selection = rich ? '#16352d' : undefined
export const selectedText = rich ? '#edf3f6' : undefined
export const accentCode = rich ? '38;2;59;255;158' : '92'
