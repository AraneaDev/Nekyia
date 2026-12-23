import { expect, test } from 'bun:test'
import { DEFAULT_LAYOUT, type LayoutState } from '../src/core/layout-state'
import { browseLayout, moveRule } from '../src/tui/layout'

/** The layout at a size, with changes to the defaults. */
const at = (columns: number, rows: number, over: Partial<LayoutState> = {}, lines?: number, names?: number) =>
  browseLayout(columns, rows, { ...DEFAULT_LAYOUT, ...over }, lines, names)

test('each part appears when it has room', () => {
  expect(at(318, 96)).toMatchObject({ header: 'one', figures: 'band', projects: 'sidebar', airy: true, roomy: true, margin: 1, gap: 2 })
  expect(at(150, 24)).toMatchObject({ header: 'one', figures: 'line', projects: 'sidebar', airy: false, roomy: false, margin: 0, gap: 1 })
  expect(at(112, 40)).toMatchObject({ header: 'one', figures: 'band', projects: 'strip' })
  expect(at(80, 24)).toMatchObject({ header: 'two', figures: 'line', projects: 'strip' })
  expect(at(80, 14)).toMatchObject({ figures: 'hidden', projects: 'strip' })
  expect(at(80, 9)).toMatchObject({ figures: 'hidden', projects: 'hidden', previewRows: 0 })
  expect(at(318, 96, { stats: false }).figures).toBe('hidden')
  expect(at(318, 96, { projects: false })).toMatchObject({ projects: 'hidden', sidebarWidth: 0, mainWidth: 316 })
})

test('the project column is as wide as its longest name, within limits', () => {
  expect(at(318, 96, {}, 99, 30).sidebarWidth).toBe(38)
  expect(at(318, 96, {}, 99, 5).sidebarWidth).toBe(24)
  expect(at(318, 96, {}, 99, 90).sidebarWidth).toBe(44)
  expect(at(150, 40, {}, 99, 90).sidebarWidth).toBe(30)
})

test('a list shorter than its half leaves the rest to the cards', () => {
  const short = at(318, 96, {}, 9)
  // Two more keep the names of the columns clear.
  expect(short.listRows).toBe(11)
  expect(short.previewRows).toBe(short.bodyRows - 12)
  expect(at(150, 40, {}, 9).listRows).toBe(9)
  const long = at(318, 96, {}, 500)
  expect(long.listRows).toBe(Math.floor((long.bodyRows - 1) / 2))
})

test('a list of a few sessions leaves no empty rows below it', () => {
  expect(at(150, 40, {}, 5).listRows).toBe(5)
  expect(at(318, 96, {}, 5).listRows).toBe(7)
  // Without any session the message about it needs room.
  expect(at(150, 40, {}, 1).listRows).toBe(7)
})

test('list, cards and widths always add up', () => {
  for (let columns = 20; columns <= 330; columns += 7) for (let rows = 5; rows <= 100; rows++) for (const listShare of [null, 0, 0.5, 1]) {
    const { bodyRows, listRows, previewRows, mainWidth, sidebarWidth, cards, gap, margin } = at(columns, rows, { listShare }, 40, 25)
    expect(listRows).toBeGreaterThan(0)
    expect(listRows + (previewRows ? previewRows + 1 : 0)).toBe(bodyRows)
    expect(mainWidth + (sidebarWidth ? sidebarWidth + gap : 0) + 2 * margin).toBe(columns)
    if (!previewRows) continue
    const shown = [cards.talk, cards.prompts, cards.files].filter(width => width > 0)
    expect(shown.reduce((sum, width) => sum + width + gap, -gap)).toBe(mainWidth)
    expect(cards.talk).toBeGreaterThanOrEqual(cards.files)
  }
})

test('moving the line shifts whole rows and stops at the minimums', () => {
  let share: number | null = null
  const start = at(150, 40).listRows
  for (let step = 1; step <= 3; step++) {
    share = moveRule(at(150, 40, { listShare: share }), 2)
    expect(at(150, 40, { listShare: share }).listRows).toBe(start + step * 2)
  }
  const top = at(150, 40, { listShare: 0 })
  expect(top.listRows).toBe(4)
  expect(moveRule(top, -2)).toBeNull()
  expect(moveRule(at(150, 40, { listShare: 1 }), 2)).toBeNull()
  expect(moveRule(at(150, 40, { preview: false }), 2)).toBeNull()
})
