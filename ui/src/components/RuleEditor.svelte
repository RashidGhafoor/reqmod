<script>
  import {onDestroy, onMount, untrack} from 'svelte';
  import {st, toast} from '../lib/store.svelte.js';
  import {call} from '../lib/api.js';
  import {run} from '../lib/actions.js';
  import {editor as makeEditor} from '../lib/cm.js';
  import {pretty} from '../lib/fmt.js';
  import {bodyAction, REQUEST_TYPES} from '../lib/rules.js';
  import {applyPatch} from '$shared/jsonpatch.js';
  import HeaderRows from './HeaderRows.svelte';

  const ed = st.editor;
  const src = ed.source;                      // {detail, body, base64, original, postData} | null
  const start = JSON.parse(JSON.stringify(ed.rule));
  let rule = $state(JSON.parse(JSON.stringify(ed.rule)));
  rule.actions ??= {};

  // ---- conditions ---------------------------------------------------------
  const COND = [
    ['host', 'host', 'stage.upwork.com'], ['pathContains', 'path contains', '/api/graphql'], ['method', 'method', 'POST'],
    ['graphqlOperation', 'GraphQL operation', 'jobDetails'], ['urlRegex', 'URL regex', 'jobs/\\d+'], ['bodyContains', 'body contains', 'text'],
  ];
  let editingCond = $state(null);
  let addOpen = $state(false);
  const present = $derived(COND.filter(([k]) => rule.match[k] != null && rule.match[k] !== ''));
  const missing = $derived(COND.filter(([k]) => rule.match[k] == null || rule.match[k] === ''));
  function toggleType(k) {
    const cur = new Set(rule.match.types || []);
    if (cur.has(k)) cur.delete(k); else cur.add(k);
    if (cur.size) rule.match.types = REQUEST_TYPES.map(([t]) => t).filter(t => cur.has(t));
    else delete rule.match.types;
  }
  const noConditions = $derived(present.length === 0 && !(rule.match.types?.length));
  function addCond(k) { rule.match[k] = ''; editingCond = k; addOpen = false; }
  function dropCond(k) { delete rule.match[k]; if (editingCond === k) editingCond = null; }
  function finishCond(k) { if (!String(rule.match[k] ?? '').trim()) delete rule.match[k]; editingCond = null; }

  // ---- response body ------------------------------------------------------
  const textOf = s => (s?.base64 ? safeDecode(s.body) : s?.body);
  function safeDecode(b) { try { return new TextDecoder().decode(Uint8Array.from(atob(b), c => c.charCodeAt(0))); } catch { return null; } }
  // when editing a rule from a request it already changed, the real body is `original`
  const realText = src ? (src.original ?? textOf(src)) ?? '' : null;
  const real = realText != null ? pretty(realText) : null;
  const existingBody = rule.actions.response?.body;

  let bodyMode = $state(existingBody?.mode ?? (real ? (real.json ? 'patch' : 'replace') : 'none'));
  let initialText = (() => {
    if (existingBody?.mode === 'replace') return pretty(existingBody.text).text;
    if (existingBody?.mode === 'patch' && real?.json) {
      try { return JSON.stringify(applyPatch(JSON.parse(realText), existingBody.patch), null, 2); } catch { return real.text; }
    }
    if (existingBody?.mode === 'patch') return JSON.stringify(existingBody.patch, null, 2);
    return real?.text ?? '';
  })();
  let bodyText = $state(initialText);
  let bodyError = $state(null);
  const patchOnly = existingBody?.mode === 'patch' && !real?.json; // editing raw patch ops

  const changedFields = $derived.by(() => {
    if (bodyMode !== 'patch' || !real?.json || patchOnly) return null;
    try { return bodyAction('patch', realText, bodyText).patch.length; } catch { return null; }
  });

  // ---- status / headers / request / timing -------------------------------
  let status = $state(rule.actions.response?.status ?? '');
  let resSet = $state(Object.entries(rule.actions.response?.setHeaders ?? {}).map(([name, value]) => ({name, value})));
  let resRemove = $state((rule.actions.response?.removeHeaders ?? []).join(', '));
  let reqSet = $state(Object.entries(rule.actions.request?.setHeaders ?? {}).map(([name, value]) => ({name, value})));
  let reqRemove = $state((rule.actions.request?.removeHeaders ?? []).join(', '));
  let reqBodyOn = $state(typeof rule.actions.request?.body === 'string');
  let reqBody = $state(rule.actions.request?.body ?? pretty(src?.postData ?? '').text);
  let delay = $state(rule.actions.delayMs ?? 0);
  let block = $state(!!rule.actions.block);

  const TABS = [['body', 'Response body'], ['status', 'Status & headers'], ['request', 'Request'], ['timing', 'Delay & block']];
  let tab = $state(src || existingBody || !(rule.actions.request || rule.actions.delayMs || rule.actions.block) ? 'body'
    : rule.actions.request ? 'request' : 'timing');
  const dirtyTab = $derived({
    body: bodyMode !== 'none' && (bodyText !== (real?.text ?? '') || !!existingBody),
    status: String(status).trim() !== '' || resSet.some(h => h.name) || resRemove.trim() !== '',
    request: reqSet.some(h => h.name) || reqRemove.trim() !== '' || reqBodyOn,
    timing: delay > 0 || block,
  });

  // ---- CodeMirror ---------------------------------------------------------
  let bodyHost = $state();
  let reqHost = $state();
  let bodyView, reqView;
  $effect(() => {
    const mode = bodyMode;
    bodyView?.destroy(); bodyView = null;
    if (!bodyHost || mode === 'none' || tab !== 'body') return;
    const doc = untrack(() => bodyText);
    bodyView = makeEditor(bodyHost, doc, {
      original: real && !patchOnly ? real.text : null,
      isJson: mode === 'patch' || pretty(doc).json,
      onChange: v => { bodyText = v; bodyError = null; },
    });
  });
  $effect(() => {
    reqView?.destroy(); reqView = null;
    if (!reqHost || !reqBodyOn || tab !== 'request') return;
    const doc = untrack(() => reqBody);
    reqView = makeEditor(reqHost, doc, {isJson: pretty(doc).json, onChange: v => { reqBody = v; }});
  });
  onDestroy(() => { bodyView?.destroy(); reqView?.destroy(); });

  function setMode(m) {
    if (m === bodyMode) return;
    if (m !== 'none' && bodyMode === 'none' && !bodyText) bodyText = real?.text ?? '';
    bodyMode = m;
  }
  function resetBody() {
    bodyText = real?.text ?? '';
    bodyMode = real?.json ? 'patch' : 'replace';
    bodyView?.dispatch({changes: {from: 0, to: bodyView.state.doc.length, insert: bodyText}});
  }

  // ---- save ---------------------------------------------------------------
  const toObj = rows => {
    const o = {};
    for (const {name, value} of rows) if (name.trim()) o[name.trim()] = value;
    return Object.keys(o).length ? o : undefined;
  };
  const toList = s => { const l = s.split(',').map(x => x.trim()).filter(Boolean); return l.length ? l : undefined; };
  const clean = o => { for (const k of Object.keys(o)) if (o[k] === undefined) delete o[k]; return Object.keys(o).length ? o : undefined; };

  function build() {
    const response = {};
    if (bodyMode !== 'none') {
      if (patchOnly && bodyMode === 'patch') {
        let ops;
        try { ops = JSON.parse(bodyText); } catch { throw new Error('Field changes must be valid JSON'); }
        if (!Array.isArray(ops)) throw new Error('Field changes must be a JSON list');
        response.body = {mode: 'patch', patch: ops};
      } else if (real) {
        const a = bodyAction(bodyMode, realText, bodyText);
        const unchanged = a.mode === 'patch' ? a.patch.length === 0 : bodyText === real.text && !existingBody;
        if (!unchanged) response.body = a.mode === 'replace' && real.json && bodyMode === 'replace' ? {mode: 'replace', text: compact(bodyText)} : a;
      } else {
        response.body = {mode: 'replace', text: bodyText};
      }
    }
    const st_ = String(status).trim();
    if (st_) {
      const n = Number(st_);
      if (!Number.isInteger(n) || n < 100 || n > 599) throw new Error('Status must be a number between 100 and 599');
      response.status = n;
    }
    response.setHeaders = toObj(resSet);
    response.removeHeaders = toList(resRemove);
    const request = {setHeaders: toObj(reqSet), removeHeaders: toList(reqRemove), body: reqBodyOn ? reqBody : undefined};
    const d = Number(delay) || 0;
    if (d < 0 || d > 120000) throw new Error('Delay must be between 0 and 120000 ms');
    const actions = clean({response: clean(response), request: clean(request), delayMs: d || undefined, block: block || undefined}) ?? {};
    if (!Object.keys(actions).length) throw new Error('Nothing to change yet: edit the body, status, headers or timing');
    return {...$state.snapshot(rule), name: rule.name.trim() || 'Untitled rule', actions};
  }
  function compact(t) { try { return JSON.stringify(JSON.parse(t)); } catch { return t; } }

  let saving = $state(false);
  async function save(confirmedCatchAll = false) {
    let r;
    try { r = build(); } catch (e) { bodyError = e.message; toast(e.message, 'error'); return; }
    if (!Object.values(r.match || {}).some(v => (Array.isArray(v) ? v.length : String(v ?? '').trim())) && !confirmedCatchAll) {
      st.confirm = {
        title: 'Apply this rule to every request?',
        body: 'It has no conditions, so it will change every request on every site, including page loads. Add a condition such as "path contains /api/graphql" to narrow it.',
        okLabel: 'Save anyway', danger: true, run: () => save(true),
      };
      return;
    }
    saving = true;
    try {
      await call('saveRule', {rule: r});
      st.editor = null;
      toast(ed.isNew ? 'Rule saved. It applies to the next matching request.' : 'Rule updated.', 'ok', null, 5000);
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      saving = false;
    }
  }

  function close() {
    const changed = JSON.stringify(start) !== JSON.stringify($state.snapshot(rule)) || bodyText !== initialText;
    if (!changed) { st.editor = null; return; }
    st.confirm = {title: 'Discard your changes?', body: 'The edits to this rule have not been saved.', okLabel: 'Discard', danger: true, run: () => { st.editor = null; }};
  }

  function remove() {
    st.confirm = {
      title: `Delete “${rule.name}”?`, body: 'The rule stops applying immediately.', okLabel: 'Delete rule', danger: true,
      run: async () => { await run('deleteRule', {id: rule.id}); st.editor = null; },
    };
  }

  function onKey(e) {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); save(); }
    else if (e.key === 'Escape' && !st.confirm && !st.palette) { e.preventDefault(); if (editingCond) editingCond = null; else close(); }
  }
  onMount(() => { if (ed.isNew) document.getElementById('rule-name')?.select(); });
