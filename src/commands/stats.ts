import { existsSync } from 'node:fs'
import { AGENT_CONTRACT_VERSION, emitAgentError } from '../agent-contract'
import { indexPath, loadConfigChecked } from '../config'
import { IndexDb } from '../core/db'
import { readFigures, scopeFigures, type ScopeFigures } from '../core/figures'
import { filterRows, readSessionSnapshot } from '../core/query'
import { chainIds } from '../core/session-chains'
import { barRow } from '../tui/bars'
import { boundedDisplayText } from '../tui/text'

/** What `nekyia stats` adds up, mirroring its flags. */
export interface StatsOptions {
  /** This directory and below; everything when absent. */
  cwd?: string
  client?: string
  since?: number
  until?: number
  json?: boolean
}

/** A number of things, and whether every session told how many it had. */
interface Counted { count: number; complete: boolean }

/** The figures as `--json` publishes them. */
export interface StatsReport {
  contractVersion: number
  directory: string | null
  client: string | null
  /** Related sessions count as one. */
  sessions: number
  thisWeek: number
  /** The last 28 local calendar days, today last. */
  days: Array<{ date: string; sessions: number }>
  clients: Array<{ client: string; share: number }>
  /** Null when no client recorded any. */
  prompts: Counted | null
  filesEdited: Counted & { most: string | null } | null
  busiest: { day: string; hour: number } | null
}

/** A local calendar day as year, month and day. */
function localDate(date: Date): string {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(part => String(part).padStart(2, '0')).join('-')
}

/** Puts the figures of the picker in the published shape. */
export function scopeReport(figures: ScopeFigures, { directory, client, now }: { directory: string | null; client?: string; now: number }): StatsReport {
  const today = new Date(now)
  const { sessions, thisWeek, days, clients, prompts, files, busiest } = figures
  return {
    contractVersion: AGENT_CONTRACT_VERSION, directory, client: client ?? null, sessions, thisWeek,
    days: days.map((some, at) => ({
      date: localDate(new Date(today.getFullYear(), today.getMonth(), today.getDate() - days.length + 1 + at)), sessions: some,
    })),
    clients,
    prompts: prompts === null ? null : { count: prompts, complete: !figures.promptsAtLeast },
    filesEdited: files === null ? null : { count: files.count, complete: !figures.filesAtLeast, most: files.most },
    busiest,
  }
}

/** A number with thousands apart. */
const count = (value: number): string => value.toLocaleString('en-US')

/** A share as a whole percentage. */
const percent = (share: number): string => `${share > 0 && share < 0.005 ? '<1' : Math.round(share * 100)}%`

/** The figures for reading in a terminal. */
export function statsText(report: StatsReport): string {
  const { sessions, thisWeek, days, clients, prompts, filesEdited, busiest } = report
  /** A figure, with a + when some sessions did not tell. */
  const figure = (some: Counted | null): string => some === null ? 'not recorded' : count(some.count) + (some.complete ? '' : '+')
  const rows: Array<[string, string, string?]> = [
    ['sessions', count(sessions), `${count(thisWeek)} this week`],
    ['your prompts', figure(prompts), prompts?.count ? `${count(Math.max(1, Math.round(prompts.count / sessions)))} per session` : ''],
    ['files edited', figure(filesEdited), filesEdited?.most ? `most: ${boundedDisplayText(filesEdited.most, 60)}` : ''],
    ['clients', clients.map(({ client, share }) => `${boundedDisplayText(client, 40)} ${percent(share)}`).join('  ')],
    ['busiest', busiest ? `${busiest.day}, around ${String(busiest.hour).padStart(2, '0')}:00` : '-'],
    [`last ${days.length} days`, barRow(days.map(day => day.sessions), 1, 0)],
  ]
  return [
    report.directory === null ? 'everywhere' : boundedDisplayText(report.directory, 200),
    ...rows.map(([label, value, remark]) => `  ${label.padEnd(12)}  ${remark ? `${value.padEnd(7)}  ${remark}` : value}`),
  ].join('\n')
}

/** Adds up the sessions of one directory, or of all. */
export async function runStats(opts: StatsOptions = {}): Promise<number> {
  const { config, problem } = loadConfigChecked()
  if (problem !== null) console.error(`warning: ${problem}`)
  const path = indexPath()
  if (!existsSync(path)) {
    if (opts.json) emitAgentError('index-not-found', 'index not found; run "nekyia index" first')
    else console.error('index not found; run "nekyia index" first')
    return 1
  }
  const db = IndexDb.openReadonly(path)
  try {
    const now = Date.now()
    const snapshot = readSessionSnapshot(db)
    const { cwd, client, since, until } = opts
    const refs = filterRows(db, config, snapshot, { cwd, client, since, until })
    if (!refs.length && !opts.json) {
      console.error(`no sessions ${cwd === undefined ? 'matched' : 'in this directory; --all adds up every directory'}`)
      return 0
    }
    const figures = scopeFigures(refs, chainIds(snapshot), readFigures(db, refs.map(({ uid }) => uid)), now)
    const report = scopeReport(figures, { directory: cwd ?? null, client, now })
    console.log(opts.json ? JSON.stringify(report, null, 2) : statsText(report))
    return 0
  } finally {
    db.close()
  }
}
