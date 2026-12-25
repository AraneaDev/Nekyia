import { createRequire } from 'node:module'
import { colorDepth } from './kit/colours'

/** Sets variables and returns the function that puts back what was there. */
function borrowed(values: Record<string, string>): () => void {
  const before = Object.keys(values).map(key => [key, process.env[key]] as const)
  Object.assign(process.env, values)
  return () => {
    for (const [key, value] of before) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}

/**
 * Loads a module that draws the picker, with React in production mode, which
 * reacts to keys faster, and with every color the terminal has.
 *
 * Both libraries read the environment once, while loading. It is put back right
 * after, because the sessions Nekyia starts inherit it, and a stray `production`
 * makes tools such as npm leave out development dependencies.
 */
export async function withPickerRuntime<T>(load: () => Promise<T>): Promise<T> {
  const { COLORTERM, TERM, WT_SESSION } = process.env
  const restore = borrowed({ NODE_ENV: 'production', ...(colorDepth({ COLORTERM, TERM, WT_SESSION }) === 'full' ? { COLORTERM: 'truecolor' } : {}) })
  try {
    const require = createRequire(import.meta.url)
    const { jsx } = require('react/jsx-runtime') as { jsx: (type: unknown, props: unknown, key?: unknown) => unknown }
    // Bun picks the JSX function from the directory it is started in, which is
    // the user's project, and may pick the one production React leaves empty.
    const development = require('react/jsx-dev-runtime') as { jsxDEV?: unknown }
    /** Draws an element the production way, dropping the arguments meant for debugging. */
    development.jsxDEV ??= (type: unknown, props: unknown, key?: unknown) => jsx(type, props, key)
    return await load()
  } finally { restore() }
}
