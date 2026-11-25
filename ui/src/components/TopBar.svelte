<script>
  import {call} from '../lib/api.js';
  import {st, toast} from '../lib/store.svelte.js';
  import {blankRule} from '../lib/rules.js';
  let {onReset} = $props();

  let menuOpen = $state(false);
  const running = $derived(st.chrome.state === 'running');
  const capturing = $derived(running && st.chrome.capturing);
  const starting = $derived(st.chrome.state === 'starting');

  const site = $derived.by(() => {
    const real = st.chrome.tabs.filter(t => /^https?:/.test(t.url || ''));
    if (!real.length) return null;
    try { return new URL(real.at(-1).url).host; } catch { return null; }
  });

  const run = (m, p) => call(m, p).catch(e => toast(e.message, 'error'));
  function toggleRec() {
    st.recording = !st.recording;
    run('setRecording', {on: st.recording});
  }
  function pick(fn) { menuOpen = false; fn(); }
</script>

<svelte:window onclick={e => { if (menuOpen && !e.target.closest('.more')) menuOpen = false; }} />

<header>
  <div class="left">
    <div class="brand"><img src="/icon.svg" alt="" width="20" height="20" />ReqMod</div>
    <span class="vr"></span>

    {#if running}
      <div class="conn">
        {#if capturing}
          <span class="dot live"></span>
          <span class="state">Connected</span>
        {:else}
          <span class="dot idle"></span>
          <span class="state idle">Chrome open</span>
        {/if}
        {#if site}<span class="site">{site}</span>{/if}
        <span class="tabs">{st.chrome.tabs.length} tab{st.chrome.tabs.length === 1 ? '' : 's'}</span>
      </div>
      {#if !capturing}
        <button class="connect" onclick={() => run('capture', {on: true})} title="Start capturing and applying rules in the open Chrome">
          <svg class="ic" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M6 1h1v3H6zM9 1h1v3H9zM4 4h8v3a4 4 0 0 1-3.5 3.97V15h-1v-4.03A4 4 0 0 1 4 7z"/></svg>Connect
        </button>
      {/if}
      <div class="tools">
        <button class="icon" title="New tab in the connected Chrome" aria-label="New tab" onclick={() => run('newTab')}>
          <svg width="15" height="15" viewBox="0 0 16 16"><path d="M8 3v10M3 8h10" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>
        </button>
        <button class="icon" title="Reload the active tab" aria-label="Reload tab" onclick={() => run('reloadTab')}>
          <svg width="15" height="15" viewBox="0 0 16 16"><path d="M13 8a5 5 0 1 1-1.5-3.6M13 2.5V5h-2.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </button>
        <div class="more">
          <button class="icon" class:on={menuOpen} title="More" aria-label="More" aria-expanded={menuOpen} onclick={() => (menuOpen = !menuOpen)}>
            <svg width="15" height="15" viewBox="0 0 16 16"><circle cx="3.5" cy="8" r="1.3" fill="currentColor"/><circle cx="8" cy="8" r="1.3" fill="currentColor"/><circle cx="12.5" cy="8" r="1.3" fill="currentColor"/></svg>
          </button>
          {#if menuOpen}
            <div class="menu dialog" role="menu">
              {#if capturing}
                <button role="menuitem" onclick={() => pick(() => run('capture', {on: false}))}>Disconnect<span>Stop capturing; Chrome stays open (e.g. to log in)</span></button>
              {/if}
              <button role="menuitem" onclick={() => pick(() => run('closeChrome'))}>Close Chrome<span>Rules are kept</span></button>
              <button role="menuitem" class="danger" onclick={() => pick(onReset)}>Reset profile…<span>Clears logins, cookies, cache</span></button>
            </div>
          {/if}
        </div>
      </div>
    {:else}
      <button class="launch" disabled={starting || !st.connected} onclick={() => run('launch')}>
        {#if starting}<span class="dot busy"></span>Starting Chrome…{:else}
          <svg class="ic" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="M3 2h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Zm-1 4v6a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V6H2Z"/><path fill="currentColor" d="M6 7v5l4.5-2.5z"/></svg>Launch Chrome{/if}
      </button>
    {/if}
  </div>

  <button class="cmd" onclick={() => (st.palette = true)}>
    <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="m11 11 3.5 3.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>
    <span>Jump to request, rule or action…</span>
    <kbd>Ctrl K</kbd>
  </button>

  <div class="right">
    <button class="rules-btn" onclick={() => (st.manager = true)} title="Manage rules">
      Rules<span class="pill">{st.rules.filter(r => r.enabled).length}/{st.rules.length}</span>
    </button>
    <button class="new" onclick={() => (st.editor = {rule: blankRule(), isNew: true, source: null})} title="Create a rule from scratch (or select a request and press E)">
      <svg width="12" height="12" viewBox="0 0 16 16"><path d="M8 3v10M3 8h10" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>New rule
    </button>
    <span class="vr"></span>
    <button class="rec" class:on={st.recording} onclick={toggleRec} title={st.recording ? 'Pause recording (rules keep working)' : 'Resume recording'}>
      <span class="rdot"></span>{st.recording ? 'Recording' : 'Paused'}
    </button>
  </div>
</header>

<style>
  header {
    display: grid; grid-template-columns: 1fr minmax(240px, 460px) 1fr; align-items: center; gap: 16px;
    height: 52px; padding: 0 12px 0 14px; background: var(--panel); border-bottom: 1px solid var(--line); flex: none;
  }
  .left { display: flex; align-items: center; gap: 12px; min-width: 0; }
  .right { display: flex; justify-content: flex-end; align-items: center; gap: 8px; }
  .rules-btn { display: inline-flex; align-items: center; gap: 7px; height: 30px; padding: 0 10px; border-radius: 8px; border: 1px solid var(--line); background: var(--raise); font-size: 12.5px; white-space: nowrap; }
  .rules-btn:hover { border-color: var(--line-strong); background: var(--hover); }
  .pill { font-size: 11px; color: var(--mod); background: var(--mod-soft); padding: 0 6px; border-radius: 4px; font-variant-numeric: tabular-nums; }
  .new {
    display: inline-flex; align-items: center; gap: 6px; height: 30px; padding: 0 12px; border-radius: 8px; white-space: nowrap;
    border: 1px solid color-mix(in srgb, var(--acc) 55%, transparent); background: var(--acc-soft); color: var(--txt); font-size: 12.5px; font-weight: 600;
  }
  .new svg { color: var(--acc); }
  .new:hover { background: color-mix(in srgb, var(--acc) 26%, transparent); }
  .brand { display: flex; align-items: center; gap: 8px; font-weight: 650; letter-spacing: -0.01em; white-space: nowrap; }
  .vr { width: 1px; height: 20px; background: var(--line); flex: none; }

  .conn { display: flex; align-items: center; gap: 8px; min-width: 0; font-size: 12.5px; }
  .state { color: var(--ok); font-weight: 600; white-space: nowrap; }
  .state.idle { color: var(--mut); }
  .dot.idle { background: var(--warn); }
  .connect {
    display: inline-flex; align-items: center; gap: 7px; height: 30px; padding: 0 13px 0 11px; border-radius: 8px; border: 0;
    background: var(--ok); color: #0b2418; font-weight: 600; font-size: 13px; line-height: 1; white-space: nowrap;
  }
  .connect:hover { filter: brightness(1.08); }
  .connect :global(.ic) { flex: none; display: block; }
  .site { color: var(--txt); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
  .tabs { color: var(--dim); white-space: nowrap; }
  .tools { display: flex; align-items: center; gap: 2px; margin-left: 2px; }
  .icon { width: 28px; height: 28px; display: grid; place-items: center; border: 0; border-radius: 7px; background: none; color: var(--mut); }
  .icon:hover, .icon.on { background: var(--hover); color: var(--txt); }
  .more { position: relative; }
  .menu { position: absolute; top: 34px; left: 0; z-index: 30; min-width: 230px; padding: 4px; border-radius: 10px; }
  .menu button { width: 100%; display: flex; flex-direction: column; align-items: flex-start; gap: 1px; border: 0; background: none; padding: 7px 10px; border-radius: 7px; font-size: 12.5px; text-align: left; }
  .menu button span { font-size: 11px; color: var(--dim); }
  .menu button:hover { background: var(--hover); }
  .menu .danger { color: var(--bad); }

  .launch {
    display: inline-flex; align-items: center; gap: 8px; height: 32px; padding: 0 14px 0 12px; border-radius: 8px; border: 0;
    background: var(--acc); color: var(--acc-ink); font-weight: 600; font-size: 13px; line-height: 1; white-space: nowrap;
  }
  .launch :global(.ic) { flex: none; display: block; }
  .launch:hover { filter: brightness(1.08); }
  .launch:disabled { opacity: 0.8; cursor: default; }
  .hint { font-size: 12px; color: var(--dim); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .dot { width: 7px; height: 7px; border-radius: 50%; background: var(--dim); flex: none; }
  .dot.live { background: var(--ok); box-shadow: 0 0 0 3px color-mix(in srgb, var(--ok) 18%, transparent); }
  .dot.busy { background: var(--acc-ink); animation: blink 1s infinite; }
  @keyframes blink { 50% { opacity: 0.3; } }

  .cmd {
    width: 100%; display: flex; align-items: center; gap: 8px; height: 32px; padding: 0 8px 0 12px;
    border-radius: 8px; background: var(--raise); border: 1px solid var(--line); color: var(--dim); font-size: 12.5px; text-align: left;
  }
  .cmd:hover { border-color: var(--line-strong); color: var(--mut); }
  .cmd span { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

  .rec { display: flex; align-items: center; gap: 7px; background: none; border: 0; color: var(--mut); font-size: 12px; padding: 5px 8px; border-radius: 7px; white-space: nowrap; }
  .rec:hover { background: var(--hover); }
  .rdot { width: 8px; height: 8px; border-radius: 2px; background: var(--dim); }
  .rec.on .rdot { border-radius: 50%; background: var(--bad); }
</style>
