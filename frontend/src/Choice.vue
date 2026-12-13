<script setup lang="ts">
import Icon from './Icon.vue'

defineProps<{ question: string; name: string; help?: string; noLabel?: string; yesLabel?: string }>()
const model = defineModel<unknown>()
</script>

<template>
  <fieldset class="question-row">
    <legend class="sr-only">{{ question }}</legend>
    <div class="choice-row">
      <span class="question-copy" aria-hidden="true">{{ question }}</span>
      <div class="binary">
        <label v-for="item in [{ value: true, label: yesLabel || 'Да' }, { value: false, label: noLabel || 'Нет' }]" :key="String(item.value)" class="option">
          <input v-model="model" type="radio" :name="name" :value="item.value" /><span>{{ item.label }}</span>
        </label>
      </div>
    </div>
    <details v-if="help" class="question-help">
      <summary><Icon name="info" :size="16" />Пояснение</summary>
      <p>{{ help }}</p>
    </details>
  </fieldset>
</template>
