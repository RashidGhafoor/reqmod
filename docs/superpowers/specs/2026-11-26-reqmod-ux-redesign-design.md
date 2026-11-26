# ReqMod UX redesign — design

Date: 2026-11-26 · Status: awaiting approval
Mockups: `.superpowers/brainstorm/179530-1795681942/content/ux-redesign-v3.html`

## Intent

ReqMod works, but its UI grew feature by feature: two search boxes, rules in three
places, six action buttons per request, jargon in the rule editor, and every
site's traffic mixed together. The user wants it simpler and more obvious,
modelled on how established tools present the same features, without losing
anything they actually use.

## Goals

- One obvious place for each thing: browser actions, traffic, rules.
- Find the app's own calls fast (focus one site).
- Changing a response takes one click from the request, and the request stays visible while editing.
- Rules read like plain sentences.
- Launch straight into saved URLs.

## Non-goals

- New interception capabilities: the engine, protected traffic and the rule
  matching semantics stay as they are.
- Light theme, mobile layout, multi-window.

## Anti-goals

- Removing something the user relies on. The removals below were reviewed and approved.
- Slower UI. The list stays virtualized and must remain smooth at 5,000 rows.
- A Requestly or Chrome DevTools clone. Keep ReqMod's own minimal, dark style.

## Prior art (research)

- **Proxyman:** pin working domains and hide noisy traffic; right-click
  context menu; Copy as cURL.
- **Requestly:** "Edit Response Body" from a request's response opens a
  pre-filled Modify Response rule.
- **HTTP Toolkit:** each rule is "what it matches, then what happens".
- **Chrome DevTools:** right-click a request to override its content or headers.

## Approaches considered

1. **Incremental cleanup.** Remove and merge controls in the current layout. Cheapest, but rules
   would still live in three places and the editor would still hide the request.
2. **Restructure around two pages plus a side-panel editor (chosen).** A left rail with
   Traffic and Rules, a status pill for browser actions, site focus, a Modify
   menu, and a sentence-style editor in a side panel. The mockups were reviewed and
   adjusted with the user.
3. **Tabbed workspace like Proxyman (multiple sessions and tabs).** Too much for a single-user,
   single-site tool.

## Decided with the user

### Top bar

The three areas are laid out left, centre and right:

- **Left:**
  - The brand.
  - The **Launch Chrome ▾** split button while Chrome is closed. The main part opens a
    blank tab. The arrow lists the user's saved URLs (name + URL), each with ✎
    and ✕, plus "+ Save a URL…" and "Save current page".
  - The **● Capturing ▾** status pill while Chrome is running. Its menu holds every
    browser action: open a saved URL, Close Chrome, Reset profile…, Open logs.
- **Centre:** the **Showing ‹site› ▾** focus dropdown. Its items are "All sites"
  plus each site seen this session, with a request count.
- **Right:**
  - The **Rules** master switch, which pauses or resumes all rules. Individual
    rule toggles keep their own state.
  - A small ⌘ icon that opens the command menu, also opened with Ctrl+K.

### Site focus

- A "site" is the host of the **page** the request came from: its page-load group,
  not the request's own host.
- Choosing `localhost:4200` therefore also shows that app's API calls to
  stage.upwork.com.
- Requests without a page load appear only under "All sites".
- Focus filters the list only. Chrome's tabs are not affected.
- The choice is remembered while the site keeps appearing.

### Left rail

There are two pages:
- **Traffic.**
- **Rules,** with a badge showing how many rules are on.

### Traffic page

- **Filter row:**
  - One filter box (`/` focuses it) and **Clear**.
  - Chips: **All · API · Errors · ✓ Changed**.
- **List:**
  - Columns are Method pill · Name · Status · Time.
  - Newest first, grouped by page load. No column sorting.
- **Rule tag:** a small green **✓** on requests a rule changed. The rule name shows on
  hover. The long "changed by …" text is removed.
- **Protected requests:** keep their lock icon.
- **Status line:** the request count only.
- **Right-click menu on a row:**
  - Change response… (E), Change status code…, Add / remove header…
  - Make it fail (500), Slow it down (3 s), Return empty data, Block it.
  - Show only this site, Copy as cURL, Copy URL.

