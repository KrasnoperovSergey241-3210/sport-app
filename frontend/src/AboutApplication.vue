<script setup lang="ts">
import content from './data/help-content.json'

defineProps<{ about?: string }>()
</script>

<template>
  <section class="surface form-panel form-stack" aria-labelledby="about-application">
    <h2 id="about-application">О приложении</h2>
    <p v-for="(line, index) in content.about" :key="line">{{ index === 0 && about ? about : line }}</p>
  </section>
</template>
