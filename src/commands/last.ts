import type { Config } from '../config'
import type { IndexDb } from '../core/db'
import { query, type QueryOpts, type Row } from '../core/query'
import { launchDefaults, runLaunch, type LaunchDependencies } from './launch'

/** Injection points for the newest-session launch, so the command can be tested without spawning anything. */
export interface LastDependencies extends LaunchDependencies {
  query(db: IndexDb, cfg: Config, opts: QueryOpts): Row[]
  cwd(): string
}

const defaults: LastDependencies = {
  ...launchDefaults,
  query,
  /** Returns the current working directory. */
  cwd: () => process.cwd(),
}

/** Launch the newest visible session under the current directory. */
export async function runLast(overrides: Partial<LastDependencies> = {}): Promise<number> {
  const deps: LastDependencies = { ...defaults, ...overrides }
  return runLaunch(deps, {
    what: 'the latest session',
    /** Takes the newest session the picker would show here. */
    choose: (db, cfg) => {
      const [target] = deps.query(db, cfg, { cwd: deps.cwd(), sort: 'recent', limit: 1 })
      return target ? { target } : { failure: 'no sessions matched the current directory' }
    },
  })
}
