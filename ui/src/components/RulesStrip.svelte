<script>
  import {st} from '../lib/store.svelte.js';
  import {toggleRule, editRule} from '../lib/actions.js';

  const active = $derived(st.rules.filter(r => r.enabled).length);
</script>

<footer>
  <button class="lbl" onclick={() => (st.manager = true)} title="Manage rules">Rules <span class="dim">{active}/{st.rules.length} on</span></button>
  <div class="list">
    {#each st.rules as r (r.id)}
      <span class="rule" class:off={!r.enabled} class:editing={st.editor?.rule.id === r.id}>
        <button class="switch" class:on={r.enabled} onclick={() => toggleRule(r)} aria-label="{r.enabled ? 'Turn off' : 'Turn on'} {r.name}"></button>
        <button class="nm" onclick={() => editRule(r)} title="Edit rule">{r.name}</button>
        <span class="hits" title="Times applied">{r.hits || 0}</span>
      </span>
    {:else}
      <span class="dim hint">No rules yet. Select a request and press <kbd>E</kbd>, use a preset, or click <b>New rule</b> above.</span>
    {/each}
  </div>
</footer>

<style>
  footer { display: flex; align-items: center; gap: 10px; height: 42px; padding: 0 10px 0 14px; border-top: 1px solid var(--line); background: var(--panel); flex: none; }
  .lbl { font-size: 12px; font-weight: 600; white-space: nowrap; border: 0; background: none; padding: 4px 6px; margin-left: -6px; border-radius: 6px; }
  .lbl:hover { background: var(--hover); }
  .lbl .dim { font-weight: 400; margin-left: 4px; }
  .list { flex: 1; min-width: 0; display: flex; gap: 6px; overflow-x: auto; scrollbar-width: none; }
  .rule { display: inline-flex; align-items: center; gap: 7px; height: 26px; padding: 0 9px; border-radius: 999px; border: 1px solid var(--line); background: var(--raise); flex: none; }
  .rule.off .nm { color: var(--mut); }
  .rule.editing { border-color: var(--mod); }
  .nm { border: 0; background: none; padding: 0; font-size: 12px; max-width: 220px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .nm:hover { text-decoration: underline; text-underline-offset: 2px; }
  .hits { font-size: 10.5px; color: var(--dim); font-variant-numeric: tabular-nums; }
  .hint { font-size: 12px; white-space: nowrap; }
</style>
