<script>
  import {st, byKey, R, toast} from '../lib/store.svelte.js';
  import {loadDetail, editResponse, preset} from '../lib/actions.js';
  import {statusClass, statusText, ms, bytes, KIND_LABEL} from '../lib/fmt.js';
  import BodyView from './BodyView.svelte';

  let tab = $state('response');
  let data = $state(null);
  let loading = $state(false);
  let error = $state(null);

  // re-read the summary whenever the list updates (status, timing, modified)
  const rec = $derived(R.list && st.selectedKey ? byKey(st.selectedKey) : null);
  const ruleNames = $derived(rec ? rec.modifiedBy.map(id => st.rules.find(r => r.id === id)?.name || 'deleted rule') : []);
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

  $effect(() => { if (tab === 'diff' && !data?.original) tab = 'response'; });

  const headerRows = h => Object.entries(h || {}).sort(([a], [b]) => a.localeCompare(b));

  function curl() {
    const d = data.detail;
    const parts = [`curl '${d.url.replace(/'/g, "'\\''")}'`];
    if (d.method !== 'GET') parts.push(`-X ${d.method}`);
    for (const [k, v] of headerRows(d.reqHeaders)) parts.push(`-H '${k}: ${String(v).replace(/'/g, "'\\''")}'`);
    if (data.postData) parts.push(`--data-raw '${data.postData.replace(/'/g, "'\\''")}'`);
    navigator.clipboard.writeText(parts.join(' \\\n  '));
    toast('Copied as cURL');
  }
</script>

{#if !rec}
  <div class="empty">
    <h3>Select a request</h3>
    <p>Pick any request on the left to see its headers and body. Press <kbd>E</kbd> or double-click to change its response.</p>
  </div>
{:else}
  <div class="hd">
    <div class="t">
      <span class="name">{rec.name}</span>
      {#if rec.modifiedBy.length}<span class="mtag">● modified by {ruleNames.join(', ')}</span>{/if}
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
      <button class:on={tab === 'response'} onclick={() => (tab = 'response')}>Response</button>
      <button class:on={tab === 'request'} onclick={() => (tab = 'request')}>Request</button>
      <button class:on={tab === 'headers'} onclick={() => (tab = 'headers')}>Headers</button>
      {#if data?.original}<button class:on={tab === 'diff'} onclick={() => (tab = 'diff')}>Diff vs real</button>{/if}
    </div>
    <span class="sp"></span>
    <button class="btn ghost sm" onclick={curl} disabled={!data}>Copy cURL</button>
  </div>

  <div class="actions">
    <button class="btn primary" disabled={!!rec.protected} title={rec.protected ? "Protected traffic: rules never change it" : undefined} onclick={() => editResponse(rec.key)}>
      <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true"><path d="M11.5 2.5l2 2L6 12H4v-2z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>
      {rec.modifiedBy.length === 1 ? 'Edit rule' : 'Edit response'} <kbd class="k">E</kbd>
    </button>
    <span class="div"></span>
    <button class="btn" disabled={!!rec.protected} onclick={() => preset('fail', rec.key)} title="Always answer with HTTP 500">Fail · 500</button>
    <button class="btn" disabled={!!rec.protected} onclick={() => preset('delay', rec.key)} title="Hold the request for 3 seconds">Delay · 3 s</button>
    <button class="btn" disabled={!!rec.protected} onclick={() => preset('empty', rec.key)} title="Answer with empty data">Empty data</button>
    <button class="btn" disabled={!!rec.protected} onclick={() => preset('block', rec.key)} title="Fail the request in the browser">Block</button>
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
        <BodyView text={data.body} base64={data.base64} mime={rec.mime} emptyLabel={rec.error ? 'The request failed, so there is no body.' : 'This response has no body.'} />
      {/if}
    {:else if tab === 'request'}
      <BodyView text={data.postData} mime="application/json" emptyLabel="This request has no body." />
    {:else if tab === 'diff'}
      <BodyView text={data.body} base64={data.base64} mime={rec.mime} original={data.original} />
    {:else}
      <div class="headers scroll">
        <dl class="hgrid">
          {#each [['Response headers', data.detail.resHeaders], ['Request headers', data.detail.reqHeaders]] as [title, h], i}
            <div class="htitle" class:first={i === 0}>{title}<span class="cnt">{headerRows(h).length}</span></div>
            {#each headerRows(h) as [k, v]}<dt>{k}</dt><dd>{v}</dd>{:else}<div class="none">None</div>{/each}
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
  .mtag { font-size: 11.5px; color: var(--mod); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .url { margin-top: 4px; font-size: 11.5px; color: var(--mut); word-break: break-all; display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .facts { display: flex; flex-wrap: wrap; gap: 4px 16px; margin-top: 9px; font-size: 12px; color: var(--mut); }
  .facts b { font-weight: 550; color: var(--txt); }
  .facts b.ok { color: var(--ok); } .facts b.bad { color: var(--bad); } .facts b.warn { color: var(--warn); }
  .toolbar { display: flex; align-items: center; padding: 10px 18px 0; flex: none; }
  .sp { flex: 1; }
  .seg { display: inline-flex; background: var(--raise); border: 1px solid var(--line); border-radius: 8px; padding: 2px; }
  .seg button { border: 0; background: none; padding: 4px 12px; border-radius: 6px; font-size: 12px; color: var(--mut); }
  .seg button:hover { color: var(--txt); }
  .seg button.on { background: var(--hover); color: var(--txt); box-shadow: 0 0 0 1px var(--line-strong); }
  .actions { display: flex; align-items: center; gap: 6px; padding: 10px 18px; flex-wrap: wrap; flex: none; }
  .actions .k { margin-left: 2px; background: transparent; border-color: color-mix(in srgb, var(--acc-ink) 35%, transparent); color: var(--acc-ink); }
  .div { width: 1px; height: 18px; background: var(--line); margin: 0 4px; }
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
  dd { margin: 0; color: var(--txt); overflow-wrap: anywhere; }
  .none { grid-column: 1 / -1; padding: 5px 0; color: var(--dim); font-family: var(--font); }
</style>
