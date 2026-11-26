<script>
  // Which site's traffic the list shows: one at a time. Follows the site you
  // browse to until you pick one yourself.
  import {st, R} from '../lib/store.svelte.js';
  import {openMenu} from '../lib/menus.js';

  // sites = hosts of page loads, newest first, with request counts
  const sites = $derived.by(() => {
    const counts = new Map();
    for (const r of R.list) if (r.groupHost) counts.set(r.groupHost, (counts.get(r.groupHost) || 0) + 1);
    const latest = new Map();
    for (const g of Object.values(R.groups)) if (g.host) latest.set(g.host, Math.max(latest.get(g.host) || 0, g.id));
    return [...latest].sort((a, b) => b[1] - a[1]).map(([host]) => ({host, n: counts.get(host) || 0}));
  });

  $effect(() => {
    const newest = sites[0]?.host ?? null;
    if (!newest) { st.focus = null; return; }
    if (st.followLatest || !sites.some(s => s.host === st.focus)) st.focus = newest;
  });

  function open(e) {
    openMenu(e, [
      {heading: 'Show traffic from'},
      ...(sites.length ? sites.map(s => ({label: s.host, hint: String(s.n), dot: st.focus === s.host,
        run: () => { st.focus = s.host; st.followLatest = false; }}))
        : [{note: 'Sites appear here as you browse'}]),
      {sep: true},
      {label: 'Switch automatically when I browse to another site', hint: st.followLatest ? 'On' : 'Off', run: () => { st.followLatest = !st.followLatest; }},
    ], {minWidth: 280});
  }
</script>

<button class="site" onclick={open} disabled={!sites.length} title={sites.length ? 'Choose which site’s traffic to show' : 'Sites appear here as you browse'}>
  <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M2 8h12M8 2c2 2 2 10 0 12M8 2c-2 2-2 10 0 12" fill="none" stroke="currentColor" stroke-width="1.2"/></svg>
  <b>{st.focus || 'No site yet'}</b>
  {#if sites.length > 1}<span class="n">+{sites.length - 1}</span>{/if}
  <span class="car">▾</span>
</button>

<style>
  .site { display: inline-flex; align-items: center; gap: 7px; height: 32px; padding: 0 10px; border-radius: 8px; border: 1px solid var(--line); background: var(--raise); color: var(--mut); font-size: 12.5px; min-width: 0; max-width: 280px; }
  .site:hover:not(:disabled) { border-color: var(--line-strong); background: var(--hover); }
  .site:disabled { opacity: 0.6; cursor: default; }
  b { color: var(--txt); font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .n { font-size: 10.5px; color: var(--dim); background: var(--panel); padding: 0 5px; border-radius: 4px; }
  .car { color: var(--dim); font-size: 10px; }
</style>
