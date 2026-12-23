import { createRequire } from 'node:module'

/**
 * Loads a module that draws with React in React's production mode, which
 * reacts to keys faster than the development mode it picks by default.
 *
 * React reads NODE_ENV once, while loading. It is put back right after,
 * because the sessions Nekyia starts inherit the environment, and a stray
 * `production` makes tools such as npm leave out development dependencies.
 */
export async function withProductionReact<T>(load: () => Promise<T>): Promise<T> {
  const before = process.env.NODE_ENV
  process.env.NODE_ENV = 'production'
  try {
    const require = createRequire(import.meta.url)
    const { jsx } = require('react/jsx-runtime') as { jsx: (type: unknown, props: unknown, key?: unknown) => unknown }
    // Bun picks the JSX function from the directory it is started in, which is
    // the user's project, and may pick the one production React leaves empty.
    const development = require('react/jsx-dev-runtime') as { jsxDEV?: unknown }
    /** Draws an element the production way, dropping the arguments meant for debugging. */
    development.jsxDEV ??= (type: unknown, props: unknown, key?: unknown) => jsx(type, props, key)
    return await load()
  } finally {
    if (before === undefined) delete process.env.NODE_ENV
    else process.env.NODE_ENV = before
  }
}
