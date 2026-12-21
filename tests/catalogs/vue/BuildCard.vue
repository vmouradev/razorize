<script setup>
import { ref } from "vue";
import Activity from "./Activity.vue";
import Disclosure from "./Disclosure.vue";
import ActionButton from "./ActionButton.vue";

const open = ref(false);
</script>

<template>
  <article>
    <h1>Publicação #128</h1>
    <Activity />
    <ActionButton :open="open" @toggle="open = !open" />
    <Disclosure :open="open" />
  </article>
</template>
