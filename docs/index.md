---
layout: home
title: Nekyia documentation
titleTemplate: false
hero:
  name: Nekyia
  text: Recover a crashed session.
  tagline: Search local agent histories, even when a session vanishes from the resume list. Reopen it by ID or carry the saved context into a fresh session.
  actions:
    - theme: brand
      text: Install
      link: /installation
    - theme: alt
      text: Recovery guide
      link: /recovery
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

Run `nek` and type a phrase from the interrupted conversation. Press **Ctrl+O** to check the last saved turn and the files involved. If the original client refuses the ID, **Ctrl+T** lets you start fresh with the retained context. [Follow the recovery steps](./recovery.md).

<div class="kn-tiles">
<div class="kn-tile">
<div class="kn-tile-title"><span class="glyph">⌕</span>Find a passage</div>
<img loading="lazy" src="./media/passage.svg" alt="A quoted search for delivery id highlights a reply">
<p>Search a phrase you remember, even if it never appeared in the session title.</p>
<a class="kn-more" href="./search">Search and filter →</a>
</div>
<div class="kn-tile">
<div class="kn-tile-title"><span class="glyph">↳</span>Read the history</div>
<img loading="lazy" src="./media/inspect.svg" alt="A retained request and reply in the conversation reader">
<p>Check the previous request, see the reply and choose where to continue.</p>
<a class="kn-more" href="./resume">Resume or hand off →</a>
</div>
<div class="kn-tile">
<div class="kn-tile-title"><span class="glyph">憶</span>Build a local index</div>
<img loading="lazy" src="./media/indexing.svg" alt="Example progress display with an estimate of 15 seconds remaining">
<p>Review the local sources before indexing. Follow the session count and estimated time remaining.</p>
<a class="kn-more" href="./installation">First launch →</a>
</div>
<div class="kn-tile">
<div class="kn-tile-title"><span class="glyph">↔</span>Work in a narrow terminal</div>
<img loading="lazy" src="./media/narrow.svg" alt="The session preview below the list at 80 columns">
<p>Switch preview layouts, bookmark a session or change the search scope from the keyboard.</p>
<a class="kn-more" href="./keys">Keyboard shortcuts →</a>
</div>
</div>

## What stays on your machine

Nekyia indexes local transcripts without network calls, API keys or telemetry. The index can retain text after the original file disappears. A client you launch can send context to its model provider. [Manage retained sessions](./privacy.md).
