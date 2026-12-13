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

Press **Ctrl+O** and **End** to read the last retained turns. Open **Ctrl+K → Session details** from the results to check for missing or incomplete data and copy down the UID. If a transcript has disappeared, an earlier indexed copy may still be readable. Keep that copy until you have recovered the context. Avoid `nek prune --missing` and `nek forget` during recovery.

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

Review the brief before confirming. To read it without launching anything, replace the example UID below with the one from Session details.

```bash
nek show claude:session-id
```

The brief can recover saved prompts, replies, branch context and touched paths. It cannot restore unsaved text, file contents, a running process or live tool state. If neither a transcript nor an indexed copy survived, check Git and your editor’s local history.

[How handoffs work](./resume.md) · [What the index retains](./privacy.md)
