import { expect, test } from 'bun:test'
import { DEFAULT_LAYOUT, type LayoutState } from '../src/core/layout-state'
import { browseLayout, moveRule, stackRows, type BrowseLayout } from '../src/tui/layout'

const at = (columns: number, rows: number, over: Partial<LayoutState> = {}) => browseLayout(columns, rows, { ...DEFAULT_LAYOUT, ...over })

for (const [columns, rows, over, expected] of [
  [318, 96, {}, { header: 'one', projects: 'sidebar', sidebarWidth: 22, preview: 'side', filesWidth: 64, previewWidth: 102, rules: true }],
  [150, 40, {}, { header: 'one', projects: 'sidebar', preview: 'side', filesWidth: 0 }],
  [140, 40, {}, { projects: 'sidebar', preview: 'side' }],
  [139, 40, {}, { projects: 'strip', sidebarWidth: 0, preview: 'side' }],
  [112, 40, {}, { header: 'one', projects: 'strip', preview: 'side' }],
  [111, 40, {}, { header: 'two', projects: 'strip', preview: 'below', listWidth: 111, previewWidth: 111 }],
  [100, 18, {}, { preview: 'below', rules: true }],
  [100, 17, {}, { projects: 'strip', preview: 'below', rules: false }],
  [200, 17, {}, { projects: 'strip', preview: 'below', rules: false }],
  [100, 12, {}, { projects: 'strip', preview: 'below' }],
  [100, 11, {}, { projects: 'hidden', preview: 'line', previewWidth: 100 }],
  [150, 40, { stacked: true }, { projects: 'sidebar', preview: 'below', previewWidth: 150 }],
  [150, 40, { stats: true }, { projects: 'strip', statsWidth: 26, preview: 'side' }],
  [139, 40, { stats: true }, { statsWidth: 0 }],
  [160, 17, { stats: true }, { statsWidth: 0 }],
  [160, 24, { stats: true, stacked: true }, { statsWidth: 26, previewWidth: 160, preview: 'below' }],
  [150, 40, { projects: false }, { projects: 'hidden', sidebarWidth: 0, preview: 'side' }],
  [150, 40, { preview: false }, { projects: 'sidebar', preview: 'hidden', previewWidth: 0 }],
  [100, 11, { preview: false }, { preview: 'hidden', bodyRows: 8 }],
] as const) {
  test(`${columns} by ${rows} with ${JSON.stringify(over)}`, () => {
    expect(at(columns, rows, over)).toMatchObject(expected)
  })
}

/** Columns the panes on one body line take, with their separators. */
function used(layout: BrowseLayout): number {
  const panes = [layout.sidebarWidth, layout.listWidth, ...(layout.preview === 'side' ? [layout.previewWidth, layout.filesWidth] : []), layout.statsWidth]
    .filter(width => width > 0)
  return panes.reduce((sum, width) => sum + width, panes.length - 1)
}

test('every size adds up and keeps the minimum widths, however the rule was moved', () => {
  for (let columns = 20; columns <= 400; columns += 3) for (const rows of [6, 11, 12, 17, 18, 24, 40, 100]) {
    for (const listShare of [null, 0, 0.2, 0.5, 0.8, 1]) for (const stats of [false, true]) for (const stacked of [false, true]) {
      const layout = at(columns, rows, { listShare, stats, stacked })
      const label = JSON.stringify({ columns, rows, listShare, stats, stacked, layout })
      if (used(layout) !== columns) throw new Error(label)
      if (layout.bodyRows < 1 || layout.listWidth < 1) throw new Error(label)
      if (layout.preview === 'side' && (layout.listWidth < 44 || layout.previewWidth < 30)) throw new Error(label)
      const chrome = (layout.header === 'one' ? 1 : 2) + (layout.projects === 'strip' ? 1 : 0) + (layout.rules ? 2 : 0) + 1
      if (rows > chrome && layout.bodyRows + chrome !== rows) throw new Error(label)
    }
  }
})

test('moving the rule shifts whole columns and stops at the minimums', () => {
  for (const columns of [112, 150, 318]) {
    const start = at(columns, 40)
    const wider = at(columns, 40, { listShare: moveRule(start, 4) })
    expect(wider.listWidth).toBe(start.listWidth + 4)
    expect(at(columns, 40, { listShare: moveRule(wider, -4) }).listWidth).toBe(start.listWidth)
    expect(at(columns, 40, { listShare: moveRule(start, 1000) }).previewWidth).toBe(30)
    expect(at(columns, 40, { listShare: moveRule(start, -1000) }).listWidth).toBe(44)
  }
})

test('a list above the preview takes its content and leaves the rest', () => {
  expect(stackRows(30, 3)).toEqual({ list: 5, preview: 24 })
  expect(stackRows(30, 9)).toEqual({ list: 9, preview: 20 })
  expect(stackRows(30, 500)).toEqual({ list: 12, preview: 17 })
  // A tall screen has rows to spare for both.
  expect(stackRows(90, 500)).toEqual({ list: 45, preview: 44 })
  expect(stackRows(9, 500)).toEqual({ list: 4, preview: 4 })
  for (let body = 1; body < 60; body++) {
    const rows = stackRows(body, 500)
    expect(rows.list).toBeGreaterThanOrEqual(1)
    expect(rows.list + rows.preview + (rows.preview ? 1 : 0)).toBe(body)
  }
})
