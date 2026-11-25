<script>
  import {st, R, collapsed} from '../lib/store.svelte.js';
  import {layout, range} from '../lib/virtual.js';
  import {statusClass, statusText, ms, bytes, clock, hostPath, KIND_LABEL} from '../lib/fmt.js';
  import {editResponse} from '../lib/actions.js';

  const ROW = 32, HEAD = 30;
  const FILTERS = [
    ['all', 'All', () => true],
    ['api', 'Fetch/XHR', r => r.kind === 'api' || r.kind === 'graphql'],
    ['graphql', 'GraphQL', r => r.kind === 'graphql'],
    ['doc', 'Doc', r => r.kind === 'doc'],
    ['js', 'JS', r => r.kind === 'js'],
    ['css', 'CSS', r => r.kind === 'css'],
    ['media', 'Img/Media', r => r.kind === 'media'],
    ['errors', 'Errors', r => !!r.error || r.status >= 400],
    ['modified', 'Modified', r => r.modifiedBy.length > 0],
  ];

  // DevTools-style columns; Name flexes, the rest are fixed
  const COLS = [
    ['method', 'Method'], ['name', 'Name'], ['status', 'Status'], ['size', 'Size'], ['duration', 'Time'],
  ];
  let sortKey = $state('startedAt');
  let sortDir = $state(1);
  function sortBy(k) {
    if (sortKey === k) sortDir = -sortDir; else { sortKey = k; sortDir = k === 'startedAt' ? 1 : -1; }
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
      if (sortKey !== 'startedAt' || sortDir !== 1) rows.sort(cmp);
      const meta = R.groups[g];
      let start = meta?.at ?? Infinity;
      for (const r of rows) start = Math.min(start, r.startedAt);
      let end = start + 1;
      for (const r of rows) end = Math.max(end, r.startedAt + (r.duration ?? 0));
      out.push({head: true, g, meta, count: rows.length});
      if (!collapsed.has(g)) {
        let i = 0;
        for (const r of rows) out.push({rec: r, start, span: Math.max(end - start, 300), odd: i++ % 2 === 1});
      }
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
  const typeLabel = r => (r.kind === 'graphql' ? 'graphql' : r.kind === 'api' ? (r.type === 'XHR' ? 'xhr' : 'fetch') : KIND_LABEL[r.kind].toLowerCase());
</script>

<div class="bar">
  <div class="search">
    <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="m11 11 3.5 3.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>
    <input id="filter" placeholder="Filter by name, URL, status or method" bind:value={st.text} onkeydown={e => { if (e.key === 'Escape') { st.text = ''; e.currentTarget.blur(); } if (e.key === 'ArrowDown') { e.preventDefault(); scroller.focus(); move(1); } }} />
    <kbd>/</kbd>
  </div>
  <div class="chips">
    {#each FILTERS as [k, label]}
      <button class="chip" class:on={st.kind === k} class:modk={k === 'modified'} onclick={() => (st.kind = k)}>
        {label}{#if counts[k] && k !== 'all'}<span class="n">{counts[k]}</span>{/if}
      </button>
    {/each}
  </div>
</div>

<div class="cols" role="row">
  {#each COLS as [k, label]}
    <button class="c c-{k}" class:sorted={sortKey === k} onclick={() => sortBy(k)} role="columnheader">
      {label}{#if sortKey === k && !(k === 'startedAt' && sortDir === 1)}<span class="arr">{sortDir > 0 ? '▲' : '▼'}</span>{/if}
    </button>
  {/each}
</div>

<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div class="list scroll" bind:this={scroller} bind:clientHeight={viewport} onscroll={() => (scrollTop = scroller.scrollTop)} tabindex="0" onkeydown={onKey} role="grid" aria-label="Requests">
  {#if items.length === 0}
    <div class="empty">
      {#if R.list.length === 0}
        <h3>{st.chrome.state === 'running' ? 'Waiting for traffic' : 'Chrome isn’t running'}</h3>
        <p>{st.chrome.state === 'running' ? 'Browse in the launched Chrome window and requests show up here.' : 'Launch Chrome from the top bar to start capturing.'}</p>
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
               style:top="{top}px" role="row" aria-selected={st.selectedKey === r.key}
               tabindex="-1" onclick={() => select(r.key)} ondblclick={() => editResponse(r.key)} onkeydown={() => {}}>
            <span class="c c-method"><span class="mp meth-{r.method}">{r.method}</span></span>
            <span class="c c-name" title={r.url}>
              <span class="nm">{r.name}</span>
              {#if r.modifiedBy.length}<span class="mtag">modified</span>{/if}
              <span class="tp">{typeLabel(r)}</span>
              <span class="hp">{r.host}</span>
            </span>
            <span class="c c-status mono {statusClass(r)}"><span class="sd"></span>{statusText(r)}</span>
            <span class="c c-size num">{r.fromCache ? 'cache' : bytes(r.size)}</span>
            <span class="c c-duration">
              <span class="num t">{ms(r.duration)}</span>
              <span class="wf"><i class:m={r.modifiedBy.length} class:e={r.error || r.status >= 500}
                style:left="{Math.min(96, ((r.startedAt - it.start) / it.span) * 100)}%"
                style:width="{Math.max(4, ((r.duration ?? 0) / it.span) * 100)}%"></i></span>
            </span>
          </div>
        {/if}
      {/each}
    </div>
  {/if}
</div>

<div class="status">
  <span>{total.n} request{total.n === 1 ? "" : "s"}</span><span class="sep">·</span><span>{bytes(total.size)} transferred</span>
  {#if st.kind !== 'all' || st.text}<span class="sep">·</span><span>{R.list.length} total</span>{/if}
</div>

<style>
  .bar { padding: 9px 10px 8px; border-bottom: 1px solid var(--line); display: flex; flex-direction: column; gap: 8px; flex: none; }
  .search { display: flex; align-items: center; gap: 8px; height: 28px; padding: 0 8px 0 10px; border-radius: 6px; background: var(--raise); border: 1px solid var(--line); color: var(--dim); }
  .search:focus-within { border-color: var(--acc); }
  .search input { flex: 1; border: 0; background: none; outline: none; min-width: 0; font-size: 12.5px; color: var(--txt); }
  .chips { display: flex; gap: 2px; flex-wrap: wrap; }
  .chip { display: inline-flex; align-items: center; gap: 5px; height: 22px; padding: 0 8px; border-radius: 5px; border: 0; background: none; color: var(--mut); font-size: 11.5px; }
  .chip:hover { background: var(--hover); color: var(--txt); }
  .chip .n { color: var(--dim); font-variant-numeric: tabular-nums; font-size: 10.5px; }
  .chip.on { background: var(--acc-soft); color: var(--txt); }
  .chip.modk.on { background: var(--mod-soft); color: var(--mod); }

  /* shared column grid for header + rows */
  .cols, .row { display: grid; grid-template-columns: 70px minmax(120px, 1fr) 62px 62px 96px; }
  .cols { flex: none; height: 28px; padding: 0 6px; border-bottom: 1px solid var(--line); }
  .cols .c { border: 0; background: none; text-align: left; padding: 0 8px; font-size: 10.5px; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; color: var(--dim); white-space: nowrap; overflow: hidden; display: flex; align-items: center; gap: 4px; }
  .cols .c:hover, .cols .c.sorted { color: var(--mut); }
  .cols .c.c-size, .cols .c.c-duration { justify-content: flex-end; }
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
  .row.sel { background: var(--sel); box-shadow: inset 2px 0 var(--acc); }
  .row.failed .nm { color: var(--bad); }
  .row .c { padding: 0 8px; white-space: nowrap; overflow: hidden; height: 100%; display: flex; align-items: center; }
  .mp {
    font: 600 10px var(--mono); letter-spacing: 0.02em; padding: 2px 6px; border-radius: 4px;
    background: color-mix(in srgb, currentColor 14%, transparent);
  }
  .c-name { gap: 7px; min-width: 0; }
  .nm { overflow: hidden; text-overflow: ellipsis; flex: 0 1 auto; }
  .mtag { font-size: 10px; padding: 1px 6px; border-radius: 4px; background: var(--mod-soft); color: var(--mod); flex: none; }
  .tp { font-size: 10.5px; color: var(--dim); flex: none; }
  .hp { color: var(--dim); font-size: 11px; overflow: hidden; text-overflow: ellipsis; flex: 1 1 0; min-width: 0; text-align: right; opacity: 0.8; }
  .c-status { gap: 6px; font-size: 11.5px; font-weight: 600; }
  .sd { width: 6px; height: 6px; border-radius: 50%; background: currentColor; flex: none; }
  .num { justify-content: flex-end; color: var(--mut); font-variant-numeric: tabular-nums; font-size: 11.5px; }
  .row .c.c-duration { flex-direction: column; align-items: stretch; justify-content: center; gap: 4px; }
  .c-duration .t { display: block; text-align: right; line-height: 1; }
  .wf { position: relative; height: 3px; border-radius: 2px; background: var(--line); overflow: hidden; }
  .wf i { position: absolute; top: 0; height: 3px; border-radius: 2px; background: var(--acc); }
  .wf i.m { background: var(--mod); }
  .wf i.e { background: var(--bad); }

  .status { flex: none; display: flex; gap: 6px; align-items: center; height: 26px; padding: 0 14px; border-top: 1px solid var(--line); font-size: 11px; color: var(--dim); }
  .sep { color: var(--dim); }
</style>
