/** One option as the help and the completion describe it. */
interface OptionHelp {
  /** What its value is called; absent for a switch. */
  arg?: string
  text: string
  /** The values it takes, when they are a fixed set. */
  values?: readonly string[]
}

/** Every option of every command, in the order the help lists them. */
export const OPTIONS = {
  client: { arg: 'id', text: 'only this client' },
  file: { arg: 'path', text: 'only sessions that touched a matching path' },
  sort: { arg: 'mode', text: 'auto | recent | relevance', values: ['auto', 'recent', 'relevance'] },
  all: { text: 'ignore the current directory scope' },
  dir: { arg: 'path', text: 'directory to look at, with everything below it (default: the current one)' },
  since: { arg: 'when', text: 'inclusive session bound' },
  until: { arg: 'when', text: 'exclusive session bound' },
  limit: { arg: 'n', text: 'maximum rows (default 40, for list 20)' },
  json: { text: 'machine-readable output' },
  ids: { text: 'print only session ids, one per line, for show and forget' },
  'max-chars': { arg: 'n', text: 'brief budget for show/handoff (default 40000; prompts retained)' },
  to: { arg: 'client', text: 'target client for handoff' },
  'dry-run': { text: 'print the planned command, including context (handoff, resume)' },
  intent: { arg: 'mode', text: 'continue (default) or review, for handoff', values: ['continue', 'review'] },
  note: { arg: 'text', text: 'custom framing for the target, in place of --intent (handoff, 2000 chars max)' },
  sniff: { text: 'inspect likely unsupported stores (doctor)' },
  'emit-manifest': { arg: 'path', text: 'write a draft for the first sniffed store (doctor)' },
  rebuild: { text: 'read every session again (index)' },
  yes: { text: 'agree to the first index without being asked (index)' },
  quiet: { text: 'print nothing while indexing (index)' },
  missing: { text: 'remove sessions whose source is gone (prune)' },
  apply: { text: 'back the file up and remove the malformed rows (repair)' },
} as const satisfies Record<string, OptionHelp>

/** The name of an option, without its dashes. */
export type OptionName = keyof typeof OPTIONS

/** One command as the help and the completion describe it. */
interface CommandInfo {
  /** What follows its name. */
  args?: string
  summary: string
  options: readonly OptionName[]
  /** What the shell completes for its argument. */
  completes?: 'file' | 'command' | 'shell'
  detail?: string
}

const TIME_BOUNDS = `Time bounds accept 30m, 12h, 2d, 3w, UTC dates such as 2026-10-01, or ISO times
with a timezone such as 2026-10-07T14:00:00+02:00. Sessions match when their
activity overlaps the window; undated sessions are excluded only when filtered.
Use --until 2026-10-08 to include October 7.`

