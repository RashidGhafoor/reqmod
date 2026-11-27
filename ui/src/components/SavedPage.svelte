<script>
  import {st, toast} from '../lib/store.svelte.js';
  import {call} from '../lib/api.js';
  import {openMenu} from '../lib/menus.js';
  import {hostPath} from '../lib/fmt.js';

  let q = $state('');
  let renaming = $state(null);   // {id, name}
  const shown = $derived(st.saved.filter(s => !q || `${s.name} ${s.url} ${s.method}`.toLowerCase().includes(q.toLowerCase())));
  const when = t => new Date(t).toLocaleString(undefined, {month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'});

  async function open(s) {
    try {
      st.savedSel = s.id;
      st.selectedKey = await call('openSaved', {id: s.id});
    } catch (e) { toast(e.message, 'error'); }
  }
  async function rename() {
    const r = renaming;
    renaming = null;
    if (r && r.name.trim()) await call('renameSaved', {id: r.id, name: r.name}).catch(e => toast(e.message, 'error'));
  }
  function del(s) {
    st.confirm = {title: `Delete “${s.name}”?`, body: 'It’s removed from Saved. Requests in Traffic stay.', okLabel: 'Delete', danger: true,
      run: () => call('deleteSaved', {id: s.id}).then(() => { if (st.savedSel === s.id) { st.savedSel = null; st.selectedKey = null; } })};
  }
  const rowMenu = (e, s) => openMenu(e, [
    {label: 'Rename', run: () => { renaming = {id: s.id, name: s.name}; }},
    {sep: true},
    {label: 'Delete', danger: true, run: () => del(s)},
  ], {minWidth: 150, alignRight: true});
  const focusEl = el => { el.focus(); el.select(); };
</script>

<div class="head"><h2>Saved</h2></div>
{#if st.saved.length}
  <div class="search">
    <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="m11 11 3.5 3.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>
    <input placeholder="Search saved requests" bind:value={q} />
  </div>
{/if}
<div class="list scroll">
  {#each shown as s (s.id)}
    {@const hp = hostPath(s.url)}
    <div class="r" class:sel={st.savedSel === s.id} role="button" tabindex="0"
         onclick={() => open(s)} onkeydown={e => { if (e.key === 'Enter' && !renaming) open(s); }}
         oncontextmenu={e => { e.preventDefault(); rowMenu(e, s); }}>
      <div class="info">
        {#if renaming?.id === s.id}
          <input class="rn" use:focusEl bind:value={renaming.name} onclick={e => e.stopPropagation()}
                 onkeydown={e => { e.stopPropagation(); if (e.key === 'Enter') rename(); if (e.key === 'Escape') renaming = null; }} onblur={rename} />
        {:else}
          <div class="nm">{s.name}</div>
        {/if}
        <div class="line">
          <span class="mp meth-{s.method}">{s.method}</span>
          <span class="tg mono">{hp.host}{hp.path}</span>
        </div>
      </div>
      <span class="when">{when(s.savedAt)}</span>
      <button class="more" aria-label="More for {s.name}" onclick={e => { e.stopPropagation(); rowMenu(e, s); }}>⋯</button>
    </div>
  {:else}
    <div class="empty">
      <h3>{q ? 'No matches' : 'Nothing saved yet'}</h3>
      <p>{q ? 'Try another search.' : 'Right-click a request in Traffic and pick Save request. Saved requests stay after you clear the list or restart.'}</p>
    </div>
  {/each}
</div>

<style>
  .head { display: flex; align-items: center; gap: 8px; padding: 12px 14px 10px; flex: none; }
  h2 { margin: 0; font-size: 15px; }
  .search { display: flex; align-items: center; gap: 8px; height: 30px; margin: 0 14px 8px; padding: 0 10px; border-radius: 7px; background: var(--raise); border: 1px solid var(--line); color: var(--dim); flex: none; }
  .search:focus-within { border-color: var(--acc); }
  .search input { flex: 1; border: 0; background: none; outline: none; color: var(--txt); font-size: 12.5px; min-width: 0; }
  .list { flex: 1; min-height: 0; padding-bottom: 12px; }
  .r { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; gap: 12px; align-items: center; margin: 1px 8px; padding: 9px 8px; border-radius: 8px; cursor: default; }
  .r:hover { background: var(--hover); }
  .r.sel { background: var(--sel); }
  .nm { font-weight: 600; font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .rn { width: 100%; font: 600 13px inherit; color: var(--txt); background: var(--raise); border: 1px solid var(--acc); border-radius: 5px; padding: 1px 6px; margin-left: -7px; outline: none; }
  .line { display: flex; align-items: center; gap: 7px; margin-top: 3px; min-width: 0; font-size: 11.5px; white-space: nowrap; }
  .mp { font: 600 9.5px var(--mono); padding: 1px 5px; border-radius: 4px; background: color-mix(in srgb, currentColor 14%, transparent); color: var(--mut); flex: none; }
  .tg { color: var(--mut); overflow: hidden; text-overflow: ellipsis; min-width: 0; }
  .when { font-size: 11px; color: var(--dim); white-space: nowrap; }
  .more { width: 26px; height: 26px; border: 0; border-radius: 6px; background: none; color: var(--dim); font-size: 15px; }
  .more:hover { background: var(--raise); color: var(--txt); }
</style>
