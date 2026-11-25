# ReqMod — design

Date: 2026-11-25 · Status: awaiting approval

## Intent

A small, fast desktop tool for this Ubuntu laptop that lets the user inspect and
modify HTTP traffic of web apps they test (first target: `stage.upwork.com`).
It replaces Requestly, whose "Modify Response" feature is now premium. It is a
personal tool: one user, one machine, no accounts, no cloud.

Why our own instead of building Requestly from source: Requestly's premium
features are gated by account checks, and the full app is far bigger than
what's needed. A focused tool can be faster and nicer to use.

## Goals

- Launch an isolated Chrome (its own persistent profile, nothing shared with the
  user's everyday Chrome) and show its network activity live.
- Inspect any request: URL, method, status, timing, request/response headers,
  request body, response body (pretty JSON).
- Modify traffic via rules: response body, status code, response headers,
  request headers, request body, added delay, block.
- Create a rule from any captured request in one step, edited in place.
- UI that is professional, minimal, keyboard-friendly; app that feels instant.

## Non-goals (for now)

- Intercepting other apps, Postman, or backend services (no system proxy, no CA
  certificate).
- Firefox or other browsers.
- Redirect/rewrite-URL rules, script injection, mock servers, team sharing,
  cloud sync, HAR session recording/replay.
- WebSocket frame editing (WebSocket connections are shown, not modified).

## Anti-goals (failure even if it "works")

- Touching or slowing down the user's normal Chrome or its profile.
- A heavy install (no Electron; whole app < 30 MB) or noticeable lag while
  browsing in the launched Chrome.
- Exposing the control channel to anything but this machine.
- A cluttered, Requestly-clone UI.

## Constraints

- Ubuntu 24.04, GNOME on X11, Google Chrome 158 installed (`google-chrome`).
- Node 22 (via nvm) available; disk is tight (~89% full).
- Zscaler runs system-wide; the launched Chrome uses normal system networking,
  so no conflict as long as we don't add a proxy.
- Chrome refuses remote debugging on the *default* profile; using a separate
  `--user-data-dir` is required (and wanted).

## Approaches considered

1. **Chrome extension using `chrome.debugger`** — full-fidelity interception,
   but Chrome shows a "started debugging this browser" bar and it lives inside
   the everyday Chrome. Dropped once the user asked for a separate clean Chrome.
2. **Chrome extension patching `fetch`/XHR in the page** — no banner, but misses
   page HTML, scripts and service-worker requests, can't truly change status,
   and DevTools shows the unmodified response. Rejected.
3. **Local MITM proxy (mitmproxy-style)** — works for any app, but needs a
   trusted CA cert and fights with Zscaler. Rejected (web apps only for now).
4. **Chosen: small local app that launches its own Chrome and drives it over the
   Chrome DevTools Protocol (CDP).** Full fidelity (all request types, real
   status/headers/body changes, DevTools in that Chrome shows modified data), no
   debugging banner, no certificates, everyday Chrome untouched.

## Decided by the user

- Approach 4 (own app + launched Chrome).
- Launched Chrome keeps its profile (logins persist) with a **Reset profile**
  button that wipes it.
- UI direction "v2": single workspace, edit in place, rules strip at the bottom,
  one-click presets, grouped-by-page-load list, Ctrl+K command bar; professional,
  minimal, fast and smooth.

## Design

### Architecture

```
reqmod (Node 22 process)
 ├─ Chrome launcher ── google-chrome --user-data-dir=~/.local/share/reqmod/profile
 │                      --remote-debugging-port=0 --no-first-run --no-default-browser-check
 │                      (port read from <profile>/DevToolsActivePort)
 ├─ CDP client (one browser-level WebSocket, flattened sessions)
 │    Target.setAutoAttach {autoAttach, flatten, waitForDebuggerOnStart}
 │    → every page, iframe, worker, service worker
 │    Network.*  passive capture (metadata + headers)
 │    Fetch.*    interception, only for URL patterns of enabled rules
 ├─ Rule engine (pure functions: match + apply)
 ├─ Store: ~/.local/share/reqmod/rules.json, settings.json
 └─ UI server: 127.0.0.1:<random port>, static files + WebSocket, random token
UI window: google-chrome --app=http://127.0.0.1:<port>/#token=… using a second
           small profile (~/.local/share/reqmod/ui-profile) so the UI never
           appears in captured traffic and stays out of the user's Chrome.
```

### Capture

- Network events build a request record: id, page-load group, method, URL,
  type, status, headers, timings, size, initiator, `modifiedBy` rule id.
- Bodies are **not** stored eagerly. Response body is fetched on demand
  (`Network.getResponseBody`) when the user selects a request; request body from
  `postData` (or `Network.getRequestPostData`).
- Ring buffer of the last 5,000 requests; Clear empties it.
- GraphQL detection: POST with JSON body containing `query`/`operationName`
  (or `?alias=` / persisted-query extension) → show operation name as the
  request's display name. Batched queries show the first name + count.
- "Page load" groups: a new group starts on each top-level document navigation
  per tab.

### Rules

```
Rule {
  id, name, enabled, createdAt, hits,
  match: { host?, pathContains?, urlRegex?, method?, graphqlOperation?,
           bodyContains?, resourceTypes? },
  actions: {
    request?:  { setHeaders?, removeHeaders?, body? },
    response?: { status?, setHeaders?, removeHeaders?,
                 body?: { mode: 'patch', patch: JsonPatch[] }
                      | { mode: 'replace', text } },
    delayMs?, block?
  }
}
```

- Fetch patterns are derived from enabled rules (`urlPattern` wildcards +
  `requestStage`), so unmatched traffic is never paused. Precise matching
  (operation, body, regex) happens in the engine; non-matches continue
  immediately.
- **Default body mode is `patch`**: when the user edits the response in place,
  the saved rule stores a JSON diff (RFC 6902) against the real response, applied
  on top of each new real response. If the response isn't JSON, or the user
  chooses "Replace whole body", it stores the full text.
- If several rules match, apply in list order; each applied rule is recorded on
  the request and increments `hits`.
- Response-stage rules use `Fetch.getResponseBody` → apply → `Fetch.fulfillRequest`.
  Request-stage changes use `Fetch.continueRequest` (headers, postData).
  Block = `Fetch.failRequest(BlockedByClient)`. Delay = wait then continue.
- Presets in the UI create rules: Fail 500, Delay 3 s, Empty data (`{"data":null}`
  for GraphQL, `[]`/`{}` for REST), Block.
- Rules save instantly and apply from the next matching request; a toast offers
  "Reload tab".
- Import/export: the rules JSON file format above.

### UI

Svelte 5 + Vite, CodeMirror 6 (JSON editor, merge/diff view). Built once into
static files shipped with the app. Single dark theme by default, follows system
light/dark (builder's call on exact palette; must stay minimal and professional,
per the approved v2 mockup).

- Top bar: brand, session pill (Chrome status, + Tab, Reset), Ctrl+K command
  bar, Recording toggle.
- Left: filter chips (All, API, GraphQL, Docs, Errors, Modified) + text filter;
  list grouped by page load; row = name (operation or path), host, status,
  mini timing bar; purple stripe when modified.
- Right: request details — Response / Request / Headers / Diff vs real; preset
  buttons; Edit response → in-place editor with condition chips, body editor
  with diff highlights, status/headers/delay controls, Save (Ctrl+Enter) /
  Cancel (Esc).
- Bottom strip: active rules with toggle + hits; "Manage all" opens a full
  rules list (rename, duplicate, delete, reorder, import/export).
- Keyboard: ↑/↓ move, Enter open, E edit, Space toggle focused rule,
  Ctrl+K command bar, Ctrl+L clear, / focus filter.
- Reset profile asks for confirmation (it logs you out of everything there).

### Performance targets

- App window visible < 1 s after launch; Chrome launched < 2 s after click.
- List virtualized; stays smooth at 5,000 rows.
- Added latency on intercepted requests < 5 ms (excluding deliberate delays);
  zero added latency on unmatched requests.
- UI updates batched per animation frame.

### Install & lifecycle

- Code: `~/.local/share/reqmod/app/`; data alongside (`profile/`, `ui-profile/`,
  `rules.json`).
- Launcher `~/.local/bin/reqmod` (uses nvm's Node 22 by absolute path) and
  `~/.local/share/applications/reqmod.desktop` with an icon.
- Single instance: a second launch focuses the existing window.
- Closing the UI window shuts down the app and the launched Chrome. If the
  launched Chrome is closed alone, the app shows "Chrome not running · Launch".

### Testing

- Unit: matcher (each condition), JSON patch apply, GraphQL detection, preset
  generation.
- End-to-end: local test HTTP server + headless Chrome launched by the app;
  assert the page received the modified body/status/headers, that unmatched
  requests are untouched, and that Reset wipes the profile.

## Left to the builder

Exact colours/spacing within the v2 direction, project layout, CDP client
(raw `ws` vs `chrome-remote-interface`), icon, error-message wording.
