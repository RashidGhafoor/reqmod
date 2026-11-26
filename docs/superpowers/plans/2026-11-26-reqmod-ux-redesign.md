# ReqMod UX Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Restructure ReqMod's UI into a Traffic and Rules two-page app with a status pill, site focus, Modify and right-click menus, a sentence-style side-panel rule editor, and saved launch URLs.

**Architecture:**
- **Server:** gains a small settings store (saved URLs and the rules pause), `lastHitAt` per rule, and a 3-value request type.
- **UI:** Svelte components are reorganised around a `page` state (`traffic` | `rules`). The editor becomes a side panel next to the list.

**Tech Stack:** Node 22, node:test; Svelte 5, Vite, CodeMirror 6 (all existing).

**Spec:** `docs/superpowers/specs/2026-11-26-reqmod-ux-redesign-design.md` (mockups: `.superpowers/brainstorm/179530-1795681942/content/ux-redesign-v3.html`)

## Global Constraints

- **Look:** dark-only palette in `ui/src/app.css`. Green (`--mod`/`--ok`) means "rule applied" only.
- **Labels:** chips are `All · API · Errors · ✓ Changed`. Request types are `page | api | asset`. Detail tabs are `Headers · Request · Response · Changes`.
- **Storage:** settings live in `<REQMOD_HOME>/settings.json`, written atomically.
- **Performance:** the list stays virtualized and smooth at 5,000 rows.
- **Engine:** protected traffic and rule semantics are unchanged.

## Review Focus

1. **Old rules with `types: ['script'|'style'|'media'|'other']`:** migrate to `['asset']` on load, deduplicated.
2. **Rules paused:** no rule applies and no hits are counted. Per-rule `enabled` is untouched. Unpausing restores the previous behaviour.
3. **Focus on a site that no longer appears after Clear:** fall back to "All sites" rather than an empty list.
4. **Saved URL without a scheme (`localhost:4200`):** normalise to `http://` for localhost and IP addresses, `https://` otherwise. Reject an empty or invalid URL with an error toast.
5. **Preset from the menu, then Esc:** no rule is created.

---

### Task 1: Server — settings, pause, lastHitAt, request types

**Files:**
- Create: `src/server/settings.js`
- Modify: `src/server/rules/match.js`, `src/server/store.js`, `src/server/proxy/engine.js`, `src/server/main.js`
- Test: `test/settings.test.js`, plus additions to `test/rules.test.js` and `test/engine.test.js`

