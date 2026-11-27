# ReqMod

Inspect and change the web traffic of the sites you test.

ReqMod opens its own Chrome window, separate from your everyday Chrome and with
its own logins, and lists every request that window makes. You can then change
what goes in or comes back, either with rules or one request at a time.

## What it does

- **Traffic list:** every request of the current site, grouped by page load,
  with filters for API calls, errors and changed requests.
- **Rules:** "when a request matches this, change that". A rule can:
  - edit a response body, or just a few JSON fields of it
  - change a request body or a GraphQL query and its variables
  - add, change or remove headers
  - set the status code
  - slow a request down, or block it

  Rules apply from the next request, and what they changed is highlighted
  in place.
- **Edit and resend:** edit a captured request's body, GraphQL query or headers
  and resend it once, without a rule. Edits are highlighted against the
  original, and **Save as rule** turns them into a rule.
- **Saved requests:** keep a read-only copy of a request and its response for
  later, e.g. to document a bug.
- **Import / export** rules as JSON.

## How it works

ReqMod runs a small local HTTPS proxy with its own certificate authority. The
Chrome it launches is pointed at that proxy and trusts that authority, and
nothing else does:

- **Linux:** the CA goes into a private NSS store used only by ReqMod's Chrome.
- **macOS:** the CA is added to the Keychain once, after asking.

No debugger is attached to the browser, so bot and human-verification checks
behave as they do in a normal Chrome. Verification and challenge traffic is
never modified, whatever a rule matches.

The UI is a separate Chrome app window that talks to the local server over a
token-protected WebSocket.

## Stack

- **Server:** Node 22 (ES modules). HTTP(S) MITM proxy, rule engine
  (JSON Patch, GraphQL query and variable editing), node-forge for
  certificate signing.
- **UI:** Svelte 5, Vite, CodeMirror 6 (editors and inline diffs).
- **Tests:** `node --test`, including end-to-end tests that drive a real
  headless Chrome through the proxy.
- **Packaging:** a `.deb` for Ubuntu/Debian and a universal macOS `.app`,
  both with Node bundled.

## Run from source

Needs Node 22+ and Google Chrome (Linux also needs `libnss3-tools` for `certutil`).

```bash
npm install
npm run build      # builds the UI
npm start          # starts ReqMod and opens its window
npm test           # unit, engine and end-to-end tests
```

## Build packages

```bash
scripts/build-deb.sh   # dist/reqmod_<version>_amd64.deb
scripts/build-mac.sh   # dist/ReqMod-<version>-mac.zip (Apple Silicon + Intel)
scripts/install.sh     # per-user install on Linux, no package
```

Install steps for both are in `assets/HOW TO INSTALL.txt`, which is also copied to `dist/`.

## Data

Rules, saved requests, saved URLs and logs live in `~/.local/share/reqmod`.
