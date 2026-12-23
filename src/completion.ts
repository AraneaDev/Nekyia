import { COMMAND_NAMES, infoOf, OPTIONS, optionOf, type CommandName, type OptionName } from './cli-help'

/** The shells a completion script can be made for. */
export const SHELLS = ['bash', 'zsh', 'fish'] as const

/** One of the shells above. */
export type Shell = typeof SHELLS[number]

/** Client ids come from manifests anyone can write, and end up in a script that a shell runs. */
const PLAIN = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/

const OPTION_NAMES = Object.keys(OPTIONS) as OptionName[]

/** What a value of this option can be: words, a kind of path, or nothing to suggest. */
function valuesOf(name: OptionName, clients: readonly string[]): readonly string[] | 'file' | 'dir' | null {
  if (name === 'client' || name === 'to') return clients
  if (name === 'dir') return 'dir'
  if (name === 'file' || name === 'emit-manifest') return 'file'
  return optionOf(name).values ?? null
}

/** The words a command takes as its argument, or a file. */
function argumentsOf(name: CommandName): readonly string[] | 'file' | null {
  const { completes } = infoOf(name)
  return completes === 'command' ? COMMAND_NAMES : completes === 'shell' ? SHELLS : completes ?? null
}

/** The bash function; it also runs in the bash 3.2 of macOS, which has no compopt. */
function bash(clients: readonly string[]): string {
  /** Offers words, files or directories. */
  const offer = (values: readonly string[] | 'file' | 'dir' | null): string =>
    values === 'file' ? 'compopt -o default 2>/dev/null || _nekyia_paths -f "$cur"'
      : values === 'dir' ? 'compopt -o dirnames 2>/dev/null || _nekyia_paths -d "$cur"'
        : values ? `COMPREPLY=($(compgen -W '${values.join(' ')}' -- "$cur"))` : ':'
  return `_nekyia_paths() {
  local path
  while IFS= read -r path; do COMPREPLY+=("$(printf '%q' "$path")"); done < <(compgen "$1" -- "$2")
}
_nekyia() {
  local cur="\${COMP_WORDS[COMP_CWORD]}" prev="\${COMP_WORDS[COMP_CWORD-1]}"
  COMPREPLY=()
  if [ "$COMP_CWORD" -eq 1 ]; then
    COMPREPLY=($(compgen -W '${COMMAND_NAMES.join(' ')} --help --version' -- "$cur"))
    return
  fi
  case "$prev" in
${OPTION_NAMES.filter(name => optionOf(name).arg).map(name => `    --${name}) ${offer(valuesOf(name, clients))}; return ;;`).join('\n')}
  esac
  case "\${COMP_WORDS[1]} $cur" in
${COMMAND_NAMES.map(name => `    '${name} -'*) ${offer([...infoOf(name).options.map(option => `--${option}`), '--help'])} ;;`).join('\n')}
${COMMAND_NAMES.filter(name => argumentsOf(name)).map(name => `    '${name} '*) ${offer(argumentsOf(name))} ;;`).join('\n')}
  esac
}
complete -F _nekyia nek nekyia
`
}

/** Text inside single quotes, for zsh and bash. */
const quoted = (text: string): string => `'${text.replaceAll('\'', '\'\\\'\'')}'`

/** The zsh function; it works from a startup file and as a file on fpath. */
function zsh(clients: readonly string[]): string {
  /** What completes a value: words, files, directories or nothing. */
  const action = (values: readonly string[] | 'file' | 'dir' | null): string =>
    values === 'file' ? '_files' : values === 'dir' ? '_files -/' : values ? `(${values.join(' ')})` : ' '
  /** Text without the characters that end a description. */
  const plain = (text: string): string => text.replace(/[[\]:\\]/gu, '\\$&')
  /** One option with its description and its value. */
  const option = (name: OptionName): string => {
    const { arg, text } = optionOf(name)
    return quoted(`--${name}[${plain(text)}]${arg ? `:${arg}:${action(valuesOf(name, clients))}` : ''}`)
  }
  return `#compdef nek nekyia
_nekyia() {
  local -a commands
  commands=(
${COMMAND_NAMES.map(name => `    ${quoted(`${name}:${plain(infoOf(name).summary)}`)}`).join('\n')}
  )
  if (( CURRENT == 2 )); then
    _describe 'command' commands
    return
  fi
  local command=$words[2]
  shift words
  (( CURRENT-- ))
  case $command in
${COMMAND_NAMES.map(name => `    ${name}) _arguments ${[
    ...infoOf(name).options.map(option), quoted('--help[explain this command]'), quoted(`*:argument:${action(argumentsOf(name))}`),
  ].join(' ')} ;;`).join('\n')}
  esac
}
if [[ $funcstack[1] == _nekyia || $funcstack[1] == _nek ]]; then
  _nekyia "$@"
else
  compdef _nekyia nek nekyia
fi
`
}

/** The fish rules. */
function fish(clients: readonly string[]): string {
  /** Text inside single quotes. */
  const text = (value: string): string => `'${value.replace(/[\\']/gu, '\\$&')}'`
  /** What completes a value, which an option then needs. */
  const value = (values: readonly string[] | 'file' | 'dir' | null): string =>
    values === 'file' ? ' -rF' : values === 'dir' ? ' -xa \'(__fish_complete_directories)\'' : values ? ` -xa ${text(values.join(' '))}` : ' -x'
  const rules = COMMAND_NAMES.flatMap(name => {
    const here = `complete -c nek -n '__nekyia_in ${name}'`
    const words = argumentsOf(name)
    return [
      `complete -c nek -n __nekyia_first -a ${name} -d ${text(infoOf(name).summary)}`,
      ...infoOf(name).options.map(option => `${here} -l ${option}${optionOf(option).arg ? value(valuesOf(option, clients)) : ''} -d ${text(optionOf(option).text)}`),
      ...(words === 'file' ? [`${here} -F`] : words ? [`${here} -a ${text(words.join(' '))}`] : []),
    ]
  })
  return `function __nekyia_first
  test (count (commandline -opc)) -eq 1
end
function __nekyia_in
  set -l words (commandline -opc)
  test (count $words) -gt 1; and test "$words[2]" = $argv[1]
end
complete -c nek -f
complete -c nek -l help -s h -d 'explain this command'
${rules.join('\n')}
complete -c nekyia -w nek
`
}

/** The completion script for one shell. */
export function completionScript(shell: Shell, clientIds: readonly string[]): string {
  const clients = clientIds.filter(id => PLAIN.test(id))
  return { bash, zsh, fish }[shell](clients)
}
