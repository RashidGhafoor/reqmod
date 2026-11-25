<script>
  import {st, R, collapsed} from '../lib/store.svelte.js';
  import {layout, range} from '../lib/virtual.js';
  import {statusClass, statusText, ms, bytes, clock, hostPath} from '../lib/fmt.js';
  import {editResponse} from '../lib/actions.js';
  import {call} from '../lib/api.js';
  import {toast} from '../lib/store.svelte.js';

  const ROW = 32, HEAD = 30;
  const FILTERS = [
    ['all', 'All', () => true],
    ['api', 'API', r => r.kind === 'api' || r.kind === 'graphql'],
    ['doc', 'Docs', r => r.kind === 'doc'],
    ['assets', 'Assets', r => ['js', 'css', 'media', 'other'].includes(r.kind)],
    ['errors', 'Errors', r => !!r.error || r.status >= 400],
    ['modified', 'Rule applied', r => r.modifiedBy.length > 0],
  ];
  const COUNTED = new Set(['errors', 'modified']);

  const COLS = [['method', 'Method'], ['name', 'Name'], ['status', 'Status'], ['duration', 'Time']];
  // Newest first by default, like a live log
  let sortKey = $state('startedAt');
  let sortDir = $state(-1);
  const isDefaultSort = $derived(sortKey === 'startedAt' && sortDir === -1);
  function sortBy(k) {
    if (sortKey === k) {
      if (sortDir === 1 || k === 'startedAt') sortDir = -sortDir;
      else { sortKey = 'startedAt'; sortDir = -1; }   // third click returns to newest-first
    } else { sortKey = k; sortDir = k === 'name' || k === 'method' ? 1 : -1; }
  }
  const cmp = (a, b) => {
    const x = a[sortKey] ?? -1, y = b[sortKey] ?? -1;
    return (typeof x === 'string' ? x.localeCompare(y) : x - y) * sortDir;
  };

  const textPred = $derived.by(() => {
    const q = st.text.trim().toLowerCase();
    if (!q) return () => true;
    return r => r.name.toLowerCase().includes(q) || r.url.toLowerCase().includes(q)
      || String(r.status).startsWith(q) || r.method.toLowerCase() === q;
  });

  const counts = $derived.by(() => {
    const c = Object.fromEntries(FILTERS.map(([k]) => [k, 0]));
    for (const r of R.list) {
      if (!textPred(r)) continue;
      for (const [k, , f] of FILTERS) if (f(r)) c[k]++;
    }
    return c;
  });

  const items = $derived.by(() => {
    const pred = FILTERS.find(f => f[0] === st.kind)[2];
    const byGroup = new Map();
    for (const r of R.list) {
      if (!pred(r) || !textPred(r)) continue;
      const g = r.group ?? 0;
      if (!byGroup.has(g)) byGroup.set(g, []);
      byGroup.get(g).push(r);
    }
    const out = [];
    for (const g of [...byGroup.keys()].sort((a, b) => b - a)) {
      const rows = byGroup.get(g);
      rows.sort(cmp);
      const meta = R.groups[g];
      out.push({head: true, g, meta, count: rows.length});
      const pageHost = meta ? hostPath(meta.url).host : null;
      if (!collapsed.has(g)) for (const r of rows) out.push({rec: r, pageHost});
    }
    return out;
  });

  const total = $derived.by(() => {
    let n = 0, size = 0;
    for (const it of items) if (!it.head) { n++; size += it.rec.size || 0; }
    return {n, size};
  });

  const offsets = $derived(layout(items, it => (it.head ? HEAD : ROW)));
  let scroller = $state();
  let scrollTop = $state(0);
  let viewport = $state(600);
  const win = $derived(range(offsets, scrollTop, viewport, 12));
  const visible = $derived(items.slice(win[0], win[1]).map((it, i) => ({it, top: offsets[win[0] + i]})));

  function select(key) { st.selectedKey = key; st.editor = null; }

  function move(delta) {
    const rows = items.map((it, i) => [it, i]).filter(([it]) => !it.head);
    if (!rows.length) return;
    let pos = rows.findIndex(([it]) => it.rec.key === st.selectedKey);
    pos = pos < 0 ? (delta > 0 ? 0 : rows.length - 1) : Math.min(rows.length - 1, Math.max(0, pos + delta));
    const [it, idx] = rows[pos];
    select(it.rec.key);
    const top = offsets[idx], bottom = offsets[idx + 1];
    if (top < scroller.scrollTop) scroller.scrollTop = top - HEAD;
    else if (bottom > scroller.scrollTop + viewport) scroller.scrollTop = bottom - viewport;
  }

  function onKey(e) {
    if (e.key === 'ArrowDown' || e.key === 'j') { e.preventDefault(); move(1); }
    else if (e.key === 'ArrowUp' || e.key === 'k') { e.preventDefault(); move(-1); }
    else if (e.key.toLowerCase() === 'e' && st.selectedKey) { e.preventDefault(); editResponse(st.selectedKey); }
  }

  function toggleGroup(g) { if (collapsed.has(g)) collapsed.delete(g); else collapsed.add(g); }

  const groupLabel = it => {
    if (!it.meta) return 'Before first page load';
    const {path} = hostPath(it.meta.url);
    return `${path.split('?')[0] || '/'} · ${clock(it.meta.at)}`;
  };
  const ruleName = id => st.rules.find(x => x.id === id)?.name ?? 'deleted rule';
