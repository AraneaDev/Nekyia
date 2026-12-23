import { expect, test } from 'bun:test'
import { titleFromPrompts } from '../src/core/title'

test('a title is the first line with text of the first prompt that has any', () => {
  expect(titleFromPrompts([])).toBeNull()
  expect(titleFromPrompts(['  \n ', '\n\n  fix it \nmore', 'later'])).toBe('fix it')
  expect(titleFromPrompts(['/review src'])).toBe('/review src')
})

test('a runaway title is cut with an ellipsis', () => {
  expect(titleFromPrompts(['x'.repeat(600)])).toBe(`${'x'.repeat(511)}…`)
})
