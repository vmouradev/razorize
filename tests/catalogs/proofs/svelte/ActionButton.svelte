<script lang="ts">
  let { open, onToggle, disabled = false }: { open: boolean; onToggle: () => void; disabled?: boolean } = $props();
</script>

<button type="button" aria-controls="steps" aria-expanded={open} {disabled} onclick={onToggle}>{open ? "Ocultar etapas" : "Ver etapas"}</button>
