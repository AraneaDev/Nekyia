# Privacy and retention

## Local storage

The index lives at `~/.local/share/nekyia/index.db`. Settings live at `~/.config/nekyia/config.json`. Nekyia respects `XDG_DATA_HOME` and `XDG_CONFIG_HOME`. Bookmarks store session IDs in `ui-state.json` alongside the configuration. The layout of the picker is in `picker-layout.json` beside it. Queries and conversation text stay out of both files.

## Transcript backups

Indexing leaves source transcripts unchanged. Running `nek repair <file.jsonl>` previews line numbers without displaying conversation text. Only `--apply` can replace the selected transcript. Stop the client first and follow the [repair instructions](./recovery.md#repair-a-damaged-jsonl-transcript).

The backup contains the complete original file, including damaged bytes and content excluded from the search index. Nekyia saves it as `original.bak` inside a private `.nekyia-repair-*` directory beside the transcript. The terminal prints the exact path. Removing or pruning the index leaves this backup in place. Keep it until you have checked the repaired session, then remove it when you no longer need it.

## Control what gets indexed

Before first use, add any exclusions to the configuration file. Merge these keys with existing settings.

```json
{
  "exclude": ["/work/private"],
  "autoReindexAfterHours": 1
}
```

## Agents that search your sessions

Nekyia itself sends nothing. If you give an agent [the skill](./agent-integration.md#teach-your-agent), or ask it to run `nek`, the text it reads goes to its model provider, also when the session was with another provider. Exclude what no agent should see. Nekyia never installs the skill by itself; to take it away again, uninstall the plugin and remove every directory in which you saved the skill.

## Remove indexed data

Nekyia makes no network requests. There is no network service, no API key, and no telemetry.
The handover is deterministic and makes no model call.

The index reads transcripts already on your disk and stores selected paths and text
locally. That indexed copy can survive deletion of the original transcript. You control
that retention explicitly:

- `nek forget <uid>` purges one indexed session
- `nek prune --missing` purges sessions whose source files disappeared
- `nek exclude '/work/private'` adds an exclusion covering that directory and everything
  under it, expanding a leading `~` and resolving a relative directory against the one you
  ran it in, and the next `nek index` then deletes what was already indexed there,
  including sessions whose transcripts have since been deleted

`exclude` and `hiddenClients` are instructions rather than preferences, and the values
they fall back to are the permissive ones, so a config file Nekyia cannot read would
otherwise widen what it holds. Indexing refuses outright on a config whose exclusions
could not be honoured, before it writes anything, and names the file. Searching still
answers, because a typo should not cost you your history, but it says on stderr that the
config was not honoured. A malformed preference, such as `halfLifeDays`, is still just
ignored for that run.

Nekyia does not promise secret redaction or index encryption. Review `show`, `doctor`,
and JSON output before pasting it into a public issue.

If a source still exists, it can return on a later scan. Use an exclusion to keep it out. A [handoff](./resume.md) can send the resulting brief to the target client’s model provider.
