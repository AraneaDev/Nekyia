# Find a session

Open `nek` in a project directory. Press **Left** or **Right** to go to the previous or next project; the search stays as it is. **Tab** widens the search to every project, and pressed again narrows it to the project under the cursor. Starting in your home directory, at the filesystem root or outside any indexed project opens the full list.

Every project shows how many sessions choosing it lists under the current filters. The search text does not change those counts.

![A session selected within one project](./media/scoped.svg)

## Search as you type

Try `retry ten`. The unfinished last word matches prefixes from three characters, or one for Chinese, Japanese and Korean text. A trailing space completes the word. Use double quotes for an exact phrase such as `"predate tenancy"`.

![A matching reply highlighted in a session with a different title](./media/passage.svg)

Below the list you see the matching passage, the end of the conversation, your prompts and the files the session edited. A related session may supply the match. Open **Ctrl+K → Inspect matching session** to read that specific conversation. The selected session remains the launch target.

## Filter the results

Use **Ctrl+F** to cycle clients, **Ctrl+D** for time presets and **Ctrl+U** to clear the time filter. Open **Ctrl+G** for branch, project, file, client, time, sort and bookmark filters. Tab moves between fields. Ctrl+R resets the focused field inside Filters. Ctrl+S applies changes. Escape discards the draft.

![No matches with suggestions for broadening the search](./media/empty.svg)

If you expected a match, try fewer words, widen the scope with Tab, then check the time and client filters. Press Ctrl+R from the results to refresh.

## Search from the shell

`nek search <words>` prints the matches in the current directory and below, and `nek list` the latest sessions without a query. Add `--all` for every directory. Each row shows the client, the age, the ID, the project and the title.

```bash
nek search "tenant retry" --all --since 30d
nek show 1f1cc60b
```

If nothing matches here, the message says how many sessions match elsewhere, or how many it searched and how far back they go. [All commands](./commands.md) · [Let an agent search for you](./agent-integration.md)

## Choose a layout

The list shows for each session its age, client, project, branch and title. **Activity** draws the length of the messages from the first to the last. **Prompts** counts what you typed, and **Files** the files the session edited. A dash means the client did not record it.

The figures at the top cover the chosen project and the filters, whatever you type in the search field. A `+` behind a number means that some sessions did not record it. **Ctrl+S** hides them. Below 112 columns or 32 rows they take one line, and below 18 rows they are left out.

The projects stand in a sidebar from 140 columns, and on one line in a smaller window. With more than five folders that hold a single session, Nekyia leaves those out of the projects and shows how many there are. **Ctrl+K → Show one-off folders** lists them. A project with at most twenty sessions is followed by recent sessions from elsewhere, which you can open from there too.

**Ctrl+Up** and **Ctrl+Down** move the line between the list and the session below it. If your terminal keeps those keys for itself, use **Shift+Up** and **Shift+Down**, or **Ctrl+K → Shorter list** or **Taller list**. The same menu hides the projects or the preview. Nekyia remembers the layout for the next time you open it.

![The same list and session at 80 columns](./media/narrow.svg)

Press **Ctrl+B** to bookmark a session or [open its history](./resume.md).
