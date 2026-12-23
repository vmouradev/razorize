<script setup lang="ts">
withDefaults(defineProps<{ label: string; variant?: "plain" | "strong"; disabled?: boolean; selected: boolean }>(), { variant: "plain" });
defineEmits<{ (event: "update:selected", value: boolean): void }>();
</script>

<template>
  <button type="button" class="option" :class="{ strong: variant === 'strong' }" :aria-pressed="selected" :disabled="disabled"
    @click="$emit('update:selected', !selected)">{{ label }}</button>
</template>
