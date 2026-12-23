# Troubleshooting

If the client crashed, start with [Recover a crashed session](./recovery.md) before pruning or deleting any history.

## A client or session is missing

`nek search` and `nek list` look in the current directory and below. Add `--all` to look everywhere. Every word has to occur in the session, so try one distinctive word first.

Run `nek doctor` to see which roots and manifests Nekyia found. Check the configured size limits and unreadable stores. Use **Tab** in the picker to widen project scope. Clear filters with **Ctrl+G**, then refresh with **Ctrl+R**.

## A session has no title

A title is the first line of the first prompt you typed. Commands that only change the client, such as `/clear` or `/login`, do not count. Sessions without a recorded prompt have no title, such as those that hold only messages from other agents. If older Claude Code or Codex sessions lack a title after an update, run `nek index` once. The first run after an update may reread every transcript of those two clients, so it can take longer than usual.

## A refresh failed

If an earlier index is still usable, you keep working with it and the header shows a warning. The visible results may be stale. Run `nek index` in a shell to see the summary and diagnostics. Check the paths and permissions reported by `nek doctor`, correct any configuration errors and retry.

## Progress appears to stop

A large transcript can take longer than earlier sessions. The time display changes to elapsed time after ten seconds without a completion report. If the run finishes with errors, inspect the diagnostics before rebuilding. A rebuild rereads every available source.

## A session cannot resume

Open **Ctrl+K → Session details**. Check the working directory and whether the client executable is available. Archived sources and search-only clients can still provide context for a [handoff](./resume.md). Missing transcripts may leave searchable text in the local index.

## File operations are missing

Older sessions may have file paths alone. If the transcript is still present, `nek index --rebuild` can recover operations that its format records. [Read a directory timeline](./files.md).

## Malformed JSONL rows

Nekyia skips unreadable rows while indexing. Run `nek index` to see affected paths. To inspect one file without changing it, use `nek repair "/path/to/session.jsonl"`. Read [how to back up and repair a transcript](./recovery.md#repair-a-damaged-jsonl-transcript) before applying changes.
