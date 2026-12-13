# Find a session

Open `nek` in a project directory. Press **Tab** to widen the search to every project. Press it again to narrow the results to the project under the cursor. Starting in your home directory, at the filesystem root or outside any indexed project opens the full list.

![A session selected within one project](./media/scoped.svg)

## Search as you type

Try `retry ten`. The unfinished last word matches prefixes from three characters, or one for Chinese, Japanese and Korean text. A trailing space completes the word. Use double quotes for an exact phrase such as `"delivery id"`.

![A matching reply highlighted in a session with a different title](./media/passage.svg)

The preview shows the matching passage, branch, file count and latest retained request and reply. A related session may supply the match. Open **Ctrl+K → Inspect matching session** to read that specific conversation. The selected session remains the launch target.

## Filter the results

Use **Ctrl+F** to cycle clients, **Ctrl+D** for time presets and **Ctrl+U** to clear the time filter. Open **Ctrl+G** for branch, project, file, client, time, sort and bookmark filters. Tab moves between fields. Ctrl+R resets the focused field inside Filters. Ctrl+S applies changes. Escape discards the draft.

![No matches with suggestions for broadening the search](./media/empty.svg)

If you expected a match, try fewer words, widen the scope with Tab, then check the time and client filters. Press Ctrl+R from the results to refresh.

## Choose a layout

At 112 columns and 18 rows the preview moves beside the list. At 140 columns and 18 rows the stats panel adds seven days of activity and client counts for the filtered results. Ctrl+S toggles stats in browse mode.

Use **Ctrl+K → Use full-width preview** to put the preview below the list. Choose **Use side preview when space allows** to switch back. The layout choice survives refreshes until you quit.

![The preview below the results at 80 columns](./media/narrow.svg)

Press **Ctrl+B** to bookmark a session or [open its history](./resume.md).
