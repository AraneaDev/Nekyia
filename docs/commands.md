# Commands

| Command | What it does |
| --- | --- |
| `nek` | Open the interactive picker |
| `nek search <query>` | Search from the terminal, with optional JSON or id-only output |
| `nek list` | List the latest sessions here, or everywhere with `--all` |
| `nek stats` | Add up sessions, prompts, clients and edited files here, or everywhere with `--all` |
| `nek blame <path>` | List recent sessions that touched this exact file |
| `nek timeline [--dir <path>]` | What happened to files in a directory, in the order it happened |
| `nek last` | Launch the newest visible session in this directory |
| `nek resume <uid> [--dry-run]` | Launch one session in its own directory; the start of its uid is enough |
| `nek index [--rebuild]` | Refresh fingerprints and changed session content |
| `nek repair <file.jsonl> [--apply]` | Preview malformed rows or back up the transcript and remove those rows |
| `nek show <uid>` | Print a deterministic handover as Markdown; the start of its uid is enough |
| `nek handoff <uid> --to <client>` | Start a fresh target client with the source session's indexed context |
| `nek doctor [--sniff]` | Report clients, paths, size caps, unreadable transcripts, and unsupported stores |
| `nek forget <uid>` | Remove one session and every searchable facet from the index |
| `nek prune --missing` | Remove indexed sessions whose sources disappeared |
| `nek exclude <glob>` | Add an index-time directory exclusion |
| `nek skill` | Print a skill that teaches coding agents to search your sessions |
| `nek completion <shell>` | Print completion for bash, zsh or fish |
| `nek help <command>` | Explain one command, as `nek <command> --help` does |

## List sessions

`nek list` shows the twenty latest sessions of the current directory and below, newest first. `--all` looks everywhere, `--dir` in another directory, and `--client`, `--since`, `--until` and `--limit` narrow it down.

```bash
nek list --all --since 7d --client codex
```

Every row of `list` and `search` shows the start of the session's id, as long as it has to be to tell the sessions apart. Pass it to `resume`, `show` or `handoff`:

```bash
nek show 1f1cc60b
nek resume 1f1cc60b
```

Four characters are enough when no other session starts with them. `forget` always wants the whole uid, because it removes something.

When a search finds nothing in the current directory but does elsewhere, it says how many sessions `--all` finds.

`--ids` prints only the whole session ids, one per line, so a session you picked out by eye
can be handed straight to another command:

```bash
nek search "sse reconnect" --ids | head -1
```

## Add them up

`nek stats` prints the figures above the list in the picker for the current directory: sessions, your prompts, edited files, clients, the busiest day and the last 28 days. Related sessions count as one. A `+` means that some clients did not record everything, so the real number is higher.

```bash
nek stats --all --since 30d
nek stats --json
```

## Complete commands in your shell

`nek completion` prints a script that completes commands, options, clients, files and directories, for `nek` and `nekyia`.

| Shell | Add to | Line |
| --- | --- | --- |
| bash | `~/.bashrc` | `eval "$(nek completion bash)"` |
| zsh | `~/.zshrc`, after `compinit` | `eval "$(nek completion zsh)"` |
| fish | `~/.config/fish/config.fish` | `nek completion fish \| source` |

## Get help

`nek --help` lists everything. `nek <command> --help` lists the options one command takes.

See [handoffs](./resume.md), [file activity](./files.md) and [agent integration](./agent-integration.md).
