<script>
  // Rule editor side panel: WHEN <conditions> THEN <change cards>.
  import {onDestroy, onMount, untrack, tick} from 'svelte';
  import {st, toast} from '../lib/store.svelte.js';
  import {call} from '../lib/api.js';
  import {run} from '../lib/actions.js';
  import {openMenu} from '../lib/menus.js';
  import {editor as makeEditor} from '../lib/cm.js';
  import {pretty} from '../lib/fmt.js';
  import {bodyAction, REQUEST_TYPES, parseGraphql, formatGraphql, defaultName, isAutoName, queryFieldDiff} from '../lib/rules.js';
  import {diff} from '$shared/jsonpatch.js';
  import {applyPatch} from '$shared/jsonpatch.js';
  import HeaderRows from './HeaderRows.svelte';

  const ed = st.editor;
  const src = ed.source;                    // {detail, body, base64, original, postData} | null
  let rule = $state(JSON.parse(JSON.stringify(ed.rule)));
  if (isAutoName(rule.name)) rule.name = '';   // generated names: the placeholder shows the default
  rule.actions ??= {};
  rule.match ??= {};
  const A = rule.actions;

  // ---- WHEN ---------------------------------------------------------------
  const MAIN = [['host', 'host', 'app.example.com'], ['pathContains', 'path', '/api/graphql'], ['graphqlOperation', 'GraphQL', 'getUser']];
  const MORE = [['method', 'method', 'POST'], ['urlRegex', 'URL regex', 'jobs/\\d+'], ['bodyContains', 'body contains', 'text']];
  const ALL = [...MAIN, ...MORE];
  const TYPE_LABEL = Object.fromEntries(REQUEST_TYPES);
  let editing = $state(null);
  const present = $derived(ALL.filter(([k]) => rule.match[k] != null && String(rule.match[k]) !== ''));
  const hasTypes = $derived(!!rule.match.types?.length);
  const noConditions = $derived(present.length === 0 && !hasTypes);

  function addCond(k) { rule.match[k] = ''; editing = k; }
  function dropCond(k) { delete rule.match[k]; if (editing === k) editing = null; }
  function finishCond(k) { if (!String(rule.match[k] ?? '').trim()) delete rule.match[k]; editing = null; }
  function toggleType(k) {
    const cur = new Set(rule.match.types || []);
    if (cur.has(k)) cur.delete(k); else cur.add(k);
    if (cur.size) rule.match.types = REQUEST_TYPES.map(([t]) => t).filter(t => cur.has(t)); else delete rule.match.types;
  }
  function typeMenu(e) {
    openMenu(e, REQUEST_TYPES.map(([k, label]) => ({label, dot: !!rule.match.types?.includes(k), run: () => toggleType(k)})), {minWidth: 160});
  }
  function addMenu(e) {
    const missing = list => list.filter(([k]) => rule.match[k] == null || rule.match[k] === '');
    const anchor = {currentTarget: e.currentTarget, type: 'click'};
    openMenu(e, [
      ...(hasTypes ? [] : [{label: 'Request type', sub: 'Page · API · Asset', run: () => setTimeout(() => typeMenu(anchor), 0)}]),
      ...missing(MAIN).map(([k, label]) => ({label, run: () => addCond(k)})),
      ...(missing(MORE).length ? [{heading: 'More conditions'}] : []),
      ...missing(MORE).map(([k, label]) => ({label, run: () => addCond(k)})),
    ], {minWidth: 200});
  }


  // ---- THEN: change cards ---------------------------------------------------
  const textOf = s => (s?.base64 ? safeDecode(s.body) : s?.body);
  function safeDecode(b) { try { return new TextDecoder().decode(Uint8Array.from(atob(b), c => c.charCodeAt(0))); } catch { return null; } }
  // when the request was already changed by this rule, the real body is `original`
  const realText = src ? (src.original ?? textOf(src)) ?? '' : null;
  const real = realText != null ? pretty(realText) : null;
  const existingBody = A.response?.body;
  const patchOnly = existingBody?.mode === 'patch' && !real?.json;   // no live body to show the edit against

  let exact = $state(existingBody?.mode === 'replace' || (real != null && !real.json && !existingBody));
  const initialBody = (() => {
    if (existingBody?.mode === 'replace') return pretty(existingBody.text).text;
    if (existingBody?.mode === 'patch' && real?.json) {
      try { return JSON.stringify(applyPatch(JSON.parse(realText), existingBody.patch), null, 2); } catch { return real.text; }
    }
    if (existingBody?.mode === 'patch') return JSON.stringify(existingBody.patch, null, 2);
    return real?.text ?? '';
  })();
  let bodyText = $state(initialBody);
  let bodyError = $state(null);
  const changedFields = $derived.by(() => {
    if (exact || patchOnly || !real?.json) return null;
    try { return bodyAction('patch', realText, bodyText).patch.length; } catch { return -1; }
  });

  let status = $state(A.response?.status ?? '');
  let resSet = $state(Object.entries(A.response?.setHeaders ?? {}).map(([name, value]) => ({name, value})));
  let resRemove = $state((A.response?.removeHeaders ?? []).join(', '));
  let reqSet = $state(Object.entries(A.request?.setHeaders ?? {}).map(([name, value]) => ({name, value})));
  let reqRemove = $state((A.request?.removeHeaders ?? []).join(', '));
  // ---- request body: one card that adapts to GraphQL, JSON or plain text ----
  const savedReqPatch = A.request?.bodyPatch;
  const srcReqJson = (() => { try { const d = JSON.parse(src?.postData ?? ''); return d && typeof d === 'object' ? d : null; } catch { return null; } })();
  const origReq = srcReqJson ? JSON.stringify(srcReqJson, null, 2) : (src?.postData ?? '');
  const reqPatchOnly = !srcReqJson && Array.isArray(savedReqPatch);   // no live body: edit the changes as JSON Patch
  let reqExact = $state(typeof A.request?.body === 'string');
  let reqBody = $state((() => {
    if (typeof A.request?.body === 'string') return pretty(A.request.body).text;
    if (savedReqPatch && srcReqJson) return JSON.stringify(applyPatch(structuredClone(srcReqJson), savedReqPatch), null, 2);
    if (reqPatchOnly) return JSON.stringify(savedReqPatch, null, 2);
    return origReq;
  })());
  const reqChangedFields = $derived.by(() => {
    if (reqExact || reqPatchOnly || !srcReqJson) return null;
    try { return diff(srcReqJson, JSON.parse(reqBody)).length; } catch { return -1; }
  });
  let delay = $state(A.delayMs || 3000);
  // GraphQL request: edit the query and variables separately; only edits are applied
  const srcGql = parseGraphql(src?.postData);
  const savedGql = A.request?.graphql;
  const gqlMode = !!(srcGql || savedGql);
  const reqMode = gqlMode ? 'gql' : (srcReqJson || savedReqPatch) ? 'json' : 'text';
  const origQuery = srcGql ? formatGraphql(srcGql.query) : '';
  let gqlQuery = $state(savedGql?.query ? formatGraphql(savedGql.query) : origQuery);
  const gqlVarsRaw = !srcGql;                                // no live request: edit the changes as JSON Patch
  const showVars = !!srcGql || !!savedGql?.variablesPatch?.length;
  let gqlVars = $state(gqlVarsRaw ? JSON.stringify(savedGql?.variablesPatch ?? [], null, 2)
    : JSON.stringify(srcGql ? applyPatch(structuredClone(srcGql.variables), savedGql?.variablesPatch || []) : {}, null, 2));
  const CARD_DEFS = [
    ['body', 'Response body'], ['status', 'Status code'], ['resHeaders', 'Response headers'],
    ['reqHeaders', 'Request headers'], ['reqBody', 'Request body'], ['delay', 'Delay'], ['block', 'Block'],
  ];
  const CARD_LABEL = Object.fromEntries(CARD_DEFS);

  // Which cards start open: what the rule already does, plus what the user asked for
  let cards = $state((() => {
    const c = [];
    if (existingBody) c.push('body');
    if (A.response?.status) c.push('status');
    if (A.response?.setHeaders || A.response?.removeHeaders) c.push('resHeaders');
    if (A.request?.setHeaders || A.request?.removeHeaders) c.push('reqHeaders');
    if (typeof A.request?.body === 'string' || savedReqPatch || savedGql) c.push('reqBody');
    if (A.delayMs) c.push('delay');
    if (A.block) c.push('block');
    const f = ed.focus;
    const want = f === 'body' ? 'body' : f === 'status' ? 'status' : f === 'header' ? 'reqHeaders' : f === 'reqBody' ? 'reqBody' : null;
    if (want && !c.includes(want)) c.unshift(want);
    if (want === 'status' && status === '') status = src?.detail?.status ?? 200;
    if (want === 'reqHeaders' && !reqSet.length) reqSet = [{name: '', value: ''}];
    if (!c.length && src) c.push('body');
    return c;
  })());
  const addable = $derived(CARD_DEFS.filter(([k]) => !cards.includes(k)));
  function addCard(k) {
    cards = [...cards, k];
    if (k === 'status' && status === '') status = src?.detail?.status ?? 200;
    if (k === 'reqHeaders' && !reqSet.length) reqSet = [{name: '', value: ''}];
    if (k === 'resHeaders' && !resSet.length) resSet = [{name: '', value: ''}];
  }
  const removeCard = k => { cards = cards.filter(c => c !== k); };

  // ---- CodeMirror ---------------------------------------------------------
  let bodyHost = $state();
  let reqHost = $state();
  let gqHost = $state();
  let gvHost = $state();
  let bodyView, reqView, gqView, gvView;
  $effect(() => {
    gqView?.destroy(); gqView = null;
    if (!gqHost) return;
    gqView = makeEditor(gqHost, untrack(() => gqlQuery), {original: srcGql ? origQuery : null, isJson: false, onChange: v => { gqlQuery = v; }});
  });
  $effect(() => {
    gvView?.destroy(); gvView = null;
    if (!gvHost) return;
    gvView = makeEditor(gvHost, untrack(() => gqlVars), {original: srcGql && !gqlVarsRaw ? JSON.stringify(srcGql.variables, null, 2) : null, isJson: true, onChange: v => { gqlVars = v; }});
  });
  $effect(() => {
    const ex = exact;
    bodyView?.destroy(); bodyView = null;
    if (!bodyHost) return;
    const doc = untrack(() => bodyText);
    bodyView = makeEditor(bodyHost, doc, {
      original: real && !patchOnly ? real.text : null,
      isJson: patchOnly || !ex || pretty(doc).json,
      onChange: v => { bodyText = v; bodyError = null; },
    });
  });
  $effect(() => {
    const ex = reqExact;
    reqView?.destroy(); reqView = null;
    if (!reqHost) return;
    const doc = untrack(() => reqBody);
    reqView = makeEditor(reqHost, doc, {
      original: srcReqJson && !ex && !reqPatchOnly ? origReq : null,
      isJson: reqMode === 'json' || pretty(doc).json,
      onChange: v => { reqBody = v; },
    });
  });
  onDestroy(() => { bodyView?.destroy(); reqView?.destroy(); gqView?.destroy(); gvView?.destroy(); });

  function resetBody() {
    bodyText = real?.text ?? '';
    bodyView?.dispatch({changes: {from: 0, to: bodyView.state.doc.length, insert: bodyText}});
  }

  // ---- save ---------------------------------------------------------------
  const toObj = rows => { const o = {}; for (const {name, value} of rows) if (name.trim()) o[name.trim()] = value; return Object.keys(o).length ? o : undefined; };
  const toList = s => { const l = s.split(',').map(x => x.trim()).filter(Boolean); return l.length ? l : undefined; };
  const clean = o => { for (const k of Object.keys(o)) if (o[k] === undefined) delete o[k]; return Object.keys(o).length ? o : undefined; };
  const compact = t => { try { return JSON.stringify(JSON.parse(t)); } catch { return t; } };

  // Everything the user can change, to tell whether there's anything to save.
  // Taken after the editors have settled, so formatting on load doesn't count.
  const formState = () => JSON.stringify($state.snapshot({rule, cards, exact, bodyText, status, resSet, resRemove,
    reqSet, reqRemove, reqExact, reqBody, delay, gqlQuery, gqlVars}));
  let startForm = $state(null);
  onMount(async () => { await tick(); startForm = formState(); });
  const dirty = $derived(startForm == null || formState() !== startForm);
  // a new rule can always be saved; an existing one only once something changed
  const canSave = $derived(ed.isNew || dirty);

  function build() {
    const response = {}, request = {};
    let delayMs, block;
    if (cards.includes('body')) {
      if (patchOnly && !exact) {
        let ops;
        try { ops = JSON.parse(bodyText); } catch { throw new Error('Field changes must be valid JSON'); }
        if (!Array.isArray(ops)) throw new Error('Field changes must be a JSON list');
        response.body = {mode: 'patch', patch: ops};
      } else if (exact || !real?.json) {
        response.body = {mode: 'replace', text: compact(bodyText)};
      } else {
        const a = bodyAction('patch', realText, bodyText);
        if (a.patch.length) response.body = a;
      }
    }
    if (cards.includes('status')) {
      const n = Number(String(status).trim());
      if (!Number.isInteger(n) || n < 100 || n > 599) throw new Error('Status code must be a number between 100 and 599');
      response.status = n;
    }
    if (cards.includes('resHeaders')) { response.setHeaders = toObj(resSet); response.removeHeaders = toList(resRemove); }
    if (cards.includes('reqHeaders')) { request.setHeaders = toObj(reqSet); request.removeHeaders = toList(reqRemove); }
    if (cards.includes('reqBody') && reqMode === 'json' && !reqExact) {
      let ops;
      if (reqPatchOnly) {
        try { ops = JSON.parse(reqBody); } catch { throw new Error('Request body changes must be valid JSON'); }
        if (!Array.isArray(ops)) throw new Error('Request body changes must be a JSON list');
      } else {
        let edited;
        try { edited = JSON.parse(reqBody); } catch { throw new Error('The request body is not valid JSON'); }
        ops = diff(srcReqJson ?? {}, edited);
      }
      if (ops.length) request.bodyPatch = ops;
    } else if (cards.includes('reqBody') && reqMode !== 'gql') {
      request.body = compact(reqBody);
    }
    if (cards.includes('reqBody') && reqMode === 'gql') {
      const g = {};
      if (gqlQuery.trim() && gqlQuery.trim() !== origQuery.trim()) {
        g.query = gqlQuery;
        // remember which fields were added/removed, so the rule can describe itself
        if (origQuery) {
          const d = queryFieldDiff(gqlQuery, origQuery);
          if (d.added.length) g.addedFields = d.added;
          if (d.removed.length) g.removedFields = d.removed;
        } else if (savedGql?.addedFields || savedGql?.removedFields) {
          if (savedGql.addedFields) g.addedFields = savedGql.addedFields;
          if (savedGql.removedFields) g.removedFields = savedGql.removedFields;
        }
      }
      let vars;
      try { vars = JSON.parse(gqlVars || (gqlVarsRaw ? '[]' : '{}')); } catch { throw new Error('GraphQL variables must be valid JSON'); }
      if (gqlVarsRaw) {
        if (!Array.isArray(vars)) throw new Error('Variable changes must be a JSON list');
        if (vars.length) g.variablesPatch = vars;
      } else {
        const ops = diff(srcGql?.variables ?? {}, vars);
        if (ops.length) g.variablesPatch = ops;
      }
      if (Object.keys(g).length) request.graphql = g;
    }
    if (cards.includes('delay')) {
      delayMs = Number(delay) || 0;
      if (delayMs <= 0 || delayMs > 120000) throw new Error('Delay must be between 1 and 120000 ms');
    }
    if (cards.includes('block')) block = true;
    const actions = clean({response: clean(response), request: clean(request), delayMs, block}) ?? {};
    if (!Object.keys(actions).length) throw new Error('Nothing to change yet: edit the body or add a change');
    let name = rule.name.trim();
    // no name typed: name it after the request it targets
    if (isAutoName(name)) name = defaultName(rule);
    return {...$state.snapshot(rule), name, actions};
  }

  let saving = $state(false);
  async function save(confirmedCatchAll = false) {
    if (!canSave) return;
    let r;
    try { r = build(); } catch (e) { bodyError = e.message; toast(e.message, 'error'); return; }
    if (!Object.values(r.match || {}).some(v => (Array.isArray(v) ? v.length : String(v ?? '').trim())) && !confirmedCatchAll) {
      st.confirm = {
        title: 'Apply this rule to every request?',
        body: 'It has no conditions, so it will change every request on every site, including page loads. Add a condition such as a request type or a path to narrow it.',
        okLabel: 'Save anyway', danger: true, run: () => save(true),
      };
      return;
    }
    saving = true;
    try {
      await call('saveRule', {rule: r});
      st.editor = null;
      // On the Rules page keep the rule open (re-mounted as a saved rule)
      if (st.page === 'rules') {
        await tick();
        st.editor = {rule: r, isNew: false, source: src, focus: null};
      }
      toast(ed.isNew ? 'Rule saved. Reload the page to see it.' : 'Rule updated.', 'ok', null, 4000);
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      saving = false;
    }
  }

  function close() {
    if (!dirty || (ed.isNew && !src)) { st.editor = null; return; }
    st.confirm = {title: 'Discard this rule?', body: 'Your changes haven’t been saved.', okLabel: 'Discard', danger: true, run: () => { st.editor = null; }};
  }
  function remove() {
    st.confirm = {
      title: `Delete “${rule.name}”?`, body: 'The rule stops applying immediately.', okLabel: 'Delete rule', danger: true,
      run: async () => { await run('deleteRule', {id: rule.id}); st.editor = null; },
    };
  }
  function onKey(e) {
    if (st.menu || st.confirm || st.palette) return;
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); save(); }
    else if (e.key === 'Escape') { e.preventDefault(); if (editing) finishCond(editing); else close(); }
  }
  onMount(() => { if (ed.isNew && !src) document.getElementById('rule-name')?.select(); });
