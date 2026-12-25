// AraneaDev UI kit 0.3.0, a copy from aranea-marketplace/ui-kit. Do not edit it here.
import { TOKENS } from './tokens'

/**
 * The brand's colours by role, and which set of them applies where. The parts
 * name a role and never a colour, so one layout serves every theme.
 */

/** A set of colours. `claude` holds Claude Code theme keys, the others raw colours. */
export type ColourSet = keyof typeof TOKENS.colours

/** What a colour is for. */
export type Tone = keyof typeof TOKENS.colours.dark

/** The colour of every role in every set. `null` leaves the terminal's own. */
export const COLOURS: Readonly<Record<ColourSet, Readonly<Record<Tone, string | null>>>> = TOKENS.colours

/** How many colours a terminal can show. */
export type ColorDepth = 'full' | '256' | 'basic'

/** The environment variables that say so. */
export interface TerminalEnv {
  readonly COLORTERM?: string | undefined
  readonly TERM?: string | undefined
  readonly WT_SESSION?: string | undefined
}

/**
 * How many colours the terminal shows, from its environment.
 *
 * Windows Terminal shows them all without setting COLORTERM, so going by that
 * variable alone would leave it, and WSL inside it, with sixteen.
 */
export function colorDepth(env: TerminalEnv): ColorDepth {
  if (env.TERM === 'dumb') return 'basic'
  if (/^(?:truecolor|24bit)$/iu.test(env.COLORTERM ?? '') || env.WT_SESSION) return 'full'
  return /-256(?:color)?$/iu.test(env.TERM ?? '') ? '256' : 'basic'
}

/**
 * The set a Claude Code pane is drawn in.
 *
 * Only a theme that is exactly `dark` or `light` says what is behind the pane.
 * "Auto (match terminal)" does not say what it became, the colour-blind and
 * ANSI themes are a choice to respect, and outside the terminal the theme row
 * may differ from what the app shows. All of those get Claude's own colours.
 * @param on.theme The value of the `theme` row in `/config`, whatever it is.
 * @param on.surface Where the pane is drawn, as `ui.render` names it.
 * @param on.depth How many colours the terminal shows.
 */
export function chooseForPane(on: { theme: unknown; surface: string; depth: ColorDepth }): 'dark' | 'light' | 'claude' {
  if (on.surface !== 'terminal' || on.depth !== 'full') return 'claude'
  return on.theme === 'dark' || on.theme === 'light' ? on.theme : 'claude'
}

/**
 * The set a terminal app is drawn in.
 * @param on.mode What the app knows about its terminal; dark when left out.
 * @param on.depth How many colours the terminal shows.
 */
export function chooseForTui(on: { mode?: 'dark' | 'light'; depth: ColorDepth }): 'dark' | 'light' | 'dark256' | 'basic' {
  if (on.depth === 'full') return on.mode ?? 'dark'
  return on.depth === '256' && on.mode !== 'light' ? 'dark256' : 'basic'
}
