<script setup lang="ts">
import { motion, useMotionValue, useSpring } from "motion-v";

const spring = { stiffness: 150, damping: 15, mass: 0.1 };
const strength = 0.4;
const x = useMotionValue(0);
const y = useMotionValue(0);
const springX = useSpring(x, spring);
const springY = useSpring(y, spring);

function move(event: PointerEvent) {
  const { left, top, width, height } = (event.currentTarget as HTMLElement).getBoundingClientRect();
  x.set((event.clientX - left - width / 2) * strength);
  y.set((event.clientY - top - height / 2) * strength);
}

function leave() {
  x.set(0);
  y.set(0);
}
</script>

<template>
  <motion.button type="button" class="magnet" :style="{ x: springX, y: springY }" @pointermove="move" @pointerleave="leave">Continuar</motion.button>
</template>
