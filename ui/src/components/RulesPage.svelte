<script>
  import {st, toast} from '../lib/store.svelte.js';
  import {call} from '../lib/api.js';
  import {run, toggleRule, editRule} from '../lib/actions.js';
  import {openMenu} from '../lib/menus.js';
  import {ruleSentence, newId, blankRule, displayName, overlaps, ruleTypes} from '../lib/rules.js';
  import {R} from '../lib/store.svelte.js';
  // What the rule targets: GraphQL operation, else path, else URL pattern
  const where = r => r.match?.pathContains || (r.match?.urlRegex ? `/${r.match.urlRegex}/` : '') || 'any path';
  import {isCatchAll} from '$shared/match.js';

  let q = $state('');
  let fileInput;

  const overlapMap = $derived(overlaps(st.rules, R.list));
  const nameOf = id => { const r = st.rules.find(x => x.id === id); return r ? displayName(r) : 'a rule'; };

  const groups = $derived.by(() => {
    const needle = q.trim().toLowerCase();
    const hit = r => !needle || r.name.toLowerCase().includes(needle) || displayName(r).toLowerCase().includes(needle) || ruleSentence(r).toLowerCase().includes(needle);
    const by = new Map();
    for (const r of st.rules) {
      if (!hit(r)) continue;
      const g = r.match?.host || '';
      if (!by.has(g)) by.set(g, []);
      by.get(g).push(r);
    }
    // sites first (alphabetical), "All sites" last
    return [...by].sort(([a], [b]) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b)));
  });

  const newRule = () => { st.editor = {rule: blankRule(), isNew: true, source: null, focus: null}; };

  function duplicate(r) {
    run('saveRule', {rule: {...$state.snapshot(r), id: newId(), name: `${r.name} copy`, hits: 0, lastHitAt: undefined, enabled: false}}).catch(() => {});
  }
  function del(r) {
    st.confirm = {title: `Delete “${r.name}”?`, body: 'The rule stops applying immediately.', okLabel: 'Delete rule', danger: true,
      run: () => { if (st.editor?.rule.id === r.id) st.editor = null; return run('deleteRule', {id: r.id}); }};
  }
  async function exportRules() {
    const rules = await call('exportRules');
    const blob = new Blob([JSON.stringify({app: 'reqmod', version: 1, rules}, null, 2)], {type: 'application/json'});
    const a = Object.assign(document.createElement('a'), {href: URL.createObjectURL(blob), download: `reqmod-rules-${new Date().toISOString().slice(0, 10)}.json`});
    a.click();
    URL.revokeObjectURL(a.href);
  }
  async function importRules(e) {
    const f = e.currentTarget.files[0];
    e.currentTarget.value = '';
    if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      const before = st.rules.length;
      const total = await call('importRules', {rules: Array.isArray(data) ? data : data.rules});
      toast(`Imported ${total - before} rule${total - before === 1 ? '' : 's'}`);
    } catch (err) {
      toast(err instanceof SyntaxError ? 'That file is not valid JSON' : err.message, 'error');
    }
  }
  const rowMenu = (e, r) => openMenu(e, [
    {label: 'Edit', run: () => editRule(r)},
    {label: 'Duplicate', run: () => duplicate(r)},
    {sep: true},
    {label: 'Delete', danger: true, run: () => del(r)},
  ], {minWidth: 160, alignRight: true});
</script>

