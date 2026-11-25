<script>
  import {st} from '../lib/store.svelte.js';
</script>

{#if st.toast}
  <div class="toast {st.toast.kind}" role="status">
    <span class="ic">{st.toast.kind === 'error' ? '!' : '✓'}</span>
    <span>{st.toast.text}</span>
    {#if st.toast.action}<button onclick={() => { st.toast.action.run(); st.toast = null; }}>{st.toast.action.label}</button>{/if}
  </div>
{/if}

<style>
  .toast {
    position: fixed; right: 16px; bottom: 54px; z-index: 60; display: flex; align-items: center; gap: 10px;
    max-width: 520px; padding: 9px 12px; border-radius: 9px; background: var(--panel); border: 1px solid var(--line-strong);
    box-shadow: var(--shadow); font-size: 12.5px; animation: pop 0.16s ease-out;
  }
  .ic { width: 18px; height: 18px; border-radius: 50%; display: grid; place-items: center; font-size: 11px; font-weight: 700; flex: none; background: color-mix(in srgb, var(--ok) 20%, transparent); color: var(--ok); }
  .error .ic { background: color-mix(in srgb, var(--bad) 20%, transparent); color: var(--bad); }
  button { border: 0; background: none; color: var(--acc); font-weight: 600; padding: 0 2px; white-space: nowrap; }
  button:hover { text-decoration: underline; }
</style>
