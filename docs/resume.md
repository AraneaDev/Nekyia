# Read, resume or hand off

Press **Ctrl+O** on a result. The history uses the full terminal: your prompts on the left, the conversation in the middle, and the session with its files on the right. **Left** and **Right** go from prompt to prompt, and the right panel says what **Enter** does: resume the session, start a fresh one with its context, or ask for a launcher first. If a session cannot be opened, the reason is there instead. When you opened a related session that supplied the match, the panel leaves this out and **Enter** opens that session. On a narrower terminal the side panels make room for the conversation.

![Conversation history in the full-screen reader](./media/inspect.svg)

**Ctrl+F** finds literal text within the retained conversation, as you see it on the screen, and starts from where you are reading. In older sessions that were stored without separate turns, it starts at the first hit. The list of prompts counts the hits for each one, and the bar beside the conversation shows where they are. Use **F3** and **Shift+F3** to cycle hits. Escape closes find first, then returns to the selected result. When a history is capped, search covers only the retained portion. Open **Actions → Session details** for quality and availability information.

## Resume in the original client

Check the action beside Enter. For a [verified launcher](./clients.md), **Resume** uses the stored session ID. If the picker asks for a launcher, choose one using the arrows and press Enter. Ctrl+L changes a shared store's launcher.

From the shell, `nek resume <uid>` does the same for one session, in the directory it belongs to. The start of the ID is enough, from four characters, in capitals or not. If several sessions start with what you typed, Nekyia lists them and starts nothing. Add `--dry-run` to see the command first.

## Start a fresh session with context

Select a session and press **Ctrl+T**. Choose a target client. Press **r** to request a review or **n** to write a note. Review the command, working directory and context before confirming. Escape backs out.

To inspect the same transfer from the shell, replace the example ID with a result from the first command.

```bash
nek search "tenant retry" --ids
nek show claude:session-id
nek handoff claude:session-id --to codex --dry-run
```

Remove `--dry-run` only when ready to launch. The brief includes indexed prompts, branch information, file paths and bounded assistant prose. The new session starts without the original tool state or file snapshots. Check the current branch and working tree.

Dry runs expose the brief in the output. Launching passes it in arguments that other processes may be able to read. A target client can send the brief to its provider and charge for tokens. [Review the privacy boundary](./privacy.md).