**Interfaces (Produces):**
- `createSettings(dir) -> {get(): {urls: Url[], rulesPaused: boolean}, setPaused(b), saveUrl({id?, name, url}) -> Url, deleteUrl(id)}`. Here `Url = {id, name, url}`; `saveUrl` normalises the scheme and throws `'Enter a valid URL'`.
- `requestType(...)` now returns `'page' | 'api' | 'asset'`. `normalizeRule` migrates the old type values.
- `ProxyEngine` option `isPaused: () => boolean`. When it returns true, no rules match.
- `store.bumpHits` also sets `lastHitAt = Date.now()`.
- Each record summary carries `groupHost` (the group's host, or null).
- RPC:
  - `listUrls`, `saveUrl {url}`, `deleteUrl {id}`, `currentPageUrl`, `setRulesPaused {paused}`.
  - `launch {url?}`; `newTab {url}` is kept for opening a saved URL.
  - `init` includes `settings`, and a `settings` broadcast is sent on change.
  - `setRecording` and its UI are removed.

- [ ] Tests:
  - settings: save/normalise/delete/persist, invalid URL throws, pause persists.
  - Migration `{types:['script','media']} -> ['asset']`.
  - `requestType({dest:'script'}) === 'asset'`.
  - Engine: `isPaused` true means catch-all rule not applied and hits unchanged.
  - `lastHitAt` set after a hit.
  - Record `groupHost` equals the page host.
- [ ] Run (expect FAIL), implement, run `npm test` (expect PASS), commit.

### Task 2: UI shell — top bar, rail, removals

**Files:**
- Modify: `ui/src/App.svelte`, `ui/src/lib/store.svelte.js`, `ui/src/components/TopBar.svelte`, `ui/src/components/CommandBar.svelte`
- Create: `ui/src/components/LaunchMenu.svelte`, `ui/src/components/SiteFocus.svelte`, `ui/src/components/Rail.svelte`
- Delete: `ui/src/components/RulesStrip.svelte`, `ui/src/components/RulesManager.svelte` (replaced in Task 6)

**Produces:**
- `st.page` (`'traffic'|'rules'`), `st.settings`, `st.focus` (host or null).
- `siteCounts` derived from `R.list` (by `groupHost`).

**Steps:**
- [ ] **Top bar left:**
  - Brand.
  - Launch split button (main: blank tab; menu: saved URLs with ✎/✕, "+ Save a URL…", "Save current page").
  - Status pill when running (menu: saved URLs, Close Chrome, Reset profile…, Open logs).
- [ ] **Top bar centre:** SiteFocus ("Showing All sites ▾", items with counts). Falls back to All when the focused site has no rows.
- [ ] **Top bar right:** Rules switch (`setRulesPaused`), ⌘ icon (opens the command bar).
- [ ] **Rail:** Traffic and Rules, with a badge for enabled rules.
- [ ] **Removals:** Recording, + Tab, the big search bar, the bottom strip.
- [ ] Build (`npm run build`, no errors), screenshot the headless app, commit.

### Task 3: Traffic list

**Files:** Modify `ui/src/components/RequestList.svelte`; create `ui/src/components/RowMenu.svelte`.

**Steps:**
- [ ] **Chips:** `All · API · Errors · ✓ Changed`.
- [ ] **List:**
  - Remove column sorting; newest first is fixed.
  - Status line shows the count only.
  - Apply `st.focus` to filter by `groupHost`.
- [ ] **Rule tag:** green `✓` only, rule names in `title`.
- [ ] **RowMenu** on right-click:
  - Items as in the spec.
  - Positioned at the cursor and clamped to the viewport.
  - Closed by Esc or an outside click.
  - "Show only this site" sets `st.focus` to the row's `groupHost`.
- [ ] Build, screenshot, commit.

### Task 4: Request details

**Files:** Modify `ui/src/components/Inspector.svelte` and `ui/src/lib/actions.js`.

**Produces:**
- `openEditor(key, preset?: 'fail'|'delay'|'empty'|'block'|'status'|'header')`: builds a prefilled draft rule **without saving**. Replaces `preset()`, which saved immediately.

**Steps:**
- [ ] **Tabs**, in order: Headers · Request · Response · Changes. Changes lists the applied rule names and shows the response diff when `original` exists.
- [ ] **Actions:**
  - `✎ Modify ▾` split button; its menu reuses RowMenu.
  - The ⋯ menu holds Copy cURL and Copy URL.
- [ ] **Header:** shows `✓ rule` (tooltip with names) instead of the long text.
- [ ] Test (Review Focus 5) in a headless check: preset, then Esc, leaves the rule count unchanged. Commit.

### Task 5: Rule editor side panel

**Files:**
- Rewrite: `ui/src/components/RuleEditor.svelte`
- Create: `ui/src/components/ChangeCard.svelte`
- Modify: `ui/src/App.svelte` layout (editor on the right while the list stays on the left)

**Steps:**
- [ ] **WHEN line:**
  - Tokens for type (Page/API/Asset), host, path and GraphQL operation.
  - A "More conditions" menu for method, URL regex and body-contains.
  - The catch-all warning and confirm are kept.
- [ ] **THEN line:** "matches N requests in the list", counted client-side with `matches()` from `$shared/match.js` over `R.list`. Requests with no request body count only on URL, method and type conditions.
- [ ] **Change cards via "+ Add change":**
  - Response body: diff editor plus the "Always return exactly this" toggle. Off means patch mode; on means replace.
  - Status, Response header, Request header, Request body, Delay, Block.
  - Each card can be removed with ✕.
- [ ] **Footer:** hint, Delete, Cancel (Esc), Save (Ctrl+Enter). Existing rules load into cards from their actions.
- [ ] Build, screenshot the edit flow on the demo page (save → reload → ✓ tag), commit.

### Task 6: Rules page

**Files:** Create `ui/src/components/RulesPage.svelte`; modify `ui/src/lib/rules.js` (sentence summary).

**Produces:**
- `ruleSentence(rule) -> string`, e.g. `"WHEN API · GraphQL jobDetails → THEN body (1 field) · delay 3 s"`.
- `timeAgo(ms) -> string`.

**Steps:**
- [ ] **Header:** search, Import / Export ▾, + New rule.
- [ ] **Grouping:** rules with a host condition under that host; the rest under "All sites".
- [ ] **Rows:**
  - Toggle, name, sentence (amber if catch-all), "N hits · last used …", and a ⋯ menu (Edit, Duplicate, Delete).
  - Clicking a row opens the editor.
- [ ] Build, screenshot, commit.

### Task 7: Install and verify

- [ ] Run `npm test` (all pass), then `scripts/install.sh`.
- [ ] Headless run against the demo page. Screenshot each of the five screens and compare them with the mockups.
- [ ] Update the ReqMod memory note and commit.
