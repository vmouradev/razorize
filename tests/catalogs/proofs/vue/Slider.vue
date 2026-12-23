<script setup lang="ts">
import { ref } from "vue";
import { motion } from "motion-v";

const emit = defineEmits<{ drop: [] }>();
const track = ref<HTMLElement | null>(null);
</script>

<template>
  <div ref="track" class="track">
    <motion.span class="thumb" drag="x" :drag-constraints="track" :drag-elastic="0.2" :style="{ x: 24 }" @drag-end="emit('drop')" />
    <motion.span class="thumb return" drag drag-snap-to-origin :drag-transition="{ bounceStiffness: 500, bounceDamping: 15 }" />
  </div>
</template>
