<script>
  // One control for the running session: a live dot, the site the list shows,
  // and one menu for switching sites, opening saved URLs and browser actions.
  import {st, R} from '../lib/store.svelte.js';
  import {openMenu, statusMenuItems} from '../lib/menus.js';
  let {onReset} = $props();

  // sites = hosts of page loads, newest first, with request counts
  const sites = $derived.by(() => {
    const counts = new Map();
    for (const r of R.list) if (r.groupHost && !r.saved) counts.set(r.groupHost, (counts.get(r.groupHost) || 0) + 1);
    const latest = new Map();
    for (const g of Object.values(R.groups)) if (g.host) latest.set(g.host, Math.max(latest.get(g.host) || 0, g.id));
    return [...latest].sort((a, b) => b[1] - a[1]).map(([host]) => ({host, n: counts.get(host) || 0}));
  });

  // Show the site of the latest page load; a site picked in the menu stays
  // until a page loads somewhere new.
  let seenGroup = 0;
  $effect(() => {
    let newest = null;
    for (const g of Object.values(R.groups)) if (g.host && (!newest || g.id > newest.id)) newest = g;
    if (!newest) { st.focus = null; return; }
    if (newest.id !== seenGroup) {
      if (newest.host !== st.focus || !seenGroup) st.focus = newest.host;
      seenGroup = newest.id;
    }
    if (!sites.some(s => s.host === st.focus)) st.focus = newest.host;
  });

  function open(e) {
    openMenu(e, [
      ...(sites.length > 1 ? [
        {heading: 'Show traffic from'},
        ...sites.map(s => ({label: s.host, hint: String(s.n), dot: st.focus === s.host, run: () => { st.focus = s.host; }})),
        {sep: true},
      ] : []),
      ...statusMenuItems(onReset),
    ], {minWidth: 280});
  }
</script>

<button class="pill" class:idle={!st.focus} onclick={open} title="Capturing this site">
  <span class="live" aria-hidden="true"></span>
  <span class="site">{st.focus || 'Waiting for a page…'}</span>
  {#if sites.length > 1}<span class="more">+{sites.length - 1}</span>{/if}
  <svg class="car" width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M2.5 4 5 6.5 7.5 4" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>
</button>

<style>
  .pill {
    display: inline-flex; align-items: center; gap: 9px; height: 32px; max-width: 320px; min-width: 0;
    padding: 0 12px 0 12px; border-radius: 999px; border: 1px solid var(--line); background: var(--raise);
    font-size: 12.5px; transition: background 0.15s, border-color 0.15s;
  }
  .pill:hover { background: var(--hover); border-color: var(--line-strong); }
  .live { position: relative; width: 8px; height: 8px; border-radius: 50%; background: var(--ok); flex: none; }
  .live::after {
    content: ""; position: absolute; inset: -4px; border-radius: 50%; border: 2px solid var(--ok);
    opacity: 0; animation: ping 2.4s ease-out infinite;
  }
  @keyframes ping { 0% { transform: scale(0.5); opacity: 0.55; } 70%, 100% { transform: scale(1.25); opacity: 0; } }
  @media (prefers-reduced-motion: reduce) { .live::after { animation: none; } }
  .site { font-weight: 600; color: var(--txt); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .idle .site { font-weight: 500; color: var(--mut); }
  .more { font-size: 10.5px; color: var(--mut); background: var(--panel); padding: 1px 6px; border-radius: 999px; }
  .car { color: var(--dim); flex: none; transition: transform 0.15s; }
  .pill:hover .car { color: var(--mut); }
</style>
