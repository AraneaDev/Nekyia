# Recover a crashed session

Your terminal closed halfway through a change. The session is missing from the client’s recent list, and you only remember asking about a retry budget. Start with `nek`. A saved transcript can still be on disk even when the client has lost track of it.

## 1. Find the conversation

Run `nek` in the project. If this is your first launch, [review the sources](./installation.md) and let Nekyia index the transcripts. You can install Nekyia after a crash if a supported transcript survived.

Type a few words from your last request, such as `retry tenant`. Press **Tab** to search all projects if you were working in another directory or worktree. If the conversation was recent, use **Ctrl+R** to refresh the index.

![Searching for a phrase inside a previous reply](./media/passage.svg)

If you remember a file instead, try an exact path from the project directory.

```bash
nek blame src/gateway/retry-budget.ts
```

## 2. Check where work stopped

Press **Ctrl+O** and **End** to read the last retained turns. Open **Ctrl+K → Session details** from the results to check for missing or incomplete data and copy down the UID. `nek list` shows the start of it as well, which is enough for `nek show`. If a transcript has disappeared, an earlier indexed copy may still be readable. Keep that copy until you have recovered the context. Avoid `nek prune --missing` and `nek forget` during recovery.

Check the actual working tree before repeating a command. An interrupted agent may have edited files before it could report back.

```bash
git status --short
git diff
git diff --cached
nek timeline --dir . --since 1d
```

The [timeline](./files.md) shows recorded activity. Inspect untracked files separately. The transcript cannot tell you whether an interrupted operation finished.

## 3. Try the saved ID

When Enter says **Resume**, press it to launch the original client with the stored session ID. This can reopen a session that the client’s own picker no longer lists. The client still needs to accept the ID and read its saved state.

## 4. Continue even if the client refuses

Reopen `nek`, select the conversation and press **Ctrl+T** to choose a fresh target. Press **n** and add a note such as this one.

> The last session crashed. Check the current diff and tests, then tell me what remains before making changes.

Review the brief before confirming. To read it without launching anything, replace the example below with the UID from Session details or the ID from `nek list`.

```bash
nek show 1f1cc60b
```

The brief can recover saved prompts, replies, branch context and touched paths. It cannot restore unsaved text, file contents, a running process or live tool state. If neither a transcript nor an indexed copy survived, check Git and your editor’s local history.

[How handoffs work](./resume.md) · [What the index retains](./privacy.md)

## Repair a damaged JSONL transcript

If `nek index` reports a malformed JSONL row, **stop the client writing that file**. Save any context you still need from the index before refreshing it. Use the exact path in the warning to preview the affected line numbers. Preview reads the file without changing it or printing the conversation.

```bash
nek repair "/path/to/session.jsonl"
```

For example, a preview might show the following report.

```text
Valid rows: 24 · Malformed rows: 2
Malformed lines: 7-8
```

The numbers refer to lines in the original file, starting at 1. In this example, applying the repair would discard lines 7 and 8 and keep all 24 readable objects. If the file contains the only copy of important work, check the affected lines locally first.

If the preview looks right, apply the repair and refresh the index.

```bash
nek repair "/path/to/session.jsonl" --apply
nek index
```

Nekyia saves the entire original in a private `.nekyia-repair-*` directory beside the transcript and prints its backup path. It writes the surviving JSON objects byte for byte in their original order. It drops malformed UTF-8, invalid JSON, non-object records and blank lines during repair. This can remove a partial final message. Missing text and broken links between messages cannot be reconstructed, and the client may still refuse to resume.

Repair supports individual regular `.jsonl` files up to 128 MiB. It refuses symbolic links, hard links and files with no usable objects. It checks for changes before replacing the file, but cannot lock out another writer. Keep the client closed throughout. To undo, save any newer work first, copy the printed backup back over the original path with the client stopped, then run `nek index`. The backup contains private session data and stays on disk until you remove it.