</script>

<div class="bar">
  <div class="srow">
  <div class="search">
    <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="m11 11 3.5 3.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>
    <input id="filter" placeholder="Filter by name, URL, status or method" bind:value={st.text} onkeydown={e => { if (e.key === 'Escape') { st.text = ''; e.currentTarget.blur(); } if (e.key === 'ArrowDown') { e.preventDefault(); scroller.focus(); move(1); } }} />
    <kbd>/</kbd>
  </div>
  <button class="clear" onclick={() => call('clear').catch(e => toast(e.message, 'error'))} disabled={!R.list.length} title="Clear the request list (Ctrl+L)" aria-label="Clear request list">
    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.75 4.25h10.5M6.25 4.25V2.75h3.5v1.5M4 4.25l.6 8.4a1 1 0 0 0 1 .93h4.8a1 1 0 0 0 1-.93l.6-8.4" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>
    Clear
  </button>
  </div>
  <div class="chips">
    {#each FILTERS as [k, label]}
      <button class="chip" class:on={st.kind === k} class:modk={k === 'modified'} onclick={() => (st.kind = k)}>
        {label}{#if counts[k] && COUNTED.has(k)}<span class="n">{counts[k]}</span>{/if}
      </button>
    {/each}
  </div>
</div>

<div class="cols" role="row">
  {#each COLS as [k, label]}
    <button class="c c-{k}" class:sorted={sortKey === k} onclick={() => sortBy(k)} role="columnheader">
      {label}{#if sortKey === k && !isDefaultSort}<span class="arr">{sortDir > 0 ? '▲' : '▼'}</span>{/if}
    </button>
  {/each}
</div>

<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div class="list scroll" bind:this={scroller} bind:clientHeight={viewport} onscroll={() => (scrollTop = scroller.scrollTop)} tabindex="0" onkeydown={onKey} role="grid" aria-label="Requests">
  {#if items.length === 0}
    <div class="empty">
      {#if R.list.length === 0}
        {#if st.chrome.state === 'running' && !st.chrome.capturing}
          <h3>Chrome is open, not capturing yet</h3>
          <p>Log in or pass any human verification in that window first. Then connect to start seeing requests and applying rules.</p>
          <button class="btn primary big connectbig" onclick={() => call('capture', {on: true}).catch(e => toast(e.message, 'error'))}>Connect</button>
        {:else if st.chrome.state === 'running'}
          <h3>Waiting for traffic</h3>
          <p>Browse in the connected Chrome window and requests show up here, newest first.</p>
        {:else}
          <div class="logo"><img src="/icon.svg" alt="" width="40" height="40" /></div>
          <h3>Connect a browser to start</h3>
          <p>ReqMod opens a separate Chrome with its own profile. Your everyday Chrome isn’t touched, and logins in this one are kept until you reset it.</p>
          <button class="btn primary big" disabled={st.chrome.state === 'starting'} onclick={() => call('launch').catch(e => toast(e.message, 'error'))}>
            {#if st.chrome.state !== 'starting'}<svg class="ic" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="M3 2h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Zm-1 4v6a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V6H2Z"/><path fill="currentColor" d="M6 7v5l4.5-2.5z"/></svg>{/if}{st.chrome.state === 'starting' ? 'Starting Chrome…' : 'Launch Chrome'}
          </button>
        {/if}
      {:else}
        <h3>No matching requests</h3>
        <p>Try another filter.</p>
      {/if}
    </div>
  {:else}
    <div class="spacer" style:height="{offsets[offsets.length - 1]}px">
      {#each visible as {it, top} (it.head ? 'g' + it.g : it.rec.key)}
        {#if it.head}
          <button class="head" style:top="{top}px" onclick={() => toggleGroup(it.g)}>
            <span class="caret" class:shut={collapsed.has(it.g)}>▾</span>
            <span class="gl">{groupLabel(it)}</span>
            <span class="gc">{it.count} request{it.count === 1 ? "" : "s"}</span>
          </button>
        {:else}
          {@const r = it.rec}
          <div class="row" class:sel={st.selectedKey === r.key} class:failed={r.error || r.status >= 400}
               style:top="{top}px" role="row" aria-selected={st.selectedKey === r.key} title={`${r.method} ${r.url}`}
               tabindex="-1" onclick={() => select(r.key)} ondblclick={() => editResponse(r.key)} onkeydown={() => {}}>
            <span class="c c-method"><span class="mp meth-{r.method}">{r.method}</span></span>
            <span class="c c-name">
              <span class="nm">{r.name}</span>
              {#if it.pageHost && r.host !== it.pageHost}<span class="hp">{r.host}</span>{/if}
              {#if r.modifiedBy.length}
                <span class="rule" title="Changed by: {r.modifiedBy.map(ruleName).join(', ')}">✓ {r.modifiedBy.length === 1 ? ruleName(r.modifiedBy[0]) : `${r.modifiedBy.length} rules`}</span>
              {/if}
            </span>
            <span class="c c-status mono {statusClass(r)}">{statusText(r)}</span>
            <span class="c c-duration num">{ms(r.duration)}</span>
          </div>
        {/if}
      {/each}
    </div>
  {/if}
</div>

<div class="status">
  <span>{total.n} request{total.n === 1 ? "" : "s"}</span>{#if total.size}<span class="sep">·</span><span>{bytes(total.size)} transferred</span>{/if}
  {#if st.kind !== 'all' || st.text}<span class="sep">·</span><span>{R.list.length} total</span>{/if}
</div>

<style>
  .bar { padding: 9px 10px 8px; border-bottom: 1px solid var(--line); display: flex; flex-direction: column; gap: 8px; flex: none; }
  .srow { display: flex; gap: 6px; }
  .search { flex: 1; min-width: 0; display: flex; align-items: center; gap: 8px; height: 28px; padding: 0 8px 0 10px; border-radius: 6px; background: var(--raise); border: 1px solid var(--line); color: var(--dim); }
  .search:focus-within { border-color: var(--acc); }
  .search input { flex: 1; border: 0; background: none; outline: none; min-width: 0; font-size: 12.5px; color: var(--txt); }
  .clear { display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 10px; border-radius: 6px; border: 1px solid var(--line); background: var(--raise); color: var(--mut); font-size: 12px; flex: none; }
  .clear:hover:not(:disabled) { color: var(--bad); border-color: color-mix(in srgb, var(--bad) 45%, transparent); }
  .clear:disabled { opacity: 0.45; cursor: default; }
  .chips { display: flex; gap: 2px; flex-wrap: wrap; }
  .chip { display: inline-flex; align-items: center; gap: 5px; height: 22px; padding: 0 8px; border-radius: 5px; border: 0; background: none; color: var(--mut); font-size: 11.5px; }
  .chip:hover { background: var(--hover); color: var(--txt); }
  .chip .n { color: var(--dim); font-variant-numeric: tabular-nums; font-size: 10.5px; }
  .chip.on { background: var(--acc-soft); color: var(--txt); }
  .chip.modk.on { background: var(--mod-soft); color: var(--mod); }

  /* shared column grid for header + rows */
  .cols, .row { display: grid; grid-template-columns: 70px minmax(120px, 1fr) 64px 64px; }
  .cols { flex: none; height: 28px; padding: 0 6px; border-bottom: 1px solid var(--line); }
  .cols .c { border: 0; background: none; text-align: left; padding: 0 8px; font-size: 10.5px; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; color: var(--dim); white-space: nowrap; overflow: hidden; display: flex; align-items: center; gap: 4px; }
  .cols .c:hover, .cols .c.sorted { color: var(--mut); }
  .cols .c.c-duration { justify-content: flex-end; }
  .arr { font-size: 8px; }

  .list { flex: 1; min-height: 0; position: relative; outline: none; }
  .spacer { position: relative; }
  .head {
    position: absolute; left: 0; right: 0; height: 30px; display: flex; align-items: center; gap: 8px;
    padding: 0 14px; border: 0; background: none; color: var(--dim); font-size: 11px; text-align: left;
  }
  .head::after { content: ""; order: 2; flex: 1; height: 1px; background: var(--line); }
  .head:hover { color: var(--mut); }
  .caret { transition: transform 0.12s; width: 10px; order: 0; }
  .caret.shut { transform: rotate(-90deg); }
  .gl { order: 1; white-space: nowrap; font-weight: 600; color: var(--mut); }
  .gc { order: 3; font-variant-numeric: tabular-nums; white-space: nowrap; }

  .row { position: absolute; left: 6px; right: 6px; height: 30px; margin-top: 1px; align-items: center; cursor: default; font-size: 12.5px; border-radius: 6px; padding: 0 0; }
  .row:hover { background: var(--hover); }
  .row.sel { background: var(--sel); }
  .row.failed .nm { color: var(--bad); }
  .row .c { padding: 0 8px; white-space: nowrap; overflow: hidden; height: 100%; display: flex; align-items: center; }
  .mp {
    font: 600 10px var(--mono); letter-spacing: 0.02em; padding: 2px 6px; border-radius: 4px;
    background: color-mix(in srgb, currentColor 14%, transparent);
  }
  .c-name { gap: 8px; min-width: 0; }
  .nm { overflow: hidden; text-overflow: ellipsis; flex: 0 1 auto; }
  .hp { color: var(--dim); font-size: 11px; overflow: hidden; text-overflow: ellipsis; flex: 0 1 auto; min-width: 0; }
  .rule {
    margin-left: auto; flex: 0 1 auto; min-width: 0; max-width: 55%; overflow: hidden; text-overflow: ellipsis;
    font-size: 10.5px; font-weight: 600; padding: 2px 7px; border-radius: 4px; background: var(--mod-soft); color: var(--mod);
  }
  .c-status { font-size: 11.5px; font-weight: 600; }
  .num { justify-content: flex-end; color: var(--mut); font-variant-numeric: tabular-nums; font-size: 11.5px; }

  .logo { margin-bottom: 6px; opacity: 0.9; }
  .big { height: 36px; padding: 0 18px 0 15px; margin-top: 12px; font-size: 13px; font-weight: 600; line-height: 1; gap: 8px; }
  .big :global(.ic) { flex: none; display: block; }
  .connectbig { background: var(--ok); border-color: var(--ok); color: #0b2418; }
  .status { flex: none; display: flex; gap: 6px; align-items: center; height: 26px; padding: 0 14px; border-top: 1px solid var(--line); font-size: 11px; color: var(--dim); }
  .sep { color: var(--dim); }
</style>
