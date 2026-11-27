<script>
  // Editable CodeMirror box. value is bindable; original (optional) shows a diff.
  import {onDestroy, untrack} from 'svelte';
  import {editor} from '../lib/cm.js';
  let {value = $bindable(''), original = null, json = false} = $props();
  let host = $state();
  let view;
  $effect(() => {
    if (!host) return;
    view?.destroy();
    view = editor(host, untrack(() => value), {original, isJson: json, onChange: v => { value = v; }});
  });
  onDestroy(() => view?.destroy());
</script>

<div class="ce" bind:this={host}></div>

<style>
  .ce { height: 100%; min-height: 0; border: 1px solid var(--line); border-radius: var(--radius); overflow: hidden; }
  .ce :global(.cm-editor) { height: 100%; }
</style>
