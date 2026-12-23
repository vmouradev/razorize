<script lang="ts">
  let { label, variant = "plain", disabled = false, selected, onSelectedChanged }: {
    label: string;
    variant?: string;
    disabled?: boolean;
    selected: boolean;
    onSelectedChanged: (value: boolean) => void;
  } = $props();
</script>

<button type="button" class={variant === "strong" ? "option strong" : "option"} aria-pressed={selected} {disabled}
  onclick={() => onSelectedChanged(!selected)}>{label}</button>
