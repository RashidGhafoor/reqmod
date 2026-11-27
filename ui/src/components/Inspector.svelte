<script>
  import {st, byKey, R} from '../lib/store.svelte.js';
  import {loadDetail, editResponse, editRule, requestMenuItems, copyCurl, copyUrl} from '../lib/actions.js';
  import {openMenu} from '../lib/menus.js';
  import {statusClass, statusText, ms, bytes, KIND_LABEL} from '../lib/fmt.js';
  import BodyView from './BodyView.svelte';
  import CodeEditor from './CodeEditor.svelte';
  import HeaderRows from './HeaderRows.svelte';
  import {call} from '../lib/api.js';
  import {toast} from '../lib/store.svelte.js';
  import {parseGraphql, formatGraphql, queryFieldDiff, displayName} from '../lib/rules.js';

  let tab = $state('response');
  let data = $state(null);
  let loading = $state(false);
  let error = $state(null);

  // re-read the summary whenever the list updates (status, timing, modified)
  const rec = $derived(R.list && st.selectedKey ? byKey(st.selectedKey) : null);
  const ruleNames = $derived(rec ? rec.modifiedBy.map(id => { const r = st.rules.find(x => x.id === id); return r ? displayName(r) : 'deleted rule'; }) : []);
  const ready = $derived(rec ? rec.status != null || !!rec.error : false);

  let reqSeq = 0;
  $effect(() => {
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

  // ---- Edit & resend: send this one request again with edits (no rules) ----
  let resend = $state(null);   // {gql, query, vars, body, headers: [{name, value}]}
  let sending = $state(false);
  $effect(() => { st.selectedKey; resend = null; });
  function startResend() {
    const gql = parseGraphql(data.postData);
    const pretty = t => { try { return JSON.stringify(JSON.parse(t), null, 2); } catch { return t ?? ''; } };
    resend = {
      gql: !!gql,
      query: gql ? formatGraphql(gql.query) : '',
      vars: gql ? JSON.stringify(gql.variables, null, 2) : '',
      body: gql ? '' : pretty(data.postData),
      headers: Object.entries(data.detail.reqHeaders || {})
        .filter(([k]) => !/^(host|content-length|connection|proxy-connection)$/i.test(k))
        .map(([name, value]) => ({name, value: String(value)})),
    };
  }
  async function sendResend() {
    let body = resend.body;
    if (resend.gql) {
      let vars;
      try { vars = JSON.parse(resend.vars || '{}'); } catch { toast('Variables must be valid JSON', 'error'); return; }
      let doc = {};
      try { doc = JSON.parse(data.postData) || {}; } catch { doc = {}; }
      doc.query = resend.query;
      doc.variables = vars;
      if (doc.extensions?.persistedQuery) { delete doc.extensions.persistedQuery; if (!Object.keys(doc.extensions).length) delete doc.extensions; }
      body = JSON.stringify(doc);
    } else {
      try { body = JSON.stringify(JSON.parse(body)); } catch { /* not JSON: send as typed */ }
    }
    sending = true;
    try {
      const key = await call('resend', {fromKey: rec.key, method: rec.method, url: rec.url, body,
        headers: resend.headers.filter(h => h.name.trim()).map(h => [h.name.trim(), h.value])});
      resend = null;
      st.selectedKey = key;
      tab = 'response';
    } catch (e) { toast(e.message, 'error'); }
    finally { sending = false; }
  }
  function onResendKey(e) {
    if (!resend) return;
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); sendResend(); }
    if (e.key === 'Escape' && !st.menu && !st.confirm) { e.preventDefault(); resend = null; }
  }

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
      if (r.key === rec.key || r.modifiedBy.length || r.method !== rec.method || r.url !== rec.url || r.name !== rec.name) continue;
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
    <button class="create" disabled={!!rec.protected}
      title={rec.protected ? `Protected (${rec.protected}): rules never change it` : 'Create a rule for this request'}
      onclick={e => openMenu(e, requestMenuItems(rec, {withCopy: false}), {minWidth: 250, alignRight: true})}>
      <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
      Create rule
      <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M2.5 4 5 6.5 7.5 4" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>
    </button>
    <button class="more" aria-label="More" title="More" onclick={e => openMenu(e, [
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
    {:else if tab === 'request' && resend}
      <div class="stack resend">
        <div class="rbar"><b>Edit &amp; resend</b><span class="dim">sent from ReqMod · rules don’t apply · the page won’t see the response</span></div>
        <details class="hdrs">
          <summary>Headers <span class="cnt">{resend.headers.length}</span></summary>
          <div class="hrows scroll"><HeaderRows bind:rows={resend.headers} /></div>
        </details>
        {#if resend.gql}
          <div class="gql fill">
            <div class="glabel">Query</div>
            <div class="gq"><CodeEditor bind:value={resend.query} /></div>
            <div class="glabel">Variables</div>
            <div class="gv"><CodeEditor bind:value={resend.vars} json /></div>
          </div>
        {:else}
          <div class="fill"><CodeEditor bind:value={resend.body} json /></div>
        {/if}
        <div class="rfoot">
          <span class="sp"></span>
          <button class="btn" onclick={() => (resend = null)}>Cancel <kbd>Esc</kbd></button>
          <button class="btn primary" onclick={sendResend} disabled={sending}>{sending ? 'Sending…' : 'Send'} <kbd class="k">Ctrl ↵</kbd></button>
        </div>
      </div>
    {:else if tab === 'request'}
      {@const gql = parseGraphql(data.postData)}
      {@const ogql = parseGraphql(data.originalPostData)}
      <div class="stack">
        <div class="rbar"><span class="sp"></span><button class="btn sm" onclick={startResend} title="Change this request and send it once, without creating a rule">↻ Edit &amp; resend</button></div>
        {#if gql}
          <div class="gql fill">
            <div class="glabel">Query</div>
            <div class="gq"><BodyView text={formatGraphql(gql.query)} original={ogql ? formatGraphql(ogql.query) : null} mime="text/plain" /></div>
            <div class="glabel">Variables</div>
            <div class="gv"><BodyView text={JSON.stringify(gql.variables, null, 2)} original={ogql ? JSON.stringify(ogql.variables, null, 2) : null} mime="application/json" emptyLabel="No variables" /></div>
          </div>
        {:else}
          <div class="fill"><BodyView text={data.postData} original={data.originalPostData ?? null} mime="application/json" emptyLabel="This request has no body." /></div>
        {/if}
        {#if data.postData}
          <details class="raw">
            <summary>Raw body</summary>
            <pre class="mono">{data.postData}</pre>
          </details>
        {/if}
      </div>
    {:else}
      <div class="headers scroll">
        <dl class="hgrid">
          {#each [['Response headers', data.detail.resHeaders, 'res'], ['Request headers', data.detail.reqHeaders, 'req']] as [title, h, side], i}
            {@const marks = data.detail.headerMarks?.[side] || {}}
            {@const rows = [...headerRows(h), ...Object.entries(data.detail.removedHeaders?.[side] || {})]}
            <div class="htitle" class:first={i === 0}>{title}<span class="cnt">{headerRows(h).length}</span></div>
            {#each rows as [k, v]}
              {@const m = marks[k.toLowerCase()]}
              <dt class:mk={m} class:rm={m === 'removed'} title={m ? `${m[0].toUpperCase()}${m.slice(1)} by a rule` : undefined}>{k}</dt>
              <dd class:rm={m === 'removed'}><span class="v">{v}</span></dd>
            {:else}<div class="none">None</div>{/each}
          {/each}
        </dl>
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
  .rbar { display: flex; align-items: center; gap: 10px; flex: none; font-size: 12px; }
  .rbar .dim { font-size: 11.5px; }
  .hdrs { flex: none; border: 1px solid var(--line); border-radius: 8px; background: var(--panel); }
  .hdrs summary { padding: 6px 10px; font-size: 11.5px; color: var(--mut); cursor: pointer; user-select: none; }
  .hrows { max-height: 220px; padding: 8px 10px; border-top: 1px solid var(--line); }
  .rfoot { display: flex; align-items: center; gap: 8px; flex: none; }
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
  .headers { padding: 0 2px 8px; }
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
