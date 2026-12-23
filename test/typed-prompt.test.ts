import { expect, test } from 'bun:test'
import { typedPrompt } from '../src/render'

test('text the client wrote in the user\'s name is not a prompt', () => {
  for (const text of [
    'Tool loaded.', 'Another Claude session sent a message:\n<agent-message from="a">x</agent-message>',
    'This session is being continued from a previous conversation that ran out of context. The summary below', '<task-notification>\n<task-id>b</task-id>',
    '<codex_internal_context source="goal">x', '<artifact-content-authored-by-others/>\nx', '(Re-invocation of /superpowers:brainstorming)\nx',
    '[Image: original 2400x1350, displayed at 2000x1125.]', '[Image: source: /tmp/a.png]', '[Request interrupted by user for tool use]', '[Request interrupted by user]',
    '<bash-stdout>ok</bash-stdout><bash-stderr></bash-stderr>', '<bash-stderr>bad</bash-stderr>', 'Tool loaded.\n\nBase directory for this skill: /x', 'Base directory for this skill: /x\n\n# Skill',
    '[Your previous response had no visible output]', 'Continue from where you left off.', '/exit', '/clear', '/sandbox', '/reload-plugins', '', '   ',
  ]) expect(typedPrompt(text)).toBe('')
})

test('what was typed behind a marker, and a command that starts work, are prompts', () => {
  expect(typedPrompt('[Request interrupted by user]\nno, use the other file')).toBe('no, use the other file')
  expect(typedPrompt('[Image: source: /tmp/a.png]\nwhy is this button red?')).toBe('why is this button red?')
  for (const text of ['/init', '/review', '/superpowers:brainstorming', 'Another Claude session sent a message: what does that mean?',
    'Why does <command-name>/foo</command-name> show in my log?']) expect(typedPrompt(text)).toBe(text)
  expect(typedPrompt('<command-name>/init</command-name>\n<command-args></command-args>')).toBe('/init')
})

test('a shell command is shown the way it was typed', () => {
  expect(typedPrompt('<bash-input> sudo apt update</bash-input>')).toBe('! sudo apt update')
  expect(typedPrompt('<bash-input>ls</bash-input>\n<bash-stdout>a</bash-stdout><bash-stderr></bash-stderr>')).toBe('! ls')
  expect(typedPrompt('why does <bash-input> show up?')).toBe('why does <bash-input> show up?')
})

test('what was typed is kept, without the note wrapped around it', () => {
  expect(typedPrompt('The user sent a new message while you were working:\nmss alles in 1 pr?\n\nThis is how Claude Code surfaces messages the user sends mid-turn')).toBe('mss alles in 1 pr?')
  expect(typedPrompt('The user sent a new message while you were working:\nno note here')).toBe('no note here')
  for (const text of ['ja', '1', '/review the diff', '/home/tim/x is broken', 'Tool loaded. what now?', 'a [Image #1] b', 'see\n\nThis is how it goes']) expect(typedPrompt(text)).toBe(text)
})
