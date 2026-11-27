<script>
  import {onMount} from 'svelte';
  import {connect, call} from './lib/api.js';
  import {st, R, setAll, upsert, evict, addGroup, clearAll, toast} from './lib/store.svelte.js';
  import TopBar from './components/TopBar.svelte';
  import RequestList from './components/RequestList.svelte';
  import Inspector from './components/Inspector.svelte';
  import RuleEditor from './components/RuleEditor.svelte';
  import Rail from './components/Rail.svelte';
  import RulesPage from './components/RulesPage.svelte';
  import SavedPage from './components/SavedPage.svelte';
  import Menu from './components/Menu.svelte';
  import UrlDialog from './components/UrlDialog.svelte';
  import CommandBar from './components/CommandBar.svelte';
  import Toast from './components/Toast.svelte';
  import Confirm from './components/Confirm.svelte';

  onMount(() => {
    connect(msg => {
      switch (msg.t) {
        case 'init': setAll(msg.records, msg.groups); st.rules = msg.rules; st.chrome = msg.chrome; if (msg.settings) st.settings = msg.settings; if (msg.saved) st.saved = msg.saved; break;
        case 'settings': st.settings = msg.settings; break;
        case 'saved': st.saved = msg.saved; break;
        case 'reqs': upsert(msg.recs); break;
        case 'evict': evict(msg.keys); break;
        case 'group': addGroup(msg.group); break;
        case 'cleared': clearAll(); break;
        case 'rules': st.rules = msg.rules; break;
        case 'chrome': st.chrome = msg.chrome; break;
        case 'toast': toast(msg.text, msg.kind); break;
      }
    }, ok => { st.connected = ok; });
  });

  function resetProfile() {
    st.confirm = {
      title: 'Reset the Chrome profile?',
      body: 'This closes the launched Chrome and deletes its cookies, logins, cache and history. Your rules are kept.',
      okLabel: 'Reset profile',
      danger: true,
      run: () => call('reset').catch(e => toast(e.message, 'error')),
    };
  }

  // Draggable divider between the request list and the details pane
  const MIN_LEFT = 360, MIN_RIGHT = 420;
  let leftW = $state(load());
  let dragging = $state(false);
  function load() {
    try { const v = Number(localStorage.getItem('reqmod.leftW')); if (v > 0) return v; } catch {}
    return Math.round(window.innerWidth * 0.44);
  }
  const clampW = w => Math.max(MIN_LEFT, Math.min(window.innerWidth - 60 - MIN_RIGHT, w));
  function startDrag(e) {
    e.preventDefault();
    dragging = true;
    const move = ev => { leftW = clampW(ev.clientX - 60); };
    const up = () => {
      dragging = false;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      try { localStorage.setItem('reqmod.leftW', String(leftW)); } catch {}
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }
  function nudge(e) {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      leftW = clampW(leftW + (e.key === 'ArrowLeft' ? -24 : 24));
      try { localStorage.setItem('reqmod.leftW', String(leftW)); } catch {}
    }
  }

  function onKey(e) {
    const typing = e.target.closest?.('input, textarea, select, .cm-editor');
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); st.palette = !st.palette; return; }
    if (st.palette || st.confirm || st.menu || st.urlDialog) return;
    if (typing) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'l') { e.preventDefault(); call('clear'); return; }
    if (e.key === '/') { e.preventDefault(); document.getElementById('filter')?.focus(); }
  }
</script>

<svelte:window onkeydown={onKey} onresize={() => (leftW = clampW(leftW))} />

<div class="shell">
  <TopBar onReset={resetProfile} />
  <div class="body">
  <Rail />
  <main class:dragging style:grid-template-columns="{leftW}px 0 minmax({MIN_RIGHT}px, 1fr)">
    <section class="left">{#if st.page === 'rules'}<RulesPage />{:else if st.page === 'saved'}<SavedPage />{:else}<RequestList />{/if}</section>
    <div class="divider" role="separator" aria-orientation="vertical" aria-label="Resize panels" tabindex="0"
         onpointerdown={startDrag} onkeydown={nudge} ondblclick={() => { leftW = clampW(Math.round(window.innerWidth * 0.44)); try { localStorage.removeItem('reqmod.leftW'); } catch {} }}></div>
    <section class="right">
      {#if st.editor}
        {#key st.editor.rule.id}<RuleEditor />{/key}
      {:else if st.page === 'rules'}
        <div class="empty"><h3>Pick a rule to edit it</h3><p>Or create one with <b>+ New rule</b>.</p></div>
      {:else if st.page === 'saved' && !st.savedSel}
        <div class="empty"><h3>Pick a saved request</h3><p>You can edit it and resend it, or turn it into a rule.</p></div>
      {:else}
        <Inspector />
      {/if}
    </section>
  </main>
  </div>
  {#if st.connected === false}
    <div class="offline">Reconnecting to ReqMod…</div>
  {/if}
</div>

<Menu />
{#if st.urlDialog}<UrlDialog />{/if}
{#if st.palette}<CommandBar onReset={resetProfile} />{/if}
{#if st.confirm}<Confirm />{/if}
<Toast />

<style>
  .shell { height: 100%; display: flex; flex-direction: column; }
  .body { flex: 1; min-height: 0; display: flex; }
  main { flex: 1; min-width: 0; min-height: 0; display: grid; }
  main.dragging { cursor: col-resize; user-select: none; }
  .left { border-right: 1px solid var(--line); min-width: 0; min-height: 0; display: flex; flex-direction: column; background: var(--panel); }
  .divider { position: relative; z-index: 5; width: 0; cursor: col-resize; outline: none; }
  .divider::before { content: ""; position: absolute; top: 0; bottom: 0; left: -4px; width: 8px; }
  .divider::after { content: ""; position: absolute; top: 0; bottom: 0; left: -1px; width: 2px; background: transparent; transition: background 0.12s; }
  .divider:hover::after, .divider:focus-visible::after, main.dragging .divider::after { background: var(--acc); }
  .right { min-width: 0; min-height: 0; display: flex; flex-direction: column; background: var(--bg); }
  .offline {
    position: fixed; top: 54px; left: 50%; transform: translateX(-50%); z-index: 40;
    padding: 6px 12px; border-radius: 999px; background: var(--raise); border: 1px solid var(--line-strong);
    color: var(--warn); font-size: 12px; box-shadow: var(--shadow);
  }
</style>
