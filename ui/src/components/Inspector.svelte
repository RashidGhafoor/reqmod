<script>
  import {untrack, tick} from 'svelte';
  import {diff} from '$shared/jsonpatch.js';
  import {st, byKey, R} from '../lib/store.svelte.js';
  import {loadDetail, forgetDetail, editResponse, editRule, requestMenuItems, copyCurl, copyUrl, saveRequest} from '../lib/actions.js';
  import {openMenu} from '../lib/menus.js';
  import {statusClass, statusText, ms, bytes, KIND_LABEL} from '../lib/fmt.js';
  import BodyView from './BodyView.svelte';
  import CodeEditor from './CodeEditor.svelte';
  import {call} from '../lib/api.js';
  import {toast} from '../lib/store.svelte.js';
  import {parseGraphql, formatGraphql, queryFieldDiff, displayName, newRuleFrom} from '../lib/rules.js';

  let tab = $state('response');
  let data = $state(null);
  let loading = $state(false);
  let error = $state(null);

  // re-read the summary whenever the list updates (status, timing, modified)
  const rec = $derived(R.list && st.selectedKey ? byKey(st.selectedKey) : null);
  const ruleNames = $derived(rec ? rec.modifiedBy.map(id => { const r = st.rules.find(x => x.id === id); return r ? displayName(r) : 'deleted rule'; }) : []);
  const ready = $derived(rec ? rec.status != null || !!rec.error : false);

  let reqSeq = 0;
  let reloads = $state(0);
  $effect(() => {
    reloads;
    const key = st.selectedKey;
    const fin = ready;
    const mods = rec?.modifiedBy.length;
    if (!key) { data = null; return; }
    const seq = ++reqSeq;
    loading = true;
    error = null;
    loadDetail(key, {fresh: !fin || !!mods})
      .then(d => { if (seq === reqSeq) data = d; })
      .catch(e => { if (seq === reqSeq) { error = e.message; data = null; } })
      .finally(() => { if (seq === reqSeq) loading = false; });
  });

  // ---- Request tab is editable; once edited, Resend sends it once (no rules) ----
  let draft = $state(null);      // {gql, query, vars, body, headers: [{name, value}]}
  let initial = '';
  let draftKey = null;
  let sending = $state(false);
  $effect(() => {
    const d = data;
    // saved requests are kept as they were: read-only
    if (!d || d.detail.key !== st.selectedKey || d.detail.saved) { draft = null; draftKey = null; orig = null; return; }
    // a refresh of the same request (e.g. its response arrived) keeps the user's edits
    if (draftKey === d.detail.key && untrack(() => draft && JSON.stringify(draft) !== initial)) return;
    draftKey = d.detail.key;
    const next = draftOf(d.postData, d.detail.reqHeaders);
    // the page's own request (before any rule or resend), to highlight and compare against
    const o = draftOf(d.originalPostData ?? d.postData, d.detail.reqHeadersOriginal ?? d.detail.reqHeaders);
    if (o.gql !== next.gql) o.gql = next.gql;
    // remember the starting points without subscribing to our own output
    initial = JSON.stringify(next);
    orig = o;
    origJson = JSON.stringify(o);
    draft = next;
  });
  function draftOf(postData, headers) {
    const gql = parseGraphql(postData);
    const pretty = t => { try { return JSON.stringify(JSON.parse(t), null, 2); } catch { return t ?? ''; } };
    return {
      gql: !!gql,
      query: gql ? formatGraphql(gql.query) : '',
      vars: gql ? JSON.stringify(gql.variables, null, 2) : '',
      body: gql ? '' : pretty(postData),
      headers: Object.entries(headers || {})
        .filter(([k]) => !/^(host|content-length|connection|proxy-connection)$/i.test(k))
        .map(([name, value]) => ({name, value: String(value)})),
    };
  }
  let orig = $state(null);       // the page's original request, as a draft
  let origJson = '';
  // edited: differs from what was last sent (→ Resend); changed: differs from the page's original (→ Save as rule)
  const edited = $derived(!!draft && JSON.stringify(draft) !== initial);
  const changed = $derived(!!draft && !!orig && JSON.stringify(draft) !== origJson);
  const origHeaders = $derived(new Map((orig?.headers || []).map(h => [h.name.toLowerCase(), h])));
  const headerChanged = h => { const o = origHeaders.get(h.name.trim().toLowerCase()); return !!h.name.trim() && (!o || o.value !== h.value); };
  const droppedHeaders = $derived(orig && draft ? orig.headers.filter(o => !draft.headers.some(h => h.name.trim().toLowerCase() === o.name.toLowerCase())) : []);
  let draftVersion = $state(0);
  function resetDraft() { draft = JSON.parse(initial); draftVersion++; }
  // back to exactly what the page first sent, ready to resend
  function restoreOriginal() { draft = JSON.parse(origJson); draftVersion++; }
  // header rows: a name is required once a value is typed, and must be a valid token
  const TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
  const headerProblem = h => {
    const n = h.name.trim();
    if (!n) return h.value.trim() ? 'Header name is missing' : null;
    return TOKEN.test(n) ? null : `“${n}” isn’t a valid header name (no spaces or colons)`;
  };
  function checkHeaders() {
    const bad = draft.headers.map(headerProblem).find(Boolean);
    if (bad) { toast(bad, 'error'); tab = 'headers'; return false; }
    return true;
  }
  const cleanHeaders = () => draft.headers.filter(h => h.name.trim()).map(h => [h.name.trim(), h.value]);
  async function addHeader() {
    draft.headers.unshift({name: '', value: ''});
    await tick();
    document.querySelector('.hgrid .hin.key')?.focus();
  }

  // Turns the edits into a new rule and opens it in the rule editor for review
  function saveAsRule() {
    if (!draft || !checkHeaders()) return;
    const base = JSON.parse(origJson);
    const request = {};
    try {
      if (draft.gql) {
        const g = {};
        if (draft.query.trim() !== base.query.trim()) {
          g.query = draft.query;
          const d = queryFieldDiff(draft.query, base.query);
          if (d.added.length) g.addedFields = d.added;
          if (d.removed.length) g.removedFields = d.removed;
        }
        let vars;
        try { vars = JSON.parse(draft.vars || '{}'); } catch { throw new Error('Variables must be valid JSON'); }
        const ops = diff(JSON.parse(base.vars || '{}'), vars);
        if (ops.length) g.variablesPatch = ops;
        if (Object.keys(g).length) request.graphql = g;
      } else if (draft.body !== base.body) {
        let a = null, b = null;
        try { a = JSON.parse(base.body); b = JSON.parse(draft.body); } catch { a = null; }
        if (a && typeof a === 'object' && b !== null) { const ops = diff(a, b); if (ops.length) request.bodyPatch = ops; }
        else request.body = draft.body;
      }
    } catch (e) { toast(e.message, 'error'); return; }
    const before = new Map(base.headers.map(h => [h.name.toLowerCase(), h]));
    const after = new Map(cleanHeaders().map(([k, v]) => [k.toLowerCase(), [k, v]]));
    const set = {};
    for (const [lk, [k, v]] of after) if (before.get(lk)?.value !== v) set[k] = v;
    const removed = [...before.keys()].filter(k => !after.has(k)).map(k => before.get(k).name);
    if (Object.keys(set).length) request.setHeaders = set;
    if (removed.length) request.removeHeaders = removed;
    const origPost = data.originalPostData ?? data.postData ?? undefined;
    const rule = newRuleFrom(data.detail, origPost || undefined);
    rule.name = '';
    rule.actions = {request};
    st.editor = {rule, isNew: true, source: {...data, postData: origPost ?? null}, focus: request.graphql || request.bodyPatch || request.body != null ? 'reqBody' : 'header'};
  }

  async function sendDraft() {
    if (!draft || sending || !checkHeaders()) return;
    let body = draft.body;
    if (draft.gql) {
      let vars;
      try { vars = JSON.parse(draft.vars || '{}'); } catch { toast('Variables must be valid JSON', 'error'); return; }
      let doc = {};
      try { doc = JSON.parse(data.postData) || {}; } catch { doc = {}; }
      doc.query = draft.query;
      doc.variables = vars;
      if (doc.extensions?.persistedQuery) { delete doc.extensions.persistedQuery; if (!Object.keys(doc.extensions).length) delete doc.extensions; }
      body = JSON.stringify(doc);
    } else {
      try { body = JSON.stringify(JSON.parse(body)); } catch { /* not JSON: send as typed */ }
    }
    sending = true;
    try {
      const key = await call('resend', {fromKey: rec.key, method: rec.method, url: rec.url, body,
        headers: cleanHeaders()});
      forgetDetail(key);
      draftKey = null;       // take the sent version as the new starting point
      reloads++;
      tab = 'response';
    } catch (e) { toast(e.message, 'error'); }
    finally { sending = false; }
  }
  function onResendKey(e) {
    if (tab !== 'request' || !edited) return;
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); sendDraft(); }
  }

  const resMarks = $derived(data?.detail.headerMarks?.res || {});
  const reqMarks = $derived(data?.detail.headerMarks?.req || {});
  const changedBy = $derived(rec ? rec.modifiedBy.map(id => st.rules.find(r => r.id === id)).filter(Boolean) : []);
  function openRules(e) {
    if (changedBy.length === 1) return editRule(changedBy[0]);
    openMenu(e, changedBy.map(r => ({label: displayName(r), run: () => editRule(r)})), {minWidth: 220});
  }

  // When a rule changed the request (not the response), compare the response
  // with the last response to the same request that had no rules applied.
  const baselineRec = $derived.by(() => {
    if (!rec || !rec.modifiedBy.length) return null;
    let best = null;
    for (const r of R.list) {
      if (r.key === rec.key || r.saved || r.modifiedBy.length || r.method !== rec.method || r.url !== rec.url || r.name !== rec.name) continue;
      if (r.startedAt >= rec.startedAt) continue;   // only compare with what came before, so old entries never change
      if (r.status == null || r.error) continue;
      if (!best || r.startedAt > best.startedAt) best = r;
    }
    return best;
  });
  let baseline = $state(null);
  $effect(() => {
    const b = baselineRec;
    baseline = null;
    if (!b) return;
    loadDetail(b.key).then(d => { if (baselineRec === b) baseline = {text: d.base64 ? null : d.body, at: b.startedAt}; }).catch(() => {});
  });
  const responseBase = $derived(data?.original ?? baseline?.text ?? null);

  // Fields the rule added to a GraphQL query: highlight them in the response
  const addedFields = $derived.by(() => {
    const now = parseGraphql(data?.postData), was = parseGraphql(data?.originalPostData);
    if (!now || !was) return [];
    return queryFieldDiff(now.query, was.query).added;
  });
  const clock = t => new Date(t).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit', hour12: false});

  const headerRows = h => Object.entries(h || {}).sort(([a], [b]) => a.localeCompare(b));

