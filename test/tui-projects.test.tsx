import { expect, test } from 'bun:test'
import React, { act, useEffect } from 'react'
import { renderToString } from 'ink'
import { render } from 'ink-testing-library'
import { DEFAULT_CONFIG } from '../src/config'
import { IndexDb } from '../src/core/db'
import { ProjectSidebar, projectStrip, type ProjectCount } from '../src/tui/Projects'
import { lineWidth } from '../src/tui/rich-text'
import { useSessions, type SessionsState } from '../src/tui/useSessions'
import type { SessionRef } from '../src/types'

const some = (n: number): ProjectCount[] => [{ cwd: null, label: 'all', count: 1204 },
  ...Array.from({ length: n - 1 }, (_, i) => ({ cwd: `/w/p${i}`, label: i % 7 ? `project-${i}` : `海海海海海海海海海海/${i}`, count: i % 5 }))]
const sidebar = (projects: ProjectCount[], selected: number, rows: number, columns = 22) =>
  renderToString(<ProjectSidebar projects={projects} selected={selected} rows={rows} columns={columns} />, { columns }).split('\n').map(line => Bun.stripANSI(line))
const strip = (projects: ProjectCount[], selected: number, columns: number) => projectStrip(projects, selected, columns).map(part => part.text).join('')

test('the sidebar lines names and counts up', () => {
  expect(sidebar(some(4).map(item => ({ ...item, label: item.label.slice(-9) })), 2, 6).map(line => line.trimEnd())).toEqual([
    '  PROJECTS', '  all            1204', '  …海海海海海/0     0', '▌ project-1         1', '  project-2         2', '',
  ])
})

test('the choice is always in the sidebar and the strip, and neither is ever too wide', () => {
  for (const count of [1, 5, 406]) for (const selected of [0, 1, Math.floor(count / 2), count - 1].filter(at => at < count)) {
    const projects = some(count)
    for (const columns of [19, 22]) for (const rows of [2, 10, 40]) {
      const lines = sidebar(projects, selected, rows, columns)
      expect(lines.length).toBeLessThanOrEqual(rows)
      expect(lines.filter(line => line.startsWith('▌'))).toHaveLength(1)
      for (const line of lines) expect(Bun.stringWidth(line)).toBeLessThanOrEqual(columns)
    }
    for (const columns of [20, 60, 139]) {
      const line = projectStrip(projects, selected, columns)
      expect(lineWidth(line)).toBeLessThanOrEqual(columns)
      expect(line.filter(part => part.selected)).toHaveLength(1)
    }
  }
})

test('projects with one name stay apart when their labels are cut', () => {
  const projects: ProjectCount[] = ['all', 'tim/customer-insights', 'root/customer-insights', 'work0/nekyia-website', 'work1/nekyia-website',
    'a-very-long-parent-one/api', 'a-very-long-parent-two/api', 'one/src/packages/core', 'two/src/packages/core'].map((label, i) => ({ cwd: i ? `/${label}` : null, label, count: 1 }))
  for (const columns of [19, 22]) {
    const names = sidebar(projects, 0, 12, columns).slice(1).map(line => line.slice(2, -3).trim()).filter(Boolean)
    expect(names).toHaveLength(projects.length)
    expect(new Set(names).size).toBe(projects.length)
  }
  expect(sidebar(projects, 0, 12)[2]).toMatch(/^ {2}tim\/…/u)
  const shared = 'an-extremely-long-project-name-here'
  const line = strip([projects[0]!, { cwd: '/a', label: `tim/${shared}`, count: 1 }, { cwd: '/b', label: `root/${shared}`, count: 1 }], 0, 139)
  expect(line).toMatch(/tim\/….*root\/…/u)
})

