# Commands

| Command | What it does |
| --- | --- |
| `nek` | Open the interactive picker |
| `nek search <query>` | Search from the terminal, with optional JSON or id-only output |
| `nek blame <path>` | List recent sessions that touched this exact file |
| `nek timeline [--dir <path>]` | What happened to files in a directory, in the order it happened |
| `nek last` | Launch the newest visible session in this directory |
| `nek resume <uid> [--dry-run]` | Launch one session in its own directory; the start of its uid is enough |
| `nek index [--rebuild]` | Refresh fingerprints and changed session content |
| `nek repair <file.jsonl> [--apply]` | Preview malformed rows or back up the transcript and remove those rows |
| `nek show <uid>` | Print a deterministic handover as Markdown |
| `nek handoff <uid> --to <client>` | Start a fresh target client with the source session's indexed context |
| `nek doctor [--sniff]` | Report clients, paths, size caps, unreadable transcripts, and unsupported stores |
| `nek forget <uid>` | Remove one session and every searchable facet from the index |
| `nek prune --missing` | Remove indexed sessions whose sources disappeared |
| `nek exclude <glob>` | Add an index-time directory exclusion |

`--ids` prints only the session ids, one per line, so a session you picked out by eye
can be handed straight to another command:

```bash
nek search "sse reconnect" --ids | head -1
```

Resume one of them directly. Four characters of the id are enough when no other session starts with them:

```bash
nek resume claude:1f1c
```

Run `nek --help` for search filters, sort modes, limits, and command-specific options.

See [handoffs](./resume.md), [file activity](./files.md) and [agent integration](./agent-integration.md).
