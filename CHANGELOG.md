# Changelog

All notable changes to this extension. Versions follow the `manifest.json` version.

## [1.8.0] — 2026-10-21

### Added
- **Session search.** The session picker (Alt+Shift+P) is a search box: type words from the name, tab, tmux target or folder; ↑/↓ and Enter pick, Esc closes. Sessions are listed in tab-bar order, grouped by outer tmux session, with tmux-nest inner tabs (`2›4`) in place of their wrapper tab. `↩` marks sessions that printed this page's URL.
- **✕ in the panel header** hides the overlay, same as Alt+Shift+A. Notes are kept.
- **GitHub PR review:** on a pull request diff, click a line or select lines to write a review comment anchored to `file:line` (old/new side) with the code. Apply routes to the session whose worktree is on the PR head branch (bridge checks `git branch` per pane; falls back to `gh pr view`).
- **Apply to terminal.** A new panel row shows the tmux session the page was opened from — found by
  matching the tab's URL against each pane's history — and an **Apply** button (**Alt+Shift+Enter**)
  that pastes the notes into that Claude Code / Codex session and submits them. A dropdown overrides
  the guess; the pick sticks for the tab.
- Applied notes leave the list; Apply reports whether the session is *running* them or has them
  *queued*. A footer link restores the last batch if it went to the wrong session.
- Connected to a session, the list shows the newest note first.
- The panel resizes by its bottom-right corner; the size is remembered per site.
- **Alt+Shift+P** opens the session picker.
- **Alt+Shift+C** also works in-page, for when Chrome could not assign the copy command.
- `bridge/` — the local helper (`bh-bridge.mjs`, no dependencies) plus a systemd user unit and
  `install.sh`. It pastes only into panes running `claude` / `codex`, and rejects web-page requests.
- `window.__bhAnno.apply()`.
- The panel moves: drag it by its header. The position is remembered per site.

### Changed
- New host permission `http://127.0.0.1:47777/*` (the local bridge only). PRIVACY.md updated.
- Export: visible text now sits on the `find by` line, notes inside a modal say so, and layout numbers
  (box, color, css) appear only when the note is about something visual. A dom-path equal to the id is
  dropped, and the framework banner no longer claims a page is static.

### Removed
- **Pause** (button and `Alt+A`). Turn the overlay off and on instead; notes are kept.

### Fixed
- The note box could refuse typing on some pages. It now works inside native modal `<dialog>`s, on
  pages with focus traps, and on pages with global key handlers. Clicking the box no longer triggers
  the page's "click outside" logic, so its modals and menus stay open.

## [1.7.0] — 2026-09-01

### Added
- **Content notes.** Select a run of text instead of clicking an element to leave a review note about
  the *content* — a question, a fact-check, a rewrite request. Anchored by the quote plus its
  surrounding context and heading path (W3C TextQuoteSelector model), so the agent greps the content
  source instead of resolving a DOM path. Repeated phrases are disambiguated by their context.
- Selected text is painted with the **CSS Custom Highlight API** — no DOM mutation — and re-resolves
  from `localStorage` after a reload.
- The note box gained a header: a **DESIGN** / **CONTENT** badge showing which kind you're writing, and
  a drag handle to move the box off whatever it covers.

### Changed
- Markdown export and the agent preamble describe both note kinds.
- Cheatsheet regrouped: `Alt+A` and `Alt+Shift+X` moved to the browser-shortcuts group; the two capture
  gestures are listed under "While annotating".

## [1.6.0]

### Added
- In-panel shortcuts cheatsheet behind the footer's **? shortcuts** link.

### Fixed
- Shortcut handling made reliable across keyboard layouts and macOS Option-remapping (matches the
  physical key), with debouncing so the browser command and the in-page handler never double-toggle.

## [1.4.0]

### Added
- Dev-build **source mapping** — reads the component's file and line off React / Next, Vue, Svelte and
  Angular, so a note points straight at `src/…/Component.tsx:48`.
- Richer anchors: nearest accessible label, instance ordinal ("2 of 3 matching .btn"), and the relevant
  computed styles as a before-state.

### Changed
- Overlay redesign (dark surfaces, green accent), wider panel, motion respecting `prefers-reduced-motion`.

## [1.2.0]

### Added
- Toolbar toggle and keyboard shortcuts; SPA route awareness; markdown / JSON / prompt exports;
  honest failure feedback on pages that can't be injected.

### Changed
- Repository reduced to the Chrome extension only.

## [1.0.0]

- First release: click an element, type a note, copy the notes as markdown for an AI coding agent.
