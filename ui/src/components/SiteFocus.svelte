<script>
  // "Showing <site> ▾": filters the list by the page a request came from.
  import {st, R} from '../lib/store.svelte.js';
  import {openMenu} from '../lib/menus.js';

  const sites = $derived.by(() => {
    const counts = new Map();
    for (const r of R.list) if (r.groupHost) counts.set(r.groupHost, (counts.get(r.groupHost) || 0) + 1);
    return [...counts].sort((a, b) => b[1] - a[1]);
  });
  // A focused site that has disappeared (e.g. after Clear) falls back to all sites
  $effect(() => { if (st.focus && !sites.some(([h]) => h === st.focus)) st.focus = null; });

  function open(e) {
    openMenu(e, [
      {label: 'All sites', hint: String(R.list.length), dot: st.focus === null, run: () => (st.focus = null)},
      {sep: true},
      ...(sites.length ? sites.map(([h, n]) => ({label: h, hint: String(n), dot: st.focus === h, run: () => (st.focus = h)}))
        : [{note: 'Sites appear here as you browse'}]),
    ], {minWidth: 260});
  }
</script>

<div class="focus" class:on={st.focus}>
  <button class="main" onclick={open} title="Show requests from one site's pages">
    <span class="lbl">Showing</span><b>{st.focus || 'All sites'}</b><span class="car">▾</span>
  </button>
  {#if st.focus}<button class="x" title="Show all sites" aria-label="Show all sites" onclick={() => (st.focus = null)}>✕</button>{/if}
</div>

<style>
  .focus { justify-self: center; display: flex; align-items: center; height: 32px; border-radius: 8px; background: var(--raise); border: 1px solid var(--line); max-width: 100%; min-width: 0; }
  .focus.on { border-color: color-mix(in srgb, var(--acc) 45%, transparent); background: var(--acc-soft); }
  .main { display: flex; align-items: center; gap: 7px; height: 100%; padding: 0 10px 0 12px; border: 0; background: none; min-width: 0; font-size: 12.5px; }
  .lbl { color: var(--mut); }
  b { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .car { color: var(--dim); font-size: 10px; }
  .x { border: 0; background: none; color: var(--mut); padding: 0 10px 0 2px; height: 100%; font-size: 11px; }
  .x:hover { color: var(--txt); }
</style>