/** The command surface; the help text, `--help` per command and the completion are all made from it. */
export const COMMANDS = {
  search: {
    args: '<query>', summary: 'search without the picker',
    options: ['client', 'file', 'sort', 'all', 'since', 'until', 'limit', 'json', 'ids'],
    detail: `search looks in the current directory and below; --all looks everywhere. Every
word of the query has to occur in the session.`,
  },
  list: {
    summary: 'list the latest sessions here, or everywhere with --all',
    options: ['client', 'all', 'dir', 'since', 'until', 'limit', 'json', 'ids'],
  },
  stats: {
    summary: 'sessions, prompts, clients and edited files here, added up',
    options: ['client', 'all', 'dir', 'since', 'until', 'json'],
    detail: `stats shows the figures above the list in the picker. Related sessions count as
one. A + means that some clients did not record everything.`,
  },
  blame: {
    args: '<path>', summary: 'list recent sessions that touched this file', completes: 'file',
    options: ['client', 'since', 'until', 'limit', 'json', 'ids'],
    detail: `blame takes --client, --limit, --ids, --json, --since, and --until: it always
searches every directory, newest first, for the one file the path resolves to.`,
  },
  timeline: {
    args: '[--dir <p>]', summary: 'what happened to files in a directory, in order',
    options: ['client', 'dir', 'since', 'until', 'limit', 'json'],
    detail: `timeline groups events by session because ordering inside a session is exact
and ordering between them is by end time only. It reads the index, never a
transcript. Time bounds select whole session groups, not individual operations.`,
  },
  last: { summary: 'resume or re-brief the latest session here', options: [] },
  resume: { args: '<uid>', summary: 'resume or re-brief one session; the start of its uid is enough', options: ['dry-run'] },
  repair: {
    args: '<file.jsonl> [--apply]', summary: 'preview malformed rows or back up and remove them',
    completes: 'file', options: ['apply'],
  },
  index: { args: '[--rebuild]', summary: 'refresh the index', options: ['rebuild', 'yes', 'quiet'] },
  show: {
    args: '<uid>', summary: 'print a deterministic handover as markdown or JSON; the start of its uid is enough',
    options: ['json', 'max-chars'],
  },
  handoff: {
    args: '<uid> --to <client>', summary: 'start a fresh client with indexed context',
    options: ['json', 'max-chars', 'to', 'dry-run', 'intent', 'note'],
    detail: `handoff uses the last indexed context. The target may send it to its configured
model provider. --dry-run does not check installation; its output contains the
brief. Use --dry-run --json for { cmd, args, cwd, briefChars } without launching.
--intent review asks the target to critique the session rather than continue
it; --note replaces that framing with your own text.`,
  },
  doctor: { summary: 'report what was found and what could not be read', options: ['json', 'sniff', 'emit-manifest'] },
  forget: { args: '<uid>', summary: 'remove one session from the index', options: [] },
  prune: { args: '--missing', summary: 'remove sessions whose source is gone', options: ['client', 'missing'] },
  exclude: { args: '<glob>', summary: 'never index a directory again', options: [] },
  skill: {
    summary: 'print a skill that teaches coding agents to use nekyia', options: [],
    detail: `Save it where your agent looks for skills, for example:
  mkdir -p ~/.claude/skills/nekyia && nek skill > ~/.claude/skills/nekyia/SKILL.md
  mkdir -p ~/.agents/skills/nekyia && nek skill > ~/.agents/skills/nekyia/SKILL.md`,
  },
  completion: {
    args: '<shell>', summary: 'print completion for bash, zsh or fish', completes: 'shell', options: [],
    detail: `Load it from the startup file of your shell:
  bash  ~/.bashrc                   eval "$(nek completion bash)"
  zsh   ~/.zshrc, after compinit    eval "$(nek completion zsh)"
  fish  ~/.config/fish/config.fish  nek completion fish | source`,
  },
  help: { args: '[command]', summary: 'explain one command, as --help after it does', completes: 'command', options: [] },
} as const satisfies Record<string, CommandInfo>

/** The name of a command. */
export type CommandName = keyof typeof COMMANDS

/** Whether this names a command. */
export const isCommand = (name: string): name is CommandName => Object.hasOwn(COMMANDS, name)

/** One command with its optional parts, which the table itself leaves out where there are none. */
export const infoOf = (name: CommandName): CommandInfo => COMMANDS[name]

/** One option with its optional parts. */
export const optionOf = (name: OptionName): OptionHelp => OPTIONS[name]

/** The names of all commands, in the order the help lists them. */
export const COMMAND_NAMES = Object.keys(COMMANDS) as CommandName[]

/** How a command is typed. */
const usageOf = (name: CommandName): string => ['nekyia', name, infoOf(name).args].filter(Boolean).join(' ')

/** One line per option. */
function optionLines(names: readonly OptionName[]): string {
  return names.map(name => {
    const { arg, text } = optionOf(name)
    return `  ${`--${name}${arg ? ` <${arg}>` : ''}`.padEnd(16)}  ${text}`
  }).join('\n')
}

/** The explanation of one command. */
export function commandHelp(name: CommandName): string {
  const { summary, options, detail } = infoOf(name)
  return [
    `nekyia ${name} - ${summary}`,
    `usage:\n  ${usageOf(name)}${options.length ? ' [options]' : ''}`,
    ...(options.length ? [`options:\n${optionLines(options)}`] : []),
    ...(options.includes('since') ? [TIME_BOUNDS] : []),
    ...(detail ? [detail] : []),
  ].join('\n\n')
}

/** The help text of the whole program. */
export const USAGE = `nekyia - search every agent CLI session on your machine and resume the right one

usage:
  ${'nekyia'.padEnd(28)}  open the picker
${COMMAND_NAMES.map(name => `  ${usageOf(name).padEnd(28)}  ${infoOf(name).summary}`).join('\n')}
  ${'nekyia --version'.padEnd(28)}  print the version and where this came from

options (nekyia <command> --help lists the ones a command takes):
${optionLines(Object.keys(OPTIONS) as OptionName[])}

${TIME_BOUNDS}

${(['search', 'stats', 'blame', 'timeline', 'handoff'] as const).map(name => infoOf(name).detail).join('\n\n')}
`
