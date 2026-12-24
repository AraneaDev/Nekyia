<div align="center">

# Nekyia

<img src="https://raw.githubusercontent.com/AraneaDev/Nekyia/main/docs/media/nekyia.svg" width="56" alt="">

**Find the conversation you almost remember.**

[Install](#install) · [Documentation](https://nekyia.aranea.dev/) · [Tool page](https://aranea.dev/tools/nekyia)

[![Release](https://img.shields.io/github/v/release/AraneaDev/Nekyia?label=release)](https://github.com/AraneaDev/Nekyia/releases)
[![Tool page](https://img.shields.io/badge/tool%20page-aranea.dev-0b7285)](https://aranea.dev/tools/nekyia)
[![CI](https://img.shields.io/github/actions/workflow/status/AraneaDev/Nekyia/ci.yml?label=CI)](https://github.com/AraneaDev/Nekyia/actions/workflows/ci.yml)
[![Tests](https://img.shields.io/badge/tests-1395%20passing-2b8a3e)](test/)
[![License](https://img.shields.io/github/license/AraneaDev/Nekyia?label=license&color=yellow)](./LICENSE)
[![Language](https://img.shields.io/github/languages/top/AraneaDev/Nekyia)](https://github.com/AraneaDev/Nekyia)
[![Last commit](https://img.shields.io/github/last-commit/AraneaDev/Nekyia?label=last%20commit)](https://github.com/AraneaDev/Nekyia/commits/main)
[![Platform](https://img.shields.io/badge/tested%20on-Linux%20%7C%20macOS-364fc7)](https://github.com/AraneaDev/Nekyia/actions/workflows/ci.yml)
[![Conventional Commits](https://img.shields.io/badge/commits-conventional-fe5196?logo=conventionalcommits&logoColor=white)](https://www.conventionalcommits.org/)
[![npm](https://img.shields.io/npm/v/nekyia?label=npm&color=cb3837)](https://www.npmjs.com/package/nekyia)
[![Status](https://img.shields.io/badge/status-released-2b8a3e)](#install)

</div>

Search coding sessions across clients, read a transcript and reopen the conversation or hand it to another agent. Local indexing needs no network, no API key and sends no telemetry.

![Finding a session by searching for retry tenant](https://raw.githubusercontent.com/AraneaDev/Nekyia/main/docs/media/demo.gif)

## Install

Use Bun 1.4 or newer.

### From npm

```sh
bun install -g nekyia
nek index
nek
```

### From a release

<!-- x-release-please-start-version -->
```bash
bun install -g github:AraneaDev/Nekyia#v1.7.1
```
<!-- x-release-please-end -->

## Find a conversation

Type a phrase you remember. Read the transcript before launching a client. Search-tier clients always start fresh briefed sessions. For a shared Codebuff and Freebuff store, press ctrl+l to switch clients.

[Search and filters](https://nekyia.aranea.dev/search) · [Client support](https://nekyia.aranea.dev/clients)

## Use it from the shell, or let your agent

`nek list` shows your latest sessions, `nek search` finds them and `nek stats` adds them up, each with `--json` for scripts. `nek <command> --help` explains one command, and `nek completion` completes them in bash, zsh and fish.

A skill teaches coding agents to search your earlier sessions with `nek`. For Claude Code it is a plugin:

<!-- aranea-install:start -->
Install from the Aranea marketplace:

```sh
claude plugin marketplace add https://github.com/AraneaDev/aranea-marketplace
claude plugin install nekyia@aranea
```
<!-- aranea-install:end -->

For Codex and other agents, `nek skill` prints the same skill to save where they look for skills.

[Commands](https://nekyia.aranea.dev/commands) · [Agent integration](https://nekyia.aranea.dev/agent-integration)

<details>
<summary>Launch commands and screenshots</summary>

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

[indexing](https://raw.githubusercontent.com/AraneaDev/Nekyia/main/docs/media/indexing.svg) · [picker](https://raw.githubusercontent.com/AraneaDev/Nekyia/main/docs/media/picker.svg) · [search](https://raw.githubusercontent.com/AraneaDev/Nekyia/main/docs/media/search.svg) · [passage](https://raw.githubusercontent.com/AraneaDev/Nekyia/main/docs/media/passage.svg) · [scoped](https://raw.githubusercontent.com/AraneaDev/Nekyia/main/docs/media/scoped.svg) · [empty](https://raw.githubusercontent.com/AraneaDev/Nekyia/main/docs/media/empty.svg) · [inspect](https://raw.githubusercontent.com/AraneaDev/Nekyia/main/docs/media/inspect.svg) · [narrow](https://raw.githubusercontent.com/AraneaDev/Nekyia/main/docs/media/narrow.svg)

</details>

<details>
<summary>Source and roadmap</summary>

Clone with `git clone https://github.com/AraneaDev/Nekyia.git`.

These clients still need hands-on testing before I ship a built-in manifest: Aider,
Crush, Qwen Code, Continue CLI, Droid, Amazon Q Developer CLI,
Plandex, OpenHands, Amp, Warp Agent, Grok CLI, Rovo Dev, Auggie, Trae, Cline CLI,
and Zed.

I also plan compiled standalone binaries through `bun build --compile` for Linux and
macOS on x64 and arm64. Those do not exist yet, so Bun is required for now.

</details>

> **Nekyia** is the rite in the Odyssey through which Odysseus calls up the dead.

[License](LICENSE) · [Changelog](CHANGELOG.md)
