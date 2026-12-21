<script setup>
defineProps({ open: Boolean });
</script>

<template>
  <div id="steps" :hidden="!open">Preparando arquivos</div>
</template>
