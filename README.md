<!-- aranea-top:start -->
<div align="center">

<h1><picture>
  <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/AraneaDev/Nekyia/main/docs/media/banner-light.svg">
  <img src="https://raw.githubusercontent.com/AraneaDev/Nekyia/main/docs/media/banner.svg" alt="Nekyia: Find the conversation you almost remember." width="100%">
</picture></h1>

[Install](#install) · [Documentation](https://nekyia.aranea.dev) · [Tool page](https://aranea.dev/tools/nekyia)

[![Release](https://img.shields.io/github/v/release/AraneaDev/Nekyia?label=release&labelColor=191d26&color=00744a)](https://github.com/AraneaDev/Nekyia/releases)
[![CI](https://img.shields.io/github/actions/workflow/status/AraneaDev/Nekyia/ci.yml?branch=main&label=CI&labelColor=191d26)](https://github.com/AraneaDev/Nekyia/actions/workflows/ci.yml)
[![Tested on Linux, macOS](https://img.shields.io/badge/tested%20on-Linux%20%7C%20macOS-5b3fe0?labelColor=191d26)](https://github.com/AraneaDev/Nekyia/actions/workflows/ci.yml)
[![License](https://img.shields.io/github/license/AraneaDev/Nekyia?label=license&labelColor=191d26&color=5b3fe0)](LICENSE)

</div>
<!-- aranea-top:end -->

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
bun install -g github:AraneaDev/Nekyia#v1.7.3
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

<!-- aranea-end:start -->

---

[Documentation](https://nekyia.aranea.dev) · [Changelog](CHANGELOG.md) · [License](LICENSE)

See the other [Aranea tools](https://aranea.dev/tools).

<!-- aranea-end:end -->
