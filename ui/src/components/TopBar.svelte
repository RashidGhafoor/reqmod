<script>
  import {st} from '../lib/store.svelte.js';
  import {openMenu, launchMenuItems, statusMenuItems, run} from '../lib/menus.js';
  import SiteSwitch from './SiteSwitch.svelte';
  import FilterBox from './FilterBox.svelte';
  let {onReset} = $props();

  const running = $derived(st.chrome.state === 'running');
  const starting = $derived(st.chrome.state === 'starting');
  const paused = $derived(st.settings.rulesPaused);
</script>

<header>
  <div class="left">
    <div class="brand"><img src="/icon.svg" alt="" width="20" height="20" />ReqMod</div>
    {#if running}
      <button class="status" onclick={e => openMenu(e, statusMenuItems(onReset), {minWidth: 320})} title="Browser actions">
        <span class="dot"></span><b>Capturing</b><span class="car">▾</span>
      </button>
    {:else}
      <div class="split">
        <button class="main" disabled={starting || !st.connected} onclick={() => run('launch').catch(() => {})} title="Open Chrome with a blank tab">
          {#if starting}<span class="dot busy"></span>Starting…{:else}
            <svg class="ic" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="M3 2h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Zm-1 4v6a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V6H2Z"/><path fill="currentColor" d="M6 7v5l4.5-2.5z"/></svg>Launch Chrome{/if}
        </button>
        <button class="arrow" disabled={starting || !st.connected} aria-label="Open Chrome with a saved URL" title="Open with a saved URL"
          onclick={e => openMenu(e, launchMenuItems(), {minWidth: 340})}>▾</button>
      </div>
    {/if}
    <SiteSwitch />
  </div>

  <FilterBox />

  <div class="right">
    <button class="rules" class:paused onclick={() => run('setRulesPaused', {paused: !paused}).catch(() => {})}
      title={paused ? 'All rules are paused — click to resume' : 'Rules are on — click to pause all'}>
      Rules <span class="switch" class:on={!paused}></span>
    </button>
    <button class="icon" onclick={() => (st.palette = true)} title="Command menu (Ctrl K)" aria-label="Command menu">
      <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="m11 11 3.5 3.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>
    </button>
  </div>
</header>

<style>
  header {
    display: grid; grid-template-columns: 1fr minmax(240px, 460px) 1fr; align-items: center; gap: 16px;
    height: 52px; padding: 0 12px 0 14px; background: var(--panel); border-bottom: 1px solid var(--line); flex: none;
  }
  .left { display: flex; align-items: center; gap: 10px; min-width: 0; }
  .brand { margin-right: 4px; }
  .right { display: flex; justify-content: flex-end; align-items: center; gap: 8px; }
  .brand { display: flex; align-items: center; gap: 8px; font-weight: 650; letter-spacing: -0.01em; white-space: nowrap; }
  .status { display: inline-flex; align-items: center; gap: 8px; height: 32px; padding: 0 10px 0 11px; border-radius: 8px; border: 1px solid var(--line); background: var(--raise); font-size: 12.5px; }
  .status:hover { border-color: var(--line-strong); background: var(--hover); }
  .status b { color: var(--ok); font-weight: 600; }
  .car { color: var(--dim); font-size: 10px; }
  .dot { width: 7px; height: 7px; border-radius: 50%; background: var(--ok); box-shadow: 0 0 0 3px color-mix(in srgb, var(--ok) 18%, transparent); flex: none; }
  .dot.busy { background: var(--acc-ink); box-shadow: none; animation: blink 1s infinite; }
  @keyframes blink { 50% { opacity: 0.3; } }
  .split { display: inline-flex; border-radius: 8px; overflow: hidden; }
  .split button { display: inline-flex; align-items: center; gap: 8px; height: 32px; border: 0; background: var(--acc); color: var(--acc-ink); font-weight: 600; font-size: 13px; line-height: 1; white-space: nowrap; }
  .split .main { padding: 0 13px 0 12px; }
  .split .arrow { padding: 0 9px; border-left: 1px solid color-mix(in srgb, var(--acc-ink) 25%, transparent); font-size: 10px; }
  .split button:hover:not(:disabled) { filter: brightness(1.08); }
  .split button:disabled { opacity: 0.75; cursor: default; }
  .split :global(.ic) { flex: none; display: block; }
  .rules { display: inline-flex; align-items: center; gap: 8px; height: 32px; padding: 0 11px; border-radius: 8px; border: 1px solid var(--line); background: var(--raise); font-size: 12.5px; }
  .rules:hover { border-color: var(--line-strong); }
  .rules.paused { color: var(--mut); }
  .icon { width: 32px; height: 32px; display: grid; place-items: center; border: 0; border-radius: 8px; background: none; color: var(--mut); }
  .icon:hover { background: var(--hover); color: var(--txt); }
</style>