</script>

<svelte:window onkeydown={onKey} />

<div class="wrap">
  <div class="hd">
    <span class="kind">{ed.isNew ? 'New rule' : 'Edit rule'}</span>
    <input id="rule-name" class="name" bind:value={rule.name} aria-label="Rule name" />
    <button class="switch" class:on={rule.enabled} onclick={() => (rule.enabled = !rule.enabled)} aria-label="Enabled" title={rule.enabled ? 'Enabled' : 'Disabled'}></button>
  </div>

  <div class="sec">
    <div class="label">Applies to</div>
    <div class="chips">
      {#each present as [k, label, ph] (k)}
        {#if editingCond === k}
          <span class="chip edit"><i>{label}</i>
            <!-- svelte-ignore a11y_autofocus -->
            <input autofocus bind:value={rule.match[k]} placeholder={ph} onblur={() => finishCond(k)}
              onkeydown={e => { if (e.key === 'Enter') finishCond(k); }} />
          </span>
        {:else}
          <span class="chip">
            <button class="cv" onclick={() => (editingCond = k)} title="Edit"><i>{label}</i>{rule.match[k]}</button>
            <button class="x" onclick={() => dropCond(k)} aria-label="Remove {label}">✕</button>
          </span>
        {/if}
      {/each}
      {#if noConditions}<span class="every warnc">⚠ Every request on every site, including the pages themselves</span>{/if}
      {#if missing.length}
        <span class="addwrap">
          <button class="chip add" onclick={() => (addOpen = !addOpen)}>+ condition</button>
          {#if addOpen}
            <div class="menu dialog">
              {#each missing as [k, label]}<button onclick={() => addCond(k)}>{label}</button>{/each}
            </div>
          {/if}
        </span>
      {/if}
    </div>
  </div>

  <div class="typesrow">
    <span class="tl">Request types</span>
    <div class="seg small">
      {#each REQUEST_TYPES as [k, label]}
        <button class:on={rule.match.types?.includes(k)} onclick={() => toggleType(k)} aria-pressed={!!rule.match.types?.includes(k)}>{label}</button>
      {/each}
    </div>
    <span class="dim tn">{rule.match.types?.length ? '' : 'Any type'}</span>
  </div>

  <div class="tabs" role="tablist">
    {#each TABS as [k, label]}
      <button class:on={tab === k} onclick={() => (tab = k)}>{label}{#if dirtyTab[k]}<span class="dot"></span>{/if}</button>
    {/each}
  </div>

  <div class="pane">
    {#if tab === 'body'}
      <div class="row">
        <div class="seg">
          {#if real?.json || patchOnly}<button class:on={bodyMode === 'patch'} onclick={() => setMode('patch')} title="Only the fields you change are overridden; everything else stays live">Edit fields</button>{/if}
          {#if !patchOnly}<button class:on={bodyMode === 'replace'} onclick={() => setMode('replace')} title="Always return exactly this body">Replace whole body</button>{/if}
          <button class:on={bodyMode === 'none'} onclick={() => setMode('none')}>Keep real body</button>
        </div>
        <span class="sp"></span>
        {#if bodyMode !== 'none' && real && !patchOnly}<button class="btn ghost sm" onclick={resetBody}>Reset to real response</button>{/if}
      </div>
      {#if bodyMode === 'none'}
        <div class="empty"><p>The response body passes through unchanged.</p></div>
      {:else}
        <div class="cm" bind:this={bodyHost}></div>
        <div class="hint" class:bad={bodyError}>
          {#if bodyError}{bodyError}
          {:else if patchOnly}Field changes as JSON Patch. Open this rule from a matching request to edit the body visually.
          {:else if bodyMode === 'patch' && changedFields != null}{changedFields} field{changedFields === 1 ? '' : 's'} changed · the rest stays live from the server
          {:else if bodyMode === 'patch'}<span class="bad">Not valid JSON yet</span>
          {:else if !real}No captured response to compare with; this exact body is returned.
          {:else}This exact body is returned every time.{/if}
        </div>
      {/if}
    {:else if tab === 'status'}
      <div class="form scroll">
        <label class="field"><span class="label">Status code</span>
          <input class="input mono w" inputmode="numeric" placeholder={src?.detail.status ? `${src.detail.status} (unchanged)` : 'unchanged'} bind:value={status} />
        </label>
        <div class="field"><span class="label">Set response headers</span><HeaderRows bind:rows={resSet} /></div>
        <label class="field"><span class="label">Remove response headers</span>
          <input class="input mono" placeholder="e.g. cache-control, etag" bind:value={resRemove} />
        </label>
      </div>
    {:else if tab === 'request'}
      <div class="form scroll">
        <div class="field"><span class="label">Set request headers</span><HeaderRows bind:rows={reqSet} /></div>
        <label class="field"><span class="label">Remove request headers</span>
          <input class="input mono" placeholder="e.g. cookie" bind:value={reqRemove} />
        </label>
        <div class="field grow">
          <label class="inline"><button class="switch" class:on={reqBodyOn} onclick={() => (reqBodyOn = !reqBodyOn)} aria-label="Replace request body"></button> Replace request body</label>
          {#if reqBodyOn}<div class="cm small" bind:this={reqHost}></div>{/if}
        </div>
      </div>
    {:else}
      <div class="form">
        <label class="field"><span class="label">Delay before sending</span>
          <span class="inline"><input class="input mono w" type="number" min="0" max="120000" step="250" bind:value={delay} /> ms
            {#each [0, 1000, 3000, 10000] as v}<button class="btn sm" class:primary={Number(delay) === v} onclick={() => (delay = v)}>{v ? `${v / 1000} s` : 'None'}</button>{/each}
          </span>
        </label>
        <label class="field"><span class="label">Block</span>
          <span class="inline"><button class="switch" class:on={block} onclick={() => (block = !block)} aria-label="Block request"></button> Fail the request in the browser (net::ERR_BLOCKED_BY_CLIENT)</span>
        </label>
      </div>
    {/if}
  </div>

  <div class="foot">
    {#if !ed.isNew}<button class="btn ghost danger" onclick={remove}>Delete</button>{/if}
    <span class="sp"></span>
    <button class="btn" onclick={close}>Cancel <kbd>Esc</kbd></button>
    <button class="btn primary" onclick={() => save()} disabled={saving}>{ed.isNew ? 'Save rule' : 'Update rule'} <kbd class="k">Ctrl ↵</kbd></button>
  </div>
</div>

<style>
  .wrap { height: 100%; display: flex; flex-direction: column; min-height: 0; }
  .hd { display: flex; align-items: center; gap: 10px; padding: 12px 18px; border-bottom: 1px solid var(--line); }
  .kind { font-size: 11px; color: var(--mod); font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; white-space: nowrap; }
  .name { flex: 1; min-width: 0; border: 1px solid transparent; background: none; font-size: 15px; font-weight: 650; padding: 3px 6px; border-radius: 6px; outline: none; }
  .name:hover { border-color: var(--line); }
  .name:focus { border-color: var(--acc); background: var(--raise); }
  .sec { padding: 12px 18px 4px; }
  .sec .label { margin-bottom: 7px; }
  .chips { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
  .chip { display: inline-flex; align-items: center; height: 26px; border-radius: 7px; background: var(--acc-soft); border: 1px solid color-mix(in srgb, var(--acc) 30%, transparent); font-size: 12px; overflow: hidden; }
  .chip i { font-style: normal; color: var(--mut); margin-right: 6px; }
  .chip .cv { border: 0; background: none; padding: 0 4px 0 9px; height: 100%; font-family: var(--mono); font-size: 11.5px; max-width: 320px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .chip .cv i { font-family: var(--font); }
  .chip .x { border: 0; background: none; color: var(--dim); padding: 0 8px 0 4px; height: 100%; font-size: 10px; }
  .chip .x:hover { color: var(--bad); }
  .chip.edit { padding-left: 9px; border-color: var(--acc); }
  .chip.edit input { border: 0; background: none; outline: none; font: 11.5px var(--mono); width: 220px; padding-right: 8px; }
  .chip.add { background: none; border-style: dashed; color: var(--mut); padding: 0 10px; }
  .chip.add:hover { color: var(--txt); }
  .every { font-size: 12px; }
  .warnc { color: var(--warn); }
  .typesrow { display: flex; align-items: center; gap: 10px; padding: 8px 18px 2px; }
  .tl { font-size: 10.5px; letter-spacing: 0.07em; text-transform: uppercase; color: var(--dim); font-weight: 600; }
  .seg.small button { padding: 3px 9px; font-size: 11.5px; }
  .seg.small button.on { background: var(--acc-soft); color: var(--txt); box-shadow: 0 0 0 1px color-mix(in srgb, var(--acc) 45%, transparent); }
  .tn { font-size: 11.5px; }
  .addwrap { position: relative; }
  .menu { position: absolute; top: 30px; left: 0; z-index: 10; padding: 4px; display: flex; flex-direction: column; min-width: 180px; border-radius: 9px; }
  .menu button { text-align: left; border: 0; background: none; padding: 6px 10px; border-radius: 6px; font-size: 12.5px; }
  .menu button:hover { background: var(--hover); }
  .tabs { display: flex; gap: 18px; padding: 10px 18px 0; border-bottom: 1px solid var(--line); }
  .tabs button { position: relative; border: 0; background: none; padding: 7px 0 9px; font-size: 12.5px; color: var(--mut); display: flex; align-items: center; gap: 6px; }
  .tabs button:hover { color: var(--txt); }
  .tabs button.on { color: var(--txt); box-shadow: inset 0 -2px var(--acc); }
  .tabs .dot { width: 6px; height: 6px; border-radius: 50%; background: var(--mod); }
  .pane { flex: 1; min-height: 0; display: flex; flex-direction: column; padding: 12px 18px 0; gap: 10px; }
  .row { display: flex; align-items: center; gap: 8px; }
  .sp { flex: 1; }
  .seg { display: inline-flex; background: var(--raise); border: 1px solid var(--line); border-radius: 8px; padding: 2px; }
  .seg button { border: 0; background: none; padding: 4px 11px; border-radius: 6px; font-size: 12px; color: var(--mut); }
  .seg button:hover { color: var(--txt); }
  .seg button.on { background: var(--hover); color: var(--txt); box-shadow: 0 0 0 1px var(--line-strong); }
  .cm { flex: 1; min-height: 120px; border: 1px solid var(--line); border-radius: var(--radius); overflow: hidden; }
  .cm.small { flex: 1; min-height: 160px; margin-top: 8px; }
  .cm :global(.cm-editor) { height: 100%; }
  .hint { font-size: 12px; color: var(--mut); padding-bottom: 2px; }
  .hint.bad { color: var(--bad); }
  .form { display: flex; flex-direction: column; gap: 18px; padding-bottom: 12px; min-height: 0; flex: 1; }
  .field { display: flex; flex-direction: column; gap: 7px; }
  .field.grow { flex: 1; min-height: 0; }
  .inline { display: flex; align-items: center; gap: 8px; font-size: 12.5px; color: var(--mut); }
  .w { width: 160px; }
  .foot { display: flex; align-items: center; gap: 8px; padding: 12px 18px; border-top: 1px solid var(--line); margin-top: 12px; }
  .foot .k { margin-left: 2px; background: transparent; border-color: color-mix(in srgb, var(--acc-ink) 35%, transparent); color: var(--acc-ink); }
</style>
