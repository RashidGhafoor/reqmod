<script>
  import {st, toast} from '../lib/store.svelte.js';
  import {call} from '../lib/api.js';
  import {run, toggleRule, editRule} from '../lib/actions.js';
  import {changeSummary, matchSummary, newId, blankRule} from '../lib/rules.js';

  let q = $state('');
  let fileInput;
  const shown = $derived(st.rules.filter(r => !q || r.name.toLowerCase().includes(q.toLowerCase()) || matchSummary(r).toLowerCase().includes(q.toLowerCase())));

  function move(i, d) {
    const ids = st.rules.map(r => r.id);
    const j = i + d;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    run('reorderRules', {ids});
  }
  function duplicate(r) {
    run('saveRule', {rule: {...$state.snapshot(r), id: newId(), name: `${r.name} copy`, hits: 0, enabled: false}});
  }
  function del(r) {
    st.confirm = {title: `Delete “${r.name}”?`, body: 'The rule stops applying immediately.', okLabel: 'Delete rule', danger: true, run: () => run('deleteRule', {id: r.id})};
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
</script>

<div class="overlay" onclick={e => { if (e.target === e.currentTarget) st.manager = false; }} role="presentation">
  <div class="dialog box" role="dialog" aria-label="Rules">
    <div class="hd">
      <h2>Rules</h2>
      <input class="input" placeholder="Search rules" bind:value={q} />
      <span class="sp"></span>
      <button class="btn" onclick={() => fileInput.click()}>Import</button>
      <button class="btn" onclick={exportRules} disabled={!st.rules.length}>Export</button>
      <button class="btn primary" onclick={() => { st.manager = false; st.editor = {rule: blankRule(), isNew: true, source: null}; }}>+ New rule</button>
      <input type="file" accept="application/json,.json" hidden bind:this={fileInput} onchange={importRules} />
    </div>
    <div class="body scroll">
      {#each shown as r, i (r.id)}
        <div class="r" class:off={!r.enabled}>
          <button class="switch" class:on={r.enabled} onclick={() => toggleRule(r)} aria-label="Toggle {r.name}"></button>
          <div class="info">
            <button class="nm" onclick={() => editRule(r)}>{r.name}</button>
            <div class="m mono" class:catchall={matchSummary(r) === 'Every request'}>{matchSummary(r) === 'Every request' ? '⚠ Every request on every site' : matchSummary(r)}</div>
          </div>
          <div class="tags">{#each changeSummary(r) as c}<span class="tag">{c}</span>{/each}</div>
          <span class="hits" title="Times applied">{r.hits || 0} hits</span>
          <div class="ops">
            {#if !q}
              <button class="btn ghost sm" onclick={() => move(i, -1)} disabled={i === 0} aria-label="Move up">↑</button>
              <button class="btn ghost sm" onclick={() => move(i, 1)} disabled={i === st.rules.length - 1} aria-label="Move down">↓</button>
            {/if}
            <button class="btn ghost sm" onclick={() => editRule(r)}>Edit</button>
            <button class="btn ghost sm" onclick={() => duplicate(r)}>Duplicate</button>
            <button class="btn ghost sm danger" onclick={() => del(r)}>Delete</button>
          </div>
        </div>
      {:else}
        <div class="empty"><h3>{q ? 'No matching rules' : 'No rules yet'}</h3><p>{q ? '' : 'Select a request and press E to change its response, or create one from scratch.'}</p></div>
      {/each}
    </div>
    <div class="ft dim">Rules apply top to bottom; when several match a request, later ones win on conflicts.</div>
  </div>
</div>

<style>
  .overlay { padding-top: 7vh; }
  .box { width: min(980px, 92vw); max-height: 80vh; display: flex; flex-direction: column; }
  .hd { display: flex; align-items: center; gap: 8px; padding: 14px 16px; border-bottom: 1px solid var(--line); }
  h2 { margin: 0 8px 0 0; font-size: 15px; }
  .hd .input { width: 220px; }
  .sp { flex: 1; }
  .body { flex: 1; min-height: 160px; }
  .r { display: grid; grid-template-columns: auto minmax(0, 1fr) auto auto auto; gap: 14px; align-items: center; padding: 11px 16px; border-bottom: 1px solid var(--line); }
  .r:hover { background: var(--hover); }
  .r.off .nm { color: var(--mut); }
  .nm { border: 0; background: none; padding: 0; font-weight: 600; font-size: 13px; text-align: left; }
  .nm:hover { text-decoration: underline; text-underline-offset: 2px; }
  .m { font-size: 11.5px; color: var(--dim); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .m.catchall { color: var(--warn); }
  .tags { display: flex; gap: 4px; flex-wrap: wrap; justify-content: flex-end; }
  .tag { font-size: 11px; padding: 1px 7px; border-radius: 5px; background: var(--mod-soft); color: var(--mod); white-space: nowrap; }
  .hits { font-size: 11.5px; color: var(--dim); font-variant-numeric: tabular-nums; white-space: nowrap; }
  .ops { display: flex; gap: 2px; opacity: 0.55; }
  .r:hover .ops, .r:focus-within .ops { opacity: 1; }
  .ft { padding: 10px 16px; font-size: 11.5px; border-top: 1px solid var(--line); }
</style>
