<script setup lang="ts">
import { ref } from "vue";

const frames = [{ scale: 1 }, { scale: 1.6, offset: 0.3, easing: "ease-out" }, { scale: 1 }];
const active = ref(false);
const dot = ref<HTMLElement | null>(null);

function run() {
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
    dot.value?.animate(frames, { duration: 500, delay: 40, iterations: 2, direction: "alternate", fill: "backwards" });
  }
  active.value = !active.value;
}
</script>

<template>
  <button type="button" class="pulse" :aria-expanded="active" @click="run">
    <i ref="dot" />Avisos<em style="animation: glow 1.2s ease-in-out .2s infinite alternate both">novo</em>
  </button>
</template>
