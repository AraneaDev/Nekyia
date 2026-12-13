# Trace file activity

To look up a single file, run `nek blame src/server.ts`. Nekyia resolves the path from the current directory and searches for that exact file across projects. A mention in tool input does not establish that the agent changed the file.

## Directory timelines

Use `nek timeline` for a directory. Ordering inside a session is
exact; between sessions it is by end time, which the index knows coarsely, so events stay
grouped by session rather than merged into one stream. A session whose own directory sits
elsewhere and which named these files relatively is not found, the same limit `blame` has.

Search, blame, and timeline accept `--since` and `--until` to select sessions whose
activity overlaps a time window. The lower bound is inclusive: a session ending
exactly at `--since` still matches. The upper bound is exclusive: a session starting
exactly at `--until` does not. A long session that crosses the window matches even
if it started earlier or ended later. Timeline filters whole session groups, so its
operations are not necessarily all inside the requested window.

Both bounds accept spans (`30m`, `12h`, `2d`, `3w`), calendar dates (`YYYY-MM-DD`),
or ISO date-times with an explicit timezone (`Z` or a numeric offset). Spans count
back from the same invocation time. Calendar dates mean midnight UTC; to include
October 7, use `--until 2026-10-08`. Equal or reversed bounds are rejected.

```bash
nek search reconnect --since 7d
nek search reconnect --since 2026-10-01 --until 2026-10-08
nek search --since 2026-10-07T14:00:00+02:00 --until 2026-10-07T17:00:00+02:00
nek blame src/server.ts --since 2w
nek timeline --since 7d --until 2d
```

A session with only one known timestamp is treated as a point. Sessions with no
known timestamps appear only when no time filter is active. Filtering uses the
existing index and needs no reindex. Search JSON remains an array; timeline JSON
adds `until` only when an upper bound is supplied.

```
$ nek timeline --dir . --since 7d --limit 2

/home/dev/work/api-gateway · 2 sessions · 12 events · git was not consulted
exact order inside a session, end-time order between them

*  claude      23m  api-gateway       the retry budget is shared across tenants, it should be per tenant
      2  read    src/gateway/retry-budget.ts
      3  edit    src/gateway/retry-budget.ts
      8  read    src/gateway/tenant.ts
      9  edit    src/gateway/tenant.ts
     14  read    src/gateway/router.ts
     15  edit    src/gateway/router.ts
     20  read    test/retry-budget.test.ts
     21  write   test/retry-budget.test.ts
     26  read    docs/rate-limits.md
     27  write   docs/rate-limits.md

o  codex        6h  api-gateway       add structured logging around the upstream timeout path
      2  read    src/gateway/logging.ts
      3  edit    src/gateway/logging.ts
```

The number beside each operation is the turn it happened on, so it points back into the
session's own history. Where the directory is a git repository, each path git does not
track is marked `untracked`; you should inspect both tracked and untracked
paths when recovering session changes, because tracking only means git knows the path,
not that it has your latest edits. The header says outright when git could not be asked,
as it does above, since a missing marker would otherwise read as "git tracks this".

File operations are recorded from the next hydration onward, so sessions already in the
index list their files without any operations until you run `nek index --rebuild`. A
plain `nek index` will not fill them in: it hydrates only sessions whose transcript
changed, and an old session's transcript has not. Timeline output says which sessions are
in that state rather than showing them as though nothing happened.