</script>

<svelte:window onkeydown={onKey} />

<div class="wrap">
  <div class="hd">
    <span class="kind">{ed.isNew ? 'New rule' : 'Edit rule'}</span>
    <input id="rule-name" class="name" bind:value={rule.name} aria-label="Rule name" placeholder={defaultName(rule)} />
    <button class="switch" class:on={rule.enabled} onclick={() => (rule.enabled = !rule.enabled)} aria-label="Enabled" title={rule.enabled ? 'On' : 'Off'}></button>
  </div>

  <div class="scroll body">
    <section class="sentence">
      <div class="line">
        <span class="kw">When</span>
        <div class="toks">
          {#if hasTypes}
            <span class="tok"><button class="tv" onclick={typeMenu}><i>type</i>{rule.match.types.map(t => TYPE_LABEL[t]).join(' / ')}</button><button class="x" aria-label="Remove type" onclick={() => delete rule.match.types}>✕</button></span>
          {/if}
          {#each present as [k, label, ph] (k)}
            {#if editing === k}
              <span class="tok edit"><i>{label}</i>
                <!-- svelte-ignore a11y_autofocus -->
                <input autofocus bind:value={rule.match[k]} placeholder={ph} onblur={() => finishCond(k)} onkeydown={e => { if (e.key === 'Enter') finishCond(k); }} />
              </span>
            {:else}
              <span class="tok"><button class="tv" onclick={() => (editing = k)} title="Edit"><i>{label}</i>{rule.match[k]}</button><button class="x" aria-label="Remove {label}" onclick={() => dropCond(k)}>✕</button></span>
            {/if}
          {/each}
          <button class="add" onclick={addMenu}>+ condition</button>
        </div>
      </div>
      {#if noConditions}
        <div class="line then"><span class="warnc">⚠ Every request on every site, including page loads</span></div>
      {/if}
    </section>

    <section class="sentence thenbox">
    <div class="line thenrow"><span class="kw">Then</span>{#if !cards.length}<span class="mut hint2">add what this rule should change</span>{/if}</div>

    {#each cards as k (k)}
      <section class="card" class:grow={k === 'body' || k === 'reqBody'}>
        <div class="ch">
          <b>{CARD_LABEL[k]}</b>
          {#if k === 'body'}
            <span class="sm">
              {#if patchOnly && !exact}field changes (JSON Patch) · open from a matching request to edit visually
              {:else if exact}your text replaces the whole response
              {:else if changedFields === -1}<span class="bad">not valid JSON yet</span>
              {:else if changedFields != null}{changedFields} field{changedFields === 1 ? '' : 's'} changed · everything else stays live
              {:else if !real}no captured response to compare with{/if}
            </span>
            <span class="sp"></span>
            {#if real && !exact}<button class="link" onclick={resetBody}>Reset</button>{/if}
            {#if real?.json || patchOnly}
              <span class="tg" title="Off: only the fields you edit are overridden; everything else stays live from the server. On: your text is sent as the entire response every time.">Replace whole response <button class="switch" class:on={exact} onclick={() => (exact = !exact)} aria-label="Replace whole response"></button></span>
            {/if}
          {:else if k === 'reqBody' && reqMode === 'json'}
            <span class="sm">
              {#if reqPatchOnly && !reqExact}field changes (JSON Patch)
              {:else if reqExact}your text replaces the whole body
              {:else if reqChangedFields === -1}<span class="bad">not valid JSON yet</span>
              {:else if reqChangedFields != null}{reqChangedFields} field{reqChangedFields === 1 ? '' : 's'} changed · the rest stays live{/if}
            </span>
            <span class="sp"></span>
            <span class="tg" title="Off: only the fields you edit are changed; the rest of the live body is kept. On: your text is sent as the whole body.">Replace whole body <button class="switch" class:on={reqExact} onclick={() => (reqExact = !reqExact)} aria-label="Replace whole body"></button></span>
          {:else}
            <span class="sp"></span>
          {/if}
          <button class="x" aria-label="Remove {CARD_LABEL[k]}" onclick={() => removeCard(k)}>✕</button>
        </div>
        {#if k === 'body'}
          <div class="cm" bind:this={bodyHost}></div>
          {#if bodyError}<p class="err">{bodyError}</p>{/if}
        {:else if k === 'status'}
          <div class="row"><input class="input mono w" inputmode="numeric" bind:value={status} aria-label="Status code" />
            {#each [200, 404, 500, 503] as c}<button class="btn sm" class:primary={Number(status) === c} onclick={() => (status = c)}>{c}</button>{/each}</div>
        {:else if k === 'resHeaders'}
          <div class="pad"><HeaderRows bind:rows={resSet} /></div>
        {:else if k === 'reqHeaders'}
          <div class="pad"><HeaderRows bind:rows={reqSet} /></div>
        {:else if k === 'reqBody' && reqMode !== 'gql'}
          <div class="cm" bind:this={reqHost}></div>
        {:else if k === 'reqBody'}
          <div class="glabel">Query</div>
          <div class="cm gq" bind:this={gqHost}></div>
          {#if showVars}
            <div class="glabel">{gqlVarsRaw ? 'Variable changes (JSON Patch)' : 'Variables'}</div>
            <div class="cm gv" bind:this={gvHost}></div>
          {/if}
        {:else if k === 'delay'}
          <div class="row"><input class="input mono w" type="number" min="1" max="120000" step="250" bind:value={delay} aria-label="Delay in ms" /> <span class="mut">ms before responding</span>
            {#each [1000, 3000, 10000] as v}<button class="btn sm" class:primary={Number(delay) === v} onclick={() => (delay = v)}>{v / 1000} s</button>{/each}</div>
        {:else if k === 'block'}
          <p class="pad mut">The request fails in the browser (net::ERR_BLOCKED_BY_CLIENT) and never reaches the server.</p>
        {/if}
      </section>
    {/each}

    {#if addable.length}
      <button class="addchange" onclick={e => openMenu(e, addable.map(([k, label]) => ({label, run: () => addCard(k)})), {minWidth: 200})}>+ Add change</button>
    {/if}
    </section>
  </div>

  <div class="foot">
    <span class="hint">Applies from the next request · reload the page to see it</span>
    <span class="sp"></span>
    {#if !ed.isNew}<button class="btn ghost danger" onclick={remove}>Delete</button>{/if}
    <button class="btn" onclick={close}>Cancel <kbd>Esc</kbd></button>
    <button class="btn primary" onclick={() => save()} disabled={saving || !canSave} title={canSave ? undefined : 'No changes yet'}>{ed.isNew ? 'Save rule' : 'Update rule'} <kbd class="k">Ctrl ↵</kbd></button>
  </div>
</div>

<style>
  .wrap { height: 100%; display: flex; flex-direction: column; min-height: 0; }
  .hd { display: flex; align-items: center; gap: 10px; padding: 12px 16px; border-bottom: 1px solid var(--line); flex: none; }
  .kind { font-size: 11px; color: var(--mod); font-weight: 700; letter-spacing: 0.05em; text-transform: uppercase; white-space: nowrap; }
  .name { flex: 1; min-width: 0; border: 1px solid transparent; background: none; font-size: 15px; font-weight: 650; padding: 3px 6px; border-radius: 6px; outline: none; }
  .name:hover { border-color: var(--line); }
  .name:focus { border-color: var(--acc); background: var(--raise); }
  .body { flex: 1; min-height: 0; padding: 12px 16px; display: flex; flex-direction: column; gap: 10px; }
  .sentence { border: 1px solid var(--line); border-radius: 10px; background: var(--panel); flex: none; }
  .line { display: flex; align-items: flex-start; gap: 10px; padding: 10px 12px; }
  .line.then { border-top: 1px solid var(--line); align-items: center; font-size: 12.5px; }
  .line.then b { color: var(--txt); }
  .kw { width: 40px; flex: none; padding-top: 5px; font-size: 10.5px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: var(--dim); }
  .then .kw { padding-top: 0; }
  .toks { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; min-width: 0; }
  .tok { display: inline-flex; align-items: center; height: 26px; border-radius: 7px; background: var(--acc-soft); border: 1px solid color-mix(in srgb, var(--acc) 30%, transparent); overflow: hidden; font-size: 12px; }
  .tok i { font-style: normal; color: var(--mut); margin-right: 6px; font-family: var(--font); }
  .tok .tv { border: 0; background: none; height: 100%; padding: 0 4px 0 9px; font: 11.5px var(--mono); max-width: 300px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .tok .x, .ch .x { border: 0; background: none; color: var(--dim); padding: 0 8px 0 4px; height: 100%; font-size: 10px; }
  .tok .x:hover, .ch .x:hover { color: var(--bad); }
  .tok.edit { padding-left: 9px; border-color: var(--acc); }
  .tok.edit input { border: 0; background: none; outline: none; font: 11.5px var(--mono); width: 220px; padding-right: 8px; }
  .add, .addchange { height: 26px; padding: 0 10px; border-radius: 7px; border: 1px dashed var(--line-strong); background: none; color: var(--mut); font-size: 12px; }
  .add:hover, .addchange:hover { color: var(--txt); border-color: var(--acc); }
  .addchange { align-self: flex-start; height: 30px; flex: none; }
  .warnc { color: var(--warn); }
  .thenbox { flex: 1 0 auto; display: flex; flex-direction: column; gap: 10px; padding-bottom: 12px; }
  .thenbox > .card, .thenbox > .addchange { margin: 0 12px; }
  .thenbox > .card { background: var(--bg); }
  .thenrow { padding-bottom: 0; }
  .hint2 { padding-top: 4px; font-size: 12px; }
  .card { border: 1px solid var(--line); border-radius: 10px; background: var(--panel); display: flex; flex-direction: column; flex: none; }
  .card.grow { flex: 1 0 220px; min-height: 220px; }
  .ch { display: flex; align-items: center; gap: 10px; padding: 7px 4px 7px 12px; border-bottom: 1px solid var(--line); font-size: 12.5px; }
  .ch .sm { color: var(--mut); font-size: 11.5px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .ch .x { height: 24px; padding: 0 8px; }
  .tg { display: inline-flex; align-items: center; gap: 7px; font-size: 11.5px; color: var(--mut); white-space: nowrap; }
  .link { border: 0; background: none; color: var(--acc); font-size: 11.5px; }
  .sp { flex: 1; }
  .cm { flex: 1; min-height: 160px; margin: 8px; border: 1px solid var(--line); border-radius: 7px; overflow: hidden; }
  .cm :global(.cm-editor) { height: 100%; }
  .row { display: flex; align-items: center; gap: 8px; padding: 10px 12px; flex-wrap: wrap; }
  .pad { padding: 10px 12px; display: flex; flex-direction: column; gap: 8px; margin: 0; }
  .w { width: 120px; }
  .glabel { padding: 8px 12px 0; font-size: 10.5px; letter-spacing: 0.07em; text-transform: uppercase; color: var(--dim); font-weight: 600; }
  .cm.gq { flex: 3 1 0; min-height: 160px; }
  .cm.gv { flex: 1 1 0; min-height: 90px; }
  .mut { color: var(--mut); }
  .bad, .err { color: var(--bad); }
  .err { margin: 0 12px 8px; font-size: 12px; }
  .foot { display: flex; align-items: center; gap: 8px; padding: 10px 16px; border-top: 1px solid var(--line); flex: none; }
  .hint { font-size: 12px; color: var(--dim); }
  .foot .k { margin-left: 2px; background: transparent; border-color: color-mix(in srgb, var(--acc-ink) 35%, transparent); color: var(--acc-ink); }
</style>
