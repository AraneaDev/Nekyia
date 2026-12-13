---
layout: home
title: Nekyia documentation
titleTemplate: false
hero:
  name: Nekyia
  text: Search across coding agents.
  tagline: Resume a session in the original client, hand work to another agent, or recover saved context after a crash.
  actions:
    - theme: brand
      text: Install
      link: /installation
    - theme: alt
      text: Find a session
      link: /search
---

<script setup>
import demo from './media/demo.gif'
</script>

<div class="kn-frame">
<img src="./media/picker.svg" alt="Nekyia with an API gateway session selected. The right pane shows the latest request, reply and files.">
</div>
<div class="kn-caption">
<span>Press Tab to search across projects. Press Ctrl+O to read the conversation.</span>
<a :href="demo" data-viewer="Searching for retry tenant and opening its history">Watch the terminal demo ↗</a>
</div>

## Pick up where you left off

Remember the problem but forget which agent you asked? Run `nek` and type a few words. One search covers Claude Code, Codex, Cursor and [other supported clients](./clients.md).

<div class="kn-tiles">
<div class="kn-tile">
<div class="kn-tile-title"><span class="glyph">⌕</span>Search across agents</div>
<img loading="lazy" src="./media/passage.svg" alt="A quoted search for delivery id highlights a reply">
<p>Find a phrase in a prompt or reply, even if it never appeared in the title. Narrow the results by project, client, file or date.</p>
<a class="kn-more" href="./search">Search and filter →</a>
</div>
<div class="kn-tile">
<div class="kn-tile-title"><span class="glyph">↳</span>Resume a session</div>
<img loading="lazy" src="./media/inspect.svg" alt="A retained request and reply in the conversation reader">
<p>Check the conversation with Ctrl+O. When Enter says Resume, reopen the exact session by ID in the original client.</p>
<a class="kn-more" href="./resume#resume-in-the-original-client">Resume in the original client →</a>
</div>
<div class="kn-tile">
<div class="kn-tile-title"><span class="glyph">↔</span>Hand work to another agent</div>
<img loading="lazy" src="./media/scoped.svg" alt="Project sessions and the selected conversation’s request, reply and touched files">
<p>Started in Claude Code and want Codex to review the changes? Press Ctrl+T to choose a target and review the brief before starting a fresh session.</p>
<a class="kn-more" href="./resume#start-a-fresh-session-with-context">Prepare a handoff →</a>
</div>
<div class="kn-tile">
<div class="kn-tile-title"><span class="glyph">憶</span>Recover after a crash</div>
<img loading="lazy" src="./media/search.svg" alt="Searching local session histories for a remembered phrase">
<p>A session missing from the client’s list may still be on disk. Try the saved ID or use the indexed conversation to continue in a fresh session.</p>
<a class="kn-more" href="./recovery">Recover a crashed session →</a>
</div>
</div>

## What stays on your machine

Nekyia indexes local transcripts without network calls, API keys or telemetry. The index can retain text after the original file disappears. A client you launch can send context to its model provider. [Manage retained sessions](./privacy.md).
