<script>
  // Request filter in the top bar. Its ✕ only clears the typed text.
  import {st} from '../lib/store.svelte.js';
  let input = $state();
  function onKey(e) {
    if (e.key === 'Escape') { st.text = ''; input.blur(); }
    if (e.key === 'ArrowDown') { e.preventDefault(); input.blur(); window.dispatchEvent(new Event('reqmod:list-focus')); }
  }
</script>

<div class="filter" class:on={st.text} class:off={st.page !== 'traffic'}>
  <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="m11 11 3.5 3.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>
  <input id="filter" bind:this={input} bind:value={st.text} onkeydown={onKey} onfocus={() => (st.page = 'traffic')}
    placeholder="Filter requests by name, URL, status or method" aria-label="Filter requests" />
  {#if st.text}
    <button class="x" onclick={() => { st.text = ''; input.focus(); }} title="Clear the filter text" aria-label="Clear the filter text">✕</button>
  {:else}
    <kbd>/</kbd>
  {/if}
</div>

<style>
  .filter { justify-self: center; width: 100%; max-width: 460px; display: flex; align-items: center; gap: 8px; height: 32px; padding: 0 6px 0 11px; border-radius: 8px; background: var(--raise); border: 1px solid var(--line); color: var(--dim); }
  .filter:focus-within { border-color: var(--acc); }
  .filter.on { border-color: color-mix(in srgb, var(--acc) 45%, transparent); }
  .filter.off { opacity: 0.6; }
  input { flex: 1; min-width: 0; border: 0; background: none; outline: none; color: var(--txt); font-size: 12.5px; }
  .x { width: 22px; height: 22px; border: 0; border-radius: 6px; background: none; color: var(--mut); font-size: 10.5px; }
  .x:hover { background: var(--hover); color: var(--txt); }
  kbd { margin-right: 4px; }
</style>
