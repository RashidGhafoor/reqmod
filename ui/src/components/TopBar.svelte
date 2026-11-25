<script>
  import {call} from '../lib/api.js';
  import {st, toast} from '../lib/store.svelte.js';
  let {onReset} = $props();

  const label = $derived.by(() => {
    const c = st.chrome;
    if (c.state === 'starting') return 'Starting Chrome…';
    if (c.state !== 'running') return 'Chrome not running';
    const real = c.tabs.filter(t => t.url && !t.url.startsWith('chrome://') && !t.url.startsWith('about:'));
    const host = real.length ? (() => { try { return new URL(real.at(-1).url).host; } catch { return ''; } })() : '';
    return `${host || 'Chrome'} · ${c.tabs.length} tab${c.tabs.length === 1 ? '' : 's'}`;
  });

  const run = (m, p) => call(m, p).catch(e => toast(e.message, 'error'));
  function toggleRec() {
    st.recording = !st.recording;
    run('setRecording', {on: st.recording});
  }
</script>

<header>
  <div class="brand"><img src="/icon.svg" alt="" width="18" height="18" />ReqMod</div>

  <div class="session" class:running={st.chrome.state === 'running'}>
    <span class="dot" class:live={st.chrome.state === 'running'} class:busy={st.chrome.state === 'starting'}></span>
    <span class="txt">{label}</span>
    {#if st.chrome.state === 'running'}
      <button class="btn sm ghost" title="Open a new tab in the launched Chrome" onclick={() => run('newTab')}>+ Tab</button>
      <button class="btn sm ghost" title="Reload the active tab" onclick={() => run('reloadTab')}>Reload</button>
    {:else}
      <button class="btn sm primary" disabled={st.chrome.state === 'starting'} onclick={() => run('launch')}>Launch Chrome</button>
    {/if}
    <button class="btn sm ghost reset" title="Wipe the launched Chrome's cookies, logins and cache" onclick={onReset}>Reset</button>
  </div>

  <button class="cmd" onclick={() => (st.palette = true)}>
    <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="m11 11 3.5 3.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>
    <span>Jump to request, rule or action…</span>
    <kbd>Ctrl K</kbd>
  </button>

  <button class="rec" class:on={st.recording} onclick={toggleRec} title={st.recording ? 'Pause recording (rules keep working)' : 'Resume recording'}>
    <span class="rdot"></span>{st.recording ? 'Recording' : 'Paused'}
  </button>
</header>

<style>
  header {
    display: flex; align-items: center; gap: 12px; height: 48px; padding: 0 12px 0 14px;
    background: var(--panel); border-bottom: 1px solid var(--line); flex: none;
  }
  .brand { display: flex; align-items: center; gap: 8px; font-weight: 650; letter-spacing: -0.01em; }
  .session {
    display: flex; align-items: center; gap: 2px; height: 30px; padding: 0 3px 0 11px;
    border: 1px solid var(--line); border-radius: 999px; background: var(--raise); font-size: 12px; color: var(--mut);
  }
  .session .txt { margin: 0 6px 0 7px; max-width: 220px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .session.running .txt { color: var(--txt); }
  .session .btn { border-radius: 999px; }
  .reset:hover { color: var(--bad) !important; }
  .dot { width: 7px; height: 7px; border-radius: 50%; background: var(--dim); flex: none; }
  .dot.live { background: var(--ok); box-shadow: 0 0 0 3px color-mix(in srgb, var(--ok) 18%, transparent); }
  .dot.busy { background: var(--warn); animation: blink 1s infinite; }
  @keyframes blink { 50% { opacity: 0.3; } }
  .cmd {
    flex: 1; max-width: 440px; margin: 0 auto; display: flex; align-items: center; gap: 8px;
    height: 30px; padding: 0 8px 0 11px; border-radius: 8px; background: var(--raise); border: 1px solid var(--line);
    color: var(--dim); font-size: 12.5px; text-align: left;
  }
  .cmd:hover { border-color: var(--line-strong); color: var(--mut); }
  .cmd span { flex: 1; }
  .rec { display: flex; align-items: center; gap: 7px; background: none; border: 0; color: var(--mut); font-size: 12px; padding: 4px 6px; border-radius: 6px; }
  .rec:hover { background: var(--hover); }
  .rdot { width: 8px; height: 8px; border-radius: 2px; background: var(--dim); }
  .rec.on .rdot { border-radius: 50%; background: var(--bad); }
</style>
