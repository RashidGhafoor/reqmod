<script>
  import {st} from '../lib/store.svelte.js';
  const enabled = $derived(st.rules.filter(r => r.enabled).length);
</script>

<nav aria-label="Pages">
  <button class:on={st.page === 'traffic'} onclick={() => { st.page = 'traffic'; st.editor = null; if (st.savedSel) { st.savedSel = null; st.selectedKey = null; } }} title="Traffic">
    <svg width="18" height="18" viewBox="0 0 16 16" aria-hidden="true"><path d="M5 2.5v11m0 0L2.5 11M5 13.5 7.5 11M11 13.5v-11m0 0L8.5 5M11 2.5 13.5 5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
    <span>Traffic</span>
  </button>
  <button class:on={st.page === 'rules'} onclick={() => { st.page = 'rules'; st.editor = null; }} title="Rules">
    <svg width="18" height="18" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 4h10M3 8h10M3 12h6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>
    <span>Rules</span>
    {#if st.rules.length}
      <i class="badge" class:paused={st.settings.rulesPaused || !enabled}
         title={st.settings.rulesPaused ? `${st.rules.length} rules · all paused` : `${enabled} of ${st.rules.length} rules on`}>{enabled || st.rules.length}</i>
    {/if}
  </button>
  <button class:on={st.page === 'saved'} onclick={() => { st.page = 'saved'; st.editor = null; }} title="Saved requests">
    <svg width="18" height="18" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2.5h8v11l-4-2.8-4 2.8z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>
    <span>Saved</span>
  </button>
</nav>

<style>
  nav { width: 60px; flex: none; display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 10px 0; background: var(--panel); border-right: 1px solid var(--line); }
  button { position: relative; width: 48px; padding: 7px 0 6px; border: 0; border-radius: 9px; background: none; color: var(--mut); display: flex; flex-direction: column; align-items: center; gap: 3px; font-size: 10.5px; }
  button:hover { background: var(--hover); color: var(--txt); }
  button.on { background: var(--acc-soft); color: var(--txt); }
  .badge { position: absolute; top: 3px; right: 5px; font-style: normal; font-size: 9.5px; font-weight: 600; padding: 0 4px; border-radius: 4px; background: var(--mod-soft); color: var(--mod); }
  .badge.paused { background: var(--raise); color: var(--dim); }
</style>
