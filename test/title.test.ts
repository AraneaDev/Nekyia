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

test('a title is what was typed, not the marker or sentence around it', () => {
  expect(titleFromPrompts(['[Image: source: /tmp/a.png]\nwhy is this button red?'])).toBe('why is this button red?')
  expect(titleFromPrompts(['[Request interrupted by user]', 'go on'])).toBe('go on')
  expect(titleFromPrompts(['Another Claude session sent a message: what does that mean?'])).toBe('Another Claude session sent a message: what does that mean?')
  expect(titleFromPrompts(['Another Claude session sent a message:\nreview this', 'mine'])).toBe('mine')
})

test('a command that only changes the client is no title', () => {
  expect(titleFromPrompts(['/clear', '/model', 'fix the budget'])).toBe('fix the budget')
  expect(titleFromPrompts(['/exit'])).toBeNull()
  // Older sessions keep their prompts as one text.
  expect(titleFromPrompts(['/clear\n/login\nfix the budget'])).toBe('fix the budget')
  expect(titleFromPrompts(['/review the budget change'])).toBe('/review the budget change')
})
