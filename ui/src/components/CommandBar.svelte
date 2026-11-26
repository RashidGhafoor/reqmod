<script>
  import {st, R} from '../lib/store.svelte.js';
  import {run, toggleRule, editRule} from '../lib/actions.js';
  import {blankRule, matchSummary} from '../lib/rules.js';
  import {statusText} from '../lib/fmt.js';

  let {onReset} = $props();
  let q = $state('');
  let active = $state(0);
  let input = $state();
  $effect(() => input?.focus());

  const close = () => { st.palette = false; };

  const actions = $derived([
    st.chrome.state === 'running'
      ? {label: 'Close Chrome', hint: 'Chrome', run: () => run('closeChrome')}
      : {label: 'Launch Chrome', hint: 'Chrome', run: () => run('launch')},
    ...st.settings.urls.map(u => ({label: `Open ${u.name}`, hint: 'Saved URL',
      run: () => run(st.chrome.state === 'running' ? 'newTab' : 'launch', {url: u.url})})),
    {label: 'Save a URL…', hint: 'Saved URL', run: () => { st.urlDialog = {name: '', url: ''}; }},
    {label: st.settings.rulesPaused ? 'Resume all rules' : 'Pause all rules', hint: 'Rules', run: () => run('setRulesPaused', {paused: !st.settings.rulesPaused})},
    {label: 'New rule', hint: 'Rules', run: () => { st.editor = {rule: blankRule(), isNew: true, source: null}; }},
    {label: 'Go to Rules', hint: 'Page', run: () => { st.page = 'rules'; }},
    {label: 'Go to Traffic', hint: 'Page', run: () => { st.page = 'traffic'; }},
    {label: 'Follow the site I’m browsing', hint: 'Site', run: () => { st.followLatest = true; }},
    {label: 'Show only requests changed by rules', hint: 'Filter', run: () => { st.kind = 'modified'; }},
    {label: 'Show errors', hint: 'Filter', run: () => { st.kind = 'errors'; }},
    {label: 'Clear request list', hint: 'Ctrl L', run: () => run('clear')},
    {label: 'Open logs folder', hint: 'Diagnostics', run: () => run('openLogs')},
    {label: 'Reset Chrome profile…', hint: 'Chrome', run: onReset},
  ]);

  const results = $derived.by(() => {
    const needle = q.trim().toLowerCase();
    const has = s => !needle || s.toLowerCase().includes(needle);
    const out = [];
    for (const a of actions) if (has(a.label)) out.push({...a, sec: 'Actions'});
    for (const r of st.rules) {
      if (has(r.name) || has(matchSummary(r))) {
        out.push({sec: 'Rules', label: r.name, hint: r.enabled ? 'on · Enter to edit' : 'off · Enter to edit', rule: r, run: () => editRule(r)});
      }
    }
    if (needle) {
      let n = 0;
      for (let i = R.list.length - 1; i >= 0 && n < 30; i--) {
        const r = R.list[i];
        if (has(r.name) || has(r.url)) {
          n++;
          out.push({sec: 'Requests', label: r.name, hint: `${r.method} · ${statusText(r)} · ${r.host}`, run: () => { st.editor = null; st.selectedKey = r.key; }});
        }
      }
    }
    return out;
  });

  $effect(() => { q; active = 0; });

  function onKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); active = Math.min(results.length - 1, active + 1); scrollActive(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); active = Math.max(0, active - 1); scrollActive(); }
    else if (e.key === 'Enter') { e.preventDefault(); pick(results[active]); }
    else if (e.key === ' ' && results[active]?.rule && q === '') { e.preventDefault(); toggleRule(results[active].rule); }
  }
  function pick(item) { if (!item) return; close(); item.run(); }
  function scrollActive() { queueMicrotask(() => document.querySelector('.cmdk .it.on')?.scrollIntoView({block: 'nearest'})); }
</script>

<div class="overlay" onclick={e => { if (e.target === e.currentTarget) close(); }} role="presentation">
  <div class="dialog cmdk" role="dialog" aria-label="Command bar">
    <div class="in">
      <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="m11 11 3.5 3.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>
      <input bind:this={input} bind:value={q} onkeydown={onKey} placeholder="Type a command, rule or request…" />
      <kbd>Esc</kbd>
    </div>
    <div class="res scroll">
      {#each results as item, i}
        {#if i === 0 || results[i - 1].sec !== item.sec}<div class="sec label">{item.sec}</div>{/if}
        <button class="it" class:on={i === active} onmouseenter={() => (active = i)} onclick={() => pick(item)}>
          {#if item.rule}<span class="switch" class:on={item.rule.enabled}></span>{/if}
          <span class="l">{item.label}</span>
          <span class="h">{item.hint}</span>
        </button>
      {:else}
        <div class="none dim">Nothing matches “{q}”.</div>
      {/each}
    </div>
  </div>
</div>

<style>
  .cmdk { width: min(620px, 92vw); overflow: hidden; }
  .in { display: flex; align-items: center; gap: 10px; padding: 0 14px; height: 48px; border-bottom: 1px solid var(--line); color: var(--dim); }
  .in input { flex: 1; border: 0; outline: none; background: none; font-size: 14px; color: var(--txt); }
  .res { max-height: 52vh; padding: 6px; }
  .sec { padding: 8px 10px 4px; }
  .it { width: 100%; display: flex; align-items: center; gap: 10px; padding: 8px 10px; border: 0; background: none; border-radius: 7px; text-align: left; font-size: 13px; }
  .it.on { background: var(--sel); }
  .l { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .h { font-size: 11.5px; color: var(--dim); white-space: nowrap; }
  .switch { pointer-events: none; }
  .none { padding: 18px 12px; font-size: 13px; }
</style>
