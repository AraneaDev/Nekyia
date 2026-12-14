<div align="center">

# Nekyia

<img src="https://raw.githubusercontent.com/AraneaDev/Nekyia/main/docs/media/nekyia.svg" width="56" alt="">

**Find the conversation you almost remember.**

[Install](#install) · [Documentation](https://araneadev.github.io/Nekyia/) · [Tool page](https://aranea.dev/tools/nekyia)

[![Release](https://img.shields.io/github/v/release/AraneaDev/Nekyia?label=release)](https://github.com/AraneaDev/Nekyia/releases)
[![CI](https://img.shields.io/github/actions/workflow/status/AraneaDev/Nekyia/ci.yml?label=CI)](https://github.com/AraneaDev/Nekyia/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/nekyia?label=npm&color=cb3837)](https://www.npmjs.com/package/nekyia)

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
bun install -g github:AraneaDev/Nekyia#v1.5.1
```
<!-- x-release-please-end -->

## Find a conversation

Type a phrase you remember. Read the transcript before launching a client. Search-tier clients always start fresh briefed sessions. For a shared Codebuff and Freebuff store, press ctrl+l to switch clients.

[Search and filters](https://araneadev.github.io/Nekyia/search) · [Client support](https://araneadev.github.io/Nekyia/clients)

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