</script>

<svelte:window onkeydown={onResendKey} />

{#snippet resendBar()}
  <div class="rfoot">
    {#if changed}<button class="btn ghost sm" onclick={restoreOriginal} title="Put back what the page originally sent">Original</button>{/if}
    {#if edited}<button class="btn ghost sm" onclick={resetDraft} title="Undo the edits you haven’t sent">Reset</button>{/if}
    <button class="btn primary sm" onclick={sendDraft} disabled={!edited || sending} title="Send this request once (rules don’t apply)">{sending ? 'Sending…' : '↻ Resend'}</button>
  </div>
{/snippet}

{#if !rec}
  <div class="empty">
    <h3>Select a request</h3>
    <p>Pick any request on the left to see its headers and body. Press <kbd>E</kbd> or double-click to change its response.</p>
  </div>
{:else}
  <div class="hd">
    <div class="t">
      <span class="name">{rec.name}</span>
      {#if rec.resend}<span class="ptag" title="Sent again from ReqMod (rules not applied)">↻ resent</span>{/if}
      {#if rec.saved}<span class="ptag" title="Opened from Saved">saved</span>{/if}
      {#if rec.modifiedBy.length}<button class="rtag" title="Changed by: {ruleNames.join(', ')}" onclick={openRules}><svg width="11" height="11" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 4h10M3 8h10M3 12h6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>{rec.modifiedBy.length}</button>{/if}
      {#if rec.protected}<span class="ptag">Protected · {rec.protected}</span>{/if}
    </div>
    <div class="url mono"><b class="meth-{rec.method}">{rec.method}</b> {rec.url}</div>
    <div class="facts">
      <span>Status <b class={statusClass(rec)}>{statusText(rec)}{rec.statusText && !rec.error ? ` ${rec.statusText}` : ''}</b></span>
      <span>Type <b>{KIND_LABEL[rec.kind]}{rec.mime ? ` · ${rec.mime}` : ''}</b></span>
      <span>Size <b>{bytes(rec.size)}</b></span>
      <span>Time <b>{ms(rec.duration)}</b></span>
      {#if rec.error}<span class="bad">{rec.error}</span>{/if}
    </div>
  </div>

  <div class="toolbar">
    <div class="seg" role="tablist">
      <button class:on={tab === 'headers'} onclick={() => (tab = 'headers')}>Headers</button>
      <button class:on={tab === 'request'} onclick={() => (tab = 'request')}>Request</button>
      <button class:on={tab === 'response'} onclick={() => (tab = 'response')}>Response</button>
    </div>
    <span class="sp"></span>
    {#if rec.saved}
    {:else if changed && !rec.protected}
    <button class="create" title="Open your edits as a new rule, to review and save" onclick={saveAsRule}>
      <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 2.5h7l2 2v9h-9z M5.5 2.5v3.5h4.5V2.5 M5.5 13.5V9.5h5v4" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>
      Save as rule
    </button>
    {:else}
    <button class="create" disabled={!!rec.protected}
      title={rec.protected ? `Protected (${rec.protected}): rules never change it` : 'Create a rule for this request'}
      onclick={e => openMenu(e, requestMenuItems(rec, {withCopy: false}), {minWidth: 250, alignRight: true})}>
      <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
      Create rule
      <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M2.5 4 5 6.5 7.5 4" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>
    </button>
    {/if}
    <button class="more" aria-label="More" title="More" onclick={e => openMenu(e, [
      {label: 'Save request', disabled: rec.saved, run: () => saveRequest(rec.key)},
      {sep: true},
      {label: 'Copy as cURL', run: () => copyCurl(rec.key)},
      {label: 'Copy URL', run: () => copyUrl(rec.key)},
    ], {minWidth: 200, alignRight: true})}>⋯</button>
  </div>

  <div class="body">
    {#if error}
      <div class="empty"><p class="bad">{error}</p></div>
    {:else if !data}
      <div class="empty"><p class="dim">{loading ? 'Loading…' : ''}</p></div>
    {:else if tab === 'response'}
      {#if !ready}
        <div class="empty"><p class="dim">Waiting for the response…</p></div>
      {:else}
        <div class="stack">
          {#if responseBase != null && !data.original && baseline}<div class="cmp dim">Highlighted against {clock(baseline.at)} (no rules)</div>{/if}
          <div class="fill"><BodyView text={data.body} base64={data.base64} mime={rec.mime} original={responseBase} markKeys={responseBase == null ? addedFields : []} emptyLabel={rec.error ? 'The request failed, so there is no body.' : 'This response has no body.'} /></div>
        </div>
      {/if}
    {:else if tab === 'request' && draft}
      <div class="stack">
        {#key `${rec.key}:${draftVersion}`}
          {#if draft.gql}
            <div class="gql fill">
              <div class="glabel">Query</div>
              <div class="gq"><CodeEditor bind:value={draft.query} original={orig?.query ?? null} /></div>
              <div class="glabel">Variables</div>
              <div class="gv"><CodeEditor bind:value={draft.vars} original={orig?.vars ?? null} json /></div>
            </div>
          {:else if data.postData || !['GET', 'HEAD'].includes(rec.method)}
            <div class="fill"><CodeEditor bind:value={draft.body} original={orig?.body ?? null} json /></div>
          {:else}
            <div class="fill nobody"><p class="dim">This request has no body. You can still change its headers and resend it.</p></div>
          {/if}
        {/key}
        {#if edited || changed}
          {@render resendBar()}
        {:else if data.postData}
          <details class="raw">
            <summary>Raw body</summary>
            <pre class="mono">{data.postData}</pre>
          </details>
        {/if}
      </div>
    {:else if tab === 'request'}
      {@const gql = parseGraphql(data.postData)}
      <div class="stack">
        {#if gql}
          <div class="gql fill">
            <div class="glabel">Query</div>
            <div class="gq"><BodyView text={formatGraphql(gql.query)} mime="text/plain" /></div>
            <div class="glabel">Variables</div>
            <div class="gv"><BodyView text={JSON.stringify(gql.variables, null, 2)} mime="application/json" emptyLabel="No variables" /></div>
          </div>
        {:else}
          <div class="fill"><BodyView text={data.postData} mime="application/json" emptyLabel="This request has no body." /></div>
        {/if}
      </div>
    {:else}
      <div class="stack">
      <div class="headers scroll fillh">
        <dl class="hgrid">
          <div class="htitle first">Request headers<span class="cnt">{draft ? draft.headers.length : headerRows(data.detail.reqHeaders).length}</span>
            {#if draft}<button class="hadd" title="Add a header" aria-label="Add a request header" onclick={addHeader}>+</button>{/if}
          </div>
          {#if draft}
            {#each draft.headers as h, i}
              {@const m = reqMarks[h.name.toLowerCase()]}
              {@const bad = headerProblem(h)}
              <dt class="ed" class:mk={m || headerChanged(h)}><input class="hin key" class:bad bind:value={h.name} placeholder="Header" spellcheck="false" title={bad || undefined} /></dt>
              <dd class="ed"><input class="hin" bind:value={h.value} placeholder="Value" spellcheck="false" />
                <button class="hx" class:show={!origHeaders.has(h.name.trim().toLowerCase())} title="Remove header" aria-label="Remove {h.name}" onclick={() => draft.headers.splice(i, 1)}>✕</button></dd>
            {:else}<div class="none">None</div>{/each}
            {#each [...Object.entries(data.detail.removedHeaders?.req || {}), ...droppedHeaders.map(o => [o.name, o.value])] as [k, v]}
              <dt class="rm" title="Removed">{k}</dt><dd class="rm"><span class="v">{v}</span></dd>
            {/each}
          {:else}
            {#each headerRows(data.detail.reqHeaders) as [k, v]}<dt>{k}</dt><dd><span class="v">{v}</span></dd>{/each}
          {/if}

          <div class="htitle">Response headers<span class="cnt">{headerRows(data.detail.resHeaders).length}</span></div>
          {#each [...headerRows(data.detail.resHeaders), ...Object.entries(data.detail.removedHeaders?.res || {})] as [k, v]}
            {@const m = resMarks[k.toLowerCase()]}
            <dt class:mk={m} class:rm={m === 'removed'} title={m ? `${m[0].toUpperCase()}${m.slice(1)} by a rule` : undefined}>{k}</dt>
            <dd class:rm={m === 'removed'}><span class="v">{v}</span></dd>
          {:else}<div class="none">None</div>{/each}
        </dl>
      </div>
      {#if (edited || changed) && draft}{@render resendBar()}{/if}
      </div>
    {/if}
  </div>
{/if}

<style>
  .hd { padding: 14px 18px 12px; border-bottom: 1px solid var(--line); flex: none; }
  .t { display: flex; align-items: baseline; gap: 10px; min-width: 0; }
  .name { font-size: 15px; font-weight: 650; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .ptag { font-size: 11.5px; color: var(--mut); background: var(--raise); padding: 1px 7px; border-radius: 4px; white-space: nowrap; }
  .rtag { border: 0; font-size: 10.5px; font-weight: 600; padding: 2px 7px; border-radius: 4px; background: var(--mod-soft); color: var(--mod); white-space: nowrap; }
  .rtag.big { font-size: 12px; padding: 3px 9px; }
  .cdot { display: inline-block; width: 6px; height: 6px; border-radius: 50%; background: var(--mod); margin-left: 6px; vertical-align: middle; }
  .create { display: inline-flex; align-items: center; gap: 7px; height: 30px; padding: 0 11px 0 12px; border: 0; border-radius: 8px; background: var(--acc); color: var(--acc-ink); font-weight: 600; font-size: 12.5px; }
  .create:hover:not(:disabled) { filter: brightness(1.08); }
  .create:disabled { opacity: 0.5; cursor: default; }
  .split { display: inline-flex; border-radius: 8px; overflow: hidden; }
  .split button { display: inline-flex; align-items: center; gap: 6px; height: 30px; border: 0; background: var(--acc); color: var(--acc-ink); font-weight: 600; font-size: 12.5px; }
  .split .main { padding: 0 12px; }
  .split .arrow { padding: 0 8px; font-size: 10px; border-left: 1px solid color-mix(in srgb, var(--acc-ink) 25%, transparent); }
  .split.off .main { opacity: 0.5; cursor: default; }
  .split button:hover:not(:disabled) { filter: brightness(1.08); }
  .more { width: 30px; height: 30px; margin-left: 6px; border: 0; border-radius: 8px; background: none; color: var(--mut); font-size: 15px; }
  .more:hover { background: var(--hover); color: var(--txt); }
  .changes { display: flex; flex-direction: column; gap: 10px; min-height: 0; }
  .changes > :global(:last-child) { flex: 1; min-height: 0; }
  .applied { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; flex: none !important; }
  .nob { margin: 0; font-size: 12.5px; }
  .rtag { display: inline-flex; align-items: center; gap: 4px; cursor: pointer; }
  .stack { display: flex; flex-direction: column; gap: 8px; min-height: 0; }
  .stack > .fill { flex: 1; min-height: 0; position: relative; }
  .stack > .fill:not(.gql) > :global(*) { position: absolute; inset: 0; }
  .stack > .gql.fill { display: grid; grid-template-rows: auto minmax(0, 3fr) auto minmax(0, 1fr); gap: 6px; }
  .cmp { font-size: 11.5px; flex: none; }
  .fillh { flex: 1; min-height: 0; }
  .hadd { margin-left: 4px; width: 20px; height: 20px; border: 1px solid var(--line); border-radius: 5px; background: none; color: var(--mut); font-size: 13px; line-height: 1; }
  .hadd:hover { color: var(--txt); border-color: var(--acc); }
  dt.ed, dd.ed { padding: 1px 0; }
  dd.ed { display: flex; align-items: center; gap: 4px; }
  .hin { width: 100%; min-width: 0; border: 1px solid transparent; border-radius: 5px; background: none; padding: 3px 6px; margin-left: -6px; font: inherit; color: inherit; outline: none; }
  .hin.key { color: var(--k); }
  .hin:hover { border-color: var(--line); }
  .hin:focus { border-color: var(--acc); background: var(--raise); }
  .hin.bad, .hin.bad:hover { border-color: var(--bad); }
  .hx { opacity: 0; border: 0; background: none; color: var(--dim); font-size: 10px; padding: 4px 6px; border-radius: 5px; flex: none; }
  dd.ed:hover .hx, .hx:focus, .hx.show { opacity: 1; }
  .hx:hover { color: var(--bad); }
  .rfoot { align-self: flex-end; display: inline-flex; align-items: center; gap: 6px; flex: none; padding: 3px 3px 3px 10px; border: 1px solid var(--line); border-radius: 999px; background: var(--panel); font-size: 11.5px; box-shadow: var(--shadow); }
  .rfoot .btn { border-radius: 999px; }
  .nobody { display: flex; align-items: center; justify-content: center; }
  .rfoot .k { margin-left: 2px; background: transparent; border-color: color-mix(in srgb, var(--acc-ink) 35%, transparent); color: var(--acc-ink); }
  .raw { flex: none; border: 1px solid var(--line); border-radius: 8px; background: var(--panel); }
  .raw summary { padding: 6px 10px; font-size: 11.5px; color: var(--mut); cursor: pointer; user-select: none; }
  .raw pre { margin: 0; padding: 8px 10px; max-height: 180px; overflow: auto; font-size: 11px; white-space: pre-wrap; word-break: break-all; color: var(--mut); border-top: 1px solid var(--line); }
  .gql { display: flex; flex-direction: column; gap: 6px; min-height: 0; }
  .glabel { font-size: 10.5px; letter-spacing: 0.07em; text-transform: uppercase; color: var(--dim); font-weight: 600; flex: none; }
  .gq, .gv { position: relative; min-height: 0; }
  .gq > :global(*), .gv > :global(*) { position: absolute; inset: 0; }
  .url { margin-top: 4px; font-size: 11.5px; color: var(--mut); word-break: break-all; display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .facts { display: flex; flex-wrap: wrap; gap: 4px 16px; margin-top: 9px; font-size: 12px; color: var(--mut); }
  .facts b { font-weight: 550; color: var(--txt); }
  .facts b.ok { color: var(--ok); } .facts b.bad { color: var(--bad); } .facts b.warn { color: var(--warn); }
  .toolbar { display: flex; align-items: center; padding: 10px 18px 12px; flex: none; }
  .sp { flex: 1; }
  .seg { display: inline-flex; background: var(--raise); border: 1px solid var(--line); border-radius: 8px; padding: 2px; }
  .seg button { border: 0; background: none; padding: 4px 12px; border-radius: 6px; font-size: 12px; color: var(--mut); }
  .seg button:hover { color: var(--txt); }
  .seg button.on { background: var(--hover); color: var(--txt); box-shadow: 0 0 0 1px var(--line-strong); }
  .body { flex: 1; min-height: 0; padding: 0 18px 16px; display: flex; flex-direction: column; }
  .body > :global(*) { flex: 1; min-height: 0; }
  .headers { padding: 0 2px 8px 8px; margin-left: -6px; }   /* room for the input borders, text stays aligned */
  .hgrid { display: grid; grid-template-columns: minmax(150px, 32%) minmax(0, 1fr); margin: 0; font: 12px/1.5 var(--mono); }
  .htitle {
    grid-column: 1 / -1; display: flex; align-items: center; gap: 8px; margin: 18px 0 4px; padding-bottom: 6px;
    font: 600 10.5px var(--font); letter-spacing: 0.07em; text-transform: uppercase; color: var(--dim); border-bottom: 1px solid var(--line);
  }
  .htitle.first { margin-top: 4px; }
  .cnt { font-weight: 500; letter-spacing: 0; color: var(--dim); background: var(--raise); padding: 0 6px; border-radius: 4px; }
  dt, dd { padding: 5px 0; border-bottom: 1px solid color-mix(in srgb, var(--line) 50%, transparent); }
  dt { color: var(--k); padding-right: 16px; overflow-wrap: anywhere; }
  dt.mk { box-shadow: inset 2px 0 var(--mod); padding-left: 8px; }
  .rm .v, dt.rm { text-decoration: line-through; text-decoration-color: color-mix(in srgb, var(--mut) 60%, transparent); color: var(--dim); }
  dd { margin: 0; color: var(--txt); overflow-wrap: anywhere; }
  .none { grid-column: 1 / -1; padding: 5px 0; color: var(--dim); font-family: var(--font); }
</style>
