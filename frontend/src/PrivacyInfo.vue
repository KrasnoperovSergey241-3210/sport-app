<script setup lang="ts">
import { computed, ref } from 'vue'
import type { SportApiClient } from './api/client'
const props = defineProps<{ api?: SportApiClient }>()
const documents = ref<Awaited<ReturnType<SportApiClient['getPublicSettings']>>['privacy']>()
void props.api?.getPublicSettings().then(result => { documents.value = result.privacy }).catch(() => {})
const policyLink = computed(() => {
  try {
    const value = documents.value?.policy_url || import.meta.env.VITE_PRIVACY_POLICY_URL
    const url = new URL(value, window.location.origin)
    return value && ['https:', 'http:'].includes(url.protocol) ? url.href : ''
  } catch { return '' }
})
const operator = computed(() => documents.value?.operator || import.meta.env.VITE_PRIVACY_OPERATOR)
const contact = computed(() => documents.value?.contact || import.meta.env.VITE_PRIVACY_CONTACT)
</script>

<template>
  <div class="sport-privacy">
    <p v-if="operator">Оператор персональных данных — {{ operator }}.</p>
    <p v-if="contact">Контакты оператора — {{ contact }}.</p>
    <a v-if="policyLink" class="text-button sport-link" :href="policyLink" target="_blank" rel="noopener noreferrer">Открыть политику конфиденциальности</a>
    <p v-else class="muted">Оператор ещё не опубликовал политику конфиденциальности для этой сборки.</p>
  </div>
</template>
