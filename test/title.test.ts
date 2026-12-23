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

test('harness text never becomes a title', () => {
  const agents = '# AGENTS.md instructions for /p\n\n<INSTRUCTIONS>\nBe brief.\n</INSTRUCTIONS>'
  for (const injected of [
    agents,
    '# AGENTS.md instructions for /p\n\n<INSTRUCTIONS>\ncut off',
    '<system-reminder>\ncut off',
    '<environment_context>\n<cwd>/p</cwd>\n</environment_context>',
    'Another Claude session sent a message:\n<agent-message from="a">hi</agent-message>',
    '<task-notification>\n<task-id>x</task-id>\n</task-notification>',
  ]) {
    expect(titleFromPrompts([injected])).toBeNull()
    expect(titleFromPrompts([injected, 'real question'])).toBe('real question')
  }
  expect(titleFromPrompts([`${agents}\n\nreal question`])).toBe('real question')
})

test('a paste is titled by its first line, not by the tag around it', () => {
  expect(titleFromPrompts(['<pasted_content id="4f2">\n\nTypeError: x is undefined\n</pasted_content>'])).toBe('TypeError: x is undefined')
  expect(titleFromPrompts(['<div>hello</div>'])).toBe('<div>hello</div>')
  expect(titleFromPrompts(['<pasted_content id="4f2">\n</pasted_content>'])).toBeNull()
})
