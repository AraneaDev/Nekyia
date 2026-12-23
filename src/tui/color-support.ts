/** How many colors a terminal can show. */
export type ColorDepth = 'full' | '256' | 'basic'

/**
 * Reads how many colors the terminal shows from its environment.
 *
 * Windows Terminal shows them all but does not set COLORTERM, so taking only
 * that variable's word leaves it, and WSL inside it, with sixteen.
 */
export function colorDepth(env: Readonly<Record<string, string | undefined>>): ColorDepth {
  if (env.TERM === 'dumb') return 'basic'
  if (/^(?:truecolor|24bit)$/iu.test(env.COLORTERM ?? '') || env.WT_SESSION) return 'full'
  return /-256(?:color)?$/iu.test(env.TERM ?? '') ? '256' : 'basic'
}