<div class="head">
  <h2>Rules</h2>
  {#if st.settings.rulesPaused}<span class="paused">All paused</span>{/if}
  <span class="sp"></span>
  <button class="btn" onclick={e => openMenu(e, [
    {label: 'Import rules…', run: () => fileInput.click()},
    {label: 'Export rules', disabled: !st.rules.length, run: exportRules},
  ], {minWidth: 180, alignRight: true})}>Import / Export ▾</button>
  <button class="btn primary" onclick={newRule}>+ New rule</button>
  <input type="file" accept="application/json,.json" hidden bind:this={fileInput} onchange={importRules} />
</div>
<div class="search">
  <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="m11 11 3.5 3.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>
  <input placeholder="Search rules" bind:value={q} />
</div>

<div class="list scroll">
  {#each groups as [host, rules] (host)}
    <div class="sec">{host || 'All sites'}</div>
    {#each rules as r (r.id)}
      {@const catchAll = isCatchAll(r)}
      <div class="r" class:off={!r.enabled} class:sel={st.editor?.rule.id === r.id} role="button" tabindex="0"
           onclick={() => editRule(r)} onkeydown={e => { if (e.key === 'Enter') editRule(r); }}>
        <button class="switch" class:on={r.enabled} onclick={e => { e.stopPropagation(); toggleRule(r); }} aria-label="{r.enabled ? 'Turn off' : 'Turn on'} {r.name}"></button>
        <div class="info" title={ruleSentence(r)}>
          <div class="nm">{displayName(r)}</div>
          <div class="line">
            {#if catchAll}
              <span class="tg warn">Every request</span>
            {:else}
              <span class="mp meth-{(r.match?.method || '').toUpperCase()}">{(r.match?.method || 'ANY').toUpperCase()}</span>
              <span class="tg mono">{where(r)}</span>
            {/if}
          </div>
        </div>
        <div class="right">
          {#if overlapMap.get(r.id)?.size}
            {@const others = [...overlapMap.get(r.id)]}
            <span class="ov" title="Changes the same thing as: {others.map(nameOf).join(', ')}. The rule lower in the list wins; turn one off if you only need one.">⚠</span>
          {/if}
          {#each ruleTypes(r).slice(0, 2) as t}<span class="type"><svg width="10" height="10" viewBox="0 0 16 16" aria-hidden="true"><path d="M11.5 2.5l2 2L6 12H4v-2z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>{t}</span>{/each}
          {#if ruleTypes(r).length > 2}<span class="type more2" title={ruleTypes(r).slice(2).join(', ')}>+{ruleTypes(r).length - 2}</span>{/if}
        </div>
        <button class="more" aria-label="More for {r.name}" onclick={e => { e.stopPropagation(); rowMenu(e, r); }}>⋯</button>
      </div>
    {/each}
  {:else}
    <div class="empty">
      <h3>{q ? 'No matching rules' : 'No rules yet'}</h3>
      <p>{q ? 'Try another search.' : 'Right-click a request in Traffic and pick what to change, or create a rule from scratch.'}</p>
      {#if !q}<button class="btn primary" onclick={newRule}>+ New rule</button>{/if}
    </div>
  {/each}
</div>

<style>
  .head { display: flex; align-items: center; gap: 8px; padding: 12px 14px 10px; flex: none; }
  h2 { margin: 0; font-size: 15px; }
  .paused { font-size: 11px; color: var(--warn); background: color-mix(in srgb, var(--warn) 14%, transparent); padding: 1px 7px; border-radius: 4px; }
  .sp { flex: 1; }
  .search { display: flex; align-items: center; gap: 8px; height: 30px; margin: 0 14px 8px; padding: 0 10px; border-radius: 7px; background: var(--raise); border: 1px solid var(--line); color: var(--dim); flex: none; }
  .search:focus-within { border-color: var(--acc); }
  .search input { flex: 1; border: 0; background: none; outline: none; color: var(--txt); font-size: 12.5px; min-width: 0; }
  .list { flex: 1; min-height: 0; padding-bottom: 12px; }
  .sec { padding: 12px 16px 6px; font-size: 10.5px; letter-spacing: 0.07em; text-transform: uppercase; color: var(--dim); font-weight: 600; }
  .r { display: grid; grid-template-columns: auto minmax(0, 1fr) auto auto; gap: 12px; align-items: center; margin: 1px 8px; padding: 9px 8px; border-radius: 8px; cursor: default; }
  .r:hover { background: var(--hover); }
  .r.sel { background: var(--sel); }
  .r.off .nm { color: var(--mut); }
  .nm { font-weight: 600; font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .line { display: flex; align-items: center; gap: 7px; margin-top: 3px; min-width: 0; font-size: 11.5px; white-space: nowrap; }
  .mp { font: 600 9.5px var(--mono); padding: 1px 5px; border-radius: 4px; background: color-mix(in srgb, currentColor 14%, transparent); color: var(--mut); flex: none; }
  .tg { color: var(--mut); overflow: hidden; text-overflow: ellipsis; min-width: 0; flex: 0 1 auto; }
  .tg.warn { color: var(--warn); flex: none; }
  .right { display: flex; align-items: center; gap: 5px; flex: none; }
  .type { display: inline-flex; align-items: center; gap: 4px; font-size: 10.5px; padding: 2px 8px; border-radius: 999px; background: var(--mod-soft); color: var(--mod); white-space: nowrap; }
  .type.more2 { background: var(--raise); color: var(--mut); }
  .r.off .type { opacity: 0.55; }
  .ov { color: var(--warn); font-size: 12px; cursor: help; }
  .r.off .mp { opacity: 0.55; }
  .more { width: 26px; height: 26px; border: 0; border-radius: 6px; background: none; color: var(--dim); font-size: 15px; }
  .more:hover { background: var(--raise); color: var(--txt); }
</style>
