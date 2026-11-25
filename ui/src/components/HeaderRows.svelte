<script>
  let {rows = $bindable([])} = $props();
</script>

<div class="rows">
  {#each rows as row, i}
    <div class="r">
      <input class="input mono" placeholder="Header name" bind:value={row.name} />
      <input class="input mono" placeholder="Value" bind:value={row.value} />
      <button class="btn ghost sm" aria-label="Remove header" onclick={() => rows.splice(i, 1)}>✕</button>
    </div>
  {/each}
  <button class="btn sm add" onclick={() => rows.push({name: '', value: ''})}>+ Add header</button>
</div>

<style>
  .rows { display: flex; flex-direction: column; gap: 6px; }
  .r { display: grid; grid-template-columns: minmax(0, 0.8fr) minmax(0, 1.2fr) auto; gap: 6px; }
  .add { align-self: flex-start; }
</style>