### Request details

- **Tabs**, in order: **Headers · Request · Response · Changes**. Changes replaces
  "Diff vs real" and shows which rules applied and the diff.
- **Actions:** one **✎ Modify ▾** split button. The main part opens the response
  editor; the arrow opens the same menu as right-click. A ⋯ menu holds Copy
  as cURL and Copy URL.
- **Presets:** "Make it fail", "Slow it down" and the others **open the editor pre-filled** rather
  than saving immediately. One click (or Ctrl+Enter) saves; Esc cancels.
- **Protected requests:** Modify is disabled, as it is today.

### Rule editor (side panel)

- **Layout:** it opens on the right while the request list stays visible on the left.
- **Header:** the label "NEW RULE" or "EDIT RULE", an editable name and the enabled switch.
- **WHEN line:** condition tokens.
  - The type token offers **Page · API · Asset**.
  - Host, path and GraphQL operation are always offered. Method, URL regex
    and body-contains sit under "More conditions".
  - With no conditions, the amber "every request on every site" warning shows
    and saving asks for confirmation, as today.
- **THEN line:** a live "matches N requests in the list" preview.
- **Change cards**, added with **+ Add change**:
  - **Response body:** a diff editor. It keeps live data and overrides only the
    edited fields. A single toggle, "Always return exactly this", switches to
    full replacement.
  - **Status, Response header, Request header, Request body, Delay, Block.**
  - Each card can be removed with ✕.
- **Footer:**
  - The hint "Applies from the next request · reload the page to see it".
  - Delete (existing rules only), Cancel (Esc), Save (Ctrl+Enter).

### Rules page

- **Header:** search, an Import / Export ▾ menu and **+ New rule**.
- **Grouping:** rules are grouped by host condition. A **site** group holds rules with a
  host; **"All sites"** holds the rest.
- **Each row:**
  - The toggle and the name.
  - A one-line sentence summary ("WHEN … → THEN …"). Catch-all rules are shown in amber.
  - "N hits · last used ‹time ago›", and a ⋯ menu with Edit, Duplicate and Delete.
- **Clicking a row** opens the editor.

## Removed (approved)

- Recording / Paused toggle.
- "+ Tab" button.
- The large "Jump to…" search bar (the Ctrl+K command menu remains).
- The bottom rules strip and the rules modal.
- Rule reorder ↑/↓ buttons. Rules keep creation order; later rules win on conflicts, as today.
- Column sorting.
- "kB transferred" in the status line.
- Separate preset buttons, merged into Modify ▾.
- The "Diff vs real" tab, merged into Changes.
- The three body modes, merged into one toggle.
- The Docs / Assets filter chips.
- Request types Script / Style / Media / Other. These merge into **Asset**. Existing rules using the old
  types are migrated: script, style, media and other become asset.

## Data / server changes

- **Saved URLs:** `{id, name, url}[]` stored in `~/.local/share/reqmod/settings.json`.
  - New RPCs: `listUrls`, `saveUrl`, `deleteUrl`, `currentPageUrl` (the last
    page-load URL).
  - `launch({url})` and `newTab({url})` take an optional URL.
- **Rules master switch:** `settings.rulesPaused`. While paused, the engine
  matches no rules. Hits are not counted.
- **Rule last-used time:** `lastHitAt` is stored alongside `hits`.
- **Request type:** `requestType` returns `page | api | asset`, and the condition
  values change to match. Old values are migrated on load.
- **Site focus:** derived client-side from each record's group host. The server
  sends the group host with each record. Groups already carry `host`.

## Left to the builder

- Exact spacing and colours within the current palette.
- The component split.
- The command-menu contents (adjust to the new actions).
- Animation details.

## Verification

- **Unit tests:** type migration, the master pause, saved-URL storage, lastHitAt.
- **Existing tests:** engine and e2e tests stay green.
- **UI check:** each of the five mockup screens in a headless run against the demo page,
  checked with screenshots.
