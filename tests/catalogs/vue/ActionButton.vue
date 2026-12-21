<script setup>
defineProps({ open: Boolean });
defineEmits(["toggle"]);
</script>

<template>
  <button type="button" aria-controls="steps" :aria-expanded="open" @click="$emit('toggle')">
    {{ open ? "Ocultar etapas" : "Ver etapas" }}
  </button>
</template>
