# Add a client

User manifests live in `~/.config/nekyia/clients/*.json`. Schema version 1 describes the
client roots, storage format, support tier, and optional launch templates. A minimal flat
JSONL manifest looks like this:

```json
{
  "schema": 1,
  "id": "my-client",
  "name": "My client",
  "roots": ["~/.local/share/my-client"],
  "format": "jsonl-transcript",
  "tier": "search",
  "jsonl": {
    "glob": "sessions/*.jsonl",
    "variant": "generic",
    "generic": {
      "idFrom": "filename",
      "cwdPath": "cwd",
      "tsPath": "timestamp",
      "rolePath": "role",
      "textPath": "text",
      "userRoles": ["user"],
      "assistantRoles": ["assistant"]
    }
  },
  "brief": {
    "cmd": "my-client",
    "args": ["{prompt}"],
    "cwd": "{cwd}"
  }
}
```

A SQLite manifest can add `"revision"` to its `sqlite` block, naming a projected column
that moves whenever its session does, usually the one already aliased to `ended_at`. With
it each session is fingerprinted from its own row, so editing one session re-reads only
that session. Without it the whole database shares one fingerprint and any change re-reads
every session in it, which is slower and is the right default: declaring a revision the
store does not honour means edits nobody notices.

`nek doctor --sniff` looks for session-shaped stores without declaring them supported.
`nek doctor --sniff --emit-manifest ./my-client.json` writes a non-overwriting draft
for the first store it can describe. Inspect and test that draft before moving it into the
user manifest directory or contributing it.
