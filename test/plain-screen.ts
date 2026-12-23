import type { IndexScreen } from '../src/tui/index-screen'

/** Stands in for the indexing screen, so a test run never switches the developer's terminal. */
export function plainScreen(print: (message: string) => void): IndexScreen {
  return { error: print, leave: () => {} }
}
