<script>
  // The single dropdown / context menu. st.menu = {x, y, items, minWidth}
  // item: {label, hint?, danger?, disabled?, run?, sep?, heading?, dot?, actions?: [{label, title, run}]}
  import {st} from '../lib/store.svelte.js';
  let box = $state();
  let pos = $state({x: 0, y: 0});

  $effect(() => {
    const m = st.menu;
    if (!m || !box) return;
    // keep inside the window
    const r = box.getBoundingClientRect();
    pos = {
      x: Math.max(6, Math.min(m.x, window.innerWidth - r.width - 6)),
      y: m.y + r.height > window.innerHeight - 6 ? Math.max(6, m.y - r.height - (m.flipOffset || 0)) : m.y,
    };
  });

  const close = () => { st.menu = null; };
  function pick(item) {
    if (item.disabled || !item.run) return;
    close();
    item.run();
  }
  function onKey(e) {
    if (!st.menu) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
  }
</script>

<svelte:window onkeydown={onKey} onresize={close} onblur={close} />

{#if st.menu}
  <div class="scrim" onpointerdown={close} oncontextmenu={e => { e.preventDefault(); close(); }} role="presentation"></div>
  <div class="menu dialog" bind:this={box} role="menu" style:left="{pos.x}px" style:top="{pos.y}px" style:min-width="{st.menu.minWidth || 220}px">
    {#each st.menu.items as item}
      {#if item.sep}
        <div class="sep"></div>
      {:else if item.heading}
        <div class="heading">{item.heading}</div>
      {:else if item.note}
        <div class="note">{item.note}</div>
      {:else}
        <div class="item" class:danger={item.danger} class:disabled={item.disabled} role="menuitem" tabindex="-1"
             onclick={() => pick(item)} onkeydown={e => { if (e.key === 'Enter') pick(item); }}>
          {#if item.dot !== undefined}<span class="dot" class:on={item.dot}></span>{/if}
          <span class="lbl">{item.label}{#if item.sub}<span class="sub">{item.sub}</span>{/if}</span>
          {#if item.hint}<span class="hint">{item.hint}</span>{/if}
          {#each item.actions || [] as a}
            <button class="act" title={a.title} aria-label={a.title} onclick={e => { e.stopPropagation(); close(); a.run(); }}>{a.label}</button>
          {/each}
        </div>
      {/if}
    {/each}
  </div>
{/if}

<style>
  .scrim { position: fixed; inset: 0; z-index: 44; }
  .menu { position: fixed; z-index: 45; padding: 5px; border-radius: 10px; max-width: 460px; animation: pop 0.1s ease-out; }
  .item { display: flex; align-items: center; gap: 10px; padding: 6px 10px; border-radius: 7px; font-size: 12.5px; cursor: default; }
  .item:hover { background: var(--sel); }
  .item.danger { color: var(--bad); }
  .item.disabled { opacity: 0.45; }
  .item.disabled:hover { background: none; }
  .lbl { flex: 1; min-width: 0; display: flex; flex-direction: column; }
  .sub { font-size: 11px; color: var(--dim); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: var(--mono); }
  .hint { font-size: 11px; color: var(--dim); white-space: nowrap; }
  .act { border: 0; background: none; color: var(--dim); width: 24px; height: 24px; border-radius: 6px; font-size: 12px; }
  .act:hover { background: var(--hover); color: var(--txt); }
  .sep { height: 1px; background: var(--line); margin: 4px 2px; }
  .heading { padding: 6px 10px 3px; font-size: 10.5px; letter-spacing: 0.07em; text-transform: uppercase; color: var(--dim); font-weight: 600; }
  .note { padding: 4px 10px 6px; font-size: 11.5px; color: var(--dim); }
  .dot { width: 7px; height: 7px; border-radius: 50%; background: var(--line-strong); flex: none; }
  .dot.on { background: var(--ok); }
</style>
