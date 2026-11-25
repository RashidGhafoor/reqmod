<script>
  import {st} from '../lib/store.svelte.js';
  let okBtn = $state();
  const c = st.confirm;
  $effect(() => okBtn?.focus());
  function done(ok) {
    st.confirm = null;
    if (ok) c.run();
  }
</script>

<svelte:window onkeydown={e => { if (e.key === 'Escape') { e.stopPropagation(); done(false); } }} />

<div class="overlay" onclick={e => { if (e.target === e.currentTarget) done(false); }} role="presentation">
  <div class="dialog box" role="alertdialog" aria-labelledby="ct">
    <h3 id="ct">{c.title}</h3>
    <p>{c.body}</p>
    <div class="ops">
      <button class="btn" onclick={() => done(false)}>Cancel</button>
      <button class="btn primary" class:dangerbtn={c.danger} bind:this={okBtn} onclick={() => done(true)}>{c.okLabel}</button>
    </div>
  </div>
</div>

<style>
  .overlay { z-index: 70; padding-top: 22vh; }
  .box { width: min(420px, 90vw); padding: 18px 18px 14px; }
  h3 { margin: 0 0 6px; font-size: 14.5px; }
  p { margin: 0 0 16px; color: var(--mut); }
  .ops { display: flex; justify-content: flex-end; gap: 8px; }
  .dangerbtn { background: var(--bad); border-color: var(--bad); color: #fff; }
</style>