test('the strip marks what lies beyond either edge', () => {
  const projects = some(40)
  expect(strip(projects.slice(0, 3), 0, 139)).not.toMatch(/[‹›]/u)
  expect(strip(projects, 0, 60)).toMatch(/^ {2} all 1204 .*›$/u)
  expect(strip(projects, 20, 60)).toMatch(/^ ‹.* project-19 4 .*›$/u)
  expect(strip(projects, 39, 60)).toMatch(/^ ‹.* project-38 3 *$/u)
})

/** Mounts the picker state over an index and hands out its latest value. */
function mounted(db: IndexDb, cwd = '/') {
  let state: SessionsState | undefined
  const Harness = () => {
    const current = useSessions(db, DEFAULT_CONFIG, cwd)
    useEffect(() => { state = current })
    return null
  }
  const view = render(<Harness />)
  const run = (action: () => void) => {
    const environment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
    environment.IS_REACT_ACT_ENVIRONMENT = true
    try { act(action) } finally { delete environment.IS_REACT_ACT_ENVIRONMENT }
  }
  return { view, run, read: () => state! }
}
function indexed(): IndexDb {
  const db = IndexDb.open(':memory:')
  const add = (id: string, client: string, cwd: string, endedAt: number, title: string) => db.upsertHydrated({
    ref: { uid: `${client}:${id}`, client, nativeId: id, cwd, gitBranch: 'main', title, startedAt: 1, endedAt, turns: 1, parentNativeId: null, tier: 'resume', origin: 'manifest', sourcePaths: [], fingerprint: 'x' } satisfies SessionRef,
    prompts: [], prose: [], files: [], truncated: false,
  })
  add('1', 'claude', '/w/api', 30, 'needle one'); add('2', 'claude', '/w/web', 20, 'needle two'); add('3', 'codex', '/w/api', 10, 'other')
  return db
}
const counted = (state: SessionsState) => state.projects.map(item => `${item.label} ${item.count}`)

test('stepping goes round the projects and keeps the search', () => {
  const db = indexed()
  const { view, run, read } = mounted(db)
  expect(counted(read())).toEqual(['all 3', 'api 2', 'web 1'])
  run(() => read().setText('needle'))
  run(() => read().setSelected(1))
  const seen: Array<string | null> = []
  for (let i = 0; i < 3; i++) { run(() => read().stepProject(1)); seen.push(read().scope) }
  expect(seen).toEqual(['/w/api', '/w/web', null])
  run(() => read().stepProject(-1))
  expect(read().scope).toBe('/w/web')
  expect(read().projectIndex).toBe(2)
  expect(read().text).toBe('needle')
  expect(read().selected).toBe(0)
  expect(read().rows.map(row => row.uid)).toEqual(['claude:2'])
  run(() => read().toggleScope())
  expect(read().projectIndex).toBe(0)
  view.unmount(); db.close()
})

test('counts follow the filters, never the search text or the cursor', () => {
  const db = indexed()
  const { view, run, read } = mounted(db)
  const before = read().projects
  run(() => read().setText('needle'))
  run(() => read().move(1))
  expect(read().projects).toBe(before)
  run(() => read().setClient('codex'))
  // The order stays, and a project without a match stays reachable.
  expect(counted(read())).toEqual(['all 1', 'api 1', 'web 0'])
  run(() => read().stepProject(-1))
  expect(read().scope).toBe('/w/web')
  expect(read().rows).toEqual([])
  run(() => read().stepProject(1))
  expect(read().scope).toBeNull()
  view.unmount(); db.close()
})

test('a parent directory as scope is an entry of its own until it is left', () => {
  const db = indexed()
  const { view, run, read } = mounted(db, '/w')
  expect(counted(read())).toEqual(['all 3', 'w 3', 'api 2', 'web 1'])
  expect(read().projectIndex).toBe(1)
  run(() => read().stepProject(1))
  expect(read().scope).toBe('/w/api')
  expect(counted(read())).toEqual(['all 3', 'api 2', 'web 1'])
  view.unmount(); db.close()
})
