# Installation and first index

Install [Bun](https://bun.sh/) 1.4 or newer. Both `nek` and `nekyia` run the same program.

```bash
bun --version
bun install -g nekyia
nek --version
nek
```

## Review the sources

The first launch estimates session counts and lists local directories. Nekyia reads prompts and assistant text. Press Enter to decline. If any project should stay out of the index, [configure exclusions](./privacy.md) before you agree. Type `y` to build the index and open the picker.

Use `nek index` to build the index separately. For unattended runs, use `nek index --yes` only after reviewing the sources.

## Follow progress

![The indexing screen with sample counts and time remaining](./media/indexing.svg)

Scanning finds new and changed sessions. Once the queue is known, the progress bar shows how many sessions Nekyia has processed, including unsuccessful attempts. When you run `nek index` in the shell, the summary counts successful updates and failed attempts separately.

The estimate starts after at least two seconds and five completed sessions. It can rise as larger sessions come through. After ten seconds without a progress report, elapsed time replaces the estimate until work advances. A quick refresh can finish before any estimate appears.

## Set up your shell and your agent

`nek completion` completes commands and options in [bash, zsh and fish](./commands.md#complete-commands-in-your-shell). `nek skill` prints a skill with which [a coding agent can search your sessions](./agent-integration.md#teach-your-agent). Both are optional.

## Refresh later

The picker opens right away on the index you have. When that index is at least an hour old, Nekyia looks for changes in the background while you browse, search or resume. The header shows how far it is. The list then changes at once: new sessions get a green dot and your cursor stays on the same session. If you have the history or a menu open, the new list waits until you close it.

Set `autoReindexAfterHours` in the [configuration file](./privacy.md) to change the interval. Zero checks on each launch when the index age is known.

Press **Ctrl+R** to refresh now. If a refresh fails, you keep working with the index you had. Quitting or resuming a session stops the refresh. Nekyia keeps what it already read and continues with the rest the next time.

You can suspend the indexing screen with **Ctrl+Z** and come back with `fg`. You see the indexing screen on the first run, and once after an update that changes the format of the index. Use `nek index --rebuild` to reread every available transcript.

[Find your first session →](./search.md)

## Understand refresh warnings

After a successful refresh, the picker shows a short notice if it encountered warnings. Quitting returns you to the shell without printing the session counts or transcript paths. Run `nek index` for the full report.

- **Updated** counts sessions Nekyia successfully refreshed during this run.
- **Missing** counts previously indexed sessions whose source files the scan could no longer find. This includes sessions already missing on earlier runs. Their indexed text can still be searchable.
- **Malformed JSONL row** means Nekyia could not read part of a transcript. It can still index readable rows. [Preview the damaged lines](./recovery.md#repair-a-damaged-jsonl-transcript) before deciding whether to repair the file.
