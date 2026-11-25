<script>
  import {onMount} from 'svelte';
  import {connect, call} from './lib/api.js';
  import {st, R, setAll, upsert, evict, addGroup, clearAll, toast} from './lib/store.svelte.js';
  import TopBar from './components/TopBar.svelte';
  import RequestList from './components/RequestList.svelte';
  import Inspector from './components/Inspector.svelte';
  import RuleEditor from './components/RuleEditor.svelte';
  import RulesStrip from './components/RulesStrip.svelte';
  import RulesManager from './components/RulesManager.svelte';
  import CommandBar from './components/CommandBar.svelte';
  import Toast from './components/Toast.svelte';
  import Confirm from './components/Confirm.svelte';

  onMount(() => {
    connect(msg => {
      switch (msg.t) {
        case 'init': setAll(msg.records, msg.groups); st.rules = msg.rules; st.chrome = msg.chrome; break;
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

  function onKey(e) {
    const typing = e.target.closest?.('input, textarea, select, .cm-editor');
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); st.palette = !st.palette; return; }
    if (st.palette || st.confirm) return;
    if (e.key === 'Escape') {
      if (st.manager) { st.manager = false; return; }
    }
    if (typing) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'l') { e.preventDefault(); call('clear'); return; }
    if (e.key === '/') { e.preventDefault(); document.getElementById('filter')?.focus(); }
  }
</script>

<svelte:window onkeydown={onKey} />

<div class="shell">
  <TopBar onReset={resetProfile} />
  <main>
    <section class="left"><RequestList /></section>
    <section class="right">
      {#if st.editor}
        {#key st.editor.rule.id}<RuleEditor />{/key}
      {:else}
        <Inspector />
      {/if}
    </section>
  </main>
  <RulesStrip />
  {#if !st.connected}
    <div class="offline">Reconnecting to ReqMod…</div>
  {/if}
</div>

{#if st.manager}<RulesManager />{/if}
{#if st.palette}<CommandBar onReset={resetProfile} />{/if}
{#if st.confirm}<Confirm />{/if}
<Toast />

<style>
  .shell { height: 100%; display: flex; flex-direction: column; }
  main { flex: 1; min-height: 0; display: grid; grid-template-columns: minmax(340px, 1fr) minmax(420px, 1.25fr); }
  .left { border-right: 1px solid var(--line); min-width: 0; min-height: 0; display: flex; flex-direction: column; background: var(--panel); }
  .right { min-width: 0; min-height: 0; display: flex; flex-direction: column; background: var(--bg); }
  .offline {
    position: fixed; top: 54px; left: 50%; transform: translateX(-50%); z-index: 40;
    padding: 6px 12px; border-radius: 999px; background: var(--raise); border: 1px solid var(--line-strong);
    color: var(--warn); font-size: 12px; box-shadow: var(--shadow);
  }
</style>
