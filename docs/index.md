---
layout: home
title: Nekyia documentation
titleTemplate: false
hero:
  name: Nekyia
  text: Find a conversation by its words
  tagline: Search local histories from Claude Code, Codex and other clients. Resume a session or send the relevant context to another agent.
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
<img src="./media/picker.svg" alt="Nekyia with an API gateway session selected. Below the list are its conversation, prompts and files.">
</div>
<div class="kn-caption">
<span>Press Tab to search across projects. Press Ctrl+O to read the conversation.</span>
<a :href="demo" data-viewer="Searching for retry tenant and opening its history">Watch the terminal demo ↗</a>
</div>

## Find the reply that mentioned a delivery ID

1. Run `nek` in your project and type `"predate tenancy"` with the quotes to match that exact phrase. Press **Tab** to widen the search to other projects.
2. Check the highlighted passage and branch. A related conversation can supply the match. Use **Ctrl+K → Inspect matching session** to read that conversation.
3. Check the selected session before pressing **Enter**. It remains the launch target even if you inspected another match.

If you still cannot find the reply, [clear the time and client filters](./search.md#filter-the-results) or check the [supported clients](./clients.md).

## Continue the work

<div class="kn-tiles">
<div class="kn-tile">
<h3 class="kn-tile-title"><span class="glyph" aria-hidden="true">⌕</span>Search across agents</h3>
<img loading="lazy" src="./media/passage.svg" alt="A quoted search for predate tenancy highlights a reply">
<p>Find a phrase in a prompt or reply, even if it never appeared in the title. Narrow the results by project, client, file or date.</p>
<a class="kn-more" href="./search">Search and filter →</a>
</div>
<div class="kn-tile">
<h3 class="kn-tile-title"><span class="glyph" aria-hidden="true">↳</span>Resume a session</h3>
<img loading="lazy" src="./media/inspect.svg" alt="A retained request and reply in the conversation reader">
<p>Check the conversation with Ctrl+O. When Enter says Resume, reopen the exact session by ID in the original client.</p>
<a class="kn-more" href="./resume#resume-in-the-original-client">Resume in the original client →</a>
</div>
<div class="kn-tile">
<h3 class="kn-tile-title"><span class="glyph" aria-hidden="true">↔</span>Hand work to another agent</h3>
<img loading="lazy" src="./media/scoped.svg" alt="Project sessions and the selected conversation with its prompts and edited files">
<p>Started in Claude Code and want Codex to review the changes? Press Ctrl+T to choose a target and review the brief before starting a fresh session.</p>
<a class="kn-more" href="./resume#start-a-fresh-session-with-context">Prepare a handoff →</a>
</div>
<div class="kn-tile">
<h3 class="kn-tile-title"><span class="glyph" aria-hidden="true">憶</span>Recover after a crash</h3>
<img loading="lazy" src="./media/search.svg" alt="Searching local session histories for a remembered phrase">
<p>A session missing from the client’s list may still be on disk. Try the saved ID or use the indexed conversation to continue in a fresh session.</p>
<a class="kn-more" href="./recovery">Recover a crashed session →</a>
</div>
</div>

## What stays on your machine

Nekyia indexes local transcripts without network calls, API keys or telemetry. The index can retain text after the original file disappears. A client you launch can send context to its model provider. [Manage retained sessions](./privacy.md).
