<script>
  import {st, toast} from '../lib/store.svelte.js';
  import {call} from '../lib/api.js';
  const d = st.urlDialog;
  let name = $state(d.name);
  let url = $state(d.url);
  let error = $state('');
  let urlInput = $state();
  $effect(() => urlInput?.focus());

  async function save() {
    try {
      await call('saveUrl', {url: {id: d.id, name, url}});
      st.urlDialog = null;
      toast(d.id ? 'URL updated' : 'URL saved — find it under Launch ▾');
    } catch (e) { error = e.message; }
  }
  function onKey(e) {
    if (e.key === 'Escape') { e.stopPropagation(); st.urlDialog = null; }
    if (e.key === 'Enter') { e.preventDefault(); save(); }
  }
</script>

<svelte:window onkeydown={onKey} />

<div class="overlay" onclick={e => { if (e.target === e.currentTarget) st.urlDialog = null; }} role="presentation">
  <div class="dialog box" role="dialog" aria-labelledby="ut">
    <h3 id="ut">{d.id ? 'Edit saved URL' : 'Save a URL'}</h3>
    <label><span class="label">URL</span>
      <input class="input mono" bind:this={urlInput} bind:value={url} placeholder="stage.upwork.com/nx/find-work/  or  localhost:4200" oninput={() => (error = '')} /></label>
    <label><span class="label">Name</span>
      <input class="input" bind:value={name} placeholder="e.g. Stage find work (optional)" /></label>
    {#if error}<p class="err">{error}</p>{/if}
    <div class="ops"><button class="btn" onclick={() => (st.urlDialog = null)}>Cancel</button><button class="btn primary" onclick={save}>Save</button></div>
  </div>
</div>

<style>
  .overlay { z-index: 70; padding-top: 18vh; }
  .box { width: min(480px, 92vw); padding: 18px; display: flex; flex-direction: column; gap: 12px; }
  h3 { margin: 0; font-size: 14.5px; }
  label { display: flex; flex-direction: column; gap: 6px; }
  .input { height: 32px; }
  .err { margin: 0; color: var(--bad); font-size: 12px; }
  .ops { display: flex; justify-content: flex-end; gap: 8px; margin-top: 4px; }
</style>
