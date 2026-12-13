# Supported clients

Support means the store format was exercised against real or fidelity-matched local
data, not guessed from a likely path. Resume means the selected ID can be passed to a
verified resume command. Search means Nekyia starts a fresh briefed session because
exact attachment was not confirmed.

| Client | Tier | Command Nekyia runs |
| --- | --- | --- |
| Claude Code | Resume | `claude --resume <id>` |
| Codex | Resume | `codex resume <id>` |
| Antigravity CLI, agy | Resume | `agy --conversation <id>` |
| GitHub Copilot CLI | Resume | `copilot --resume=<id>` |
| Cursor | Resume | `cursor-agent --resume <id>` |
| opencode | Search | `opencode --prompt <brief>` |
| Kilo Code | Search | `kilo --prompt <brief>` |
| Codebuff / Freebuff | Freebuff: Resume, Codebuff: Search | `freebuff --continue <id> --cwd <cwd>` or `codebuff --cwd <cwd> <brief>` |
| goose | Search | `goose run -t <brief> -s` |

Cursor and Freebuff were both verified against a real install: `cursor-agent --resume <id>`
and `freebuff --continue <id> --cwd <cwd>` each reopened the session they were given.
Freebuff and Codebuff share one store and nothing in it records which of the two wrote a
chat, so Nekyia lists each chat once and lets you choose the client that opens the store.
With one of them installed it uses that one. With both, the first Enter on one of their
chats asks, and ctrl+l flips the choice afterwards. Freebuff takes no prompt argument, so
it cannot receive a handover; Codebuff can.

Claude Code and Codex transcripts are also read when compressed as `.jsonl.zst`, for
example by an archiving script. A compressed session is searchable and can seed a
handover, but it is listed as Search tier: the clients themselves cannot reopen an
archive, so Nekyia never offers native resume for one. When a session exists both plain
and compressed, the plain file wins.

The goose adapter was written from goose's published source and CLI reference rather
than from a local install, so it is derived rather than observed. Its documented resume
flag, `goose session --resume --session-id <id>`, is deliberately not wired up: this
project claims the resume tier only where attachment was verified against a real client.

Kilo shares opencode's tested store format, but its executable was not installed during
command verification. opencode and Codebuff were exercised against real local IDs, but
the result did not prove attachment to the requested context. I do not call any of those
three resumable. Search-tier clients always start fresh briefed sessions. They never claim
to recover tool state or file snapshots, and sending a handover can cost tokens.
