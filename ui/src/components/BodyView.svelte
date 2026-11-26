<script>
  import {onDestroy} from 'svelte';
  import {viewer, editor} from '../lib/cm.js';
  import {pretty, bytes} from '../lib/fmt.js';

  // text: string | null; base64: boolean; mime; original: string|null (shows diff)
  // markKeys: JSON keys to highlight (fields a rule caused to appear)
  let {text = null, base64 = false, mime = '', original = null, emptyLabel = 'No body', markKeys = []} = $props();

  let host = $state();
  let view;

  const isImage = $derived(base64 && /^image\//.test(mime));
  const binary = $derived(base64 && !isImage && !/json|text|javascript|xml|html/.test(mime));
  const decoded = $derived.by(() => {
    if (text == null || !base64 || isImage || binary) return text;
    try { return new TextDecoder().decode(Uint8Array.from(atob(text), c => c.charCodeAt(0))); } catch { return text; }
  });

  $effect(() => {
    view?.destroy();
    view = null;
    if (!host || decoded == null || isImage || binary) return;
    const p = pretty(decoded);
    if (original != null) {
      const o = pretty(original);
      view = editor(host, p.text, {original: o.text, isJson: p.json});
      view.contentDOM.setAttribute('contenteditable', 'false');
    } else {
      let markLines = [];
      if (markKeys.length && p.json) {
        const re = new RegExp(`^\\s*"(${markKeys.map(k => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})"\\s*:`);
        p.text.split('\n').forEach((l, i) => { if (re.test(l)) markLines.push(i + 1); });
      }
      view = viewer(host, p.text, p.json, {markLines});
    }
  });
  onDestroy(() => view?.destroy());
</script>

{#if text == null || text === ''}
  <div class="empty small"><p>{emptyLabel}</p></div>
{:else if isImage}
  <div class="img"><img alt="Response preview" src="data:{mime};base64,{text}" /><span class="mut">{mime} · {bytes(Math.floor(text.length * 0.75))}</span></div>
{:else if binary}
  <div class="empty small"><p>Binary content ({mime || 'unknown type'}, {bytes(Math.floor(text.length * 0.75))})</p></div>
{:else}
  <div class="cm" bind:this={host}></div>
{/if}

<style>
  .cm :global(.cm-ruleLine) { background: var(--add); box-shadow: inset 3px 0 var(--ok); }
  .cm { height: 100%; min-height: 0; border: 1px solid var(--line); border-radius: var(--radius); overflow: hidden; }
  .cm :global(.cm-editor) { height: 100%; }
  .small { height: auto; padding: 40px 0; }
  .img { display: flex; flex-direction: column; align-items: flex-start; gap: 8px; padding: 12px; }
  .img img { max-width: 100%; max-height: 320px; border-radius: 6px; background: repeating-conic-gradient(var(--raise) 0 25%, var(--panel) 0 50%) 0 0 / 16px 16px; }
</style>
